import { describe, it, expect, vi, beforeAll, beforeEach } from "vitest";
import { initTestDb, truncateAll, testDb, dbProxy, countQueries } from "@/test/pglite";

const { auth, runFeedIngest } = vi.hoisted(() => ({ auth: vi.fn(), runFeedIngest: vi.fn() }));
vi.mock("@/lib/db", () => ({ db: dbProxy }));
vi.mock("@/lib/auth", () => ({ auth }));
vi.mock("@/lib/ingest/run", () => ({ runFeedIngest }));
vi.mock("@/lib/notifiers/email", () => ({ sendEmail: vi.fn() }));

import * as cleanup from "./cleanup/route";
import * as dbExport from "./database/export/route";
import * as dbStats from "./database/stats/route";
import * as vacuum from "./database/vacuum/route";
import * as logs from "./logs/route";
import * as requests from "./requests/route";
import * as request from "./requests/[id]/route";
import * as scrape from "./scrape/route";
import * as stats from "./stats/route";
import * as usersRoute from "./users/route";
import * as user from "./users/[id]/route";
import * as userChannels from "./users/[id]/channels/route";
import * as userWatches from "./users/[id]/watches/route";
import * as venuesRoute from "./venues/route";
import * as venue from "./venues/[id]/route";
import { users, venues, watches, slots, notificationChannels, notificationLog, registrationRequests } from "@/lib/schema";
import { eq } from "drizzle-orm";

type Handler = (req: Request, ctx: { params: Promise<{ id: string }> }) => Promise<Response>;
const call = (h: unknown, body: unknown = {}, id = "2") =>
  (h as Handler)(new Request("http://x", { method: "POST", body: JSON.stringify(body) }), {
    params: Promise.resolve({ id }),
  });

const ROUTES: [string, unknown][] = [
  ["POST cleanup", cleanup.POST],
  ["GET database/export", dbExport.GET],
  ["GET database/stats", dbStats.GET],
  ["POST database/vacuum", vacuum.POST],
  ["GET logs", logs.GET],
  ["GET requests", requests.GET],
  ["PUT requests/[id]", request.PUT],
  ["DELETE requests/[id]", request.DELETE],
  ["POST scrape", scrape.POST],
  ["GET stats", stats.GET],
  ["GET users", usersRoute.GET],
  ["POST users", usersRoute.POST],
  ["PUT users/[id]", user.PUT],
  ["DELETE users/[id]", user.DELETE],
  ["GET users/[id]/channels", userChannels.GET],
  ["GET users/[id]/watches", userWatches.GET],
  ["GET venues", venuesRoute.GET],
  ["POST venues", venuesRoute.POST],
  ["DELETE venues/[id]", venue.DELETE],
];

const allUsers = () => testDb().select().from(users).orderBy(users.id);

beforeAll(initTestDb);
beforeEach(async () => {
  await truncateAll();
  runFeedIngest.mockReset().mockResolvedValue(undefined);
  await testDb().insert(users).values([
    { email: "admin@test.com", isAdmin: 1, isAllowed: 1 },
    { email: "member@test.com", isAllowed: 1 },
  ]);
  await testDb().insert(venues).values([{ slug: "a", name: "A" }, { slug: "b", name: "B" }]);
  await testDb().insert(watches).values([
    { userId: 2, venueId: 2, weekdayTimes: '["6pm"]' },
    { userId: 2, dayTimes: '{"monday":["19:00"]}' },
  ]);
  await testDb().insert(notificationChannels).values({ userId: 2, type: "email", destination: "member@test.com" });
  auth.mockResolvedValue({ user: { id: "1", email: "Admin@test.com" } });
});

describe("admin access", () => {
  it.each(ROUTES)("%s is closed to everyone but admins", async (_name, handler) => {
    const before = [await allUsers(), await testDb().select().from(venues)];

    auth.mockResolvedValue(null);
    expect((await call(handler)).status).toBe(401);
    auth.mockResolvedValue({ user: { id: "2", email: "member@test.com" } });
    expect((await call(handler)).status).toBe(403);
    auth.mockResolvedValue({ user: { id: "9", email: "deleted@test.com" } });
    expect((await call(handler)).status).toBe(403);

    expect([await allUsers(), await testDb().select().from(venues)]).toEqual(before);
    expect(runFeedIngest).not.toHaveBeenCalled();
  });
});

describe("admin users", () => {
  it("lists users with their own watch and channel counts", async () => {
    const { users: list } = await (await call(usersRoute.GET)).json();
    const byEmail = Object.fromEntries(list.map((u: { email: string }) => [u.email, u]));
    expect(byEmail["admin@test.com"]).toMatchObject({ watchCount: 0, channelCount: 0 });
    expect(byEmail["member@test.com"]).toMatchObject({ watchCount: 2, channelCount: 1 });
  });

  it("uses the same number of queries for any number of users", async () => {
    const before = await countQueries(() => call(usersRoute.GET));
    await testDb().insert(users).values(Array.from({ length: 10 }, (_, i) => ({ email: `u${i}@test.com` })));
    expect(await countQueries(() => call(usersRoute.GET))).toBe(before);
  });

  it("creates a user once, with a lowercased email", async () => {
    expect((await call(usersRoute.POST, { email: "New@test.com", isAllowed: true })).status).toBe(201);
    expect((await call(usersRoute.POST, { email: "new@test.com" })).status).toBe(400);
    expect((await allUsers())[2]).toMatchObject({ email: "new@test.com", isAllowed: 1, isAdmin: 0 });
  });

  it("stops admins demoting or deleting themselves", async () => {
    expect((await call(user.PUT, { isAdmin: false }, "1")).status).toBe(403);
    expect((await call(user.DELETE, {}, "1")).status).toBe(403);
    expect((await allUsers())[0].isAdmin).toBe(1);
  });

  it("updates only the fields sent, and deletes", async () => {
    await call(user.PUT, { isAllowed: false });
    expect((await allUsers())[1]).toMatchObject({ isAllowed: 0, isAdmin: 0, email: "member@test.com" });
    await call(user.DELETE);
    expect((await allUsers()).map((u) => u.id)).toEqual([1]);
  });

  it("shows a user's watches, converting the legacy format", async () => {
    const { watches: list } = await (await call(userWatches.GET)).json();
    expect(list).toEqual([
      expect.objectContaining({ venueSlug: "b", venueName: "B", active: true, dayTimes: expect.objectContaining({ friday: ["6pm"], sunday: [] }) }),
      expect.objectContaining({ venueSlug: null, dayTimes: { monday: ["19:00"] } }),
    ]);
  });
});

