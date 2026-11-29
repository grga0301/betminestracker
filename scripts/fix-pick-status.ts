// One-off (2026-11-29): FreeSuperTips tips judged by their market label instead of the pick, plus one goalscorer tip stored
// as VOID. Scores are unchanged and confirmed by ESPN + TheSportsDB / Zulubet (Messi scored: ESPN, Sky Sports, Sports Mole).
// Dry run by default; --apply writes, all or nothing, and only rows that still hold the expected score and old status.
// FIX_SNAPSHOT=<dir> checks the plan against a saved /api/fst/tips reply (<dir>/fst.json) instead of the database.
import { readFileSync } from 'fs';
import { prisma } from '../src/lib/db/prisma';
import { evaluateStrict } from '../src/lib/services/geminiEvaluator';

type Status = 'WIN' | 'LOSS' | 'VOID';
const FIXES: { id: number; home: string; score: string; from: Status; to: Status }[] = [
  { id: 72, home: 'Coventry', score: '4-1', from: 'LOSS', to: 'WIN' }, // Coventry double chance
  { id: 42, home: 'Paraguay', score: '0-0', from: 'WIN', to: 'VOID' }, // Australia draw no bet
  { id: 56, home: 'Spain', score: '2-1', from: 'WIN', to: 'LOSS' }, // Spain to win to nil
  { id: 32, home: 'Austria', score: '3-1', from: 'WIN', to: 'LOSS' }, // Austria to win to nil
  { id: 24, home: 'Netherlands', score: '2-1', from: 'WIN', to: 'LOSS' }, // Netherlands to win to nil
  { id: 53, home: 'Argentina', score: '3-2', from: 'VOID', to: 'WIN' }, // Messi to score anytime (83')
];

const apply = process.argv.includes('--apply');
const snapshot = process.env.FIX_SNAPSHOT;

async function main() {
  console.log(apply && !snapshot ? 'APPLY' : 'DRY RUN (nothing is written)');
  delete process.env.GEMINI_API_KEY; // the new statuses must follow from the local rules (or be listed as manual)
  const problems: string[] = [];
  const todo: typeof FIXES = [];

  for (const fix of FIXES) {
    const row: any = snapshot
      ? JSON.parse(readFileSync(`${snapshot}/fst.json`, 'utf8')).tips.find((t: any) => t.id === fix.id)
      : await prisma.fstTip.findUnique({ where: { id: fix.id } });
    if (!row || row.homeTeam !== fix.home || `${row.homeScore}-${row.awayScore}` !== fix.score) {
      problems.push(`fst #${fix.id}: expected ${fix.home} ${fix.score}, found ${row ? `${row.homeTeam} ${row.homeScore}-${row.awayScore}` : 'nothing'}`);
      continue;
    }
    const rule = await evaluateStrict(row.market, row.homeTeam, row.awayTeam, row.homeScore, row.awayScore, null, row.pick);
    if (rule && rule !== fix.to) problems.push(`fst #${fix.id}: rules say ${rule}, list says ${fix.to}`);
    const label = `fst #${fix.id} ${row.date} ${row.homeTeam} ${fix.score} ${row.awayTeam} "${row.pick}"`;
    if (row.status === fix.to) console.log(`= ${label}: already ${row.status}`);
    else if (row.status !== fix.from) problems.push(`${label}: expected ${fix.from}, found ${row.status}`);
    else {
      console.log(`~ ${label}: ${fix.from} → ${fix.to}${rule ? '' : ' (manual: goalscorer)'}`);
      todo.push(fix);
    }
  }

  console.log(`\n${todo.length} change(s), ${problems.length} problem(s)`);
  if (problems.length > 0) {
    for (const p of problems) console.log(`! ${p}`);
    console.log('Nothing written.');
    process.exit(1);
  }
  if (apply && !snapshot && todo.length > 0) {
    await prisma.$transaction(todo.map((f) => prisma.fstTip.update({ where: { id: f.id }, data: { status: f.to } })));
    console.log(`Written: ${todo.length} update(s).`);
  }
  await prisma.$disconnect();
}

main().catch((e) => {
  console.error('✗ fix-pick-status failed:', e);
  process.exit(1);
});
