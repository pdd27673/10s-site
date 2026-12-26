import { describe, it, expect, vi, beforeAll, beforeEach } from "vitest";
import { initTestDb, truncateAll, testDb, dbProxy } from "../../test/pglite";

// The module under test imports `db` from "../db" and `scrapeCourtside` from
// "../scrapers/courtside". Point the first at the PGlite instance and stub the
// second so no real HTTP happens.
vi.mock("../db", () => ({ db: dbProxy }));
vi.mock("../scrapers/courtside", () => ({ scrapeCourtside: vi.fn() }));

import { scrapeCourtside } from "../scrapers/courtside";
import {
  fullSweep,
  confirmFeedChanges,
  activeWatchCandidates,
} from "./reconcile";
import { nextDates } from "../time";
import type { SlotChange } from "../differ";
import { venues, courts, users, watches, slots, feedState } from "../schema";
import { and, eq } from "drizzle-orm";

const scrape = vi.mocked(scrapeCourtside);

/** A feed booked→available transition for the confirm-on-notify tests. */
function feedFlip(over: Partial<SlotChange> = {}): SlotChange {
  return {
    venue: "victoria-park",
    venueName: "victoria-park",
    date: TODAY,
    time: "7pm",
    court: "Court 1",
    oldStatus: "booked",
    newStatus: "available",
    ...over,
  };
}

// ---- seed helpers ----
const [TODAY, TOMORROW] = nextDates(2);

/** dayTimes JSON with the same times on every weekday (weekday-agnostic tests). */
function everyDay(times: string[]): string {
  const days = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];
  return JSON.stringify(Object.fromEntries(days.map((d) => [d, times])));
}

async function addVenue(slug: string, opts: { sourceType?: string; active?: number } = {}) {
  const [v] = await testDb()
    .insert(venues)
    .values({ slug, name: slug, sourceType: opts.sourceType ?? "courtside", active: opts.active ?? 1 })
    .returning({ id: venues.id });
  return v.id;
}

async function addCourt(venueId: number, externalId: string, name: string) {
  const [c] = await testDb().insert(courts).values({ venueId, externalId, name }).returning({ id: courts.id });
  return c.id;
}

async function addWatch(venueId: number | null, times: string[]) {
  const [u] = await testDb()
    .insert(users)
    .values({ email: `u${Math.random().toString(36).slice(2)}@e.com` })
    .returning({ id: users.id });
  await testDb().insert(watches).values({ userId: u.id, venueId, dayTimes: everyDay(times), active: 1 });
}

async function addSlot(
  venueId: number,
  date: string,
  time: string,
  court: string,
  status: string,
  courtId?: number
) {
  await testDb().insert(slots).values({ venueId, date, time, court, status, courtId });
}

async function slotRows(venueId: number, date: string, time: string) {
  return testDb()
    .select()
    .from(slots)
    .where(and(eq(slots.venueId, venueId), eq(slots.date, date), eq(slots.time, time)));
}

beforeAll(initTestDb);
beforeEach(async () => {
  await truncateAll();
  scrape.mockReset();
});

