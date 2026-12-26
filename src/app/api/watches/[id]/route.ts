import { NextResponse } from "next/server";
import type { WatchResponse } from "@pdd27673/10s-contract";
import { db } from "@/lib/db";
import { watches } from "@/lib/schema";
import { eq, and, type SQL } from "drizzle-orm";
import { auth } from "@/lib/auth";
import { normalizeDayTimes } from "@/lib/time";
import { findWatches } from "@/lib/watches";

type Context = { params: Promise<{ id: string }> };

const notFound = () => NextResponse.json({ error: "Watch not found" }, { status: 404 });

/** Resolve the request to a filter for one watch owned by the caller. Every query
 * below uses it, so another user's watch behaves as if it doesn't exist. */
async function ownWatch({ params }: Context): Promise<
  { mine: SQL | undefined; denied?: undefined } | { mine?: undefined; denied: NextResponse }
> {
  const session = await auth();
  if (!session?.user?.id) {
    return { denied: NextResponse.json({ error: "Unauthorized" }, { status: 401 }) };
  }
  const watchId = parseInt((await params).id);
  if (isNaN(watchId)) {
    return { denied: NextResponse.json({ error: "Invalid watch ID" }, { status: 400 }) };
  }
  return { mine: and(eq(watches.id, watchId), eq(watches.userId, parseInt(session.user.id))) };
}

async function watchResponse(mine: SQL | undefined) {
  const [watch] = await findWatches(mine);
  if (!watch) return notFound();
  const response: WatchResponse = { watch };
  return NextResponse.json(response);
}

// GET /api/watches/[id] - Get a specific watch
export async function GET(_request: Request, context: Context) {
  const { mine, denied } = await ownWatch(context);
  if (denied) return denied;
  return watchResponse(mine);
}

// PUT /api/watches/[id] - Update a watch
export async function PUT(request: Request, context: Context) {
  const { mine, denied } = await ownWatch(context);
  if (denied) return denied;

  const { dayTimes, active } = await request.json();
  const updateData: { dayTimes?: string | null; active?: number } = {};
  if (dayTimes !== undefined) {
    // Store canonical HH:MM regardless of the client's format ("7pm" or "19:00").
    const normalized = normalizeDayTimes(dayTimes);
    updateData.dayTimes = normalized ? JSON.stringify(normalized) : null;
  }
  if (active !== undefined) {
    updateData.active = active ? 1 : 0;
  }

  await db.update(watches).set(updateData).where(mine);
  return watchResponse(mine);
}

// DELETE /api/watches/[id] - Delete a watch
export async function DELETE(_request: Request, context: Context) {
  const { mine, denied } = await ownWatch(context);
  if (denied) return denied;

  const deleted = await db.delete(watches).where(mine).returning({ id: watches.id });
  return deleted.length > 0 ? NextResponse.json({ success: true }) : notFound();
}

// PATCH /api/watches/[id] - Toggle active status
export async function PATCH(request: Request, context: Context) {
  const { mine, denied } = await ownWatch(context);
  if (denied) return denied;

  const { active } = await request.json();
  if (typeof active !== "boolean") {
    return NextResponse.json({ error: "active must be a boolean" }, { status: 400 });
  }

  await db.update(watches).set({ active: active ? 1 : 0 }).where(mine);
  return watchResponse(mine);
}
