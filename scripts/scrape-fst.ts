// scripts/scrape-fst.ts
// Run with: npm run scrape:fst
import { scrapeFstBetOfTheDay } from '../src/lib/scraper/freesupertips';
import { fetchFixtures, findKickoff } from '../src/lib/scraper/betminesKickoffs';
import { zagrebTime } from '../src/lib/scraper/footyaccumulators';
import { saveFstTip } from '../src/lib/services/fstService';
import { reportScrapeFailure } from '../src/lib/services/scrapeAlertService';

async function main() {
  console.log('╔════════════════════════════════════════╗');
  console.log('║  FreeSuperTips Bet of the Day Scraper  ║');
  console.log('╚════════════════════════════════════════╝');
  console.log(`  Date: ${new Date().toLocaleDateString('en-GB')}\n`);

  console.log('  Scraping freesupertips.com...');
  const tip = await scrapeFstBetOfTheDay();

  if (!tip) {
    throw new Error('Bet of the Day not found on the page (details in the log above)');
  }

  // The card shows a time but no date, and around holidays the tip is published days ahead (24 Dec 2026 for a match on the
  // 26th). Stored under the wrong day it can never be settled, so the day comes from the fixture lists.
  const kickoffMs = findKickoff(tip.homeTeam, tip.awayTeam, await fetchFixtures(tip.date, 4), Date.parse(tip.date));
  if (kickoffMs !== null) {
    const iso = new Date(kickoffMs).toISOString();
    tip.date = iso.slice(0, 10);
    tip.kickoff = zagrebTime(iso);
  } else {
    console.log('  ⚠ Match not found in ESPN/Zulubet — stored under today, the date may be wrong.');
  }

  console.log(`  ✓ Found tip for ${tip.date}:`);
  console.log(`     ${tip.homeTeam} vs ${tip.awayTeam}`);
  console.log(`     Pick: ${tip.pick}`);
  console.log(`     Market: ${tip.market}`);
  console.log(`     Kickoff: ${tip.kickoff}`);

  const { saved, alreadyExists } = await saveFstTip(tip);

  if (alreadyExists) {
    console.log(`\n  ℹ Already have FST tip for ${tip.date} — skipping.`);
  } else if (saved) {
    console.log(`\n  ✓ FST tip saved for ${tip.date}`);
  }
}

main().catch(async (err) => {
  console.error('✗ scrape-fst failed:', err);
  await reportScrapeFailure('FST', err);
  process.exit(1);
});
