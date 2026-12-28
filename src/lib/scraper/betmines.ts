// src/lib/scraper/betmines.ts
// Scrapes today's football double from https://betmines.com/daily-bets-football

import { chromium, Browser, Page } from 'playwright';
import type { ScrapedDouble, ScrapedSelection } from '../types';

const BETMINES_URL = 'https://betmines.com/daily-bets-football';

function getTodayString(): string {
  return new Date().toISOString().slice(0, 10);
}

function extractCountry(league: string): string {
  const known: Record<string, string> = {
    premier: 'England',
    bundesliga: 'Germany',
    laliga: 'Spain',
    ligue: 'France',
    serie: 'Italy',
    champions: 'Europe',
    allsvenskan: 'Sweden',
    superettan: 'Sweden',
    ettan: 'Sweden',
    eliteserien: 'Norway',
    veikkausliiga: 'Finland',
  };
  const lower = league.toLowerCase();
  for (const [key, country] of Object.entries(known)) {
    if (lower.includes(key)) return country;
  }
  return 'Unknown';
}

function parseKickoffISO(timeStr: string): string {
  // timeStr is "15:30" — combine with today's date
  const today = getTodayString();
  const [h, m] = timeStr.split(':').map(Number);
  if (isNaN(h) || isNaN(m)) return new Date().toISOString();
  return new Date(`${today}T${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:00`).toISOString();
}

/**
 * Converts betmines market label + pick into our internal market string and line.
 * Examples:
 *   "BTTS" + "Yes"    → { market: "BTTS",   line: null }
 *   "BTTS" + "No"     → { market: "No BTTS", line: null }
 *   "Number of goals" + "+2.5" → { market: "Over 2.5", line: 2.5 }
 *   "Number of goals" + "-2.5" → { market: "Under 2.5", line: 2.5 }
 *   "1X2" + "1"       → { market: "Home",   line: null }
 *   "1X2" + "X"       → { market: "Draw",   line: null }
 *   "1X2" + "2"       → { market: "Away",   line: null }
 */
function resolveMarket(marketLabel: string, pick: string): { market: string; line: number | null } {
  const ml = marketLabel.toLowerCase();
  const pk = pick.trim();

  if (ml.includes('btts') || ml.includes('both teams')) {
    return { market: pk.toLowerCase() === 'no' ? 'No BTTS' : 'BTTS', line: null };
  }

  if (ml.includes('number of goals') || ml.includes('goals') || ml.includes('over') || ml.includes('under')) {
    const isUnder = pk.startsWith('-') || ml.includes('under');
    const lineVal = parseFloat(pk.replace(/[+-]/g, ''));
    const line = isNaN(lineVal) ? null : lineVal;
    const direction = isUnder ? 'Under' : 'Over';
    return { market: line !== null ? `${direction} ${line}` : marketLabel, line };
  }

  if (ml.includes('1x2') || ml.includes('result')) {
    const map: Record<string, string> = { '1': 'Home', 'x': 'Draw', '2': 'Away' };
    return { market: map[pk.toLowerCase()] || pk, line: null };
  }

  if (ml.includes('double chance')) {
    return { market: pk || 'Double Chance', line: null };
  }

  if (ml.includes('asian handicap') || ml.includes('handicap')) {
    const lineVal = parseFloat(pk.replace(/[^0-9.-]/g, ''));
    return { market: `Asian Handicap ${pk}`, line: isNaN(lineVal) ? null : lineVal };
  }

  return { market: marketLabel || pick, line: null };
}

/** What could not be read from a match row, or null. Such a ticket is reported and typed in by hand, never filled with a guess. */
export function missingPart(s: { homeTeam: string; awayTeam: string; marketLabel: string; pick: string; odd: number | null }): string | null {
  const match = `${s.homeTeam} vs ${s.awayTeam}`;
  if (s.odd === null) return `no odds for ${match}`;
  const btts = /btts|both teams/i.test(s.marketLabel); // without its Yes/No it would be read as Yes
  return !resolveMarket(s.marketLabel, s.pick).market || (btts && !s.pick.trim()) ? `no bet for ${match}` : null;
}

