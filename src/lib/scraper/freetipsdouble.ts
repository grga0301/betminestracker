// src/lib/scraper/freetipsdouble.ts
// freetips.com "Daily Double": two football picks per day, stored as one 2-leg ticket (like the FootyAccumulators trebles).
// Server-rendered card, one <li> per leg:
//   <span class="tm" data-bettime="2026/10/25 02:00:00 PM">  <div class="match-name"><span>Both Teams to Score</span>
//   <span class="m-name">Man Utd v Bournemouth</span></div>  <span class="plr-name">Yes (8/15)</span>
//   <span class="ods" data-ods="1.53">      …      <span class="tot-ods">3.53</span>
// freetips.com answers 403 to GitHub's datacenter IPs, so the direct request falls back to r.jina.ai (raw HTML).
// A handicap card may print no line ("Ajax (8/13)"); it is then read from the match preview linked under the leg.

import { parse, type HTMLElement } from 'node-html-parser';
import type { ExtLeg, ExtScrapedTip } from './tiporacle';
import { zagrebTime } from './footyaccumulators';

const URL = 'https://www.freetips.com/betting/daily-double-tips/';
const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36';

const norm = (s: string) =>
  s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]/g, '');

const stripOdds = (rawPick: string) => rawPick.replace(/\s*\([^)]*\)\s*$/, '').replace(/\s+/g, ' ').trim(); // drop "(8/15)"

/** A handicap line printed in the pick itself: "Roma (-1)" or "Roma -1". */
const printedLine = (pick: string) =>
  pick.match(/\(([+-]\d+(?:\.\d+)?)\)/)?.[1] ?? pick.match(/\s([+-]\d+(?:\.\d+)?)$/)?.[1];

/**
 * Translates FreeTips wording into the vocabulary of extTipEvaluator ("Home Win", "BTTS - Yes", "Over 2.5 Goals",
 * "Home Win & BTTS - Yes" …). Anything unknown is passed through, which leaves that leg PENDING instead of guessing.
 */
