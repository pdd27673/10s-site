import { NextResponse } from "next/server";
import type { WatchResponse, WatchesResponse } from "@pdd27673/10s-contract";
import { db } from "@/lib/db";
import { watches, venues } from "@/lib/schema";
import { eq } from "drizzle-orm";
import { auth } from "@/lib/auth";
import { normalizeDayTimes } from "@/lib/time";
import { findWatches } from "@/lib/watches";

// GET /api/watches - List user's watches
export async function GET() {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const response: WatchesResponse = {
    watches: await findWatches(eq(watches.userId, parseInt(session.user.id))),
  };
  return NextResponse.json(response);
}

// POST /api/watches - Create a new watch
export async function POST(request: Request) {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const userId = parseInt(session.user.id);
  const body = await request.json();
  const { venueSlug } = body;
  // Store canonical HH:MM regardless of whether the client sent "7pm" or "19:00".
  const dayTimes = normalizeDayTimes(body.dayTimes);

  // Get venue ID if provided
  let venueId = null;
  if (venueSlug) {
    const venue = await db.query.venues.findFirst({
      where: eq(venues.slug, venueSlug),
    });
    if (venue) venueId = venue.id;
  }

  const [created] = await db
    .insert(watches)
    .values({
      userId,
      venueId,
      dayTimes: dayTimes ? JSON.stringify(dayTimes) : null,
      active: 1,
    })
    .returning({ id: watches.id });

  const [watch] = await findWatches(eq(watches.id, created.id));
  const response: WatchResponse = { watch };
  return NextResponse.json(response);
}
