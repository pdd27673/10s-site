import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from "vitest";
import { dbProxy, initTestDb, truncateAll, testDb } from "../src/test/pglite";
import { users } from "../src/lib/schema";

// Point the script's `db` singleton at the in-process PGlite instance.
vi.mock("../src/lib/db", () => ({ db: dbProxy }));

const originalArgv = process.argv;

beforeAll(async () => {
  await initTestDb();
});
beforeEach(truncateAll);
afterEach(() => {
  process.argv = originalArgv;
  vi.restoreAllMocks();
});

async function remainingEmails(): Promise<string[]> {
  const rows = await testDb().select({ email: users.email }).from(users);
  return rows.map((r) => r.email).sort();
}

describe("maintain delete-user", () => {
  it("deletes by email when the email starts with another user's ID", async () => {
    await testDb().insert(users).values([
      { id: 1, email: "alice@example.com" },
      { id: 2, email: "bob@example.com" },
      { id: 3, email: "2fast@example.com" },
    ]);
    vi.spyOn(console, "log").mockImplementation(() => {});
    process.argv = ["node", "maintain.ts", "delete-user", "2fast@example.com"];

    // The script runs its command on import, without exposing a promise to await.
    await import("./maintain");
    await vi.waitFor(async () => expect(await remainingEmails()).toHaveLength(2), {
      timeout: 20_000,
    });

    expect(await remainingEmails()).toEqual(["alice@example.com", "bob@example.com"]);
  });
});
