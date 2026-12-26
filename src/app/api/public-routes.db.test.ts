import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from "vitest";
import { initTestDb, truncateAll, testDb, dbProxy } from "@/test/pglite";

const { auth, runFeedIngest, sendTelegramMessage } = vi.hoisted(() => ({
  auth: vi.fn(),
  runFeedIngest: vi.fn(),
  sendTelegramMessage: vi.fn(),
}));
vi.mock("@/lib/db", () => ({ db: dbProxy }));
vi.mock("@/lib/auth", () => ({ auth }));
vi.mock("@/lib/ingest/run", () => ({ runFeedIngest }));
vi.mock("@/lib/notifiers/telegram", () => ({ sendTelegramMessage }));

import { GET as venuesGet } from "./venues/route";
import { GET as meGet } from "./user/me/route";
import { GET as healthGet } from "./health/route";
import { users, venues } from "@/lib/schema";
import { VENUES } from "@/lib/constants";

const post = (headers: Record<string, string> = {}, body: unknown = {}) =>
  new Request("http://x", { method: "POST", headers, body: JSON.stringify(body) });

beforeAll(initTestDb);
beforeEach(async () => {
  await truncateAll();
  vi.resetModules();
  runFeedIngest.mockReset().mockResolvedValue(undefined);
  sendTelegramMessage.mockReset();
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("GET /api/venues", () => {
  it("falls back to the static list on an empty database", async () => {
    expect((await (await venuesGet()).json()).venues).toEqual(VENUES);
  });

  it("merges stored metadata with the static ClubSpark ids", async () => {
    await testDb().insert(venues).values({
      slug: "west-ham-park", name: "West Ham Park", amenities: { Floodlit: true, Toilets: false }, active: 0,
    });
    expect((await (await venuesGet()).json()).venues).toEqual([
      expect.objectContaining({ slug: "west-ham-park", type: "clubspark", clubsparkId: "WestHamPark", amenities: ["Floodlit"], active: false }),
    ]);
  });
});

describe("GET /api/user/me", () => {
  it("returns the signed-in user, or 401/404", async () => {
    await testDb().insert(users).values({ email: "me@test.com", isAdmin: 1 });
    auth.mockResolvedValue({ user: { email: "Me@test.com" } });
    expect((await (await meGet()).json()).user).toMatchObject({ email: "me@test.com", isAdmin: 1, isAllowed: 0 });
    auth.mockResolvedValue({ user: { email: "gone@test.com" } });
    expect((await meGet()).status).toBe(404);
    auth.mockResolvedValue(null);
    expect((await meGet()).status).toBe(401);
  });
});

describe("GET /api/health", () => {
  it("reports a working database", async () => {
    vi.spyOn(console, "log").mockImplementation(() => {});
    vi.spyOn(console, "warn").mockImplementation(() => {});
    expect(await (await healthGet()).json()).toMatchObject({ status: "healthy", database: "connected" });
  });
});

describe("POST /api/cron/scrape", () => {
  const load = async (secret: string) => {
    vi.stubEnv("CRON_SECRET", secret);
    return (await import("./cron/scrape/route")).POST;
  };

  it("runs only with the right secret", async () => {
    const POST = await load("s3cret");
    expect((await POST(post())).status).toBe(401);
    expect((await POST(post({ authorization: "Bearer wrong" }))).status).toBe(401);
    expect(runFeedIngest).not.toHaveBeenCalled();
    expect((await POST(post({ authorization: "Bearer s3cret" }))).status).toBe(200);
    expect(runFeedIngest).toHaveBeenCalledOnce();
  });

  it("refuses to run when no secret is configured", async () => {
    const POST = await load("");
    expect((await POST(post({ authorization: "Bearer " }))).status).toBe(500);
    expect(runFeedIngest).not.toHaveBeenCalled();
  });

  it("does not overlap runs", async () => {
    const POST = await load("s3cret");
    runFeedIngest.mockReturnValue(new Promise(() => {}));
    const auth = { authorization: "Bearer s3cret" };
    expect((await POST(post(auth))).status).toBe(200);
    expect((await POST(post(auth))).status).toBe(409);
  });
});

describe("POST /api/telegram/webhook", () => {
  const SECRET = { "x-telegram-bot-api-secret-token": "hook" };
  const update = { message: { chat: { id: 42, first_name: "Sam" } } };
  beforeEach(() => {
    vi.stubEnv("TELEGRAM_BOT_TOKEN", "t");
    vi.stubEnv("TELEGRAM_WEBHOOK_SECRET", "hook");
    vi.stubEnv("AUTH_URL", "https://app.test");
  });

  it("replies with the chat id and a working settings link", async () => {
    const { POST } = await import("./telegram/webhook/route");
    expect((await POST(post(SECRET, update))).status).toBe(200);
    const [chat, text] = sendTelegramMessage.mock.calls[0];
    expect(chat).toBe("42");
    expect(text).toContain("<b>42</b>");
    expect(text).toContain("https://app.test/dashboard?tab=settings");
  });

  it("ignores callers without Telegram's secret", async () => {
    const { POST } = await import("./telegram/webhook/route");
    expect((await POST(post({}, update))).status).toBe(401);
    expect(sendTelegramMessage).not.toHaveBeenCalled();
  });
});
