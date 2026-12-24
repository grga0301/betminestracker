// src/lib/scraper/tiporacle.ts
// Shared types of the third-party sources, and the TipOracle scraper: two of its daily slips, tracked separately —
// "Oracle pick of the day" (one pick) and the "3 odds slip" (a short ticket). Its old front-page list of three tips was
// removed in a redesign (last stored 2026-11-12); that history stays under the source key TIPORACLE.

import { parse } from 'node-html-parser';

export type ExtSourceKey =
  | 'TIPORACLE'
  | 'TIPORACLE_PICK'
  | 'TIPORACLE_3ODDS'
  | 'FOOTYACCA'
  | 'FOOTYACCA_BTTS'
  | 'FOOTYACCA_OVER25'
  | 'FOOTBALLPARK'
  | 'FOOTBALLSUPER'
  | 'BETCLEVER'
  | 'FREETIPS_DOUBLE'
  | 'BETMINES_RISK'
  | 'ZULUBET';

/** One match inside a multi-match ticket. */
export interface ExtLeg {
  homeTeam: string;
  awayTeam: string;
  market: string;
  kickoffIso: string; // full ISO timestamp (UTC)
  status: 'PENDING' | 'WIN' | 'LOSS';
  homeScore: number | null;
  awayScore: number | null;
}

export interface ExtScrapedTip {
  source: ExtSourceKey;
  date: string; // YYYY-MM-DD
  rank: number;
  homeTeam: string;
  awayTeam: string;
  league: string;
  market: string;
  pick: string;
  kickoff: string;
  odd: number;
  confidence: number | null;
  sourceUrl: string | null;
  legs?: ExtLeg[];
}

const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36';

const BASE = 'https://www.tiporacle.com';

export interface OracleSlip {
  path: string;
  id: string; // id of the <article class="slip"> on that page
  source: 'TIPORACLE_PICK' | 'TIPORACLE_3ODDS';
}

export const ORACLE_SLIPS: OracleSlip[] = [
  { path: 'oracle-picks-today', id: 'banker', source: 'TIPORACLE_PICK' },
  { path: '3-odds-tips', id: '3-odds', source: 'TIPORACLE_3ODDS' },
];

const CODES: Record<string, string> = {
  '1': 'Home Win',
  X: 'Draw',
  '2': 'Away Win',
  '1X': 'Home or Draw',
  X2: 'Draw or Away',
  '12': 'Home or Away',
  GG: 'BTTS - Yes',
  NG: 'BTTS - No',
};

/** TipOracle's pick code (`data-c`) in the vocabulary of extTipEvaluator. An unknown code is passed through as written. */
export function mapOracleCode(code: string, label = ''): string {
  const known = CODES[code.toUpperCase()];
  if (known) return known;
  const line = code.match(/^([OU])(\d+\.5)$/i); // "O1.5", "U3.5"
  if (line) return `${line[1].toUpperCase() === 'O' ? 'Over' : 'Under'} ${line[2]} Goals`;
  return `TipOracle: ${label || code}`;
}

const zagrebTime = (ms: number) =>
  new Date(ms).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Zagreb' });

/**
 * One slip from its page. A match that has begun shows a live or final score in place of its kickoff, so a slip is
 * stored only while every leg still carries a kickoff in the future. The site may change a slip until its first kickoff;
 * the version seen first is the one kept.
 */
