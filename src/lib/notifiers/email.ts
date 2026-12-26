import { Resend } from "resend";
import { SlotChange } from "../differ";
import { getBookingUrl } from "../utils/link-helpers";
import { escapeHtml } from "../utils/html-escape";
import { appUrl } from "../utils/app-url";

/** Outcome of a full sweep, as reported in the admin failure alert. A "venue-day"
 * is one booking page: one venue on one date. */
export interface SweepHealth {
  durationMs: number;
  venueDays: number;
  errors: { venueSlug: string; error: string }[];
}

// Admin email for scrape alerts
const ADMIN_EMAIL = process.env.ADMIN_EMAIL;

// Alert threshold: if failure rate exceeds this percentage, send alert
const FAILURE_ALERT_THRESHOLD = parseFloat(process.env.SCRAPE_FAILURE_THRESHOLD || "40");

// Cooldown between failure alert emails (default: 1 hour)
const FAILURE_ALERT_COOLDOWN_MS =
  parseFloat(process.env.SCRAPE_ALERT_COOLDOWN_HOURS || "1") * 60 * 60 * 1000;

// In-memory timestamp of last alert (persists across cron runs within the same process)
let lastFailureAlertAt: number | null = null;

// Resend client for HTTP-based email
const resend = process.env.RESEND_API_KEY
  ? new Resend(process.env.RESEND_API_KEY)
  : null;

// Validate EMAIL_FROM is set at module load time
const EMAIL_FROM = process.env.EMAIL_FROM;
if (resend && !EMAIL_FROM) {
  console.error(
    "ERROR: EMAIL_FROM environment variable is not set. " +
    "Email notifications will fail. " +
    "Please set EMAIL_FROM to a verified domain in your Resend account (e.g., 'Your App <noreply@yourdomain.com>')."
  );
}

export async function sendEmail(to: string, subject: string, html: string) {
  if (!resend) {
    console.warn("RESEND_API_KEY not set, skipping email notification");
    return;
  }

  if (!EMAIL_FROM) {
    throw new Error(
      "EMAIL_FROM environment variable is not set. " +
      "Please configure EMAIL_FROM with a verified domain in your Resend account. " +
      "Example: EMAIL_FROM='Your App <noreply@yourdomain.com>'"
    );
  }

  const result = await resend.emails.send({
    from: EMAIL_FROM,
    to,
    subject,
    html,
  });

  if (result.error) {
    throw new Error(`Resend error: ${result.error.message}`);
  }

  return result;
}

export function formatSlotChangesForEmail(changes: SlotChange[]): {
  subject: string;
  html: string;
} {
  if (changes.length === 0) {
    return { subject: "", html: "" };
  }

  const subject = `${changes.length} tennis court${changes.length > 1 ? "s" : ""} now available`;

  // Group by venue and date
  const grouped: Record<string, { venueName: string; venueSlug: string; date: string; slots: SlotChange[] }> = {};
  for (const change of changes) {
    const key = `${change.venue}|${change.date}`;
    if (!grouped[key]) {
      grouped[key] = {
        venueName: change.venueName,
        venueSlug: change.venue,
        date: change.date,
        slots: [],
      };
    }
    grouped[key].slots.push(change);
  }

  let html = `
    <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; max-width: 600px; margin: 0 auto; padding: 20px;">
      <div style="text-align: center; margin-bottom: 30px;">
        <h1 style="color: #16a34a; font-size: 28px; margin: 0 0 8px 0;">🎾 Tennis Courts Available!</h1>
        <p style="color: #6b7280; font-size: 16px; margin: 0;">${changes.length} slot${changes.length > 1 ? "s" : ""} just became available</p>
      </div>
  `;

  for (const group of Object.values(grouped)) {
    const formattedDate = new Date(group.date).toLocaleDateString("en-GB", {
      weekday: "long",
      day: "numeric",
      month: "long",
    });
    const bookingUrl = getBookingUrl(group.venueSlug, group.date);
    
    // Sort slots by time
    const sortedSlots = [...group.slots].sort((a, b) => {
      const timeA = a.time.toLowerCase();
      const timeB = b.time.toLowerCase();
      return timeA.localeCompare(timeB);
    });

    html += `
      <div style="margin-bottom: 24px; padding: 20px; background: #ffffff; border: 1px solid #e5e7eb; border-radius: 12px; box-shadow: 0 1px 3px rgba(0, 0, 0, 0.1);">
        <div style="margin-bottom: 16px;">
          <h2 style="margin: 0 0 6px 0; color: #111827; font-size: 20px; font-weight: 600;">${escapeHtml(group.venueName)}</h2>
          <p style="margin: 0; color: #6b7280; font-size: 14px;">${escapeHtml(formattedDate)}</p>
        </div>
        
        <div style="background: #f9fafb; padding: 12px; border-radius: 8px; margin-bottom: 16px;">
          <p style="margin: 0 0 8px 0; color: #374151; font-size: 14px; font-weight: 500;">Available slots:</p>
          <ul style="margin: 0; padding-left: 20px; list-style: none;">
    `;

    for (const slot of sortedSlots) {
      const priceStr = slot.price ? ` <span style="color: #059669; font-weight: 500;">${escapeHtml(slot.price)}</span>` : "";
      html += `<li style="margin: 6px 0; color: #374151; font-size: 14px;">• ${escapeHtml(slot.time)} - <strong>${escapeHtml(slot.court)}</strong>${priceStr}</li>`;
    }

    html += `
          </ul>
        </div>
        
        <a href="${escapeHtml(bookingUrl)}" 
           style="display: inline-block; width: 100%; text-align: center; padding: 14px 24px; background: #16a34a; color: white; text-decoration: none; border-radius: 8px; font-weight: 600; font-size: 16px; transition: background-color 0.2s;">
          Book ${escapeHtml(group.venueName)} →
        </a>
      </div>
    `;
  }

  html += `
      <div style="margin-top: 32px; padding-top: 24px; border-top: 1px solid #e5e7eb; text-align: center;">
        <p style="margin: 0 0 8px 0; color: #9ca3af; font-size: 13px;">
          You're receiving this because you set up a tennis court alert.
        </p>
        <p style="margin: 0; color: #9ca3af; font-size: 12px;">
          Manage your alerts in your <a href="${appUrl("/dashboard?tab=settings")}" style="color: #16a34a; text-decoration: underline;">dashboard</a>
        </p>
      </div>
    </div>
  `;

  return { subject, html };
}

