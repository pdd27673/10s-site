import { describe, it, expect, vi, beforeAll, beforeEach } from "vitest";
import { initTestDb, truncateAll, testDb, dbProxy } from "@/test/pglite";

const auth = vi.hoisted(() => vi.fn());
vi.mock("@/lib/db", () => ({ db: dbProxy }));
vi.mock("@/lib/auth", () => ({ auth }));

import * as list from "./route";
import * as one from "./[id]/route";
import { users, notificationChannels } from "@/lib/schema";

const params = (id: string | number) => ({ params: Promise.resolve({ id: String(id) }) });
const req = (body: unknown = {}) => new Request("http://x", { method: "POST", body: JSON.stringify(body) });
const rows = () => testDb().select().from(notificationChannels).orderBy(notificationChannels.id);
const MINE = { id: 1, type: "email", destination: "me@test.com", active: true };

beforeAll(initTestDb);
beforeEach(async () => {
  await truncateAll();
  await testDb().insert(users).values([{ email: "me@test.com" }, { email: "other@test.com" }]);
  await testDb().insert(notificationChannels).values([
    { userId: 1, type: "email", destination: "me@test.com" },
    { userId: 2, type: "telegram", destination: "999" },
  ]);
  auth.mockResolvedValue({ user: { id: "1" } });
});

describe("/api/channels", () => {
  it("lists only my channels", async () => {
    expect(await (await list.GET()).json()).toEqual({ channels: [MINE] });
  });

  it("creates a channel with a trimmed destination", async () => {
    expect((await list.POST(req({ type: "telegram", destination: " 123 " }))).status).toBe(200);
    expect((await rows())[2]).toMatchObject({ userId: 1, type: "telegram", destination: "123", active: 1 });
  });

  it.each([{ type: "email" }, { type: "email", destination: "  " }, { type: "email", destination: 5 }, { type: "whatsapp", destination: "1" }])(
    "rejects %j",
    async (body) => {
      expect((await list.POST(req(body))).status).toBe(400);
      expect(await rows()).toHaveLength(2);
    }
  );
});

describe("/api/channels/[id]", () => {
  it("reads, updates, pauses and deletes my channel", async () => {
    expect(await (await one.GET(req(), params(1))).json()).toEqual({ channel: MINE });
    expect(await (await one.PUT(req({ destination: "new@test.com" }), params(1))).json()).toEqual({
      channel: { ...MINE, destination: "new@test.com" },
    });
    expect((await (await one.PATCH(req({ active: false }), params(1))).json()).channel.active).toBe(false);
    expect((await one.DELETE(req(), params(1))).status).toBe(200);
    expect((await rows()).map((c) => c.id)).toEqual([2]);
  });

  it("cannot touch another user's channel", async () => {
    const before = await rows();
    for (const h of [one.GET, one.PUT, one.PATCH, one.DELETE]) {
      expect((await h(req({ active: false }), params(2))).status).toBe(404);
    }
    expect(await rows()).toEqual(before);
  });

  it("rejects anonymous callers, bad ids and bad input", async () => {
    expect((await one.PUT(req({ type: "whatsapp" }), params(1))).status).toBe(400);
    expect((await one.PUT(req({ destination: " " }), params(1))).status).toBe(400);
    expect((await one.PATCH(req({ active: 1 }), params(1))).status).toBe(400);
    for (const h of [one.GET, one.PUT, one.PATCH, one.DELETE]) {
      expect((await h(req({ active: false }), params("x"))).status).toBe(400);
    }
    auth.mockResolvedValue(null);
    expect((await list.GET()).status).toBe(401);
    expect((await list.POST(req())).status).toBe(401);
    for (const h of [one.GET, one.PUT, one.PATCH, one.DELETE]) expect((await h(req(), params(1))).status).toBe(401);
  });
});
