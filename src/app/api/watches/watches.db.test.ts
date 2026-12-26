import { describe, it, expect, vi, beforeAll, beforeEach } from "vitest";
import { initTestDb, truncateAll, testDb, dbProxy, countQueries } from "@/test/pglite";

const auth = vi.hoisted(() => vi.fn());
vi.mock("@/lib/db", () => ({ db: dbProxy }));
vi.mock("@/lib/auth", () => ({ auth }));

import * as list from "./route";
import * as one from "./[id]/route";
import { users, venues, watches } from "@/lib/schema";

const params = (id: string | number) => ({ params: Promise.resolve({ id: String(id) }) });
const req = (body?: unknown) => new Request("http://x", { method: "POST", body: JSON.stringify(body) });
const rows = () => testDb().select().from(watches).orderBy(watches.id);

beforeAll(initTestDb);
beforeEach(async () => {
  await truncateAll();
  await testDb().insert(users).values([{ email: "me@test.com" }, { email: "other@test.com" }]);
  await testDb().insert(venues).values({ slug: "victoria-park", name: "Victoria Park" });
  await testDb().insert(watches).values([
    { userId: 1, venueId: 1, dayTimes: JSON.stringify({ monday: ["19:00"] }) },
    { userId: 1, weekdayTimes: JSON.stringify(["6pm"]), weekendTimes: JSON.stringify(["10am"]), active: 0 },
    { userId: 2, venueId: 1, dayTimes: "{}" },
  ]);
  auth.mockResolvedValue({ user: { id: "1", email: "me@test.com" } });
});

const MINE = { id: 1, userId: 1, venue: { slug: "victoria-park", name: "Victoria Park" }, dayTimes: { monday: ["19:00"] }, active: true };
const LEGACY = {
  id: 2, userId: 1, venue: null, active: false,
  dayTimes: {
    monday: ["6pm"], tuesday: ["6pm"], wednesday: ["6pm"], thursday: ["6pm"], friday: ["6pm"],
    saturday: ["10am"], sunday: ["10am"],
  },
};

describe("/api/watches", () => {
  it("lists my watches with venue, converting the legacy weekday/weekend format", async () => {
    expect(await (await list.GET()).json()).toEqual({ watches: [MINE, LEGACY] });
  });

  it("lists any number of watches with the same number of queries", async () => {
    const before = await countQueries(() => list.GET());
    await testDb().insert(watches).values(Array.from({ length: 10 }, () => ({ userId: 1, venueId: 1 })));
    expect(await countQueries(() => list.GET())).toBe(before);
  });

  it("creates a watch, storing times as HH:MM", async () => {
    const res = await list.POST(req({ venueSlug: "victoria-park", dayTimes: { monday: ["7pm"] } }));
    expect((await res.json()).watch).toEqual({ ...MINE, id: 4 });
    expect((await rows())[3]).toMatchObject({ userId: 1, venueId: 1, dayTimes: '{"monday":["19:00"]}', active: 1 });
  });
});

describe("/api/watches/[id]", () => {
  it("reads one watch", async () => {
    expect(await (await one.GET(req(), params(2))).json()).toEqual({ watch: LEGACY });
  });

  it("PUT updates times and active state", async () => {
    const res = await one.PUT(req({ dayTimes: { sunday: ["9am"] }, active: false }), params(1));
    expect(await res.json()).toEqual({ watch: { ...MINE, dayTimes: { sunday: ["09:00"] }, active: false } });
  });

  it("PATCH pauses a watch and leaves its times alone", async () => {
    const res = await one.PATCH(req({ active: false }), params(1));
    expect(await res.json()).toEqual({ watch: { ...MINE, active: false } });
    expect((await one.PATCH(req({ active: "no" }), params(1))).status).toBe(400);
  });

  it("DELETE removes only that watch", async () => {
    expect((await one.DELETE(req(), params(1))).status).toBe(200);
    expect((await rows()).map((w) => w.id)).toEqual([2, 3]);
  });

  it("cannot touch another user's watch", async () => {
    const before = await rows();
    for (const res of [
      await one.GET(req(), params(3)),
      await one.PUT(req({ active: false }), params(3)),
      await one.PATCH(req({ active: false }), params(3)),
      await one.DELETE(req(), params(3)),
    ]) expect(res.status).toBe(404);
    expect(await rows()).toEqual(before);
  });

  it("rejects bad ids and anonymous callers", async () => {
    expect((await one.GET(req(), params("abc"))).status).toBe(400);
    auth.mockResolvedValue(null);
    expect((await list.GET()).status).toBe(401);
    for (const h of [one.GET, one.PUT, one.PATCH, one.DELETE]) expect((await h(req({}), params(1))).status).toBe(401);
  });
});
