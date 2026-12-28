// src/lib/matchTime.ts
// When a single-match tip is (now) played. `movedTo` is set by hand for a postponed or wrongly dated match; the tip keeps its
// own day, because that day is its identity (one tip per source and day) and a moved tip must not take another day's place.
import { kickoffMsFrom } from './services/fstResultFetcher';

export interface TipTime { date: string; kickoff: string; movedTo: Date | null }

export function matchTime(tip: TipTime): { date: string; kickoffMs: number | undefined } {
  if (tip.movedTo) return { date: tip.movedTo.toISOString().slice(0, 10), kickoffMs: tip.movedTo.getTime() };
  return { date: tip.date, kickoffMs: kickoffMsFrom(tip.date, tip.kickoff) };
}

/** Day to look a ticket's match up under: the ticket's day, unless the match itself is more than a day away from it. */
export function lookupDay(ticketDate: string, kickoffIso: string | null | undefined): string {
  const ms = Date.parse(kickoffIso ?? '');
  if (Number.isNaN(ms)) return ticketDate;
  const day = new Date(ms).toISOString().slice(0, 10);
  return Math.abs(Date.parse(day) - Date.parse(ticketDate)) > 864e5 ? day : ticketDate;
}