export function parseOracleSlip(html: string, slip: OracleSlip, now = Date.now()): ExtScrapedTip[] {
  const article = parse(html)
    .querySelectorAll('article.slip')
    .find((a) => a.getAttribute('id') === slip.id);
  if (!article) throw new Error(`tiporacle ${slip.path}: slip "${slip.id}" not found (page layout changed?)`);

  const rows = article.querySelectorAll('ol.legs li').map((li) => ({
    kickoffMs: Number(li.querySelector('.when time')?.getAttribute('data-ts') ?? NaN) * 1000,
    names: (li.querySelector('.m a')?.text ?? '').split(/\s+v\s+/).map((t) => t.trim()),
    league: li.querySelector('.m small')?.text.trim() ?? '',
    code: li.getAttribute('data-c') ?? '',
    label: li.querySelector('.pk-tag')?.text.trim() ?? '',
    odd: parseFloat((li.querySelector('.slip-po b')?.text ?? '').replace('@', '')),
    chance: parseInt(li.querySelector('.slip-po i')?.text ?? '', 10),
  }));
  if (rows.length === 0 || rows.some((r) => r.names.length !== 2 || !r.code || isNaN(r.odd))) {
    throw new Error(`tiporacle ${slip.path}: unreadable leg (page layout changed?)`);
  }
  if (rows.some((r) => !(r.kickoffMs > now))) {
    console.log(`  [TipOracle ${slip.path}] a match has already started — not stored`);
    return [];
  }

  rows.sort((a, b) => a.kickoffMs - b.kickoffMs);
  const legs: ExtLeg[] = rows.map((r) => ({
    homeTeam: r.names[0],
    awayTeam: r.names[1],
    market: mapOracleCode(r.code, r.label),
    kickoffIso: new Date(r.kickoffMs).toISOString(),
    status: 'PENDING',
    homeScore: null,
    awayScore: null,
  }));
  const total = parseFloat(article.querySelector('.slip-o b')?.text ?? '');
  const chance = rows.length === 1 ? rows[0].chance : parseInt(article.querySelector('.slip-ch')?.text ?? '', 10);
  const base = {
    source: slip.source,
    date: legs[0].kickoffIso.slice(0, 10),
    rank: 1,
    homeTeam: legs[0].homeTeam,
    awayTeam: legs[0].awayTeam,
    league: rows.length === 1 ? rows[0].league : '',
    kickoff: zagrebTime(rows[0].kickoffMs),
    odd: !isNaN(total) ? total : Math.round(rows.reduce((a, r) => a * r.odd, 1) * 100) / 100,
    confidence: isNaN(chance) ? null : chance,
    sourceUrl: `${BASE}/${slip.path}`,
  };
  if (legs.length === 1) return [{ ...base, market: legs[0].market, pick: legs[0].market }];
  const label = `${legs.length}-fold: ${legs.map((l) => l.market).filter((v, i, a) => a.indexOf(v) === i).join(' / ')}`;
  return [{ ...base, market: label, pick: label, legs }];
}

// tiporacle.com sometimes refuses GitHub's datacenter IPs (403); r.jina.ai fetches it from its own network.
async function fetchOraclePage(url: string): Promise<string> {
  let direct = '';
  try {
    const res = await fetch(url, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(30_000) });
    if (res.ok) return res.text();
    direct = `HTTP ${res.status}`;
  } catch (e) {
    direct = e instanceof Error ? e.message : String(e);
  }
  console.log(`  [TipOracle] direct fetch failed (${direct}) — retrying via r.jina.ai`);
  // On 2026-12-21 the proxy answered 200 all day with a page without any slip, so such an answer is asked for again uncached.
  const failures: string[] = [];
  for (const noCache of [false, true]) {
    try {
      const headers: Record<string, string> = { 'X-Return-Format': 'html', ...(noCache ? { 'X-No-Cache': 'true' } : {}) };
      const proxied = await fetch(`https://r.jina.ai/${url}`, { headers, signal: AbortSignal.timeout(45_000) });
      const body = await proxied.text();
      if (proxied.ok && parse(body).querySelector('article.slip')) return body;
      const title = parse(body).querySelector('title')?.text.trim().slice(0, 80) ?? '';
      failures.push(`HTTP ${proxied.status}, ${body.length}B, no slip, title "${title}"`);
    } catch (e) {
      failures.push(e instanceof Error ? e.message : String(e));
    }
  }
  throw new Error(`TipOracle ${direct} direct; via proxy: ${failures.join(' | ')}`);
}

export async function scrapeOracleSlip(slip: OracleSlip): Promise<ExtScrapedTip[]> {
  return parseOracleSlip(await fetchOraclePage(`${BASE}/${slip.path}`), slip);
}
