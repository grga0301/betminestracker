// One-off (2026-12-24): scores after 90 minutes of five Israel State Cup matches (BetExplorer, by period). Azor – Kiryat Gat
// was 1-1 after 90 minutes and went to extra time, so a leg already settled on another score is corrected too.
import { prisma } from '../src/lib/db/prisma';
import { evaluateExtMarket } from '../src/lib/services/extTipEvaluator';
import { evaluateDouble, evaluateSelection } from '../src/lib/services/resultEvaluator';
import type { ExtLeg } from '../src/lib/scraper/tiporacle';

const DATE = '2026-12-24';
const RESULTS: [home: string, away: string, hs: number, as: number][] = [
  ['Hapoel Azor', 'Ironi Kiryat Gat', 1, 1],
  ['Maccabi Kiryat Malachi', 'Ironi Tiberias', 2, 2],
  ['Ironi Nesher', 'Maccabi Bnei Raina', 2, 5],
  ['Hapoel Acre', 'Maccabi Ahi Nazareth', 2, 1],
  ['Maccabi Yavne', 'Maccabi Herzliya', 0, 1],
];
const find = (home: string, away: string) => RESULTS.find(([h, a]) => h === home && a === away);

async function main() {
  for (const t of await prisma.extTip.findMany({ where: { date: DATE } })) {
    if (!t.legs) {
      const r = find(t.homeTeam, t.awayTeam);
      const status = r && evaluateExtMarket(t.market, r[2], r[3], t.homeTeam, t.awayTeam);
      if (!r || !status) continue;
      await prisma.extTip.update({ where: { id: t.id }, data: { status, homeScore: r[2], awayScore: r[3] } });
      console.log(`SET ${t.source} ${t.homeTeam} ${r[2]}-${r[3]} ${t.market}: ${t.status} -> ${status}`);
      continue;
    }
    let changed = false;
    const legs = (JSON.parse(t.legs) as ExtLeg[]).map((l) => {
      const r = find(l.homeTeam, l.awayTeam);
      const status = r && evaluateExtMarket(l.market, r[2], r[3], l.homeTeam, l.awayTeam);
      if (!r || !status) return l;
      changed = true;
      console.log(`SET ${t.source} leg ${l.homeTeam} ${r[2]}-${r[3]} ${l.market}: ${l.status} -> ${status}`);
      return { ...l, status: status as ExtLeg['status'], homeScore: r[2], awayScore: r[3] };
    });
    if (!changed) continue;
    const status = legs.some((l) => l.status === 'LOSS') ? 'LOSS' : legs.every((l) => l.status === 'WIN') ? 'WIN' : 'PENDING';
    await prisma.extTip.update({ where: { id: t.id }, data: { status, legs: JSON.stringify(legs) } });
    console.log(`TICKET ${t.source} ${t.date}: ${t.status} -> ${status}`);
  }

  const double = await prisma.betDouble.findUnique({ where: { date: DATE }, include: { selections: true } });
  if (!double) return;
  const statuses: string[] = [];
  for (const s of double.selections) {
    const r = find(s.homeTeam, s.awayTeam);
    if (!r) {
      statuses.push(s.resultStatus);
      continue;
    }
    const status = evaluateSelection({ market: s.market, line: s.line, homeScore: r[2], awayScore: r[3] });
    await prisma.betSelection.update({ where: { id: s.id }, data: { homeScore: r[2], awayScore: r[3], resultStatus: status } });
    console.log(`SET BetMines ${s.homeTeam} ${r[2]}-${r[3]} ${s.market}: ${s.resultStatus} -> ${status}`);
    statuses.push(status);
  }
  const status = evaluateDouble(statuses as Parameters<typeof evaluateDouble>[0]);
  await prisma.betDouble.update({ where: { id: double.id }, data: { status } });
  console.log(`TICKET BetMines Double ${DATE}: ${double.status} -> ${status}`);
}

main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