function looksLikeBetMines(html: string): boolean {
  return !/Just a moment|unable to access betmines/i.test(html) && html.includes('daily-bet-fixture');
}

/** Best-effort log of the Scrape.do account state (remaining credits), to spot quota/token problems. */
async function logScrapeDoUsage(token: string): Promise<void> {
  try {
    const res = await fetch(`https://api.scrape.do/info?token=${token}`, { signal: AbortSignal.timeout(15_000) });
    const text = (await res.text()).replace(/\s+/g, ' ').slice(0, 300);
    console.log(`[Scraper] Scrape.do account info (HTTP ${res.status}): ${text}`);
  } catch (e) {
    console.log(`[Scraper] Scrape.do account info unavailable: ${(e as Error).message}`);
  }
}

/** One Scrape.do request with the given option set; returns HTML or throws a short reason. */
async function scrapeDoOnce(token: string, opts: Record<string, string>): Promise<string> {
  const params = new URLSearchParams({ token, url: BETMINES_URL, ...opts });
  const res = await fetch(`https://api.scrape.do/?${params}`, { signal: AbortSignal.timeout(100_000) });
  const html = await res.text();
  if (!res.ok) throw new Error(`HTTP ${res.status}: ${html.slice(0, 160).replace(/\s+/g, ' ')}`);
  if (!looksLikeBetMines(html)) {
    const title = html.match(/<title>([^<]*)/)?.[1] ?? '(no title)';
    throw new Error(`no fixtures (${html.length} bytes, title "${title}")`);
  }
  return html;
}

/** Fallback: r.jina.ai with its browser engine (free; sometimes passes where others fail). */
async function fetchViaJina(): Promise<string> {
  const headers: Record<string, string> = { 'X-Return-Format': 'html', 'X-Engine': 'browser', 'X-Wait-For-Selector': '.daily-bet-fixture-content' };
  if (process.env.JINA_API_KEY) headers.Authorization = `Bearer ${process.env.JINA_API_KEY}`;
  const res = await fetch(`https://r.jina.ai/${BETMINES_URL}`, { headers, signal: AbortSignal.timeout(90_000) });
  const html = await res.text();
  if (!res.ok) throw new Error(`HTTP ${res.status}: ${html.slice(0, 160).replace(/\s+/g, ' ')}`);
  if (!looksLikeBetMines(html)) throw new Error(`no fixtures (${html.length} bytes)`);
  return html;
}

/**
 * Fetches the rendered daily page. Tries a chain of strategies (several Scrape.do option sets, then Jina; the cheaper no-super call goes first because it worked when super+render hit ROTATION_FAILED)
 * and returns the first HTML that really contains the fixtures, so nothing wrong is ever saved.
 * Each Scrape.do call costs credits (~25 with super+render), so the chain is capped.
 */
export async function fetchBetMinesViaScrapeDo(token: string): Promise<string> {
  await logScrapeDoUsage(token);
  const base = { render: 'true', timeout: '60000' };
  const strategies: { name: string; run: () => Promise<string> }[] = [
    { name: 'scrape.do render (no super)', run: () => scrapeDoOnce(token, { ...base, customWait: '4000' }) },
    { name: 'scrape.do super+render+waitSelector', run: () => scrapeDoOnce(token, { ...base, super: 'true', waitSelector: '.daily-bet-fixture-content', customWait: '2000' }) },
    { name: 'scrape.do super+render, long wait', run: () => scrapeDoOnce(token, { ...base, super: 'true', customWait: '6000' }) },
    { name: 'scrape.do super+render, geo gb', run: () => scrapeDoOnce(token, { ...base, super: 'true', geoCode: 'gb', customWait: '4000' }) },
    { name: 'jina browser engine', run: fetchViaJina },
  ];
  const errors: string[] = [];
  for (const [i, st] of strategies.entries()) {
    try {
      console.log(`[Scraper] Strategy ${i + 1}/${strategies.length}: ${st.name} …`);
      const html = await st.run();
      console.log(`[Scraper] Strategy ${i + 1} OK (${html.length} bytes).`);
      return html;
    } catch (e) {
      const msg = `${st.name}: ${(e as Error).message}`;
      console.log(`[Scraper] ✗ ${msg}`);
      errors.push(msg);
      await new Promise((r) => setTimeout(r, 4000));
    }
  }
  throw new Error(`All fetch strategies failed — ${errors.join(' | ')}`.slice(0, 1500));
}

