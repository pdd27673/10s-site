/**
 * Shared slot-write helper: the transition-detection half that every writer
 * (feed head-poll, ClubSpark poll, Courtside confirm/sweep) had copy-pasted.
 *
 * Each writer still owns its own UPSERT — they persist different column subsets
 * (the feed writes starts_at/remaining_uses/max_uses; the scrapers write only
 * status/price/court_id/start_minute and must not clobber feed metadata). What
 * was identical across all three is the "read the prior stored status, decide if
 * this is a booked/closed→available flip, and build the SlotChange to notify on"
 * step. That lives here so the transition rule has one definition.
 */
import { db } from "../db";
import { slots } from "../schema";
import { and, eq } from "drizzle-orm";
import { isNewlyAvailable } from "./openactive/parse";
import type { SlotChange } from "../differ";

interface IncomingSlot {
  date: string;
  time: string;
  court: string;
  status: string;
  price?: string;
}

/** The `SlotChange` to notify on when `s` is a newly-available flip from
 * `oldStatus`, else null. Pure — for writers that already hold the stored rows. */
export function slotTransition(
  oldStatus: string | null,
  s: IncomingSlot,
  meta: { venue: string; venueName: string }
): SlotChange | null {
  if (!isNewlyAvailable(oldStatus, s.status)) return null;
  return {
    venue: meta.venue,
    venueName: meta.venueName,
    date: s.date,
    time: s.time,
    court: s.court,
    oldStatus,
    newStatus: s.status,
    price: s.price,
  };
}

/**
 * `slotTransition` against the status currently stored for `(venueId, date, time,
 * court)`. Never writes — the caller upserts.
 */
export async function detectSlotTransition(
  venueId: number,
  s: IncomingSlot,
  meta: { venue: string; venueName: string }
): Promise<{ oldStatus: string | null; change: SlotChange | null }> {
  const existing = await db.query.slots.findFirst({
    where: and(
      eq(slots.venueId, venueId),
      eq(slots.date, s.date),
      eq(slots.time, s.time),
      eq(slots.court, s.court)
    ),
  });
  const oldStatus = existing?.status ?? null;
  return { oldStatus, change: slotTransition(oldStatus, s, meta) };
}
