import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/admin";
import { db } from "@/lib/db";
import { slots, notificationLog } from "@/lib/schema";
import { lt, sql } from "drizzle-orm";

export async function POST(request: Request) {
  try {
    const { denied } = await requireAdmin();
    if (denied) return denied;

    const body = await request.json();
    const days = body.days !== undefined ? body.days : 7;

    // Validate days parameter
    if (typeof days !== 'number' || days < 1 || days > 365) {
      return NextResponse.json(
        { error: "Invalid days parameter: must be a number between 1 and 365" },
        { status: 400 }
      );
    }

    // Calculate cutoff date
    const cutoffDate = new Date();
    cutoffDate.setDate(cutoffDate.getDate() - days);
    const cutoff = cutoffDate.toISOString().split("T")[0];

    // Delete old data
    const deletedSlots = await db.delete(slots).where(lt(slots.date, cutoff)).returning();
    const deletedLogs = await db.delete(notificationLog).where(lt(notificationLog.sentAt, cutoff)).returning();

    // Vacuum database
    await db.execute(sql`VACUUM`);

    return NextResponse.json({
      success: true,
      deletedSlots: deletedSlots.length,
      deletedLogs: deletedLogs.length,
    });
  } catch (error) {
    console.error("Error running cleanup:", error);
    return NextResponse.json({ error: "Failed to run cleanup" }, { status: 500 });
  }
}