export type DailyKind = 'double' | 'risk';

/**
 * Extracts one ticket from the rendered page: the "Double" or the "Risk" section (same markup: a card with an H2,
 * then one <ul> per match and a "Total odd" row).
 */
async function extractSection(page: Page, kind: DailyKind): Promise<ScrapedDouble | null> {
  const raw = await page.evaluate((prefix: string) => {
    // 1. Find the section via its H2 label
    const heading = Array.from(document.querySelectorAll('h2, h3'))
      .find((h) => h.textContent?.trim().toLowerCase().startsWith(prefix));

    // Fallback (Double only): find the container that holds exactly 2 fixture ULs
    let container: Element | null = heading?.parentElement ?? null;
    if (!container && prefix === 'double') {
      const allFixtures = Array.from(document.querySelectorAll('.daily-bet-fixture-content'));
      if (allFixtures.length >= 2) {
        const parent = allFixtures[0].closest('section, div, article');
        if (parent) container = parent;
      }
    }
    if (!container) return null;

    // 2. Collect total odds
    const totalOddsUL = Array.from(container.querySelectorAll(':scope > ul'))
      .find((ul) => ul.textContent?.includes('Total odd'));
    const totalOddsText = totalOddsUL?.textContent || '';
    const totalOddsMatch = totalOddsText.match(/([\d]+\.[\d]+)\s*$/);
    const totalOdds = totalOddsMatch ? parseFloat(totalOddsMatch[1]) : 0;

    // 3. Collect each match UL (those containing a fixture)
    const matchULs = Array.from(container.querySelectorAll(':scope > ul'))
      .filter((ul) => ul.querySelector('.daily-bet-fixture-content'));

    const selections = matchULs.flatMap((ul) => {
      // A <ul> holds a league header and one or more fixture rows
      const leagueEl = ul.querySelector('.daily-bet-league-header');
      const league = (leagueEl?.textContent || '').trim().replace(/\s+/g, ' ');

      return Array.from(ul.querySelectorAll('.daily-bet-fixture-content')).map((fixture) => {
        const teamImgs = Array.from(fixture.querySelectorAll('img[alt^="Logo of"]'));
        const homeTeam = (teamImgs[0]?.getAttribute('alt') || '').replace('Logo of ', '').trim();
        const awayTeam = (teamImgs[1]?.getAttribute('alt') || '').replace('Logo of ', '').trim();
        if (!homeTeam || !awayTeam) return null;

        // Kickoff time from the parent fixture-row
        const fixtureRow = fixture.closest('.daily-bet-fixture-row');
        const rowText = (fixtureRow?.textContent || '').trim();
        const timeMatch = rowText.match(/^(\d{1,2}:\d{2})/);
        const kickoffRaw = timeMatch ? timeMatch[1] : '';

        // Market + pick + odd from the fixture text
        const lines = (fixture.textContent || '')
          .trim()
          .split('\n')
          .map((l) => l.trim())
          .filter((l) => l && l !== homeTeam && l !== awayTeam);

        let odd: number | null = null;
        for (let i = lines.length - 1; i >= 0; i--) {
          const n = parseFloat(lines[i]);
          if (!isNaN(n) && lines[i].includes('.') && n >= 1.0 && n <= 50) {
            odd = n;
            lines.splice(i, 1);
            break;
          }
        }

        const filtered = lines.filter((l) => !/^\d+\s+\d+$/.test(l)); // skip score lines like "4 0"
        const marketKeywords = /btts|both teams|number of goals|1x2|double chance|handicap|over|under/i;
        const marketIdx = filtered.findIndex((l) => marketKeywords.test(l));
        const marketLabel = marketIdx >= 0 ? filtered[marketIdx] : '';
        const pick = marketIdx >= 0 && filtered[marketIdx + 1] ? filtered[marketIdx + 1] : '';

        return { homeTeam, awayTeam, league, kickoffRaw, marketLabel, pick, odd };
      });
    }).filter(Boolean) as Array<{
      homeTeam: string; awayTeam: string; league: string;
      kickoffRaw: string; marketLabel: string; pick: string; odd: number | null;
    }>;

    return { selections, totalOdds };
  }, kind);

  // Never fabricate data: a missing ticket must fail loudly instead of saving a fake one.
  if (!raw || raw.selections.length === 0) {
    console.error(`[Scraper] ${kind} section not found on page (layout changed?). Nothing saved.`);
    return null;
  }
  if (raw.selections.length < 2) {
    console.error(`[Scraper] Only ${raw.selections.length} selection(s) found in ${kind}. Expected at least 2. Nothing saved.`);
    return null;
  }

  const unreadable = raw.selections.map(missingPart).find(Boolean);
  if (unreadable) {
    console.error(`[Scraper] ${kind}: ${unreadable} (layout changed?). Nothing saved.`);
    return null;
  }

  let totalOdds = raw.totalOdds;
  const selections: ScrapedSelection[] = raw.selections.map((s) => {
    const { market, line } = resolveMarket(s.marketLabel, s.pick);
    return {
      homeTeam: s.homeTeam,
      awayTeam: s.awayTeam,
      market,
      line,
      odd: s.odd!, // checked by missingPart
      league: s.league,
      country: extractCountry(s.league),
      kickoff: s.kickoffRaw ? parseKickoffISO(s.kickoffRaw) : new Date().toISOString(),
    };
  });
  if (!totalOdds || totalOdds < 1) totalOdds = selections.reduce((acc, s) => acc * s.odd, 1);

  console.log(`[Scraper] Found ${kind}: ${selections.map((s) => `${s.homeTeam} vs ${s.awayTeam} (${s.market} @ ${s.odd})`).join(', ')}`);
  console.log(`[Scraper] ${kind} total odds: ${totalOdds}`);
  return { date: getTodayString(), totalOdds, selections };
}

