import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/admin";
import { db } from "@/lib/db";
import { sql } from "drizzle-orm";

export async function POST() {
  try {
    const { denied } = await requireAdmin();
    if (denied) return denied;

    // Run VACUUM to optimize the database
    await db.execute(sql`VACUUM`);

    return NextResponse.json({ success: true, message: "Database vacuumed successfully" });
  } catch (error) {
    console.error("Error vacuuming database:", error);
    return NextResponse.json({ error: "Failed to vacuum database" }, { status: 500 });
  }
}
