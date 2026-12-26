import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/admin";
import { db } from "@/lib/db";
import { users, watches, venues, slots, notificationChannels, notificationLog, registrationRequests } from "@/lib/schema";

export async function GET() {
  try {
    const { denied } = await requireAdmin();
    if (denied) return denied;

    // Export all tables
    const allUsers = await db.select().from(users);
    const allWatches = await db.select().from(watches);
    const allVenues = await db.select().from(venues);
    const allSlots = await db.select().from(slots);
    const allChannels = await db.select().from(notificationChannels);
    const allLogs = await db.select().from(notificationLog);
    const allRequests = await db.select().from(registrationRequests);

    const exportData = {
      exportedAt: new Date().toISOString(),
      version: "1.0",
      data: {
        users: allUsers,
        watches: allWatches,
        venues: allVenues,
        slots: allSlots,
        notificationChannels: allChannels,
        notificationLog: allLogs,
        registrationRequests: allRequests,
      },
    };

    return new NextResponse(JSON.stringify(exportData, null, 2), {
      headers: {
        "Content-Type": "application/json",
        "Content-Disposition": `attachment; filename="database-backup-${new Date().toISOString().split('T')[0]}.json"`,
      },
    });
  } catch (error) {
    console.error("Error exporting database:", error);
    return NextResponse.json({ error: "Failed to export database" }, { status: 500 });
  }
}
