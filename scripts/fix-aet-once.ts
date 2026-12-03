// One-off (2026-12-03): Alcoyano - Mallorca was stored with the extra-time score 1-3 (90 minutes: 1-1) in three sources;
// the remaining matches of lost FreeTips Daily Double tickets had no result; ticket times were UK, not Zagreb.
// Scores checked against ESPN (periods and goal minutes) and Zulubet.
import { PrismaClient } from '@prisma/client';
import { evaluateExtMarket } from '../src/lib/services/extTipEvaluator';
import { teamsMatch } from '../src/lib/services/fstResultFetcher';
import { zagrebTime } from '../src/lib/scraper/footyaccumulators';
import { computeExtStats } from '../src/lib/services/extTipService';
import type { ExtLeg } from '../src/lib/scraper/tiporacle';

const prisma = new PrismaClient();

const OPEN_LEGS: [ticket: number, home: string, away: string, hs: number, as: number, status: 'WIN' | 'LOSS'][] = [
  [744, 'Barcelona', 'Real Madrid', 1, 2, 'LOSS'],
  [1325, 'Everton', 'Coventry', 3, 1, 'WIN'],
  [1765, 'Corinthians', 'Botafogo', 4, 0, 'LOSS'],
  [1849, 'Atletico Mineiro', 'Boca Juniors', 0, 2, 'WIN'],
  [1968, 'Ipswich', 'Aston Villa', 2, 2, 'WIN'],
  [2057, 'Newcastle', 'Man Utd', 2, 1, 'WIN'],
];

async function editLeg(ticketId: number, home: string, away: string, change: (leg: ExtLeg) => ExtLeg | null) {
  const tip = await prisma.extTip.findUniqueOrThrow({ where: { id: ticketId } });
  if (tip.source !== 'FREETIPS_DOUBLE' || !tip.legs) throw new Error(`#${ticketId} is not a FreeTips double`);
  const legs = JSON.parse(tip.legs) as ExtLeg[];
  const i = legs.findIndex((l) => teamsMatch(l.homeTeam, home) && teamsMatch(l.awayTeam, away));
  if (i < 0) throw new Error(`#${ticketId}: ${home} - ${away} not found`);
  const next = change(legs[i]);
  if (!next) {
    console.log(`#${ticketId} ${home} - ${away}: nothing to change (${legs[i].homeScore}-${legs[i].awayScore} ${legs[i].status})`);
    return;
  }
  legs[i] = next;
  await prisma.extTip.update({ where: { id: ticketId }, data: { legs: JSON.stringify(legs) } });
  console.log(`#${ticketId} ${home} - ${away}: ${next.homeScore}-${next.awayScore} ${next.status} (ticket stays ${tip.status})`);
}

async function main() {
  // 1. Remaining matches of lost tickets
  for (const [id, home, away, hs, as, status] of OPEN_LEGS) {
    await editLeg(id, home, away, (leg) => {
      if (leg.status !== 'PENDING') return null;
      const judged = evaluateExtMarket(leg.market, hs, as, leg.homeTeam, leg.awayTeam);
      if (judged !== status) throw new Error(`#${id} "${leg.market}" ${hs}-${as}: rules say ${judged}, expected ${status}`);
      return { ...leg, homeScore: hs, awayScore: as, status };
    });
  }

  // 2. Alcoyano - Mallorca: 1-1 after 90 minutes
  await editLeg(1765, 'Alcoyano', 'Mallorca', (leg) => {
    if (leg.homeScore !== 1 || leg.awayScore !== 3) return null;
    const status = evaluateExtMarket(leg.market, 1, 1, leg.homeTeam, leg.awayTeam);
    if (status !== 'LOSS') throw new Error(`unexpected ${status} for ${leg.market}`);
    return { ...leg, homeScore: 1, awayScore: 1, status };
  });

  const fs = await prisma.extTip.findUniqueOrThrow({ where: { id: 1759 } });
  if (fs.source === 'FOOTBALLSUPER' && fs.homeScore === 1 && fs.awayScore === 3) {
    const status = evaluateExtMarket(fs.market, 1, 1, fs.homeTeam, fs.awayTeam);
    if (status !== 'WIN') throw new Error(`FootballSuper "${fs.market}" at 1-1: rules say ${status}`);
    await prisma.extTip.update({ where: { id: 1759 }, data: { homeScore: 1, awayScore: 1, status } });
    console.log(`FootballSuper #1759 ${fs.market}: ${fs.status} 1-3 → ${status} 1-1`);
  } else console.log(`FootballSuper #1759: nothing to change (${fs.homeScore}-${fs.awayScore} ${fs.status})`);

  const ft = await prisma.ftTip.findUniqueOrThrow({ where: { id: 55 } });
  if (ft.homeTeam.startsWith('Alcoyano') && ft.pick === 'Over 2.5' && ft.homeScore === 1 && ft.awayScore === 3) {
    await prisma.ftTip.update({ where: { id: 55 }, data: { homeScore: 1, awayScore: 1, status: 'LOSS' } });
    console.log(`FreeTips Bet of the Day #55 Over 2.5: ${ft.status} 1-3 → LOSS 1-1`);
  } else console.log(`FreeTips Bet of the Day #55: nothing to change (${ft.pick} ${ft.homeScore}-${ft.awayScore} ${ft.status})`);

  // 3. Ticket time in Zagreb time (legs are stored in UTC)
  let times = 0;
  for (const tip of await prisma.extTip.findMany({ where: { source: 'FREETIPS_DOUBLE', legs: { not: null } } })) {
    const first = (JSON.parse(tip.legs!) as ExtLeg[])[0];
    const kickoff = zagrebTime(first.kickoffIso);
    if (kickoff === tip.kickoff) continue;
    await prisma.extTip.update({ where: { id: tip.id }, data: { kickoff } });
    times++;
  }
  console.log(`ticket times updated: ${times}`);

  // Resulting numbers
  for (const source of ['FREETIPS_DOUBLE', 'FOOTBALLSUPER']) {
    const rows = await prisma.extTip.findMany({ where: { source }, orderBy: [{ date: 'desc' }, { rank: 'asc' }] });
    const s = computeExtStats(rows.map((r) => ({ status: r.status as 'WIN', odd: r.odd })));
    console.log(`${source}: ${s.wins}W/${s.losses}L/${s.pending} pending, ${s.winRate.toFixed(1)}%, ${s.profit.toFixed(2)}u, streak ${s.currentStreak} ${s.streakType}`);
  }
  const all = await prisma.ftTip.findMany({ orderBy: { date: 'desc' } });
  const w = all.filter((t) => t.status === 'WIN').length;
  const l = all.filter((t) => t.status === 'LOSS').length;
  const decided = all.filter((t) => t.status === 'WIN' || t.status === 'LOSS');
  const run = decided.findIndex((t) => t.status !== decided[0]?.status);
  console.log(`FreeTips Bet of the Day: ${w}W/${l}L, ${((w / (w + l)) * 100).toFixed(1)}%, streak ${run < 0 ? decided.length : run} ${decided[0]?.status}`);
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