export function mapDoubleMarket(
  rawMarket: string,
  rawPick: string,
  home: string,
  away: string,
  reason = '',
  previewLine?: string // handicap line read from the match preview, used only when the card prints none
): string {
  const market = rawMarket.toLowerCase();
  const pick = stripOdds(rawPick);
  const side = (name: string): 'Home' | 'Away' | 'Draw' | null => {
    const n = norm(name.replace(/\([^)]*\)/g, ''));
    if (n === 'draw' || n === 'x') return 'Draw';
    if (n === 'home' || n === 'homewin' || n === '1' || (norm(home) && (n === norm(home) || n.includes(norm(home)) || norm(home).includes(n)))) return 'Home';
    if (n === 'away' || n === 'awaywin' || n === '2' || (norm(away) && (n === norm(away) || n.includes(norm(away)) || norm(away).includes(n)))) return 'Away';
    return null;
  };
  const sideLabel = (s: 'Home' | 'Away' | 'Draw') => (s === 'Draw' ? 'Draw' : `${s} Win`);
  const btts = (v: string) => (/^yes$/i.test(v) ? 'BTTS - Yes' : /^no$/i.test(v) ? 'BTTS - No' : null);

  // "To Win to Nil": "Brighton to win to nil" → "Home Win to Nil". Checked first: such a bet must never become a plain win.
  if (/to nil/i.test(`${market} ${pick}`)) {
    const team = pick.replace(/\s+(?:to\s+)?win\s+to\s+nil$/i, '');
    const s = /\b(nil|no|not|yes|or|draw|over|under|both|btts)\b/i.test(team) ? null : side(team);
    return s === 'Home' || s === 'Away' ? `${s} Win to Nil` : `${rawMarket}: ${pick}`;
  }
  // Handicap: "Roma (-1)" must NOT be read as a plain win — keep the handicap ("Home -1")
  if (/handicap/.test(market)) {
    const hc = printedLine(pick) ?? previewLine;
    const s = side(pick.replace(/\s+[+-]\d+(?:\.\d+)?$/, ''));
    // "(Alternative) Handicap Result" has three outcomes: level after the handicap loses a team pick (no money back).
    const threeWay = /handicap result|european/.test(market) && !/asian/.test(market);
    return hc && (s === 'Home' || s === 'Away') ? `${s} ${hc}${threeWay ? ' (3-way)' : ''}` : `${rawMarket}: ${pick}`;
  }
  // "Result/Both Teams to Score": "Barcelona & Yes"
  if (/result/.test(market) && /both teams/.test(market)) {
    const [a, b] = pick.split(/\s*&\s*/);
    const s = a ? side(a) : null;
    const y = b ? btts(b.trim()) : null;
    return s && y ? `${sideLabel(s)} & ${y}` : `${rawMarket}: ${pick}`;
  }
  if (/both teams to score/.test(market) || market === 'btts') {
    return btts(pick) ?? `${rawMarket}: ${pick}`;
  }
  // Over/Under: the line is in the market ("Over/Under 2.5 Goals") or the pick ("Over 2.5")
  if (/over|under|total goals/.test(market) || /^(over|under)\b/i.test(pick)) {
    const dir = /under/i.test(pick) ? 'Under' : /over/i.test(pick) ? 'Over' : null;
    // The line is in the market/pick, or ("Alternative Total Goals: Over") only in the reason text ("seen over 3.5 goals …")
    const line =
      `${market} ${pick}`.match(/(\d+(?:\.\d+)?)\s*(?:goals?)?/)?.[1] ??
      (dir ? reason.match(new RegExp(dir + '\\s*(\\d+\\.?\\d*)', 'i'))?.[1] : undefined);
    if (dir && line) return `${dir} ${line} Goals`;
  }
  // Double chance: "Arsenal or Draw", "Draw or Chelsea", "Arsenal or Chelsea"
  const dc = pick.split(/\s+or\s+/i);
  if (dc.length === 2 && /double chance/.test(market)) {
    const sides = dc.map((x) => side(x.trim()));
    if (sides[0] && sides[1]) {
      const set = new Set(sides);
      if (set.has('Home') && set.has('Draw')) return 'Home or Draw';
      if (set.has('Away') && set.has('Draw')) return 'Draw or Away';
      if (set.has('Home') && set.has('Away')) return 'Home or Away';
    }
  }
  // Plain match result
  if (/result|1x2|match winner|full time/.test(market) || market === 'win') {
    const s = side(pick);
    if (s) return sideLabel(s);
  }
  return `${rawMarket}: ${pick}`;
}

const cardItems = (root: HTMLElement) =>
  root.querySelectorAll('li').filter((li) => li.querySelector('.betacctime') && li.querySelector('.m-name'));

function readCardLeg(li: HTMLElement) {
  const preview = li.querySelector('.seeFullPreviewLink')?.getAttribute('href') ?? '';
  return {
    bet: li.querySelector('.tm')?.getAttribute('data-bettime')?.match(/^(\d{4})\/(\d{2})\/(\d{2})\s+(\d{1,2}):(\d{2}):\d{2}\s*(AM|PM)/i),
    names: (li.querySelector('.m-name')?.text ?? '').split(/\s+v(?:s\.?)?\s+/i).map((t) => t.trim()),
    rawMarket: li.querySelector('.match-name span')?.text.trim() ?? '',
    rawPick: li.querySelector('.plr-name')?.text.trim() ?? '',
    reason: li.querySelector('.reasonForTipM p')?.text.trim() ?? '',
    odd: parseFloat(li.querySelector('.ods')?.getAttribute('data-ods') ?? li.querySelector('.ods')?.text ?? ''),
    previewUrl: preview.startsWith('https://www.freetips.com/') ? preview : '',
  };
}

/** Handicap legs whose card prints no line ("Alternative Handicap Result: Ajax (8/13)"), with the preview to read it from. */
export function legsMissingHandicap(html: string): { previewUrl: string; team: string; odd: number }[] {
  return cardItems(parse(html))
    .map(readCardLeg)
    .filter((l) => /handicap/i.test(l.rawMarket) && !printedLine(stripOdds(l.rawPick)) && l.previewUrl && !isNaN(l.odd))
    .map((l) => ({ previewUrl: l.previewUrl, team: stripOdds(l.rawPick), odd: l.odd }));
}

