import { NextResponse } from 'next/server';
import { prisma } from '@/lib/db/prisma';
import { EXT_SOURCES } from '@/lib/services/extTipService';
import { STALE_DAYS, sourceHealth } from '@/lib/sourceHealth';

export const dynamic = 'force-dynamic';

const EXT_LABELS: Record<string, string> = {
  TIPORACLE_PICK: 'TipOracle Pick of the Day',
  TIPORACLE_3ODDS: 'TipOracle 3 Odds',
  FOOTYACCA: 'FootyAccumulators',
  FOOTYACCA_BTTS: 'FootyAcca BTTS',
  FOOTYACCA_OVER25: 'FootyAcca Over 2.5',
  FOOTBALLPARK: 'FootballPark',
  FOOTBALLSUPER: 'FootballSuper',
  BETCLEVER: 'BetClever',
  FREETIPS_DOUBLE: 'FreeTips Daily Double',
  BETMINES_RISK: 'BetMines Risk',
  ZULUBET: 'Zulubet',
};

/** Sources that no longer publish: their history stays, but they are not reported as broken. */
const RETIRED = new Set(['TIPORACLE', 'FOOTYACCA_BTTS', 'FOOTYACCA_OVER25']);
const LIVE_SOURCES = EXT_SOURCES.filter((s) => !RETIRED.has(s));

/** Newest tip date per source, so a silently broken scraper is visible on the site. */
export async function GET() {
  const today = new Date().toISOString().slice(0, 10);
  try {
    const [bet, fst, ft, ...ext] = await Promise.all([
      prisma.betDouble.findFirst({ orderBy: { date: 'desc' }, select: { date: true } }),
      prisma.fstTip.findFirst({ orderBy: { date: 'desc' }, select: { date: true } }),
      prisma.ftTip.findFirst({ orderBy: { date: 'desc' }, select: { date: true } }),
      ...LIVE_SOURCES.map((source) =>
        prisma.extTip.findFirst({ where: { source }, orderBy: { date: 'desc' }, select: { date: true } })
      ),
    ]);
    const rows = [
      { key: 'BETMINES', label: 'BetMines Double', last: bet?.date ?? null },
      { key: 'FST', label: 'FreeSuperTips', last: fst?.date ?? null },
      { key: 'FT', label: 'FreeTips', last: ft?.date ?? null },
      ...LIVE_SOURCES.map((s, i) => ({ key: s, label: EXT_LABELS[s] ?? s, last: ext[i]?.date ?? null })),
    ].map((r) => ({ ...r, ...sourceHealth(r.key, r.last, today) }));
    return NextResponse.json({ today, staleAfterDays: STALE_DAYS, sources: rows });
  } catch (err) {
    console.error('[API /health]', err);
    return NextResponse.json({ today, staleAfterDays: STALE_DAYS, sources: [] });
  }
}
