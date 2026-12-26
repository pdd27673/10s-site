import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/admin";
import { db } from "@/lib/db";
import { watches, venues } from "@/lib/schema";
import { eq } from "drizzle-orm";
import { watchDayTimes } from "@/lib/watches";

export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { denied } = await requireAdmin();
    if (denied) return denied;

    const { id } = await params;
    const userId = parseInt(id, 10);

    if (isNaN(userId)) {
      return NextResponse.json({ error: "Invalid user ID" }, { status: 400 });
    }

    // Get user watches
    const userWatches = await db
      .select({
        id: watches.id,
        venueId: watches.venueId,
        dayTimes: watches.dayTimes,
        weekdayTimes: watches.weekdayTimes,
        weekendTimes: watches.weekendTimes,
        active: watches.active,
        venueSlug: venues.slug,
        venueName: venues.name,
      })
      .from(watches)
      .leftJoin(venues, eq(watches.venueId, venues.id))
      .where(eq(watches.userId, userId));

    const formattedWatches = userWatches.map((w) => ({
      id: w.id,
      venueSlug: w.venueSlug,
      venueName: w.venueName,
      dayTimes: watchDayTimes(w),
      active: Boolean(w.active),
    }));

    return NextResponse.json({ watches: formattedWatches });
  } catch (error) {
    console.error("Error fetching user watches:", error);
    return NextResponse.json({ error: "Failed to fetch watches" }, { status: 500 });
  }
}
