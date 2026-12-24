// Data and pure logic of apply-results-once.ts (no database).
import { evaluateExtMarket } from '../src/lib/services/extTipEvaluator';
import type { ExtLeg } from '../src/lib/scraper/tiporacle';

export interface Score { id: number; home: string; away: string; hs: number; as: number }

export const EXT_RESULTS: Score[] = [
  { id: 3255, home: "Al Mu'aidar", away: 'Qatar SC', hs: 10, as: 0 },
  { id: 3226, home: 'Afantou', away: 'Diagoras', hs: 0, as: 1 },
  { id: 2792, home: 'Bayer Leverkusen W', away: 'Köln W', hs: 1, as: 1 },
  { id: 2739, home: 'CIVO United', away: 'Chitipa United', hs: 3, as: 0 },
  { id: 1871, home: 'Ajax II', away: 'AZ II', hs: 3, as: 0 },
  { id: 1600, home: 'Deportivo Cali', away: 'Deportes Tolima', hs: 2, as: 2 }, // played 2026-11-14
  { id: 1528, home: 'Guam U17', away: 'Palestine U17', hs: 0, as: 5 },
  { id: 1275, home: 'Alcoyano', away: 'Mallorca', hs: 1, as: 1 }, // 1-3 after extra time
  { id: 1226, home: 'Amorebieta', away: 'UD Logroñés', hs: 1, as: 0 }, // played 2026-11-10
  { id: 970, home: 'ACV', away: 'AFC Amsterdam', hs: 0, as: 0 }, // 1-2 after extra time
];
export const BETMINES_RESULT: Score = { id: 242, home: 'Paris SG W', away: 'Juventus W', hs: 1, as: 0 };

/** [kept row, later copy] */
export const DUPLICATES: [number, number][] = [
  [171, 179], [309, 318], [1278, 1289], [1492, 1502], [2800, 2810], [3296, 3304], [3376, 3385], [3430, 3455], [3488, 3495],
];

/** New column values of a tip once the score of its match (or of one leg) is known. */
export function applyScore(t: { homeTeam: string; awayTeam: string; market: string; legs: string | null }, r: Score) {
  const judge = (market: string) => {
    const status = evaluateExtMarket(market, r.hs, r.as, r.home, r.away);
    if (!status) throw new Error(`${r.id}: cannot settle "${market}"`);
    return status;
  };
  if (!t.legs) {
    if (t.homeTeam !== r.home || t.awayTeam !== r.away) throw new Error(`${r.id}: other teams (${t.homeTeam} vs ${t.awayTeam})`);
    return { status: judge(t.market) as string, homeScore: r.hs, awayScore: r.as };
  }
  const legs = JSON.parse(t.legs) as ExtLeg[];
  const i = legs.findIndex((l) => l.homeTeam === r.home && l.awayTeam === r.away && l.status === 'PENDING');
  if (i < 0) throw new Error(`${r.id}: open leg ${r.home} vs ${r.away} not found`);
  legs[i] = { ...legs[i], status: judge(legs[i].market) as ExtLeg['status'], homeScore: r.hs, awayScore: r.as };
  const status = legs.some((l) => l.status === 'LOSS') ? 'LOSS' : legs.every((l) => l.status === 'WIN') ? 'WIN' : 'PENDING';
  return { status: status as string, legs: JSON.stringify(legs) };
}