/** Previews show odds in the visitor's format: decimal, or American ("-149.25", "145.00") through the US-based r.jina.ai. */
function previewOdd(text: string): number {
  const n = parseFloat(text);
  if (n <= -100) return 1 + 100 / -n;
  return n >= 100 || text.startsWith('+') ? 1 + n / 100 : n;
}

/**
 * The line of a handicap pick, from the preview's "Best Bet1: Ajax -2 Handicap @1.67" rows. A preview often lists several
 * lines (-2 @1.67, -3 @2.45), so a row counts only if it names the same team and its price is within 15 % of the card's.
 * Anything but exactly one such line → null: an unread line leaves the leg PENDING, a wrong one would invent a result.
 */
export function parsePreviewHandicap(html: string, team: string, cardOdd: number): string | null {
  const lines = new Set<string>();
  for (const b of parse(html).querySelectorAll('b')) {
    if (!/^\s*best\s*bet\s*\d*\s*:/i.test(b.text)) continue;
    const row = (b.parentNode?.text ?? '').replace(/\s+/g, ' ').trim();
    const m = row.match(/^best\s*bet\s*\d*\s*:\s*(.+?)\s+([+-]\d+(?:\.\d+)?)\s+(?:(?:asian|european)\s+)?handicap(?:\s+result)?\s*@\s*([+-]?\d+(?:\.\d+)?)/i);
    if (!m || /&/.test(m[1])) continue;
    const named = norm(m[1]);
    const wanted = norm(team);
    if (!named || !wanted || !(named.includes(wanted) || wanted.includes(named))) continue;
    if (Math.abs(previewOdd(m[3]) - cardOdd) / cardOdd <= 0.15) lines.add(m[2]);
  }
  return lines.size === 1 ? [...lines][0] : null;
}

/** The UTC instant (ms) of a UK clock time, GMT or BST — the card prints UK time. */
export function ukTimeToUtc(year: number, month: number, day: number, hour: number, minute: number): number {
  const wall = Date.UTC(year, month - 1, day, hour, minute);
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Europe/London', hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
  }).formatToParts(wall);
  const part = (type: string) => Number(parts.find((p) => p.type === type)?.value);
  const shownInUk = Date.UTC(part('year'), part('month') - 1, part('day'), part('hour'), part('minute'));
  return wall - (shownInUk - wall);
}

/** @param previewLines handicap lines read from match previews, keyed by preview URL (see legsMissingHandicap). */
export function parseFreeTipsDouble(html: string, now = Date.now(), previewLines = new Map<string, string>()): ExtScrapedTip[] {
  const root = parse(html);
  const legs: ExtLeg[] = [];
  const odds: number[] = [];

  for (const li of cardItems(root)) {
    const { bet, names, rawMarket, rawPick, reason, odd, previewUrl } = readCardLeg(li);
    if (!bet || names.length !== 2 || !rawPick || isNaN(odd)) continue;

    let hour = parseInt(bet[4], 10) % 12;
    if (/pm/i.test(bet[6])) hour += 12;
    const kickoffIso = new Date(ukTimeToUtc(+bet[1], +bet[2], +bet[3], hour, +bet[5])).toISOString();
    legs.push({
      homeTeam: names[0],
      awayTeam: names[1],
      market: mapDoubleMarket(rawMarket, rawPick, names[0], names[1], reason, previewLines.get(previewUrl)),
      kickoffIso,
      status: 'PENDING',
      homeScore: null,
      awayScore: null,
    });
    odds.push(odd);
  }
  if (legs.length === 0) {
    if (cardItems(root).length > 0) throw new Error('freetips double: no readable leg on the card (page layout changed?)');
    return [];
  }

  const order = legs.map((_, i) => i).sort((a, b) => legs[a].kickoffIso.localeCompare(legs[b].kickoffIso));
  const sorted = order.map((i) => legs[i]);
  // Only tickets whose first match has not started: a tip first seen later proves nothing.
  if (Date.parse(sorted[0].kickoffIso) <= now) {
    console.log(`  [FT double] first match already started (${sorted[0].kickoffIso}) — not stored`);
    return [];
  }

  const tot = parseFloat(root.querySelector('.tot-ods')?.text ?? '');
  const odd = !isNaN(tot) ? tot : Math.round(odds.reduce((a, b) => a * b, 1) * 100) / 100;
  const first = sorted[0];
  const base = {
    source: 'FREETIPS_DOUBLE' as const,
    date: first.kickoffIso.slice(0, 10),
    rank: 1,
    homeTeam: first.homeTeam,
    awayTeam: first.awayTeam,
    league: '',
    kickoff: zagrebTime(first.kickoffIso),
    odd,
    confidence: null,
    sourceUrl: URL,
  };
  if (sorted.length === 1) return [{ ...base, market: first.market, pick: first.market }];
  const label = `${sorted.length}-fold: ${sorted.map((l) => l.market).filter((v, i, a) => a.indexOf(v) === i).join(' / ')}`;
  return [{ ...base, market: label, pick: label, legs: sorted }];
}

