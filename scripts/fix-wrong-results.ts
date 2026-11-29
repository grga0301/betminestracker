// One-off (2026-11-29): corrects stored results that belong to another match (youth / women's match, a score taken before the
// match was over, a 0-0 placeholder, extra time). Every new score was confirmed by at least two independent sources.
// Dry run by default; --apply writes. A row is touched only if it still holds exactly the expected old value; if any row
// differs, nothing at all is written. FIX_SNAPSHOT=<dir> checks the plan against saved API replies instead of the database.
import { readFileSync } from 'fs';
import { prisma } from '../src/lib/db/prisma';
import { evaluateExtMarket } from '../src/lib/services/extTipEvaluator';
import { evaluateDouble } from '../src/lib/services/resultEvaluator';
import type { ExtLeg } from '../src/lib/scraper/tiporacle';

type Status = 'WIN' | 'LOSS';
type Score = [number, number];
/** `from: null` = the leg was never settled. `home` picks the leg of a multi-match ticket. */
interface Fix { id: number; home: string; from: Score | null; to: Score; status: Status }

const f = (id: number, home: string, from: Score | null, to: Score, status: Status): Fix => ({ id, home, from, to, status });

const EXT: (Fix & { source: string })[] = (
  [
    ['BETMINES_RISK', f(1926, 'Slavia Praha', [1, 2], [0, 1], 'LOSS')],
    ['FOOTBALLPARK', f(603, 'Bayern München', [3, 3], [2, 2], 'LOSS')],
    ['FOOTYACCA', f(600, 'Bayern München', [3, 3], [2, 2], 'LOSS')],
    ['FOOTYACCA', f(1412, 'Manchester United', [1, 0], [4, 4], 'LOSS')],
    ['FOOTYACCA_BTTS', f(1221, 'RB Leipzig', [1, 2], [2, 3], 'WIN')],
    ['FOOTYACCA_BTTS', f(601, 'Real Betis', [1, 4], [1, 0], 'LOSS')],
    ['FOOTYACCA_BTTS', f(601, 'Bayern München', [3, 3], [2, 2], 'WIN')],
    ['FOOTYACCA_BTTS', f(46, 'Montenegro', [1, 1], [0, 0], 'LOSS')],
    ['FOOTYACCA_OVER25', f(1235, 'RB Leipzig', [1, 2], [2, 3], 'WIN')],
    ['FOOTYACCA_OVER25', f(1235, 'Viking', [5, 0], [4, 1], 'WIN')],
    ['FOOTYACCA_OVER25', f(1235, 'Porto', [3, 1], [4, 1], 'WIN')],
    ['FOOTYACCA_OVER25', f(602, 'Bayern München', [3, 3], [2, 2], 'WIN')],
    ['FOOTYACCA_OVER25', f(602, 'Real Betis', [1, 4], [1, 0], 'LOSS')],
    ['FOOTYACCA_OVER25', f(586, 'Liverpool', [0, 0], [4, 3], 'WIN')],
    ['FOOTYACCA_OVER25', f(586, 'Blackpool', null, [2, 0], 'LOSS')], // keeps the ticket LOSS once Liverpool is a WIN
    ['FOOTYACCA_OVER25', f(438, 'Slovan Bratislava', [1, 0], [0, 3], 'WIN')],
    ['FOOTYACCA_OVER25', f(413, 'Internazionale', [1, 1], [3, 4], 'WIN')],
    ['FOOTYACCA_OVER25', f(47, 'Montenegro', [1, 1], [0, 0], 'LOSS')],
    ['TIPORACLE', f(1179, 'Shakhtar Donetsk', [1, 3], [0, 1], 'WIN')],
    ['TIPORACLE', f(582, 'Fenerbahçe', [1, 3], [2, 2], 'LOSS')],
    ['TIPORACLE', f(409, 'Arsenal', [2, 3], [3, 0], 'WIN')],
    ['ZULUBET', f(604, 'Bayern München', [3, 3], [2, 2], 'LOSS')],
  ] as [string, Fix][]
).map(([source, fix]) => ({ source, ...fix }));