describe("fullSweep (DB)", () => {
  it("scrapes every active courtside venue-day and site-wins upserts", async () => {
    const v = await addVenue("victoria-park");
    const c1 = await addCourt(v, "ext-1", "Court 1");
    await addSlot(v, TODAY, "7pm", "Court 1", "booked", c1);
    scrape.mockResolvedValue([
      { venue: "victoria-park", date: TODAY, time: "7pm", court: "Tennis court 1", status: "available" },
    ]);

    const r = await fullSweep({ persist: true, windowDays: 1 });
    expect(r.venueDays).toBe(1); // 1 venue × 1 day
    expect(r.transitions).toBe(1);
    expect(r.upserted).toBe(1);

    const rows = await slotRows(v, TODAY, "7pm");
    expect(rows[0].status).toBe("available");
  });

  it("updates the feed-owned 'Court N' row rather than adding a 'Tennis court N' duplicate", async () => {
    const v = await addVenue("victoria-park");
    const c1 = await addCourt(v, "ext-1", "Court 1");
    await addSlot(v, TODAY, "7pm", "Court 1", "booked", c1);
    scrape.mockResolvedValue([
      { venue: "victoria-park", date: TODAY, time: "7pm", court: "Tennis court 1", status: "available", price: "£8" },
    ]);

    const r = await fullSweep({ persist: true, windowDays: 1 });

    expect(r.changes).toEqual([
      expect.objectContaining({ venue: "victoria-park", court: "Court 1", oldStatus: "booked", newStatus: "available" }),
    ]);
    expect(await slotRows(v, TODAY, "7pm")).toEqual([
      expect.objectContaining({ court: "Court 1", status: "available", price: "£8", courtId: c1 }),
    ]);
  });

  it("isolates a failed venue-day and leaves no tracking rows behind", async () => {
    const v = await addVenue("victoria-park");
    await addSlot(v, TOMORROW, "7pm", "Court 1", "booked");
    scrape.mockRejectedValueOnce(new Error("blocked 404")).mockResolvedValueOnce([
      { venue: "victoria-park", date: TOMORROW, time: "7pm", court: "Tennis court 1", status: "available" },
    ]);

    const r = await fullSweep({ persist: true, windowDays: 2 });

    expect(r.errors).toEqual([{ venueSlug: "victoria-park", date: TODAY, error: "blocked 404" }]);
    expect(r.transitions).toBe(1);
    expect(await testDb().select().from(feedState)).toEqual([]);
  });

  it("skips closed and ClubSpark venues", async () => {
    await addVenue("st-johns-park", { active: 0 });
    await addVenue("newham-clubspark", { sourceType: "clubspark" });
    await fullSweep({ persist: true, windowDays: 1 });
    expect(scrape).not.toHaveBeenCalled();
  });

  it("persist:false writes nothing", async () => {
    const v = await addVenue("victoria-park");
    await addCourt(v, "ext-1", "Court 1");
    await addSlot(v, TODAY, "7pm", "Court 1", "booked");
    scrape.mockResolvedValue([
      { venue: "victoria-park", date: TODAY, time: "7pm", court: "Tennis court 1", status: "available" },
    ]);

    const r = await fullSweep({ persist: false, windowDays: 1 });
    expect(r.upserted).toBe(0);
    const rows = await slotRows(v, TODAY, "7pm");
    expect(rows[0].status).toBe("booked");
  });
});

describe("activeWatchCandidates (DB)", () => {
  it("collects watched (venue,date,time) keys and fans an all-venues watch to active venues", async () => {
    const vp = await addVenue("victoria-park", { active: 1 });
    await addVenue("st-johns-park", { active: 0 }); // closed → excluded
    await addWatch(vp, ["7pm"]);
    await addWatch(null, ["9am"]); // all active venues

    const cand = await activeWatchCandidates({ windowDays: 1 });
    // Keys are canonical HH:MM now (watch stored "7pm"/"9am" → "19:00"/"09:00"),
    // so slot labels and watch times compare equal across the dayTimes migration.
    expect(cand.has(`victoria-park|${TODAY}|19:00`)).toBe(true);
    expect(cand.has(`victoria-park|${TODAY}|09:00`)).toBe(true); // via the all-venues watch
    expect([...cand].some((k) => k.startsWith("st-johns-park"))).toBe(false);
  });
});

