import { anyToMinutes, minutesToLabel } from "./time";

interface SlotRef {
  venue: string;
  date: string;
  time: string;
  court: string;
}

/** Stable identity of a court-hour, stored in `notification_log.slot_key`. Time is
 * normalized to minute-of-day so the SAME court-hour reported once as "7pm" and
 * later as "19:00" maps to ONE key; falls back to the lowercased label if
 * unparseable. */
export function slotKeyOf(s: SlotRef): string {
  const mins = anyToMinutes(s.time);
  const timePart = mins == null ? s.time.toLowerCase().trim() : String(mins);
  return `${s.venue}:${s.date}:${timePart}:${s.court}`;
}

/** Inverse of `slotKeyOf`, with `time` as a display label ("7pm"). Also reads keys
 * logged before times were normalized. Null if the key is malformed. */
export function parseSlotKey(key: string): SlotRef | null {
  const [venue, date, timePart, ...courtParts] = key.split(":");
  if (courtParts.length === 0) return null;
  const time = /^\d+$/.test(timePart) ? minutesToLabel(Number(timePart)) : timePart;
  return { venue, date, time, court: courtParts.join(":") }; // court names can contain colons
}