// FreeSuperTips. Statuses are written as listed: for "Double Chance" picks the market label alone would mislead.
const FST: Fix[] = [
  f(73, 'Galatasaray', [0, 1], [1, 4], 'WIN'), // Barcelona over 2.5 team goals
  f(61, 'England', [0, 0], [1, 2], 'WIN'), // BTTS
  f(57, 'Norway', [0, 0], [1, 1], 'LOSS'), // 90 minutes (1-2 after extra time)
  f(52, 'Portugal', [0, 0], [0, 1], 'LOSS'), // Portugal win or draw
  f(27, 'Mexico', [1, 0], [2, 0], 'WIN'), // Mexico to win to nil
  f(19, 'Netherlands', [0, 0], [0, 1], 'LOSS'), // Netherlands to win to nil
  f(4, 'Chelsea', [0, 0], [2, 1], 'LOSS'), // Tottenham win or draw
];

// BetMines Double selections (90-minute scores).
const SELECTIONS: Fix[] = [
  f(114, 'Norway', [1, 2], [1, 1], 'WIN'), // Over 1.5
  f(90, 'Germany', [2, 1], [1, 1], 'LOSS'), // Home
  f(58, 'Qatar', [0, 1], [1, 1], 'LOSS'), // Away
  f(35, 'Croatia', [0, 1], [0, 2], 'WIN'), // Under 3.5
  f(29, 'AIK', [0, 2], [0, 3], 'WIN'), // Over 2.5
];

const apply = process.argv.includes('--apply');
const snapshot = process.env.FIX_SNAPSHOT;
const read = (file: string) => JSON.parse(readFileSync(`${snapshot}/${file}.json`, 'utf8'));

const problems: string[] = [];
let changes = 0;
const same = (h: number | null | undefined, a: number | null | undefined, s: Score | null) =>
  s ? h === s[0] && a === s[1] : h == null && a == null;
const show = (h: number | null | undefined, a: number | null | undefined) => (h == null ? '?-?' : `${h}-${a}`);

/** 'change' | 'done' (already correct) | 'problem' */
function check(label: string, fix: Fix, home: string, h: number | null, a: number | null, status: string) {
  if (home !== fix.home) { problems.push(`${label}: expected ${fix.home}, found ${home}`); return 'problem'; }
  if (same(h, a, fix.to) && status === fix.status) { console.log(`= ${label} ${home}: already ${show(h, a)} ${status}`); return 'done'; }
  if (!same(h, a, fix.from)) { problems.push(`${label} ${home}: expected ${show(fix.from?.[0], fix.from?.[1])}, found ${show(h, a)} ${status}`); return 'problem'; }
  changes++;
  console.log(`~ ${label} ${home}: ${show(h, a)} ${status} → ${fix.to[0]}-${fix.to[1]} ${fix.status}`);
  return 'change';
}

