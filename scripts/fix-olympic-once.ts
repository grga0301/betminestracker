// One-off (2026-12-12): Olympic Azzaweya - Al Malaab El Libby (Libya) ended 1-0; no result source covers the league.
// Score given by the user. The other leg of the TipOracle 2-fold (Podbeskidzie, Under 3.5, 1-1) is already settled.
import { PrismaClient } from '@prisma/client';
import { evaluateExtMarket } from '../src/lib/services/extTipEvaluator';
import type { ExtLeg } from '../src/lib/scraper/tiporacle';

const prisma = new PrismaClient();

async function main() {
  const tip = await prisma.extTip.findUniqueOrThrow({
    where: { source_date_rank: { source: 'TIPORACLE_3ODDS', date: '2026-12-11', rank: 1 } },
  });
  const legs = JSON.parse(tip.legs!) as ExtLeg[];
  const leg = legs.find((l) => l.homeTeam === 'Olympic Azzaweya');
  if (!leg) throw new Error('leg not found');
  if (leg.status !== 'PENDING') {
    console.log(`nothing to change: ${leg.homeScore}-${leg.awayScore} ${leg.status}, ticket ${tip.status}`);
    return;
  }
  const judged = evaluateExtMarket(leg.market, 1, 0, leg.homeTeam, leg.awayTeam);
  if (judged !== 'WIN') throw new Error(`"${leg.market}" 1-0: rules say ${judged}, expected WIN`);
  Object.assign(leg, { homeScore: 1, awayScore: 0, status: judged });

  const status = legs.some((l) => l.status === 'LOSS') ? 'LOSS' : legs.every((l) => l.status === 'WIN') ? 'WIN' : 'PENDING';
  await prisma.extTip.update({ where: { id: tip.id }, data: { legs: JSON.stringify(legs), status } });
  for (const l of legs) console.log(`${l.homeTeam} - ${l.awayTeam} | ${l.market}: ${l.homeScore}-${l.awayScore} ${l.status}`);
  console.log(`ticket #${tip.id}: ${status}`);
}

main()
  .catch((e) => { console.error(e); process.exit(1); })
  .finally(() => prisma.$disconnect());
