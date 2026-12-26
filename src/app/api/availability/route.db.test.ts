import { describe, it, expect, vi, beforeAll, beforeEach } from "vitest";
import { initTestDb, truncateAll, testDb, dbProxy } from "@/test/pglite";

vi.mock("@/lib/db", () => ({ db: dbProxy }));

import { GET } from "./route";
import { venues, slots, feedState } from "@/lib/schema";

const DATE = "2026-07-20";
const get = (query: string) => GET(new Request(`http://x/api/availability?${query}`));

beforeAll(initTestDb);
beforeEach(async () => {
  await truncateAll();
  await testDb().insert(venues).values([
    { slug: "victoria-park", name: "Victoria Park" },
    { slug: "west-ham-park", name: "West Ham Park" },
    { slug: "other", name: "Other" },
  ]);
  const row = { date: DATE, time: "7pm", court: "Court 1", status: "available" };
  await testDb().insert(slots).values([
    { ...row, venueId: 1, updatedAt: "2026-07-01T10:00:00.000Z" },
    { ...row, venueId: 1, date: "2026-07-21", updatedAt: "2026-07-01T11:00:00.000Z" },
    { ...row, venueId: 2, status: "booked", updatedAt: "2026-07-01T09:00:00.000Z" },
    { ...row, venueId: 3, updatedAt: "2026-07-09T09:00:00.000Z" },
  ]);
});

describe("GET /api/availability", () => {
  it("returns the requested venues' slots for that date only", async () => {
    const body = await (await get(`venue=victoria-park,west-ham-park&date=${DATE}`)).json();
    expect(body.slots.map((s: { venueSlug: string; status: string }) => [s.venueSlug, s.status]).sort()).toEqual([
      ["victoria-park", "available"],
      ["west-ham-park", "booked"],
    ]);
  });

  it("reports the latest update across the requested venues, on any date", async () => {
    const body = await (await get(`venue=victoria-park,west-ham-park&date=${DATE}`)).json();
    expect(body.lastUpdated).toBe("2026-07-01T11:00:00.000Z");
  });

  it("counts a poll that found no changes as an update", async () => {
    await testDb().insert(feedState).values([
      { source: "clubspark", feed: "west-ham-park", lastPolledAt: "2026-07-02T09:00:00.000Z" },
      { source: "clubspark", feed: "other", lastPolledAt: "2026-07-08T09:00:00.000Z" },
    ]);
    const body = await (await get(`venue=west-ham-park&date=${DATE}`)).json();
    expect(body.lastUpdated).toBe("2026-07-02T09:00:00.000Z");
  });

  it("returns null when a venue has never been read", async () => {
    await testDb().delete(slots);
    expect((await (await get(`venue=other&date=${DATE}`)).json()).lastUpdated).toBeNull();
  });

  it("validates its parameters", async () => {
    expect((await get("venue=victoria-park")).status).toBe(400);
    expect((await get(`venue=,&date=${DATE}`)).status).toBe(400);
    expect((await get(`venue=victoria-park,nope&date=${DATE}`)).status).toBe(404);
  });
});
