import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/admin";
import { db } from "@/lib/db";
import { users, registrationRequests } from "@/lib/schema";
import { eq } from "drizzle-orm";
import { sendEmail } from "@/lib/notifiers/email";
import { escapeHtml } from "@/lib/utils/html-escape";
import { appUrl } from "@/lib/utils/app-url";

export async function PUT(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { admin, denied } = await requireAdmin();
    if (denied) return denied;

    const { id } = await params;
    const requestId = parseInt(id, 10);
    const body = await request.json();
    const { action } = body; // "approve" or "reject"

    // Get the registration request
    const [regRequest] = await db
      .select()
      .from(registrationRequests)
      .where(eq(registrationRequests.id, requestId));

    if (!regRequest) {
      return NextResponse.json({ error: "Request not found" }, { status: 404 });
    }

    if (action === "approve") {
      // Normalize email to lowercase for case-insensitive comparison
      const normalizedEmail = regRequest.email.toLowerCase();

      // Check if user already exists (might have tried to log in before approval)
      const existingUser = await db
        .select()
        .from(users)
        .where(eq(users.email, normalizedEmail))
        .limit(1);

      let user;
      if (existingUser.length > 0) {
        // User exists, update their allowlist status
        const [updatedUser] = await db
          .update(users)
          .set({
            isAllowed: 1,
            name: regRequest.name || existingUser[0].name,
          })
          .where(eq(users.email, normalizedEmail))
          .returning();
        user = updatedUser;
      } else {
        // User doesn't exist, create new account
        const [newUser] = await db
          .insert(users)
          .values({
            email: normalizedEmail,
            name: regRequest.name,
            isAllowed: 1,
          })
          .returning();
        user = newUser;
      }

      // Update request status
      await db
        .update(registrationRequests)
        .set({
          status: "approved",
          reviewedAt: new Date().toISOString(),
          reviewedBy: admin.id,
        })
        .where(eq(registrationRequests.id, requestId));

      // Send welcome email
      try {
        await sendEmail(
          normalizedEmail,
          "Welcome to Time for Tennis!",
          `
            <h2>Your access has been approved!</h2>
            <p>Welcome to Time for Tennis${regRequest.name ? `, ${escapeHtml(regRequest.name)}` : ""}!</p>
            <p>Your registration request has been approved. You can now sign in and start using the service.</p>
            <p>
              <a href="${appUrl("/login")}" style="display: inline-block; padding: 10px 20px; background-color: #16a34a; color: white; text-decoration: none; border-radius: 5px;">
                Sign In Now
              </a>
            </p>
            <p>Once signed in, you can:</p>
            <ul>
              <li>View real-time court availability across London</li>
              <li>Set up custom watch preferences for your favorite venues and times</li>
              <li>Receive instant notifications when courts become available</li>
            </ul>
            <p>Happy playing!</p>
          `
        );
      } catch (emailError) {
        console.error("Failed to send welcome email:", emailError);
      }

      return NextResponse.json({ success: true, user });
    } else if (action === "reject") {
      // Update request status
      await db
        .update(registrationRequests)
        .set({
          status: "rejected",
          reviewedAt: new Date().toISOString(),
          reviewedBy: admin.id,
        })
        .where(eq(registrationRequests.id, requestId));

      // Send rejection email
      try {
        await sendEmail(
          regRequest.email.toLowerCase(),
          "Time for Tennis - Registration Update",
          `
            <h2>Thank you for your interest</h2>
            <p>Thank you for your interest in Time for Tennis.</p>
            <p>Unfortunately, we're unable to approve your registration request at this time.</p>
            <p>If you have any questions, please feel free to reach out.</p>
          `
        );
      } catch (emailError) {
        console.error("Failed to send rejection email:", emailError);
      }

      return NextResponse.json({ success: true });
    } else {
      return NextResponse.json({ error: "Invalid action" }, { status: 400 });
    }
  } catch (error) {
    console.error("Error processing registration request:", error);
    return NextResponse.json({ error: "Failed to process request" }, { status: 500 });
  }
}

export async function DELETE(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { denied } = await requireAdmin();
    if (denied) return denied;

    const { id } = await params;
    const requestId = parseInt(id, 10);

    await db.delete(registrationRequests).where(eq(registrationRequests.id, requestId));

    return NextResponse.json({ success: true });
  } catch (error) {
    console.error("Error deleting registration request:", error);
    return NextResponse.json({ error: "Failed to delete request" }, { status: 500 });
  }
}
