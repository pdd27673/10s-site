import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { NextRequest } from "next/server";

// `auth(handler)` normally attaches the session to the request; tests set it directly.
vi.mock("@/lib/auth", () => ({ auth: (handler: unknown) => handler }));

import proxy from "./proxy";

function visit(path: string, { loggedIn = false, userAgent = "Mozilla/5.0" } = {}): Response {
  const req = new NextRequest(`https://app.test${path}`, { headers: { "user-agent": userAgent } });
  return (proxy as unknown as (r: unknown) => Response)(Object.assign(req, { auth: loggedIn ? { user: {} } : null }));
}
const redirectedTo = (res: Response) => res.headers.get("location");
const passed = (res: Response) => res.headers.get("x-middleware-next") === "1";

beforeEach(() => void vi.spyOn(console, "log").mockImplementation(() => {}));
afterEach(() => vi.restoreAllMocks());

describe("proxy", () => {
  it("sends signed-out visitors from the dashboard to login", () => {
    expect(redirectedTo(visit("/dashboard?tab=admin"))).toBe("https://app.test/login");
  });

  it("lets signed-in users and guests reach the dashboard", () => {
    expect(passed(visit("/dashboard", { loggedIn: true }))).toBe(true);
    expect(passed(visit("/dashboard?guest=true"))).toBe(true);
  });

  it("sends signed-in users from login to the dashboard", () => {
    expect(redirectedTo(visit("/login", { loggedIn: true }))).toBe("https://app.test/dashboard");
    expect(passed(visit("/login"))).toBe(true);
  });

  it.each(["/wp-admin", "/.env", "/x/INFO.PHP", "/.git/config"])("404s the probe %s", (path) => {
    expect(visit(path).status).toBe(404);
  });

  it("403s known scanners", () => {
    expect(visit("/", { userAgent: "sqlmap/1.7" }).status).toBe(403);
  });

  it.each(["/", "/api/venues", "/.well-known/acme-challenge/token"])("lets %s through", (path) => {
    expect(passed(visit(path))).toBe(true);
  });
});
