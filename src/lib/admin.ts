import { NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { auth } from "./auth";
import { db } from "./db";
import { users } from "./schema";

type AdminCheck =
  | { admin: typeof users.$inferSelect; denied?: undefined }
  | { admin?: undefined; denied: NextResponse };

/**
 * Gate for every `/api/admin/*` handler:
 *
 *   const { admin, denied } = await requireAdmin();
 *   if (denied) return denied;
 *
 * Reads the user row each time, so revoking admin takes effect immediately.
 */
export async function requireAdmin(): Promise<AdminCheck> {
  const session = await auth();
  if (!session?.user?.email) {
    return { denied: NextResponse.json({ error: "Unauthorized" }, { status: 401 }) };
  }
  const [user] = await db.select().from(users).where(eq(users.email, session.user.email.toLowerCase())).limit(1);
  if (!user?.isAdmin) {
    return { denied: NextResponse.json({ error: "Forbidden" }, { status: 403 }) };
  }
  return { admin: user };
}
