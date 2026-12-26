import { describe, it, expect, vi, beforeAll, beforeEach } from "vitest";
import type { NextAuthConfig } from "next-auth";
import { initTestDb, truncateAll, testDb, dbProxy } from "../test/pglite";

const captured = vi.hoisted(() => ({ config: null as unknown }));
vi.mock("./db", () => ({ db: dbProxy }));
// Capture our config; NextAuth itself is not under test.
vi.mock("next-auth", () => ({
  default: (config: unknown) => {
    captured.config = config;
    return { handlers: {}, signIn: vi.fn(), signOut: vi.fn(), auth: vi.fn() };
  },
}));

import "./auth";
import { users, verificationTokens } from "./schema";

const config = captured.config as NextAuthConfig;
const adapter = config.adapter!;
const signIn = (email?: string) =>
  (config.callbacks!.signIn as (a: unknown) => Promise<boolean>)({ user: { email } });

beforeAll(initTestDb);
beforeEach(async () => {
  await truncateAll();
  await testDb().insert(users).values([
    { email: "allowed@test.com", isAllowed: 1 },
    { email: "pending@test.com", isAllowed: 0 },
  ]);
});

describe("sign-in", () => {
  it("admits only allowlisted users, whatever the email's case", async () => {
    expect(await signIn("Allowed@Test.com")).toBe(true);
    expect(await signIn("pending@test.com")).toBe(false);
    expect(await signIn("stranger@test.com")).toBe(false);
    expect(await signIn(undefined)).toBe(false);
  });

  it("never creates accounts", async () => {
    await expect(adapter.createUser!({ email: "x@test.com" } as never)).rejects.toThrow();
  });

  it("puts our numeric user id on the session", async () => {
    const jwt = config.callbacks!.jwt as (a: unknown) => Promise<unknown>;
    const session = config.callbacks!.session as (a: unknown) => Promise<unknown>;
    const token = await jwt({ token: {}, user: { email: "Pending@test.com" } });
    expect(token).toEqual({ userId: 2 });
    expect(await session({ session: { user: {} }, token })).toEqual({ user: { id: "2" } });
  });

  it("magic-link tokens work once, and only for the right email", async () => {
    const expires = new Date("2030-01-01T00:00:00.000Z");
    const token = { identifier: "allowed@test.com", token: "abc", expires };
    await adapter.createVerificationToken!(token);

    expect(await adapter.useVerificationToken!({ identifier: "pending@test.com", token: "abc" })).toBeNull();
    expect(await adapter.useVerificationToken!({ identifier: "allowed@test.com", token: "abc" })).toEqual(token);
    expect(await adapter.useVerificationToken!({ identifier: "allowed@test.com", token: "abc" })).toBeNull();
    expect(await testDb().select().from(verificationTokens)).toEqual([]);
  });

  it("records email verification on the existing user", async () => {
    const at = new Date("2026-01-01T00:00:00.000Z");
    expect(await adapter.updateUser!({ id: "1", emailVerified: at })).toMatchObject({ id: "1", emailVerified: at });
    expect(await adapter.getUserByEmail!("ALLOWED@test.com")).toMatchObject({ id: "1", emailVerified: at });
  });
});
