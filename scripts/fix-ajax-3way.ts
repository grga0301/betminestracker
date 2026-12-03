// One-off: the Daily Double of 2026-12-03 was stored before three-way handicaps had their own wording. Marks the Ajax leg
// ("Alternative Handicap Result") as three-way, so a win by exactly two goals counts as a loss. Safe to run twice.
import { prisma } from '../src/lib/db/prisma';
import type { ExtLeg } from '../src/lib/scraper/tiporacle';

(async () => {
  const tip = await prisma.extTip.findFirst({ where: { source: 'FREETIPS_DOUBLE', date: '2026-12-03', rank: 1 } });
  const legs = tip?.legs ? (JSON.parse(tip.legs) as ExtLeg[]) : [];
  const leg = legs.find((l) => l.homeTeam === 'Ajax' && l.market === 'Home -2' && l.status === 'PENDING');
  if (!tip || !leg) {
    console.log('nothing to change');
  } else {
    leg.market = 'Home -2 (3-way)';
    const label = tip.market.replace('Home -2', 'Home -2 (3-way)');
    await prisma.extTip.update({ where: { id: tip.id }, data: { market: label, pick: label, legs: JSON.stringify(legs) } });
    console.log(`updated ticket ${tip.id}: ${label}`);
  }
  await prisma.$disconnect();
})();