describe("confirmFeedChanges (DB) — confirm-on-notify", () => {
  it("suppresses a false-positive flip the live site contradicts", async () => {
    const v = await addVenue("victoria-park");
    await addCourt(v, "ext-1", "Court 1");
    await addWatch(v, ["7pm"]);
    // Feed said 7pm went available; the site says it's actually still booked.
    scrape.mockResolvedValue([
      { venue: "victoria-park", date: TODAY, time: "7pm", court: "Tennis court 1", status: "booked" },
    ]);

    const cf = await confirmFeedChanges([feedFlip()], { persist: true, windowDays: 1 });

    expect(cf.toConfirm).toBe(1);
    expect(cf.scrapedVenueDays).toBe(1);
    expect(cf.suppressed).toBe(1);
    expect(cf.changes).toHaveLength(0); // alert dropped
    expect(scrape).toHaveBeenCalledWith("victoria-park", TODAY);
  });

  it("keeps a flip the live site confirms available", async () => {
    const v = await addVenue("victoria-park");
    await addCourt(v, "ext-1", "Court 1");
    await addWatch(v, ["7pm"]);
    scrape.mockResolvedValue([
      { venue: "victoria-park", date: TODAY, time: "7pm", court: "Tennis court 1", status: "available" },
    ]);

    const cf = await confirmFeedChanges([feedFlip()], { persist: true, windowDays: 1 });

    expect(cf.suppressed).toBe(0);
    expect(cf.changes).toHaveLength(1);
    expect(cf.changes[0]).toMatchObject({ venue: "victoria-park", time: "7pm" });
  });

  it("passes a flip through unconfirmed when the scrape fails (proxy-off safety)", async () => {
    const v = await addVenue("victoria-park");
    await addCourt(v, "ext-1", "Court 1");
    await addWatch(v, ["7pm"]);
    scrape.mockRejectedValue(new Error("IP blocked (404)"));

    const cf = await confirmFeedChanges([feedFlip()], { persist: true, windowDays: 1 });

    expect(cf.errors).toHaveLength(1);
    expect(cf.suppressed).toBe(0); // never drop what we couldn't confirm
    expect(cf.changes).toHaveLength(1);
  });

  it("does not scrape unwatched feed flips (passes them straight through)", async () => {
    await addVenue("victoria-park");
    // no watch at 7pm → nothing to confirm
    const cf = await confirmFeedChanges([feedFlip()], { persist: true, windowDays: 1 });

    expect(cf.toConfirm).toBe(0);
    expect(cf.scrapedVenueDays).toBe(0);
    expect(cf.changes).toHaveLength(1); // unchanged
    expect(scrape).not.toHaveBeenCalled();
  });

  it("does not scrape non-Courtside (ClubSpark) feed flips", async () => {
    const v = await addVenue("newham-clubspark", { sourceType: "clubspark" });
    await addWatch(v, ["7pm"]);
    const cf = await confirmFeedChanges([feedFlip({ venue: "newham-clubspark", venueName: "newham-clubspark" })], {
      persist: true,
      windowDays: 1,
    });

    expect(cf.toConfirm).toBe(0);
    expect(scrape).not.toHaveBeenCalled();
    expect(cf.changes).toHaveLength(1);
  });

  it("folds in a false-negative the confirm scrape discovers on the same venue-day", async () => {
    const v = await addVenue("victoria-park");
    const c1 = await addCourt(v, "ext-1", "Court 1");
    const c2 = await addCourt(v, "ext-2", "Court 2");
    await addWatch(v, ["7pm"]);
    // DB shows Court 2 @ 8pm still booked (a feed false-negative).
    await addSlot(v, TODAY, "8pm", "Court 2", "booked", c2);
    // Site confirms the watched 7pm flip AND reveals 8pm is actually free.
    scrape.mockResolvedValue([
      { venue: "victoria-park", date: TODAY, time: "7pm", court: "Tennis court 1", status: "available" },
      { venue: "victoria-park", date: TODAY, time: "8pm", court: "Tennis court 2", status: "available" },
    ]);

    const cf = await confirmFeedChanges([feedFlip()], { persist: true, windowDays: 1 });

    expect(cf.suppressed).toBe(0);
    expect(cf.discovered).toBe(1);
    // both the confirmed 7pm flip and the discovered 8pm slot are notify-safe
    expect(cf.changes.map((c) => c.time).sort()).toEqual(["7pm", "8pm"]);
    void c1;
  });
});