async function main() {
  console.log(apply && !snapshot ? 'APPLY' : 'DRY RUN (nothing is written)');
  const writes: (() => any)[] = [];

  // ── ExtTip ──
  for (const id of [...new Set(EXT.map((x) => x.id))]) {
    const fixes = EXT.filter((x) => x.id === id);
    const row: any = snapshot
      ? read(`ext_${fixes[0].source}`).tips.find((t: any) => t.id === id)
      : await prisma.extTip.findUnique({ where: { id } });
    if (!row || row.source !== fixes[0].source) { problems.push(`ext #${id}: not found as ${fixes[0].source}`); continue; }
    const label = `ext #${id} ${row.source} ${row.date}`;

    if (!row.legs) {
      const fix = fixes[0];
      const local = evaluateExtMarket(row.market, fix.to[0], fix.to[1], row.homeTeam, row.awayTeam);
      if (local && local !== fix.status) problems.push(`${label}: rules say ${local}, list says ${fix.status}`);
      if (check(label, fix, row.homeTeam, row.homeScore, row.awayScore, row.status) === 'change') {
        writes.push(() => prisma.extTip.update({ where: { id }, data: { homeScore: fix.to[0], awayScore: fix.to[1], status: fix.status } }));
      }
      continue;
    }

    const legs: ExtLeg[] = typeof row.legs === 'string' ? JSON.parse(row.legs) : row.legs;
    let changed = false;
    for (const fix of fixes) {
      const leg = legs.find((l) => l.homeTeam === fix.home);
      if (!leg) { problems.push(`${label}: no leg ${fix.home}`); continue; }
      const local = evaluateExtMarket(leg.market, fix.to[0], fix.to[1], leg.homeTeam, leg.awayTeam);
      if (local !== fix.status) problems.push(`${label} ${fix.home}: rules say ${local}, list says ${fix.status}`);
      if (check(label, fix, leg.homeTeam, leg.homeScore, leg.awayScore, leg.status) === 'change') {
        Object.assign(leg, { homeScore: fix.to[0], awayScore: fix.to[1], status: fix.status });
        changed = true;
      }
    }
    const status = legs.some((l) => l.status === 'LOSS') ? 'LOSS' : legs.every((l) => l.status === 'WIN') ? 'WIN' : 'PENDING';
    if (!changed) continue;
    console.log(`  ticket ${row.status} → ${status}`);
    writes.push(() => prisma.extTip.update({ where: { id }, data: { status, legs: JSON.stringify(legs) } }));
  }

  // ── FstTip ──
  for (const fix of FST) {
    const row: any = snapshot ? read('fst').tips.find((t: any) => t.id === fix.id) : await prisma.fstTip.findUnique({ where: { id: fix.id } });
    if (!row) { problems.push(`fst #${fix.id}: not found`); continue; }
    if (check(`fst #${fix.id} ${row.date} "${row.pick}"`, fix, row.homeTeam, row.homeScore, row.awayScore, row.status) === 'change') {
      writes.push(() => prisma.fstTip.update({ where: { id: fix.id }, data: { homeScore: fix.to[0], awayScore: fix.to[1], status: fix.status } }));
    }
  }

  // ── BetMines Double ──
  for (const fix of SELECTIONS) {
    const double: any = snapshot
      ? read('doubles').doubles.find((d: any) => d.selections.some((s: any) => s.id === fix.id))
      : (await prisma.betSelection.findUnique({ where: { id: fix.id }, include: { double: { include: { selections: true } } } }))?.double;
    const sel = double?.selections.find((s: any) => s.id === fix.id);
    if (!sel) { problems.push(`selection #${fix.id}: not found`); continue; }
    const label = `selection #${fix.id} (double #${double.id} ${double.date}, ${sel.market})`;
    if (check(label, fix, sel.homeTeam, sel.homeScore, sel.awayScore, sel.resultStatus) !== 'change') continue;
    const status = evaluateDouble(double.selections.map((s: any) => (s.id === fix.id ? fix.status : s.resultStatus)));
    console.log(`  double ${double.status} → ${status}`);
    writes.push(() => prisma.betSelection.update({ where: { id: fix.id }, data: { homeScore: fix.to[0], awayScore: fix.to[1], resultStatus: fix.status } }));
    writes.push(() => prisma.betDouble.update({ where: { id: double.id }, data: { status } }));
  }

  console.log(`\n${changes} change(s), ${problems.length} problem(s)`);
  if (problems.length > 0) {
    for (const p of problems) console.log(`! ${p}`);
    console.log('Nothing written.');
    process.exit(1);
  }
  if (apply && !snapshot) {
    await prisma.$transaction(writes.map((w) => w()));
    console.log(`Written: ${writes.length} update(s).`);
  }
  await prisma.$disconnect();
}

main().catch((e) => {
  console.error('✗ fix-wrong-results failed:', e);
  process.exit(1);
});
