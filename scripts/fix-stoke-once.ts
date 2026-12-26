// One-off (2026-12-26): the FreeSuperTips tip Stoke City - Wrexham was stored under 24 Dec, the match was on the 26th (1-2).
import { prisma } from '../src/lib/db/prisma';

async function main() {
  const t = await prisma.fstTip.findUnique({ where: { date: '2026-12-24' } });
  if (!t || t.homeTeam !== 'Stoke City' || t.awayTeam !== 'Wrexham' || t.market !== 'Home') throw new Error(`unexpected row: ${JSON.stringify(t)}`);
  const other = await prisma.fstTip.findUnique({ where: { date: '2026-12-26' } });
  if (other) throw new Error(`26 Dec is already taken: ${JSON.stringify(other)}`);
  console.log(`BEFORE ${JSON.stringify(t)}`);
  const after = await prisma.fstTip.update({
    where: { id: t.id },
    data: { date: '2026-12-26', kickoff: '16:00', homeScore: 1, awayScore: 2, status: 'LOSS' },
  });
  console.log(`AFTER ${JSON.stringify(after)}`);
}

main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
