// src/lib/scraper/betminesKickoffs.ts
// BetMines prints kickoffs in the time zone of whoever renders the page, i.e. of the Scrape.do proxy: checked against ESPN
// for 2026-10-26 … 12-22, the stored times were 1 or 2 h late on most days and 4–8 h early on a few. The page does not name
// the zone, so the real kickoffs are looked up in ESPN and Zulubet, and the shift they reveal is applied to the other matches.

import { fetchEspnFixtures, teamsMatch } from '../services/fstResultFetcher';
import { fetchZulubetDay } from './zulubet';

export interface Fixture { homeTeam: string; awayTeam: string; kickoffMs: number }
interface Selection { homeTeam: string; awayTeam: string; kickoff: string }

const MINUTE = 60_000;
/** No zone is further than this from UTC; a pairing further away is another match. */
const MAX_SHIFT_MS = 14 * 60 * MINUTE;

/** `printed` − real kickoff in ms, or null when the match is in no list. The nearest fixture wins. */
function shiftOf(s: Selection, fixtures: Fixture[]): number | null {
  const shifts = fixtures
    .filter((f) => teamsMatch(f.homeTeam, s.homeTeam) && teamsMatch(f.awayTeam, s.awayTeam))
    .map((f) => Date.parse(s.kickoff) - f.kickoffMs)
    .filter((d) => Math.abs(d) <= MAX_SHIFT_MS)
    .sort((a, b) => Math.abs(a) - Math.abs(b));
  return shifts[0] ?? null;
}

/**
 * Real kickoffs for all matches of one page. A match found in a list gets the listed time. The others are moved by the
 * common shift, but only if all found matches agree on it and it can be a time zone (whole half hours); otherwise they
 * keep the printed time (`unsure`).
 */
export function correctKickoffs<T extends Selection>(selections: T[], fixtures: Fixture[]) {
  const shifts = selections.map((s) => shiftOf(s, fixtures));
  const known = shifts.filter((d): d is number => d !== null);
  const zone = known.length > 0 && known.every((d) => d === known[0]) && known[0] % (30 * MINUTE) === 0 ? known[0] : null;
  let unsure = 0;
  const corrected = selections.map((s, i) => {
    const shift = shifts[i] ?? zone;
    if (shift === null) {
      unsure++;
      return s;
    }
    return { ...s, kickoff: new Date(Date.parse(s.kickoff) - shift).toISOString() };
  });
  return { selections: corrected, found: known.length, zoneHours: zone === null ? null : zone / (60 * MINUTE), unsure };
}

/** Kickoff of the next meeting of the two teams from `fromMs` on, or null when no list has it. */
export function findKickoff(homeTeam: string, awayTeam: string, fixtures: Fixture[], fromMs: number): number | null {
  const times = fixtures
    .filter((f) => f.kickoffMs >= fromMs && teamsMatch(f.homeTeam, homeTeam) && teamsMatch(f.awayTeam, awayTeam))
    .map((f) => f.kickoffMs);
  return times.length > 0 ? Math.min(...times) : null;
}

/** Matches of the day and the next `daysAhead` ones (a late kickoff can fall on the next UTC day). A failed source is left out. */
export async function fetchFixtures(date: string, daysAhead = 1): Promise<Fixture[]> {
  const day = (offset: number) => new Date(Date.parse(date) + offset * 864e5).toISOString().slice(0, 10);
  const days = Array.from({ length: daysAhead + 1 }, (_, i) => day(i));
  const lists = await Promise.all([
    ...days.map((d) => fetchEspnFixtures(d)),
    ...days.map((d) =>
      fetchZulubetDay(d)
        .then((rows) => rows.map((r) => ({ homeTeam: r.homeTeam, awayTeam: r.awayTeam, kickoffMs: Date.parse(r.kickoffIso) })))
        .catch(() => [] as Fixture[])
    ),
  ]);
  return lists.flat();
}
