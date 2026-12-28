// scripts/report-scrape-failure.ts <SOURCE...>
// Last step of the scrape workflows, for a run that broke before its scraper started (e.g. the browser would not install,
// which once stopped BetMines and FreeSuperTips unnoticed for days).
import { reportScrapeFailure } from '../src/lib/services/scrapeAlertService';

(async () => {
  for (const source of process.argv.slice(2)) await reportScrapeFailure(source, 'GitHub Actions: priprema nije uspjela, scraper nije pokrenut');
  process.exit(0);
})();
