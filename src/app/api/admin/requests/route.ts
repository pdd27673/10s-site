import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/admin";
import { db } from "@/lib/db";
import { registrationRequests } from "@/lib/schema";

export async function GET() {
  try {
    const { denied } = await requireAdmin();
    if (denied) return denied;

    // Get all registration requests
    const requests = await db.select().from(registrationRequests);

    return NextResponse.json({ requests });
  } catch (error) {
    console.error("Error fetching registration requests:", error);
    return NextResponse.json({ error: "Failed to fetch requests" }, { status: 500 });
  }
}