/**
 * Main scraper — loads betmines.com/daily-bets-football ONCE and extracts both tickets of the day:
 * the "Double" and the "Risk" bet (one fetch = one Scrape.do call).
 */
export async function scrapeBetMinesDaily(): Promise<{ double: ScrapedDouble | null; risk: ScrapedDouble | null }> {
  let browser: Browser | null = null;

  try {
    browser = await chromium.launch({
      headless: true,
      args: ['--no-sandbox', '--disable-setuid-sandbox'],
    });

    const page = await browser.newPage();

    await page.setExtraHTTPHeaders({
      'Accept-Language': 'en-US,en;q=0.9',
      'User-Agent':
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/121.0.0.0 Safari/537.36',
    });

    if (process.env.SCRAPEDO_TOKEN) {
      // betmines.com sits behind a Cloudflare managed challenge that automated browsers cannot pass
      // (since 2026-10-04). A scraping API solves it and returns the rendered DOM; we load that HTML
      // into a network-less page so the extraction code stays unchanged.
      const html = await fetchBetMinesViaScrapeDo(process.env.SCRAPEDO_TOKEN);
      await page.route('**/*', (route) => route.abort());
      await page.setContent(html, { waitUntil: 'domcontentloaded' });
    } else {
      console.log(`[Scraper] Navigating to ${BETMINES_URL}`);
      await page.goto(BETMINES_URL, { waitUntil: 'networkidle', timeout: 60_000 });
      await page.waitForTimeout(4000);
    }

    const h2Texts = await page.evaluate(() =>
      Array.from(document.querySelectorAll('h2, h3')).map((h) => h.textContent?.trim()).filter(Boolean)
    );
    console.log(`[Scraper] H2/H3 headings found: ${JSON.stringify(h2Texts)}`);

    if (h2Texts.some((t) => /unable to access|blocked/i.test(t ?? ''))) {
      console.error('[Scraper] BetMines blocked this request (Cloudflare). Nothing saved.');
      return { double: null, risk: null };
    }

    return { double: await extractSection(page, 'double'), risk: await extractSection(page, 'risk') };
  } catch (err) {
    console.error('[Scraper] Error:', err);
    throw err;
  } finally {
    if (browser) await browser.close();
  }
}

