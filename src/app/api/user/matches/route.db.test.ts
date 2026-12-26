import { describe, it, expect, vi, beforeAll, beforeEach } from "vitest";
import { initTestDb, truncateAll, testDb, dbProxy } from "@/test/pglite";

const auth = vi.hoisted(() => vi.fn());
vi.mock("@/lib/db", () => ({ db: dbProxy }));
vi.mock("@/lib/auth", () => ({ auth }));

import { GET } from "./route";
import { users, venues, slots, notificationChannels, notificationLog } from "@/lib/schema";
import { nextDates } from "@/lib/time";

const [, TOMORROW] = nextDates(2);
let channelId: number;
let userId: number;
let venueId: number;

async function logAlert(slotKey: string, sentAt = "2026-01-01T10:00:00.000Z") {
  await testDb().insert(notificationLog).values({ userId, channelId, slotKey, sentAt });
}
const addSlot = (over: Partial<typeof slots.$inferInsert> = {}) =>
  testDb().insert(slots).values({ venueId, date: TOMORROW, time: "7pm", court: "Court 1", status: "available", ...over });
const getMatches = async () => (await (await GET()).json()).matches;

beforeAll(initTestDb);
beforeEach(async () => {
  await truncateAll();
  const db = testDb();
  [{ id: userId }] = await db.insert(users).values({ email: "a@test.com" }).returning({ id: users.id });
  [{ id: venueId }] = await db.insert(venues).values({ slug: "victoria-park", name: "Victoria Park" }).returning({ id: venues.id });
  [{ id: channelId }] = await db
    .insert(notificationChannels)
    .values({ userId, type: "email", destination: "a@test.com" })
    .returning({ id: notificationChannels.id });
  auth.mockResolvedValue({ user: { id: String(userId), email: "A@test.com" } });
});

describe("GET /api/user/matches", () => {
  it("shows a friendly time and the live status for a minutes-based slot key", async () => {
    await addSlot();
    await logAlert(`victoria-park:${TOMORROW}:1140:Court 1`);

    expect(await getMatches()).toEqual([
      expect.objectContaining({ venueName: "Victoria Park", time: "7pm", court: "Court 1", currentStatus: "available", isExpired: false }),
    ]);
  });

  it("still resolves keys logged with an am/pm label", async () => {
    await addSlot({ status: "booked" });
    await logAlert(`victoria-park:${TOMORROW}:7pm:Court 1`);

    expect(await getMatches()).toEqual([expect.objectContaining({ time: "7pm", currentStatus: "booked" })]);
  });

  it("matches the exact court, date and time", async () => {
    await addSlot({ court: "Court 2" });
    await addSlot({ time: "8pm" });
    await logAlert(`victoria-park:${TOMORROW}:1140:Court 1`);

    expect(await getMatches()).toEqual([expect.objectContaining({ currentStatus: "unknown" })]);
  });

  it("marks past dates expired, newest alert first", async () => {
    await logAlert("victoria-park:2020-01-01:540:Court 1", "2020-01-01T08:00:00.000Z");
    await logAlert(`victoria-park:${TOMORROW}:600:Court 1`, "2026-02-01T08:00:00.000Z");

    const matches = await getMatches();
    expect(matches.map((m: { time: string }) => m.time)).toEqual(["10am", "9am"]);
    expect(matches[1]).toMatchObject({ currentStatus: "expired", isExpired: true });
  });

  it("does not return another user's alerts", async () => {
    await logAlert(`victoria-park:${TOMORROW}:1140:Court 1`);
    await testDb().insert(users).values({ email: "b@test.com" });
    auth.mockResolvedValue({ user: { id: "2", email: "b@test.com" } });

    expect(await getMatches()).toEqual([]);
  });

  it("rejects an anonymous request", async () => {
    auth.mockResolvedValue(null);
    expect((await GET()).status).toBe(401);
  });
});
