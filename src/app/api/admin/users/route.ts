import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/admin";
import { db } from "@/lib/db";
import { users, watches, notificationChannels } from "@/lib/schema";
import { eq, count, sql } from "drizzle-orm";

export async function GET() {
  try {
    const { denied } = await requireAdmin();
    if (denied) return denied;

    const [allUsers, watchCounts, channelCounts] = await Promise.all([
      db.select().from(users),
      db.select({ userId: watches.userId, count: count() }).from(watches).groupBy(watches.userId),
      db
        .select({ userId: notificationChannels.userId, count: count() })
        .from(notificationChannels)
        .groupBy(notificationChannels.userId),
    ]);
    const watchesByUser = new Map(watchCounts.map((c) => [c.userId, c.count]));
    const channelsByUser = new Map(channelCounts.map((c) => [c.userId, c.count]));

    const usersWithCounts = allUsers.map((user) => ({
      ...user,
      watchCount: watchesByUser.get(user.id) ?? 0,
      channelCount: channelsByUser.get(user.id) ?? 0,
    }));

    return NextResponse.json({ users: usersWithCounts });
  } catch (error) {
    console.error("Error fetching users:", error);
    return NextResponse.json({ error: "Failed to fetch users" }, { status: 500 });
  }
}

export async function POST(request: Request) {
  try {
    const { denied } = await requireAdmin();
    if (denied) return denied;

    const { email, name, isAllowed, isAdmin } = await request.json();

    if (!email) {
      return NextResponse.json({ error: "Email is required" }, { status: 400 });
    }

    // Normalize email to lowercase for consistency
    const normalizedEmail = email.toLowerCase();

    // Check if user already exists
    const existingUser = await db.select().from(users).where(eq(users.email, normalizedEmail)).limit(1);
    if (existingUser.length > 0) {
      return NextResponse.json({ error: "User with this email already exists" }, { status: 400 });
    }

    // Create new user
    const [newUser] = await db.insert(users).values({
      email: normalizedEmail,
      name: name || null,
      isAllowed: isAllowed ? 1 : 0,
      isAdmin: isAdmin ? 1 : 0,
      createdAt: sql`CURRENT_TIMESTAMP`,
    }).returning();

    return NextResponse.json({ user: newUser }, { status: 201 });
  } catch (error) {
    console.error("Error creating user:", error);
    return NextResponse.json({ error: "Failed to create user" }, { status: 500 });
  }
}
