import type { DayTimes, Watch } from "@pdd27673/10s-contract";
import { eq, type SQL } from "drizzle-orm";
import { db } from "./db";
import { venues, watches } from "./schema";

/** A stored watch's times per day, expanding the legacy weekday/weekend columns. */
export function watchDayTimes(
  watch: Pick<typeof watches.$inferSelect, "dayTimes" | "weekdayTimes" | "weekendTimes">
): DayTimes | null {
  if (watch.dayTimes) return JSON.parse(watch.dayTimes) as DayTimes;
  if (!watch.weekdayTimes && !watch.weekendTimes) return null;
  const weekday = watch.weekdayTimes ? JSON.parse(watch.weekdayTimes) : [];
  const weekend = watch.weekendTimes ? JSON.parse(watch.weekendTimes) : [];
  return {
    monday: weekday,
    tuesday: weekday,
    wednesday: weekday,
    thursday: weekday,
    friday: weekday,
    saturday: weekend,
    sunday: weekend,
  };
}

/** Load watches in the API's response shape, venue included, in one query. */
export async function findWatches(where: SQL | undefined): Promise<Watch[]> {
  const rows = await db
    .select({ watch: watches, slug: venues.slug, name: venues.name })
    .from(watches)
    .leftJoin(venues, eq(watches.venueId, venues.id))
    .where(where)
    .orderBy(watches.id);
  return rows.map(({ watch, slug, name }) => ({
    id: watch.id,
    userId: watch.userId,
    venue: slug !== null && name !== null ? { slug, name } : null,
    dayTimes: watchDayTimes(watch),
    active: Boolean(watch.active),
  }));
}
