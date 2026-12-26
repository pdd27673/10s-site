import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from "vitest";
import { initTestDb, truncateAll, testDb, dbProxy } from "@/test/pglite";

const { auth, sendEmail } = vi.hoisted(() => ({ auth: vi.fn(), sendEmail: vi.fn() }));
vi.mock("@/lib/db", () => ({ db: dbProxy }));
vi.mock("@/lib/auth", () => ({ auth }));
vi.mock("@/lib/notifiers/email", () => ({ sendEmail }));

import { POST } from "./register/route";
import { PUT } from "./admin/requests/[id]/route";
import { users, registrationRequests } from "@/lib/schema";
import { eq } from "drizzle-orm";

beforeAll(initTestDb);
beforeEach(async () => {
  await truncateAll();
  sendEmail.mockReset();
  // Only the documented variable is set.
  vi.stubEnv("AUTH_URL", "https://app.test");
  vi.stubEnv("NEXTAUTH_URL", undefined);
  await testDb().insert(users).values({ email: "admin@test.com", isAdmin: 1, isAllowed: 1 });
  auth.mockResolvedValue({ user: { id: "1", email: "admin@test.com" } });
});
afterEach(() => vi.unstubAllEnvs());

const register = () =>
  POST(
    new Request("http://x/api/register", {
      method: "POST",
      body: JSON.stringify({ email: "New@test.com", name: "New", reason: "I like tennis a lot" }),
    })
  );
const review = (action: string) =>
  PUT(new Request("http://x", { method: "PUT", body: JSON.stringify({ action }) }), {
    params: Promise.resolve({ id: "1" }),
  });

describe("registration emails", () => {
  it("links the admin to the dashboard's requests tab", async () => {
    expect((await register()).status).toBe(200);

    const [to, , html] = sendEmail.mock.calls[0];
    expect(to).toBe("admin@test.com");
    expect(html).toContain('href="https://app.test/dashboard?tab=admin&amp;adminTab=requests"');
  });

  it("approval creates an allowed user and emails a working login link", async () => {
    await register();
    sendEmail.mockReset();

    expect((await review("approve")).status).toBe(200);

    const [user] = await testDb().select().from(users).where(eq(users.email, "new@test.com"));
    expect(user.isAllowed).toBe(1);
    const [req] = await testDb().select().from(registrationRequests);
    expect(req).toMatchObject({ status: "approved", reviewedBy: 1 });
    const [to, , html] = sendEmail.mock.calls[0];
    expect(to).toBe("new@test.com");
    expect(html).toContain('href="https://app.test/login"');
  });

  it("rejection creates no user", async () => {
    await register();
    await review("reject");

    expect(await testDb().select().from(users).where(eq(users.email, "new@test.com"))).toEqual([]);
    expect((await testDb().select().from(registrationRequests))[0].status).toBe("rejected");
  });
});
