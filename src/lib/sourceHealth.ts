// src/lib/sourceHealth.ts
// When a tip source counts as "stale" (a scraper has silently stopped). Pure, so it can be tested without a database.

/** A source is "stale" when its newest tip is older than this many days. */
export const STALE_DAYS = 2;

/**
 * Sources added recently, by the day tracking started. Until their first tip arrives they are "waiting", not stale, for
 * NEW_SOURCE_GRACE_DAYS days from that date; if still nothing comes after that, the banner shows as for any other source.
 */
export const TRACKED_FROM: Record<string, string> = {
  BETCLEVER: '2026-12-06',
};
export const NEW_SOURCE_GRACE_DAYS = 3;

export function daysBetween(from: string, to: string): number {
  return Math.floor((Date.parse(to) - Date.parse(from)) / 86_400_000);
}

/** `last` = date (YYYY-MM-DD) of the newest stored tip or null, `today` = YYYY-MM-DD (UTC). */
export function sourceHealth(key: string, last: string | null, today: string) {
  // Tips can be scheduled for tomorrow (e.g. FootyAccumulators), so a future date counts as fresh.
  const ageDays = last ? Math.max(0, daysBetween(last, today)) : null;
  const since = TRACKED_FROM[key];
  const waiting = last === null && since !== undefined && daysBetween(since, today) < NEW_SOURCE_GRACE_DAYS;
  const stale = !waiting && (ageDays === null || ageDays > STALE_DAYS - 1);
  return { ageDays, stale, waiting };
}
