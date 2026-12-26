import { describe, it, expect } from "vitest";
import { canonicalCourtLabel } from "./reconcile";

describe("canonicalCourtLabel", () => {
  const index = new Map([
    [1, { courtId: 11, name: "Court 1" }],
    [3, { courtId: 13, name: "Court 3" }],
  ]);

  it("maps a scraped 'Tennis court N' to the feed-canonical row (label + courtId)", () => {
    expect(canonicalCourtLabel("Tennis court 3", index)).toEqual({ court: "Court 3", courtId: 13 });
    // trailing coaching marker the scraper appends is tolerated
    expect(canonicalCourtLabel("Tennis court 1 -", index)).toEqual({ court: "Court 1", courtId: 11 });
  });

  it("synthesises 'Court N' when the court number isn't in the index (pre-cutover)", () => {
    expect(canonicalCourtLabel("Tennis court 2", index)).toEqual({ court: "Court 2", courtId: null });
    expect(canonicalCourtLabel("Tennis court 4", undefined)).toEqual({ court: "Court 4", courtId: null });
  });

  it("returns null for an unmappable label with no court number", () => {
    expect(canonicalCourtLabel("Unknown", index)).toBeNull();
  });
});