/** Today's Double only (kept for callers that do not need the Risk bet). */
export async function scrapeTodaysDouble(): Promise<ScrapedDouble | null> {
  return (await scrapeBetMinesDaily()).double;
}

/**
 * Scrape all match results from the daily bets page in a single browser session.
 */
export async function scrapeResultsFromDailyPage(): Promise<
  Array<{ homeTeam: string; awayTeam: string; homeScore: number; awayScore: number }>
> {
  let browser: Browser | null = null;
  try {
    browser = await chromium.launch({ headless: true, args: ['--no-sandbox', '--disable-setuid-sandbox'] });
    const page = await browser.newPage();

    await page.setExtraHTTPHeaders({
      'Accept-Language': 'en-US,en;q=0.9',
      'User-Agent':
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/121.0.0.0 Safari/537.36',
    });

    console.log('[Scraper] Loading daily bets page for results...');
    await page.goto(BETMINES_URL, { waitUntil: 'networkidle', timeout: 60_000 });
    await page.waitForTimeout(3000);

    const results = await page.evaluate(() => {
      const found: Array<{ homeTeam: string; awayTeam: string; homeScore: number; awayScore: number }> = [];

      // Only look inside --with-score fixtures (matches that are finished)
      const scored = Array.from(document.querySelectorAll('.daily-bet-fixture-content--with-score'));
      for (const fixture of scored) {
        const teamImgs = Array.from(fixture.querySelectorAll('img[alt^="Logo of"]'));
        const homeTeam = (teamImgs[0]?.getAttribute('alt') || '').replace('Logo of ', '').trim();
        const awayTeam = (teamImgs[1]?.getAttribute('alt') || '').replace('Logo of ', '').trim();
        if (!homeTeam || !awayTeam) continue;

        const text = (fixture.textContent || '').trim();
        // Score appears as "4 0" or "2 1" in the text
        const scoreMatch = text.match(/\b(\d{1,2})\s+(\d{1,2})\b/);
        if (!scoreMatch) continue;

        const homeScore = parseInt(scoreMatch[1]);
        const awayScore = parseInt(scoreMatch[2]);
        if (homeScore > 20 || awayScore > 20) continue;

        found.push({ homeTeam, awayTeam, homeScore, awayScore });
      }

      return found;
    });

    console.log(`[Scraper] Found ${results.length} result(s) on daily page`);
    return results;
  } catch (err) {
    console.error('[Scraper] Daily page results error:', err);
    return [];
  } finally {
    if (browser) await browser.close();
  }
}

/**
 * Scrape final score for a specific match from the BetMines results page (fallback).
 */
export async function scrapeMatchResult(
  homeTeam: string,
  awayTeam: string
): Promise<{ homeScore: number; awayScore: number } | null> {
  let browser: Browser | null = null;

  try {
    browser = await chromium.launch({ headless: true, args: ['--no-sandbox'] });
    const page = await browser.newPage();

    await page.goto('https://betmines.com/football-results', {
      waitUntil: 'networkidle',
      timeout: 45_000,
    });

    await page.waitForTimeout(2000);

    const result = await page.evaluate(
      ({ home, away }: { home: string; away: string }) => {
        const bodyText = document.body.innerText;
        const teamPattern = new RegExp(
          `${home.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}[\\s\\S]{0,100}(\\d+)\\s*[-:]\\s*(\\d+)[\\s\\S]{0,100}${away.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`,
          'i'
        );
        const match = bodyText.match(teamPattern);
        if (match) {
          return { homeScore: parseInt(match[1]), awayScore: parseInt(match[2]) };
        }
        return null;
      },
      { home: homeTeam, away: awayTeam }
    );

    return result;
  } catch (err) {
    console.error('[Scraper] Result scrape error:', err);
    return null;
  } finally {
    if (browser) await browser.close();
  }
}
