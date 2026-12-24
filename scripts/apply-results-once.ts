// One-off (2026-12-24): final scores (90 minutes) researched by the user for tips the resolver could not settle, and,
// only with DELETE_ZULU_DUPLICATES=true, removal of Zulubet matches stored twice on one day (the later row of each pair).
// Every row is addressed by id and its teams are checked; only PENDING / UNRESOLVED rows are touched.
import { prisma } from '../src/lib/db/prisma';
import { evaluateDouble, evaluateSelection } from '../src/lib/services/resultEvaluator';
import { applyScore } from './apply-results-plan';
import { BETMINES_RESULT, DUPLICATES, EXT_RESULTS } from './apply-results-plan';

const OPEN = ['PENDING', 'UNRESOLVED'];

async function main() {
  for (const r of EXT_RESULTS) {
    const t = await prisma.extTip.findUnique({ where: { id: r.id } });
    if (!t || !OPEN.includes(t.status)) {
      console.log(`${r.id} ${r.home}: skipped (${t?.status ?? 'missing'})`);
      continue;
    }
    const data = applyScore(t, r);
    await prisma.extTip.update({ where: { id: t.id }, data });
    console.log(`${t.id} ${t.source} ${t.date} ${r.home} ${r.hs}-${r.as} ${r.away}: ${t.status} → ${data.status}`);
  }

  const b = BETMINES_RESULT;
  const s = await prisma.betSelection.findUnique({ where: { id: b.id } });
  if (!s || s.homeTeam !== b.home || s.awayTeam !== b.away || !OPEN.includes(s.resultStatus)) {
    console.log(`BetMines selection ${b.id}: skipped (${s?.resultStatus ?? 'missing'})`);
  } else {
    const status = evaluateSelection({ market: s.market, line: s.line, homeScore: b.hs, awayScore: b.as });
    await prisma.betSelection.update({ where: { id: s.id }, data: { homeScore: b.hs, awayScore: b.as, resultStatus: status } });
    const all = await prisma.betSelection.findMany({ where: { doubleId: s.doubleId } });
    const double = evaluateDouble(all.map((x) => x.resultStatus as Parameters<typeof evaluateDouble>[0][number]));
    await prisma.betDouble.update({ where: { id: s.doubleId }, data: { status: double } });
    console.log(`BetMines ${b.home} ${b.hs}-${b.as} ${b.away}: ${status} (double ${double})`);
  }

  if (process.env.DELETE_ZULU_DUPLICATES !== 'true') return;
  for (const [keep, drop] of DUPLICATES) {
    const [k, d] = await Promise.all([keep, drop].map((id) => prisma.extTip.findUnique({ where: { id } })));
    const same = k && d && k.source === 'ZULUBET' && d.source === 'ZULUBET' && k.date === d.date && k.homeTeam === d.homeTeam && k.awayTeam === d.awayTeam && k.market === d.market;
    if (!same) {
      console.log(`duplicate ${drop}: skipped (not a copy of ${keep})`);
      continue;
    }
    console.log(`deleting duplicate: ${JSON.stringify(d)}`); // full row in the log, so it can be restored
    await prisma.extTip.delete({ where: { id: drop } });
  }
}

main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
