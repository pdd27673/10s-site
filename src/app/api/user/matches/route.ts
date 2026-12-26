import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { db } from "@/lib/db";
import { users, notificationLog, slots, venues } from "@/lib/schema";
import { eq, desc, and, inArray } from "drizzle-orm";
import { parseSlotKey, slotKeyOf } from "@/lib/slot-key";

export async function GET() {
  try {
    const session = await auth();

    if (!session?.user?.email) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const user = await db
      .select()
      .from(users)
      .where(eq(users.email, session.user.email.toLowerCase()))
      .limit(1);

    if (!user[0]) {
      return NextResponse.json({ error: "User not found" }, { status: 404 });
    }

    // Get recent notification logs for this user, ordered by most recent
    const recentLogs = await db
      .select()
      .from(notificationLog)
      .where(eq(notificationLog.userId, user[0].id))
      .orderBy(desc(notificationLog.sentAt))
      .limit(100);

    // Deduplicate by slotKey (keep most recent sentAt per slot)
    const seenKeys = new Set<string>();
    const uniqueLogs: typeof recentLogs = [];
    for (const log of recentLogs) {
      if (!seenKeys.has(log.slotKey)) {
        seenKeys.add(log.slotKey);
        uniqueLogs.push(log);
        if (uniqueLogs.length >= 20) break;
      }
    }

    if (uniqueLogs.length === 0) {
      return NextResponse.json({ matches: [] });
    }

    const alerts = uniqueLogs.flatMap((log) => {
      const slot = parseSlotKey(log.slotKey);
      return slot ? [{ log, slot }] : [];
    });

    const venueRows = await db
      .select()
      .from(venues)
      .where(inArray(venues.slug, alerts.map(({ slot }) => slot.venue)));
    const venueBySlug = new Map(venueRows.map((v) => [v.slug, v]));

    // Current status of every alerted court-hour, loaded in one query and keyed
    // the same way as the log so the two can't disagree on time format.
    const today = new Date().toISOString().split("T")[0];
    const slotRows = await db
      .select({ venue: venues.slug, date: slots.date, time: slots.time, court: slots.court, status: slots.status })
      .from(slots)
      .innerJoin(venues, eq(slots.venueId, venues.id))
      .where(
        and(
          inArray(slots.venueId, venueRows.map((v) => v.id)),
          inArray(slots.date, alerts.map(({ slot }) => slot.date).filter((date) => date >= today))
        )
      );
    const statusByKey = new Map(slotRows.map((s) => [slotKeyOf(s), s.status]));

    const matches = alerts.flatMap(({ log, slot }) => {
      const venue = venueBySlug.get(slot.venue);
      if (!venue) return [];
      const isExpired = slot.date < today;
      return [
        {
          slotKey: log.slotKey,
          sentAt: log.sentAt,
          venueSlug: slot.venue,
          venueName: venue.name,
          date: slot.date,
          time: slot.time,
          court: slot.court,
          currentStatus: isExpired ? "expired" : statusByKey.get(slotKeyOf(slot)) ?? "unknown",
          isExpired,
        },
      ];
    });

    return NextResponse.json({ matches });
  } catch (error) {
    console.error("Error fetching user matches:", error);
    return NextResponse.json(
      { error: "Failed to fetch matches" },
      { status: 500 }
    );
  }
}
