// scripts/resolve-ft.ts — npm run resolve:ft
import { giveUpOldPending } from '../src/lib/services/unresolvedService';
import { withLossStreakAlert } from '../src/lib/services/streakAlertService';
import { getPendingFtTips, updateFtTipResult, getAllFtTips } from '../src/lib/services/ftService';
import { fetchScoreFromSportsDB, matchCanBeOver } from '../src/lib/services/fstResultFetcher';
import { matchTime } from '../src/lib/matchTime';
import { evaluateStrict } from '../src/lib/services/geminiEvaluator';

async function main() {
  console.log('╔════════════════════════════════════════╗');
  console.log('║  FreeTips.com Bet of Day - RESOLVER    ║');
  console.log('╚════════════════════════════════════════╝');
  console.log(`  Date: ${new Date().toLocaleDateString('en-GB')}\n`);

  const pending = await getPendingFtTips();

  if (pending.length === 0) {
    console.log('✓ No pending FT tips. All done!\n');
    process.exit(0);
  }

  console.log(`Found ${pending.length} pending FT tip(s)\n`);

  for (const tip of pending) {
    console.log(`─── FT Tip ${tip.date}: ${tip.homeTeam} vs ${tip.awayTeam} ───`);
    console.log(`    Pick: ${tip.pick} | Market: ${tip.market}`);

    const { date, kickoffMs } = matchTime(tip);
    if (!matchCanBeOver(date, kickoffMs)) {
      console.log('  ⏳ Match not over yet — keeping PENDING\n');
      continue;
    }

    const score = await fetchScoreFromSportsDB(tip.homeTeam, tip.awayTeam, date, kickoffMs);

    if (!score) {
      console.log('  ⏳ Result not found — keeping PENDING\n');
      continue;
    }

    const status = await evaluateStrict(
      tip.market,
      tip.homeTeam,
      tip.awayTeam,
      score.homeScore,
      score.awayScore,
      null,
      tip.pick,
    );

    if (!status) {
      console.log(`  ⏳ Could not settle "${tip.market}" / "${tip.pick}" — keeping PENDING
`);
      continue;
    }

    await updateFtTipResult(tip.id, status, score.homeScore, score.awayScore);

    const icon = status === 'WIN' ? '🟢' : status === 'LOSS' ? '🔴' : '⚫';
    console.log(`  ${icon} Result: ${score.homeScore}-${score.awayScore} → ${status}\n`);
  }

  // Summary
  const all = await getAllFtTips();
  const wins = all.filter((t) => t.status === 'WIN').length;
  const losses = all.filter((t) => t.status === 'LOSS').length;
  const stillPending = all.filter((t) => t.status === 'PENDING').length;

  console.log('─────────────────────────────────────────');
  console.log(`FT Summary: ${wins}W / ${losses}L / ${stillPending} pending`);
  if (wins + losses > 0) {
    console.log(`Win rate: ${((wins / (wins + losses)) * 100).toFixed(1)}%`);
  }

  const resolved = all.filter((t) => t.status !== 'PENDING');
  let lossStreak = 0;
  for (const t of resolved) {
    if (t.status === 'LOSS') lossStreak++;
    else break;
  }
  console.log(`Current FT loss streak: ${lossStreak}`);

}

withLossStreakAlert(async () => { await main(); await giveUpOldPending(); }).catch((err) => {
  console.error('✗ resolve-ft failed:', err);
  process.exit(1);
});