describe("admin operations", () => {
  it("cleanup deletes only data older than the requested days", async () => {
    const day = (n: number) => new Date(Date.now() - n * 86400_000).toISOString();
    const slot = { venueId: 1, time: "7pm", court: "1", status: "booked" };
    await testDb().insert(slots).values([5, 1, -1].map((n) => ({ ...slot, date: day(n).slice(0, 10) })));
    await testDb().insert(notificationLog).values([5, 1].map((n) => ({ userId: 2, channelId: 1, slotKey: `${n}`, sentAt: day(n) })));

    expect(await (await call(cleanup.POST, { days: 3 })).json()).toEqual({ success: true, deletedSlots: 1, deletedLogs: 1 });
    expect(await testDb().select().from(slots)).toHaveLength(2);
    expect((await testDb().select().from(notificationLog)).map((l) => l.slotKey)).toEqual(["1"]);
    expect((await call(cleanup.POST, { days: 0 })).status).toBe(400);
  });

  it("deleting a venue leaves other venues and all-venue watches alone", async () => {
    await call(venue.DELETE);
    expect((await testDb().select().from(venues)).map((v) => v.slug)).toEqual(["a"]);
    expect((await testDb().select().from(watches)).map((w) => w.id)).toEqual([2]);
  });

  it("starts one forced ingest at a time", async () => {
    let finish = () => {};
    runFeedIngest.mockReturnValue(new Promise<void>((r) => (finish = r)));
    expect((await call(scrape.POST)).status).toBe(200);
    expect(runFeedIngest).toHaveBeenCalledWith({ force: true });
    expect((await call(scrape.POST)).status).toBe(409);
    finish();
    await vi.waitFor(async () => expect((await call(scrape.POST)).status).toBe(200));
  });

  it("exports every table and counts match", async () => {
    const res = await call(dbExport.GET);
    expect(res.headers.get("content-disposition")).toContain("attachment");
    const { data } = await res.json();
    const { stats: counted } = await (await call(dbStats.GET)).json();
    expect(counted.tables).toEqual(Object.fromEntries(Object.entries(data).map(([t, rows]) => [t, (rows as []).length])));
    expect(counted.tables).toMatchObject({ users: 2, watches: 2, venues: 2, notificationChannels: 1, slots: 0 });
  });

  it("overview separates active, allowed and pending from totals", async () => {
    await testDb().insert(users).values({ email: "blocked@test.com" });
    await testDb().update(watches).set({ active: 0 }).where(eq(watches.id, 1));
    await testDb().insert(registrationRequests).values([{ email: "p@test.com" }, { email: "r@test.com", status: "rejected" }]);
    await testDb().insert(notificationLog).values({ userId: 2, channelId: 1, slotKey: "a:2026-01-01:1140:1" });

    const body = await (await call(stats.GET)).json();
    expect(body.stats).toMatchObject({ totalUsers: 3, allowedUsers: 2, totalWatches: 2, activeWatches: 1, pendingRequests: 1 });
    expect(body.recentNotifications).toHaveLength(1);
    expect((await (await call(logs.GET)).json()).logs[0].message).toContain("a:2026-01-01:1140:1");
    expect((await (await call(requests.GET)).json()).requests).toHaveLength(2);
  });

  it("deletes a registration request", async () => {
    await testDb().insert(registrationRequests).values([{ email: "p@test.com" }, { email: "r@test.com" }]);
    await call(request.DELETE);
    expect((await testDb().select().from(registrationRequests)).map((r) => r.email)).toEqual(["p@test.com"]);
  });

  it("adds a venue once per slug and lists it", async () => {
    expect((await call(venuesRoute.POST, { name: "C", slug: "c" })).status).toBe(201);
    expect((await call(venuesRoute.POST, { name: "C again", slug: "c" })).status).toBe(400);
    expect((await call(venuesRoute.POST, { name: "C" })).status).toBe(400);
    expect((await (await call(venuesRoute.GET)).json()).venues).toHaveLength(3);
  });

  it("shows only the chosen user's channels", async () => {
    await testDb().insert(notificationChannels).values({ userId: 1, type: "email", destination: "admin@test.com" });
    const { channels } = await (await call(userChannels.GET)).json();
    expect(channels.map((c: { destination: string }) => c.destination)).toEqual(["member@test.com"]);
  });

  it("vacuums the database", async () => {
    expect((await call(vacuum.POST)).status).toBe(200);
  });
});