/**
 * Send admin alert when the share of failed venue-days reaches the threshold.
 * Requires ADMIN_EMAIL env var to be set.
 */
export async function sendScrapeFailureAlert(sweep: SweepHealth): Promise<boolean> {
  if (!resend || !ADMIN_EMAIL) {
    if (!ADMIN_EMAIL) {
      console.warn("Admin alerting not configured (missing ADMIN_EMAIL)");
    }
    return false;
  }

  const failed = sweep.errors.length;
  const failureRate = sweep.venueDays > 0 ? (failed / sweep.venueDays) * 100 : 0;

  // Only alert if failure rate exceeds threshold
  if (failureRate < FAILURE_ALERT_THRESHOLD) {
    return false;
  }

  // Cooldown: don't spam alerts — at most one per cooldown window
  const now = Date.now();
  if (lastFailureAlertAt !== null && now - lastFailureAlertAt < FAILURE_ALERT_COOLDOWN_MS) {
    const minutesRemaining = Math.ceil((FAILURE_ALERT_COOLDOWN_MS - (now - lastFailureAlertAt)) / 60000);
    console.log(`🔕 Scrape failure alert suppressed (cooldown — ${minutesRemaining}m remaining)`);
    return false;
  }

  const subject = `⚠️ Scrape Alert: ${failureRate.toFixed(0)}% Failure Rate`;

  let html = `
    <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; max-width: 600px; margin: 0 auto; padding: 20px;">
      <div style="background: #fef2f2; border: 1px solid #fecaca; border-radius: 12px; padding: 20px; margin-bottom: 20px;">
        <h1 style="color: #dc2626; font-size: 24px; margin: 0 0 16px 0;">⚠️ Scrape Alert: High Failure Rate</h1>

        <div style="background: white; padding: 16px; border-radius: 8px; margin-bottom: 16px;">
          <h3 style="margin: 0 0 12px 0; color: #374151;">📊 Stats</h3>
          <ul style="margin: 0; padding-left: 20px; color: #4b5563;">
            <li>Duration: <strong>${(sweep.durationMs / 1000).toFixed(1)}s</strong></li>
            <li>Booking pages read: <strong style="color: #16a34a;">${sweep.venueDays - failed}/${sweep.venueDays}</strong> (${(100 - failureRate).toFixed(1)}%)</li>
            <li>Failed: <strong style="color: #dc2626;">${failed}/${sweep.venueDays}</strong> (${failureRate.toFixed(1)}%)</li>
          </ul>
        </div>
  `;

  // One line per venue and reason: a blocked site fails every date the same way.
  const byReason = new Map<string, number>();
  for (const e of sweep.errors) {
    const line = `${e.venueSlug}: %n× ${e.error}`;
    byReason.set(line, (byReason.get(line) ?? 0) + 1);
  }
  const lines = [...byReason].map(([line, n]) => line.replace("%n", String(n)));
  const maxToShow = 15;

  html += `
        <div style="background: white; padding: 16px; border-radius: 8px;">
          <h3 style="margin: 0 0 12px 0; color: #374151;">❌ Failures</h3>
          <ul style="margin: 0; padding-left: 20px; color: #4b5563; font-family: monospace; font-size: 13px;">
  `;
  for (const line of lines.slice(0, maxToShow)) {
    html += `<li style="margin: 4px 0;">${escapeHtml(line)}</li>`;
  }
  if (lines.length > maxToShow) {
    html += `<li style="margin: 4px 0; color: #9ca3af;">... and ${lines.length - maxToShow} more</li>`;
  }
  html += `
          </ul>
        </div>
  `;

  html += `
      </div>
      <p style="color: #6b7280; font-size: 13px; text-align: center;">
        🔧 Check server logs for detailed error messages.
      </p>
    </div>
  `;

  try {
    await sendEmail(ADMIN_EMAIL, subject, html);
    lastFailureAlertAt = Date.now();
    console.log(`🚨 Admin alert sent: ${failureRate.toFixed(1)}% failure rate`);
    return true;
  } catch (error) {
    console.error("Failed to send admin alert:", error);
    return false;
  }
}
