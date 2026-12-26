import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from "vitest";
import { initTestDb, truncateAll, testDb, dbProxy } from "../../test/pglite";

/**
 * Drives the real pipeline (throttles, ClubSpark poll, confirm, sweep, matching,
 * cleanup) against real SQL. Only the edges of the system are faked: the
 * OpenActive feed walk, the two booking-site scrapers, Telegram and Resend.
 */
const edge = vi.hoisted(() => ({
  ingestFacilities: vi.fn(),
  pollSlots: vi.fn(),
  scrapeCourtside: vi.fn(),
  scrapeClubSpark: vi.fn(),
  telegram: vi.fn(),
  email: vi.fn(),
  notifyError: null as Error | null,
}));
vi.mock("../db", () => ({ db: dbProxy }));
vi.mock("./openactive/ingest", () => ({ ingestFacilities: edge.ingestFacilities, pollSlots: edge.pollSlots }));
vi.mock("../scrapers/courtside", () => ({ scrapeCourtside: edge.scrapeCourtside }));
vi.mock("../scrapers/clubspark", () => ({ scrapeClubSpark: edge.scrapeClubSpark }));
vi.mock("../notifiers/telegram", async (orig) => ({
  ...(await orig<typeof import("../notifiers/telegram")>()),
  sendTelegramMessage: edge.telegram,
}));
vi.mock("resend", () => ({
  Resend: class {
    emails = { send: edge.email };
  },
}));
vi.mock("../notifiers", async (orig) => {
  const real = await orig<typeof import("../notifiers")>();
  return {
    ...real,
    notifyUsers: async (...a: Parameters<typeof real.notifyUsers>) => {
      if (edge.notifyError) throw edge.notifyError;
      return real.notifyUsers(...a);
    },
  };
});

import { users, venues, watches, slots, feedState, notificationChannels, notificationLog } from "../schema";
import { DAY_NAMES, nextDates } from "../time";
import type { SlotChange } from "../differ";
import { and, eq } from "drizzle-orm";

const [TODAY, TOMORROW] = nextDates(2);
const HOUR = 3600_000;
const daysAgo = (n: number) => new Date(Date.now() - n * 24 * HOUR).toISOString();

const FEED_SUMMARY = {
  pages: 1, updated: 0, deleted: 0, resolved: 0, unresolved: 0, slotsUpserted: 0, transitions: 0,
  startedFromHead: true, byVenue: {}, cursor: "head", healed: false, healedResolved: 0,
  unresolvedBy: { foreign: 0, unmappedCourt: 0, excludedNonTennis: 0, noTime: 0, badData: 0 },
};
const feedReturns = (...changes: SlotChange[]) => edge.pollSlots.mockResolvedValue({ ...FEED_SUMMARY, changes });

const flip = (over: Partial<SlotChange> = {}): SlotChange => ({
  venue: "victoria-park", venueName: "Victoria Park", date: TOMORROW, time: "7pm", court: "Court 1",
  oldStatus: "booked", newStatus: "available", ...over,
});

/** run.ts reads its tuning env at load, so each env needs a fresh module. */
async function ingest(env: Record<string, string> = {}, opts?: { force?: boolean }) {
  vi.resetModules();
  for (const [k, v] of Object.entries(env)) vi.stubEnv(k, v);
  await (await import("./run")).runFeedIngest(opts);
}

async function addVenue(slug: string, name: string) {
  const [v] = await testDb().insert(venues).values({ slug, name }).returning({ id: venues.id });
  return v.id;
}

/** A user watching every venue at 7pm daily, alerted on Telegram. */
async function addWatcher() {
  const [u] = await testDb().insert(users).values({ email: "w@test.com" }).returning({ id: users.id });
  const dayTimes = JSON.stringify(Object.fromEntries(DAY_NAMES.map((d) => [d, ["19:00"]])));
  await testDb().insert(watches).values({ userId: u.id, dayTimes });
  const [c] = await testDb()
    .insert(notificationChannels)
    .values({ userId: u.id, type: "telegram", destination: "chat-1" })
    .returning({ id: notificationChannels.id });
  return { userId: u.id, channelId: c.id };
}

