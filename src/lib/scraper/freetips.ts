import { ukToZagreb } from '../clock';
import { parse } from 'node-html-parser';

function mapMarket(rawMarket: string, pick: string): string {
  const m = rawMarket.toLowerCase();
  const p = pick.toLowerCase();
  const full = `${m} ${p}`;

  if (m.includes('result') && m.includes('both teams')) {
    if (p.includes('& yes')) return 'BTTS';
    if (p.includes('& no')) return 'No BTTS';
  }

  if (m.includes('both teams to score') || m === 'btts') {
    return p.includes('no') ? 'No BTTS' : 'BTTS';
  }

  if (
    m.includes('over') || m.includes('under') ||
    m.includes('total goals') || m.includes('total goal') ||
    m.includes('number of goals') ||
    p.startsWith('over') || p.startsWith('under')
  ) {
    const isUnder = full.includes('under');
    // Extract line like 3.5, 2.5, 1.5 from combined text
    const lineMatch = full.match(/(\d+\.5|\d+\.\d+)/);
    if (lineMatch) return `${isUnder ? 'Under' : 'Over'} ${lineMatch[1]}`;
    // Integer line (e.g. "over 3 goals")
    const intMatch = full.match(/(\d+)\s*goal/);
    if (intMatch) return `${isUnder ? 'Under' : 'Over'} ${intMatch[1]}`;
    return isUnder ? 'Under Goals' : 'Over Goals';
  }

  if (m === 'home win' || m === 'home') return 'Home';
  if (m === 'away win' || m === 'away') return 'Away';
  if (m === 'draw') return 'Draw';
  if (m.includes('1x') || m.includes('home or draw')) return '1X';
  if (m.includes('x2') || m.includes('draw or away')) return 'X2';
  if (m.includes('12') || m.includes('home or away')) return '12';

  return rawMarket;
}

export interface FtScrapedTip {
  date: string;
  homeTeam: string;
  awayTeam: string;
  pick: string;
  market: string;
  kickoff: string;
  odd: number;
}

const FT_URL = 'https://www.freetips.com/betting/bet-of-the-day/';

// freetips.com answers 403 to GitHub's datacenter IPs. r.jina.ai (free reader proxy) fetches it
// from its own network and returns the raw HTML, so use it when the direct request is refused.
async function fetchFreeTipsHtml(retryDelaysMs = [0, 8_000, 20_000]): Promise<string> {
  const direct = await fetch(FT_URL, {
    headers: {
      'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/121.0.0.0 Safari/537.36',
      'Accept': 'text/html,application/xhtml+xml',
      'Accept-Language': 'en-US,en;q=0.9',
    },
  });
  if (direct.ok) return direct.text();

  console.log(`  [FT] direct fetch returned ${direct.status} — retrying via r.jina.ai`);
  // Keyless first (costs no tokens); the API key is only the fallback — fetching with it on every run used up its balance.
  // A refusal (401) or a page without the pick lost the tips of 2026-12-17 and 12-20, so both are asked for again.
  const answers: string[] = [];
  for (const [i, waitMs] of retryDelaysMs.entries()) {
    if (waitMs > 0) await new Promise((r) => setTimeout(r, waitMs));
    try {
      const headers: Record<string, string> = { 'X-Return-Format': 'html', ...(i > 0 ? { 'X-No-Cache': 'true' } : {}) };
      const keyless = await fetch(`https://r.jina.ai/${FT_URL}`, { headers, signal: AbortSignal.timeout(45_000) });
      const body = await keyless.text();
      if (keyless.ok && parse(body).querySelector('.m-name')?.text.trim()) return body;
      answers.push(keyless.ok ? 'page without a pick' : `HTTP ${keyless.status}`);
    } catch (e) {
      answers.push(e instanceof Error ? e.message : String(e));
    }
    console.log(`  [FT] keyless r.jina.ai: ${answers[answers.length - 1]}`);
  }

  if (!process.env.JINA_API_KEY) throw new Error(`freetips.com returned ${direct.status}, keyless proxy: ${answers.join(', ')}`);
  console.log('  [FT] retrying with the API key');
  const keyed = await fetch(`https://r.jina.ai/${FT_URL}`, {
    headers: { 'X-Return-Format': 'html', Authorization: `Bearer ${process.env.JINA_API_KEY}` },
  });
  if (!keyed.ok) throw new Error(`freetips.com returned ${direct.status}, keyless proxy: ${answers.join(', ')}, keyed proxy ${keyed.status}`);
  return keyed.text();
}

export async function scrapeFtBetOfTheDay(): Promise<FtScrapedTip> {
  const html = await fetchFreeTipsHtml();
  const root = parse(html);

  // Teams: .m-name → "Djurgarden v Sirius"
  const mName = root.querySelector('.m-name')?.text.trim() ?? '';
  const teamSplit = mName.split(/\s+v\s+/i);
  if (teamSplit.length < 2) throw new Error(`Could not parse teams from: "${mName}"`);
  const homeTeam = teamSplit[0].trim();
  const awayTeam = teamSplit[1].trim();

  // Market: first non-empty line of .match-name
  const matchNameLines = (root.querySelector('.match-name')?.text ?? '')
    .split('\n').map((l) => l.trim()).filter(Boolean);
  const rawMarket = matchNameLines[0] ?? 'Unknown';

  // Pick: .plr-name → "Over (6/4)" — strip fractional odds suffix
  const rawPick = (root.querySelector('.plr-name')?.text.trim() ?? '')
    .replace(/\s*\([^)]+\)\s*$/, '').trim();

  // If pick has no line number (e.g. just "Over"), search reason text for a goal line
  // Reason text is usually a <p> following the bet box — search full page text
  let pick = rawPick;
  if (/^(over|under)$/i.test(rawPick)) {
    const pageText = root.text;
    // Look for patterns like "over 3.5 goals", "3.5 goals", "over3.5", etc.
    const reasonLine = pageText.match(/(?:over|under)\s*([\d]+\.[\d]+)\s*goal/i)
      ?? pageText.match(/\b([\d]+\.5)\s*goals?\b/i);
    if (reasonLine) {
      pick = `${rawPick} ${reasonLine[1]}`;
    }
  }

  const market = mapMarket(rawMarket, pick);

  // Odds (decimal): .ods
  const oddText = root.querySelector('.ods')?.text.trim() ?? '0';
  const odd = parseFloat(oddText) || 0;

  // Kickoff: .betacctime — extract HH:MM
  const betaccText = root.querySelector('.betacctime')?.text.trim() ?? '';
  const timeMatch = betaccText.match(/(\d{1,2}:\d{2})/);
  const kickoff = timeMatch ? ukToZagreb(timeMatch[1]) : ''; // printed in UK time

  // Use the match's own date (data-bettime="2026/10/15 05:45:00 PM"), not "today": when the site hasn't yet
  // swapped in the new pick, today's date would store yesterday's match again as a duplicate that never resolves.
  const bet = root.querySelector('.betacctime .tm')?.getAttribute('data-bettime')?.match(/^(\d{4})\/(\d{2})\/(\d{2})/);
  const date = bet ? `${bet[1]}-${bet[2]}-${bet[3]}` : new Date().toISOString().split('T')[0];

  return { date, homeTeam, awayTeam, pick, market, kickoff, odd };
}