/** A freetips.com page containing `marker`, fetched directly or through r.jina.ai. */
async function fetchFreeTipsPage(pageUrl: string, marker: string): Promise<{ body: string; via: string }> {
  const jinaKey = process.env.JINA_API_KEY;
  const routes = [
    { name: 'direct', url: pageUrl, headers: { 'User-Agent': UA, 'Accept-Language': 'en' } as Record<string, string> },
    // Keyless first: it costs no tokens. The keyed request is only the last resort — fetching pages with the key on every
    // 30-minute run used up the whole free balance in ~10 days (then Jina answered 402 to everything).
    { name: 'r.jina.ai (no key)', url: `https://r.jina.ai/${pageUrl}`, headers: { 'X-Return-Format': 'html' } as Record<string, string> },
    ...(jinaKey
      ? [{ name: 'r.jina.ai (key)', url: `https://r.jina.ai/${pageUrl}`, headers: { 'X-Return-Format': 'html', Authorization: `Bearer ${jinaKey}` } as Record<string, string> }]
      : []),
  ];
  const failures: string[] = [];
  for (const r of routes) {
    try {
      const res = await fetch(r.url, { headers: r.headers, signal: AbortSignal.timeout(45_000) });
      const body = await res.text();
      if (res.ok && body.includes(marker)) return { body, via: r.name };
      failures.push(`${r.name}: HTTP ${res.status}, ${body.length}B`);
    } catch (e) {
      failures.push(`${r.name}: ${e instanceof Error ? e.message : e}`);
    }
  }
  throw new Error(failures.join(' | '));
}

/** `includeStarted` stores a ticket even though its first match has begun (manual one-off backfill only). */
export async function scrapeFreeTipsDoubleToday(includeStarted = false): Promise<ExtScrapedTip[]> {
  let card: { body: string; via: string };
  try {
    card = await fetchFreeTipsPage(URL, 'm-name');
  } catch (e) {
    throw new Error(`freetips double: no tip card from any route — ${e instanceof Error ? e.message : e}`);
  }
  console.log(`  (freetips double fetched via ${card.via})`);

  const previewLines = new Map<string, string>();
  for (const leg of legsMissingHandicap(card.body)) {
    let line: string | null = null;
    try {
      line = parsePreviewHandicap((await fetchFreeTipsPage(leg.previewUrl, 'Best Bet')).body, leg.team, leg.odd);
    } catch (e) {
      console.log(`  [FT double] preview not reachable: ${e instanceof Error ? e.message : e}`);
    }
    if (line) previewLines.set(leg.previewUrl, line);
    console.log(`  [FT double] handicap line of ${leg.team} @${leg.odd} from the preview: ${line ?? 'NOT FOUND — leg stays unsettled'}`);
  }
  return parseFreeTipsDouble(card.body, includeStarted ? 0 : Date.now(), previewLines);
}