const CLOCKS = ["clubspark", "sweep", "cleanup", "facility-heal"];
/** Pretend every clock last ran `ms` ago. */
async function clocksRan(ms: number, only: string[] = CLOCKS) {
  const lastPolledAt = new Date(Date.now() - ms).toISOString();
  for (const feed of only) await testDb().insert(feedState).values({ source: "clock", feed, lastPolledAt });
}
async function facilitiesRan(ms: number) {
  const lastPolledAt = new Date(Date.now() - ms).toISOString();
  await testDb().insert(feedState).values({ source: "openactive", feed: "facility-uses", lastPolledAt });
}
const stamp = async (feed: string) =>
  (await testDb().select().from(feedState).where(and(eq(feedState.source, "clock"), eq(feedState.feed, feed))))[0];

const messages = () => edge.telegram.mock.calls.map((c) => c[1] as string);

beforeAll(initTestDb);
beforeEach(async () => {
  await truncateAll();
  for (const m of [edge.ingestFacilities, edge.pollSlots, edge.scrapeCourtside, edge.scrapeClubSpark, edge.telegram, edge.email]) m.mockReset();
  edge.notifyError = null;
  edge.ingestFacilities.mockResolvedValue({});
  edge.scrapeCourtside.mockResolvedValue([]);
  edge.scrapeClubSpark.mockResolvedValue([]);
  edge.email.mockResolvedValue({ error: null });
  feedReturns();
  vi.stubEnv("SCRAPE_DAYS", "2");
  vi.stubEnv("RESEND_API_KEY", "key");
  vi.stubEnv("EMAIL_FROM", "from@test.com");
  vi.stubEnv("ADMIN_EMAIL", "admin@test.com");
  for (const m of ["log", "warn", "error"] as const) vi.spyOn(console, m).mockImplementation(() => {});
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("alert delivery", () => {
  it("sends feed and ClubSpark alerts, bundled, before the sweep starts", async () => {
    await addWatcher();
    const v = await addVenue("west-ham-park", "West Ham Park");
    await testDb().insert(slots).values({ venueId: v, date: TOMORROW, time: "7pm", court: "Court 9", status: "booked" });
    edge.scrapeClubSpark.mockImplementation(async (venue: { slug: string }) =>
      venue.slug === "west-ham-park"
        ? [{ venue: venue.slug, date: TOMORROW, time: "7pm", court: "Court 9", status: "available" }]
        : []
    );
    feedReturns(flip());
    const sentWhenSweepScraped: number[] = [];
    edge.scrapeCourtside.mockImplementation(async () => {
      sentWhenSweepScraped.push(edge.telegram.mock.calls.length);
      return [];
    });

    await ingest({ CONFIRM_ON_NOTIFY: "off" });

    expect(sentWhenSweepScraped.length).toBeGreaterThan(0);
    expect(new Set(sentWhenSweepScraped)).toEqual(new Set([1]));
    expect(messages()).toHaveLength(1);
    expect(messages()[0]).toContain("Victoria Park");
    expect(messages()[0]).toContain("West Ham Park");
  });

  it("also alerts on a court only the sweep finds", async () => {
    await addWatcher();
    const v = await addVenue("victoria-park", "Victoria Park");
    await testDb().insert(slots).values({ venueId: v, date: TOMORROW, time: "7pm", court: "Court 1", status: "booked" });
    edge.scrapeCourtside.mockImplementation(async (slug: string, date: string) =>
      slug === "victoria-park" && date === TOMORROW
        ? [{ venue: slug, date, time: "7pm", court: "Tennis court 1", status: "available" }]
        : []
    );

    await ingest();

    expect(messages()).toHaveLength(1);
    expect(messages()[0]).toContain("7pm - Court 1");
  });

  it("alerts once when the feed and the sweep report the same court", async () => {
    await addWatcher();
    const v = await addVenue("victoria-park", "Victoria Park");
    await testDb().insert(slots).values({ venueId: v, date: TOMORROW, time: "7pm", court: "Court 1", status: "booked" });
    feedReturns(flip());
    edge.scrapeCourtside.mockImplementation(async (slug: string, date: string) =>
      slug === "victoria-park" && date === TOMORROW
        ? [{ venue: slug, date, time: "7pm", court: "Tennis court 1", status: "available" }]
        : []
    );

    await ingest({ CONFIRM_ON_NOTIFY: "off" });

    expect(messages()).toHaveLength(1);
  });

  it("still sweeps and cleans up when notifying fails", async () => {
    feedReturns(flip());
    edge.notifyError = new Error("db hiccup");

    await ingest({ CONFIRM_ON_NOTIFY: "off" });

    expect(await stamp("sweep")).toBeDefined();
    expect(await stamp("cleanup")).toBeDefined();
  });
});

describe("sweep failure email", () => {
  it("emails the admin when the booking site blocks the sweep", async () => {
    edge.scrapeCourtside.mockRejectedValue(new Error("Bot challenge <html>"));

    await ingest();

    expect(edge.email).toHaveBeenCalledOnce();
    const mail = edge.email.mock.calls[0][0];
    expect(mail.to).toBe("admin@test.com");
    expect(mail.subject).toContain("100%");
    expect(mail.html).toContain("0/8"); // 4 Courtside venues × 2 days
    expect(mail.html).toContain("victoria-park: 2× Bot challenge &lt;html&gt;");
  });

  it("stays quiet after a healthy sweep", async () => {
    await ingest();
    expect(edge.scrapeCourtside).toHaveBeenCalled();
    expect(edge.email).not.toHaveBeenCalled();
  });
});

describe("clock cadence", () => {
  it.each([
    ["sweep", 2 * HOUR, () => edge.scrapeCourtside],
    ["clubspark", 5 * 60_000, () => edge.scrapeClubSpark],
  ])("runs %s only once its interval has passed", async (clock, interval, scraper) => {
    await clocksRan(interval - 60_000);
    await ingest();
    expect(scraper()).not.toHaveBeenCalled();

    await testDb().delete(feedState);
    await clocksRan(interval + 60_000, [clock]);
    await ingest();
    expect(scraper()).toHaveBeenCalled();
    expect(Date.now() - Date.parse((await stamp(clock)).lastPolledAt!)).toBeLessThan(60_000);
  });

  it("refreshes facilities every 6 hours", async () => {
    await facilitiesRan(5.9 * HOUR);
    await ingest();
    expect(edge.ingestFacilities).not.toHaveBeenCalled();

    await testDb().delete(feedState);
    await facilitiesRan(6.1 * HOUR);
    await ingest();
    expect(edge.ingestFacilities).toHaveBeenCalledOnce();
  });

  it("polls the feed on every tick", async () => {
    await clocksRan(0);
    await ingest();
    expect(edge.pollSlots).toHaveBeenCalledWith(expect.objectContaining({ persist: true }));
  });

  it("force bypasses the availability throttles but not cleanup", async () => {
    await clocksRan(60_000);
    await facilitiesRan(60_000);
    const before = (await stamp("cleanup")).lastPolledAt;

    await ingest({}, { force: true });

    expect(edge.ingestFacilities).toHaveBeenCalledOnce();
    expect(edge.scrapeClubSpark).toHaveBeenCalled();
    expect(edge.scrapeCourtside).toHaveBeenCalled();
    expect((await stamp("cleanup")).lastPolledAt).toBe(before);
  });
});

describe("cleanup", () => {
  async function seedHistory() {
    const { userId, channelId } = await addWatcher();
    const venueId = await addVenue("victoria-park", "Victoria Park");
    const row = { venueId, time: "7pm", court: "Court 1", status: "booked" };
    const dates = [daysAgo(8).slice(0, 10), daysAgo(6).slice(0, 10), TODAY, TOMORROW];
    await testDb().insert(slots).values(dates.map((date) => ({ ...row, date })));
    await testDb().insert(notificationLog).values([
      { userId, channelId, slotKey: "old", sentAt: daysAgo(9) },
      { userId, channelId, slotKey: "recent", sentAt: daysAgo(1) },
    ]);
    return dates;
  }
  const slotDates = async () => (await testDb().select().from(slots)).map((s) => s.date).sort();
  const logKeys = async () => (await testDb().select().from(notificationLog)).map((l) => l.slotKey);

  it("deletes only slots and log rows older than a week", async () => {
    const [, ...kept] = await seedHistory();
    await ingest();
    expect(await slotDates()).toEqual(kept);
    expect(await logKeys()).toEqual(["recent"]);
  });

  it("honours CLEANUP_DAYS", async () => {
    await seedHistory();
    await ingest({ CLEANUP_DAYS: "3" });
    expect(await slotDates()).toEqual([TODAY, TOMORROW]);
  });

  it("does nothing until its interval has passed", async () => {
    const dates = await seedHistory();
    await clocksRan(5.9 * HOUR);
    await ingest();
    expect(await slotDates()).toEqual(dates);
  });
});

describe("confirm-on-notify", () => {
  const siteSays = (status: string) =>
    edge.scrapeCourtside.mockImplementation(async (venue: string, date: string) => [
      { venue, date, time: "7pm", court: "Tennis court 1", status },
    ]);
  beforeEach(async () => {
    await addWatcher();
    await clocksRan(0); // keep the sweep out of it
    feedReturns(flip());
  });

  it("drops an alert the live site contradicts", async () => {
    siteSays("booked");
    await ingest();
    expect(edge.scrapeCourtside).toHaveBeenCalledOnce();
    expect(messages()).toEqual([]);
  });

  it("sends an alert the live site confirms", async () => {
    siteSays("available");
    await ingest();
    expect(messages()).toHaveLength(1);
  });

  it("sends the alert unconfirmed when the site can't be reached", async () => {
    edge.scrapeCourtside.mockRejectedValue(new Error("blocked"));
    await ingest();
    expect(messages()).toHaveLength(1);
  });

  it.each(["off", "false", "0", "OFF"])("CONFIRM_ON_NOTIFY=%s skips the check", async (value) => {
    siteSays("booked");
    await ingest({ CONFIRM_ON_NOTIFY: value });
    expect(edge.scrapeCourtside).not.toHaveBeenCalled();
    expect(messages()).toHaveLength(1);
  });
});

describe("failure isolation", () => {
  it("runs the later clocks when the feed is down", async () => {
    edge.pollSlots.mockRejectedValue(new Error("feed 503"));
    await ingest();
    expect(await stamp("clubspark")).toBeDefined();
    expect(await stamp("sweep")).toBeDefined();
  });

  it("polls the feed when the facility refresh fails", async () => {
    edge.ingestFacilities.mockRejectedValue(new Error("facility 500"));
    await ingest();
    expect(edge.pollSlots).toHaveBeenCalledOnce();
  });
});

describe("self-heal hook", () => {
  /** Run a tick whose feed poll hits an unmapped court; returns the hook's answer. */
  async function heal() {
    let healed: boolean | undefined;
    edge.pollSlots.mockImplementation(async (o: { healUnmapped: () => Promise<boolean> }) => {
      healed = await o.healUnmapped();
      return { ...FEED_SUMMARY, changes: [] };
    });
    await ingest();
    return healed;
  }

  it("re-ingests facilities once, then waits an hour", async () => {
    await facilitiesRan(60_000);
    expect(await heal()).toBe(true);
    expect(await heal()).toBe(false);
    expect(edge.ingestFacilities).toHaveBeenCalledOnce();
  });

  it("does not walk the feed twice in a tick that already refreshed it", async () => {
    expect(await heal()).toBe(false);
    expect(edge.ingestFacilities).toHaveBeenCalledOnce();
  });

  it("a failed heal reports false and may retry next tick", async () => {
    await facilitiesRan(60_000);
    edge.ingestFacilities.mockRejectedValue(new Error("down"));
    expect(await heal()).toBe(false);
    expect(await stamp("facility-heal")).toBeUndefined();
  });
});
