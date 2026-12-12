// src/lib/services/liveFootballApiFetcher.ts
// Final scores from live-football-api.com: GET /api/v1/matches?date= returns the whole day (~1400 matches in ~300
// leagues, small leagues included). Backup for SportsAPIPro, whose coverage has gaps.
//
// Budget: the free account holds 500 credits in total (1 per call, they never expire), so each day is fetched ONCE, when it
// is complete (06:00 UTC the next day), and cached in the ScheduleCache table (key "lfa:<date>", shared by all workflows):
// about one credit a day however many tips are waiting. One more try a day later only if a wanted match is in the list
// without a final result. At most MAX_CALLS_PER_RUN calls per process, none once fewer than MIN_CREDITS remain.
// Only matches with status "finished" count.

import { prisma } from '../db/prisma';
import { teamsMatch, noteNameMiss } from './fstResultFetcher';

const MAX_CALLS_PER_RUN = 2;
const MIN_CREDITS = 60;
const DAY_MS = 864e5;
const COMPLETE_AFTER_MS = DAY_MS + 6 * 3600_000; // counted from 00:00 UTC of the listed day
let callsThisRun = 0;
let blocked = false;

type Row = [home: string, away: string, homeScore: number | null, awayScore: number | null, status: string];

async function fetchDay(date: string): Promise<Row[] | null> {
  const key = process.env.LIVEFOOTBALLAPI_KEY;
  if (!key || blocked || callsThisRun >= MAX_CALLS_PER_RUN) return null;
  callsThisRun++;
  try {
    const res = await fetch(`https://live-football-api.com/api/v1/matches?api_key=${key}&date=${date}&lang=en`, {
      signal: AbortSignal.timeout(60_000),
    });
    const json = await res.json().catch(() => null);
    if (!res.ok || !json?.success) {
      console.log(`  [LiveFootballAPI] HTTP ${res.status} ${String(json?.message ?? '').slice(0, 120)}`);
      if ([401, 403, 429].includes(res.status)) blocked = true;
      return null;
    }
    if (typeof json.credits_remaining === 'number') {
      console.log(`  [LiveFootballAPI] credits remaining: ${json.credits_remaining}`);
      if (json.credits_remaining < MIN_CREDITS) blocked = true; // keep the last credits for manual use
    }
    const num = (v: unknown) => (v === null || v === undefined || v === '' || isNaN(Number(v)) ? null : Number(v));
    // The day list has no 90-minute field. A shootout score shows the match went further, so its score is not used.
    const rows: Row[] = (json.data?.matches ?? []).map((m: any) => {
      const shootout = num(m.penalty?.home) !== null;
      return [
        String(m.home?.name ?? ''),
        String(m.away?.name ?? ''),
        shootout ? null : num(m.home?.score),
        shootout ? null : num(m.away?.score),
        String(m.status?.status ?? ''),
      ];
    });
    if (rows.length === 0) return null;
    try {
      const matches = JSON.stringify(rows);
      await prisma.scheduleCache.upsert({
        where: { date: `lfa:${date}` },
        create: { date: `lfa:${date}`, matches },
        update: { matches, fetchedAt: new Date() },
      });
    } catch (e) {
      console.log(`  [LiveFootballAPI] cache write failed: ${e instanceof Error ? e.message : e}`);
    }
    return rows;
  } catch (e) {
    console.log(`  [LiveFootballAPI] error: ${e instanceof Error ? e.message : e}`);
    return null;
  }
}

/**
 * May the day's list be fetched (again)? `fetchedAt` is the time of the cached copy, `unfinished` says that the wanted
 * match is in that copy without a final result.
 */
export function shouldFetchDay(date: string, fetchedAt: number | null, unfinished: boolean, now = Date.now()): boolean {
  const complete = Date.parse(date) + COMPLETE_AFTER_MS;
  if (now < complete) return false;
  if (fetchedAt === null || fetchedAt < complete) return true; // nothing yet, or a copy taken while the day was running
  return unfinished && now >= complete + DAY_MS && fetchedAt < complete + DAY_MS; // the single retry
}

async function daySchedule(date: string, wanted: (row: Row) => boolean): Promise<Row[] | null> {
  let cached: { rows: Row[]; fetchedAt: Date } | null = null;
  try {
    const c = await prisma.scheduleCache.findUnique({ where: { date: `lfa:${date}` } });
    if (c) cached = { rows: JSON.parse(c.matches) as Row[], fetchedAt: c.fetchedAt };
  } catch {
    // table missing — fall through to a live call
  }
  const unfinished = !!cached?.rows.some((r) => r[4] !== 'finished' && wanted(r));
  if (!shouldFetchDay(date, cached?.fetchedAt.getTime() ?? null, unfinished)) return cached?.rows ?? null;
  return (await fetchDay(date)) ?? cached?.rows ?? null;
}

export async function fetchScoreFromLiveFootballApi(
  home: string,
  away: string,
  date: string,
  kickoffMs?: number
): Promise<{ homeScore: number; awayScore: number } | null> {
  if (!process.env.LIVEFOOTBALLAPI_KEY) return null;
  const tooEarly = kickoffMs !== undefined ? Date.now() < kickoffMs + 2 * 3600 * 1000 : date >= new Date().toISOString().slice(0, 10);
  if (tooEarly) return null;

  const shift = (n: number) => new Date(Date.parse(date) + n * 864e5).toISOString().slice(0, 10);
  const today = new Date().toISOString().slice(0, 10);
  const wanted = ([h, a]: Row) => teamsMatch(h, home) && teamsMatch(a, away);
  for (const day of [date, shift(1), shift(-1)].filter((d) => d <= today)) {
    const rows = await daySchedule(day, wanted);
    if (!rows) continue;
    for (const [h, a, hs, as, status] of rows) {
      if (status !== 'finished' || hs === null || as === null) continue;
      noteNameMiss(home, away, h, a, 'LiveFootballAPI', day);
      if (teamsMatch(h, home) && teamsMatch(a, away)) return { homeScore: hs, awayScore: as };
    }
  }
  return null;
}
