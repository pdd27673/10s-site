import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/admin";
import { runFeedIngest } from "@/lib/ingest/run";

/**
 * Admin "refresh now" trigger. Runs the exact same pipeline as the cron/worker
 * (`runFeedIngest`) but in `force` mode — bypassing the per-clock throttles so
 * every availability stage runs immediately. Kept in one place so admin can't
 * drift from the scheduled path.
 */

// Prevent overlapping manual runs within this process.
let isJobRunning = false;

export async function POST() {
  try {
    const { denied } = await requireAdmin();
    if (denied) return denied;

    if (isJobRunning) {
      return NextResponse.json({ error: "Ingest job already running" }, { status: 409 });
    }

    // Run the full pipeline unthrottled in the background (don't await).
    isJobRunning = true;
    runFeedIngest({ force: true })
      .catch((error) => console.error("Manual ingest failed:", error))
      .finally(() => {
        isJobRunning = false;
      });

    return NextResponse.json({ success: true, message: "Ingest started" });
  } catch (error) {
    console.error("Error starting ingest:", error);
    return NextResponse.json({ error: "Failed to start ingest" }, { status: 500 });
  }
}
