// scripts/resolve.ts
// Run with: npm run resolve
// Checks pending doubles and updates results

import { giveUpOldPending } from '../src/lib/services/unresolvedService';
import { withLossStreakAlert } from '../src/lib/services/streakAlertService';
import { PrismaClient } from '@prisma/client';
import { scrapeResultsFromDailyPage, scrapeMatchResult } from '../src/lib/scraper/betmines';
import { lookupDay } from '../src/lib/matchTime';
import { evaluateDouble } from '../src/lib/services/resultEvaluator';
import { evaluateStrict } from '../src/lib/services/geminiEvaluator';
import { MATCH_DURATION_MS, checkAgainstExtraTime, fetchScoreFromSportsDB, teamsMatch } from '../src/lib/services/fstResultFetcher';

type DailyResult = { homeTeam: string; awayTeam: string; homeScore: number; awayScore: number };

function findScore(daily: DailyResult[], home: string, away: string): { homeScore: number; awayScore: number } | null {
  const r = daily.find((r) => teamsMatch(r.homeTeam, home) && teamsMatch(r.awayTeam, away));
  return r ? { homeScore: r.homeScore, awayScore: r.awayScore } : null;
}

const prisma = new PrismaClient();

async function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

async function main() {
  console.log('╔════════════════════════════════════════╗');
  console.log('║   BetMines Double Tracker - RESOLVER   ║');
  console.log('╚════════════════════════════════════════╝');
  console.log(`  Date: ${new Date().toLocaleDateString('en-GB')}\n`);

  try {
    const pending = await prisma.betDouble.findMany({
      where: { status: 'PENDING' },
      include: { selections: true },
      orderBy: { date: 'asc' },
    });

    if (pending.length === 0) {
      console.log('✓ No pending doubles. All done!\n');
      process.exit(0);
    }

    console.log(`Found ${pending.length} pending double(s)\n`);

    // Load today's results from daily page once (single browser session)
    console.log('  📡 Fetching results from betmines daily page...');
    const dailyResults = await scrapeResultsFromDailyPage();
    console.log(`  ✓ Found ${dailyResults.length} result(s) on daily page\n`);

    for (const double of pending) {
      console.log(`─── Double ${double.id} (${double.date}) ───`);

      for (const sel of double.selections) {
        if (sel.resultStatus !== 'PENDING') {
          console.log(`  ✓ ${sel.homeTeam} vs ${sel.awayTeam} → already ${sel.resultStatus}`);
          continue;
        }

        // Skip until the match can be over (now that kickoffs are exact, 110 min would still fall into stoppage time)
        if (sel.kickoff) {
          const kickoffMs = new Date(sel.kickoff).getTime();
          const matchEndMs = kickoffMs + MATCH_DURATION_MS;
          if (Date.now() < matchEndMs) {
            const minsLeft = Math.ceil((matchEndMs - Date.now()) / 60000);
            console.log(`  ⏳ ${sel.homeTeam} vs ${sel.awayTeam} — match not finished yet (~${minsLeft} min left)`);
            continue;
          }
        }

        console.log(`  🔍 Checking: ${sel.homeTeam} vs ${sel.awayTeam}...`);

        const day = lookupDay(double.date, sel.kickoff);
        let score: { homeScore: number; awayScore: number } | null = null;

        // 1. Try daily page results first (only --with-score elements = finished matches)
        score = findScore(dailyResults, sel.homeTeam, sel.awayTeam);
        if (score) {
          console.log(`     ✓ Found on daily page: ${score.homeScore}-${score.awayScore}`);
        } else {
          // 2. Fallback: scrape football-results page
          console.log(`     Not on daily page, trying football-results...`);
          for (let attempt = 1; attempt <= 3; attempt++) {
            const candidate = await scrapeMatchResult(sel.homeTeam, sel.awayTeam);
            // Reject 0-0 from the fallback scraper — it's ambiguous (could be pre-match)
            if (candidate && (candidate.homeScore > 0 || candidate.awayScore > 0)) {
              score = candidate;
              break;
            }
            if (attempt < 3) {
              console.log(`     Attempt ${attempt} returned no usable score, retrying in 3s...`);
              await sleep(3000);
            }
          }
        }

        // The BetMines pages do not say how long a match lasted; bets settle at 90 minutes.
        if (score) {
          score = await checkAgainstExtraTime(score, sel.homeTeam, sel.awayTeam, day);
          if (!score) {
            console.log(`  ⏳ Went to extra time and the 90-minute score is unknown — keeping PENDING`);
            continue;
          }
        }

        if (!score) {
          // 3. Fallback: TheSportsDB + ESPN + SofaScore
          console.log(`     Trying TheSportsDB / ESPN / SofaScore...`);
          score = await fetchScoreFromSportsDB(sel.homeTeam, sel.awayTeam, day, sel.kickoff ? new Date(sel.kickoff).getTime() : undefined);
          if (score) {
            console.log(`     ✓ External API: ${score.homeScore}-${score.awayScore}`);
          }
        }

        if (!score) {
          console.log(`  ⏳ Result not found — keeping PENDING`);
          continue;
        }

        const resultStatus = await evaluateStrict(
          sel.market,
          sel.homeTeam,
          sel.awayTeam,
          score.homeScore,
          score.awayScore,
          sel.line,
        );

        if (!resultStatus) {
          console.log(`  ⏳ Could not settle "${sel.market}" — keeping PENDING`);
          continue;
        }

        // Not if it was settled by hand while this run was going on.
        await prisma.betSelection.updateMany({
          where: { id: sel.id, resultStatus: 'PENDING' },
          data: {
            homeScore: score.homeScore,
            awayScore: score.awayScore,
            resultStatus,
          },
        });

        const icon = resultStatus === 'WIN' ? '🟢' : resultStatus === 'LOSS' ? '🔴' : '⚫';
        console.log(
          `  ${icon} ${sel.homeTeam} vs ${sel.awayTeam}: ` +
          `${score.homeScore}-${score.awayScore} → ${resultStatus}`
        );
        console.log(`     Market: ${sel.market}`);
      }

      // Re-evaluate double
      const updatedSelections = await prisma.betSelection.findMany({
        where: { doubleId: double.id },
      });

      const statuses = updatedSelections.map((s) => s.resultStatus as any);
      const newStatus = evaluateDouble(statuses);

      if (newStatus !== 'PENDING') {
        await prisma.betDouble.updateMany({
          where: { id: double.id, status: 'PENDING' },
          data: { status: newStatus },
        });

        const icon = newStatus === 'WIN' ? '🏆' : '❌';
        console.log(`\n  ${icon} Double ${double.id} → ${newStatus} (×${double.totalOdds.toFixed(2)})\n`);
      } else {
        console.log(`\n  ⏳ Double ${double.id} still PENDING\n`);
      }
    }

    // Summary
    const allDoubles = await prisma.betDouble.findMany({
      orderBy: { date: 'desc' },
      select: { status: true, date: true, totalOdds: true },
    });
    const wins = allDoubles.filter((d) => d.status === 'WIN').length;
    const losses = allDoubles.filter((d) => d.status === 'LOSS').length;
    const stillPending = allDoubles.filter((d) => d.status === 'PENDING').length;

    console.log('─────────────────────────────────────────');
    console.log(`Summary: ${wins}W / ${losses}L / ${stillPending} pending`);
    if (wins + losses > 0) {
      const wr = ((wins / (wins + losses)) * 100).toFixed(1);
      console.log(`Win rate: ${wr}%`);
    }

    const resolved = allDoubles.filter((d) => d.status !== 'PENDING');
    let lossStreak = 0;
    for (const d of resolved) {
      if (d.status === 'LOSS') lossStreak++;
      else break;
    }
    console.log(`Current loss streak: ${lossStreak}`);

    console.log('\n  Open https://betminestracker.vercel.app to view updated results');
  } catch (err) {
    console.error('✗ Resolve failed:', err);
    process.exit(1);
  } finally {
    await prisma.$disconnect();
  }
}

withLossStreakAlert(async () => { await main(); await giveUpOldPending(); });
