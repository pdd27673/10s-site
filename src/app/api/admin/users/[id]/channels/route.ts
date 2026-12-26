import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/admin";
import { db } from "@/lib/db";
import { notificationChannels } from "@/lib/schema";
import { eq } from "drizzle-orm";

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

    // Get user notification channels
    const userChannels = await db
      .select()
      .from(notificationChannels)
      .where(eq(notificationChannels.userId, userId));

    return NextResponse.json({ channels: userChannels });
  } catch (error) {
    console.error("Error fetching user channels:", error);
    return NextResponse.json({ error: "Failed to fetch channels" }, { status: 500 });
  }
}
