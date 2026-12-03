// One-off (2026-12-04): six older records stored the extra-time score. Only the score changes, no WIN/LOSS.
// 90-minute scores checked against ESPN (periods and goal minutes).
import { PrismaClient } from '@prisma/client';
import { teamsMatch } from '../src/lib/services/fstResultFetcher';
import type { ExtLeg } from '../src/lib/scraper/tiporacle';

const prisma = new PrismaClient();

type Score = [number, number];
interface Fix {
  home: string;
  away: string;
  from: Score;
  to: Score;
  status: 'WIN' | 'LOSS';
}
interface Row {
  homeTeam: string;
  awayTeam: string;
  homeScore: number | null;
  awayScore: number | null;
}

/** Whether the record still holds the old score. Throws if it is not the record we mean. */
function needsFix(label: string, row: Row, status: string, fix: Fix): boolean {
  if (!teamsMatch(row.homeTeam, fix.home) || !teamsMatch(row.awayTeam, fix.away)) {
    throw new Error(`${label}: is ${row.homeTeam} - ${row.awayTeam}, not ${fix.home} - ${fix.away}`);
  }
  if (status !== fix.status) throw new Error(`${label}: status ${status}, expected ${fix.status}`);
  if (row.homeScore === fix.from[0] && row.awayScore === fix.from[1]) {
    console.log(`${label} ${row.homeTeam} - ${row.awayTeam}: ${fix.from.join('-')} → ${fix.to.join('-')} (stays ${status})`);
    return true;
  }
  console.log(`${label}: nothing to change (${row.homeScore}-${row.awayScore})`);
  return false;
}

const score = (fix: Fix) => ({ homeScore: fix.to[0], awayScore: fix.to[1] });

async function fixLeg(ticketId: number, source: string, fix: Fix) {
  const tip = await prisma.extTip.findUniqueOrThrow({ where: { id: ticketId } });
  if (tip.source !== source || !tip.legs) throw new Error(`#${ticketId} is not a ${source} ticket`);
  const legs = JSON.parse(tip.legs) as ExtLeg[];
  const i = legs.findIndex((l) => teamsMatch(l.homeTeam, fix.home) && teamsMatch(l.awayTeam, fix.away));
  if (i < 0) throw new Error(`#${ticketId}: ${fix.home} - ${fix.away} not found`);
  if (!needsFix(`${source} #${ticketId}`, legs[i], legs[i].status, fix)) return;
  legs[i] = { ...legs[i], ...score(fix) };
  await prisma.extTip.update({ where: { id: ticketId }, data: { legs: JSON.stringify(legs) } });
}

async function main() {
  const brondby: Fix = { home: 'Brøndby IF', away: 'FC København', from: [1, 3], to: [1, 1], status: 'WIN' };
  const selection = await prisma.betSelection.findUniqueOrThrow({ where: { id: 11 } });
  if (needsFix('BetMines Double selection #11', selection, selection.resultStatus, brondby)) {
    await prisma.betSelection.update({ where: { id: 11 }, data: score(brondby) });
  }

  const paderborn: Fix = { home: 'Paderborn', away: 'Wolfsburg', from: [2, 1], to: [1, 1], status: 'LOSS' };
  const fst = await prisma.fstTip.findUniqueOrThrow({ where: { id: 10 } });
  if (needsFix('FreeSuperTips #10', fst, fst.status, paderborn)) {
    await prisma.fstTip.update({ where: { id: 10 }, data: score(paderborn) });
  }

  const sporting: Fix = { home: 'Sporting', away: 'Torreense', from: [1, 2], to: [1, 1], status: 'LOSS' };
  for (const id of [8, 9]) {
    const ft = await prisma.ftTip.findUniqueOrThrow({ where: { id } });
    if (needsFix(`FreeTips Bet of the Day #${id}`, ft, ft.status, sporting)) {
      await prisma.ftTip.update({ where: { id }, data: score(sporting) });
    }
  }

  await fixLeg(983, 'BETMINES_RISK', { home: 'Purmersteijn', away: 'Gemert', from: [2, 0], to: [0, 0], status: 'LOSS' });
  await fixLeg(1364, 'FOOTYACCA_BTTS', { home: 'Fleetwood Town', away: 'Rochdale', from: [1, 2], to: [1, 1], status: 'WIN' });
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
