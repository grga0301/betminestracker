// One-off: stores the FreeTips Daily Double and the FootballPark Bet of the Day of 2026-12-03 (requested manually).
// Both were missed because every route from the GitHub runner was refused (403 / Jina 401 + 402). The values below were
// read from the source pages on 2026-12-03 ~21:00 UTC, i.e. after kickoff. The Ajax handicap line (-2) is not printed
// on the Daily Double card; it comes from FreeTips' own preview of the match (updated 2026-12-02, "Ajax -2 Handicap").
import { saveExtTips, findNewExtTips } from '../src/lib/services/extTipService';
import type { ExtScrapedTip } from '../src/lib/scraper/tiporacle';
import { prisma } from '../src/lib/db/prisma';

const leg = (homeTeam: string, awayTeam: string, market: string, kickoffIso: string) => ({
  homeTeam,
  awayTeam,
  market,
  kickoffIso,
  status: 'PENDING' as const,
  homeScore: null,
  awayScore: null,
});

const tips: ExtScrapedTip[] = [
  {
    source: 'FREETIPS_DOUBLE',
    date: '2026-12-03',
    rank: 1,
    homeTeam: 'HNK Rijeka',
    awayTeam: 'Dinamo Zagreb',
    league: '',
    market: '2-fold: Over 2.5 Goals / Home -2',
    pick: '2-fold: Over 2.5 Goals / Home -2',
    kickoff: '17:00',
    odd: 2.99,
    confidence: null,
    sourceUrl: 'https://www.freetips.com/betting/daily-double-tips/',
    legs: [
      leg('HNK Rijeka', 'Dinamo Zagreb', 'Over 2.5 Goals', '2026-12-03T17:00:00.000Z'),
      leg('Ajax', 'FC Den Bosch', 'Home -2', '2026-12-03T20:00:00.000Z'),
    ],
  },
  {
    source: 'FOOTBALLPARK',
    date: '2026-12-03',
    rank: 1,
    homeTeam: 'San Antonio Bulo Bulo',
    awayTeam: 'Gualberto Villarroel SJ',
    league: 'Bolivia Primera Division',
    market: 'Home Win',
    pick: 'Home Win',
    kickoff: '19:00',
    odd: 1.5,
    confidence: 62,
    sourceUrl: 'https://footballpark.com/betting/tips/bet-of-the-day',
  },
];

(async () => {
  const fresh = await findNewExtTips(tips);
  for (const t of tips) {
    console.log(`${fresh.includes(t) ? 'NEW   ' : 'EXISTS'} ${t.source} ${t.date} ${t.homeTeam} vs ${t.awayTeam} | ${t.market} @${t.odd}`);
  }
  console.log(`saved ${fresh.length ? await saveExtTips(fresh) : 0} new ticket(s)`);
  await prisma.$disconnect();
})();
