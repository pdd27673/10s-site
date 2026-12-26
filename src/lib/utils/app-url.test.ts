import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { appUrl } from "./app-url";

beforeEach(() => {
  for (const k of ["AUTH_URL", "NEXTAUTH_URL", "NEXT_PUBLIC_APP_URL"]) vi.stubEnv(k, "");
});
afterEach(() => vi.unstubAllEnvs());

describe("appUrl", () => {
  it("uses AUTH_URL, the variable the docs tell you to set", () => {
    vi.stubEnv("AUTH_URL", "https://app.test");
    vi.stubEnv("NEXTAUTH_URL", "https://old.test");
    expect(appUrl("/login")).toBe("https://app.test/login");
  });

  it("falls back to the legacy and public variables", () => {
    vi.stubEnv("NEXT_PUBLIC_APP_URL", "https://public.test");
    expect(appUrl("/login")).toBe("https://public.test/login");
    vi.stubEnv("NEXTAUTH_URL", "https://old.test");
    expect(appUrl("/login")).toBe("https://old.test/login");
  });

  it("ignores a trailing slash or an auth path on the configured value", () => {
    vi.stubEnv("AUTH_URL", "https://app.test/");
    expect(appUrl("/login")).toBe("https://app.test/login");
    vi.stubEnv("AUTH_URL", "https://app.test/api/auth");
    expect(appUrl("/login")).toBe("https://app.test/login");
  });

  it("never yields 'undefined' when nothing is configured", () => {
    expect(appUrl()).toBe("https://timefor10s.com");
  });
});
