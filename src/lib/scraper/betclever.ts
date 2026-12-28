// src/lib/scraper/betclever.ts
// betclever.com/football-tips/bet-of-the-day/ shows ONE free pick ("Todays Best Bet"). The other picks of the day (about
// nine more, plus tomorrow's) are behind a paid subscription: they are neither read nor tracked. Server-rendered HTML:
//   <div class="tips-pick"> … <span class="tips-pick__time">Sunday 14:00 PM</span>
//     <div>Everton vs Fulham</div><b>Both Teams to Score <span>(70% confidence)</span></b> </div>
//   <div class="tipJustification">… in the England Premier League match between Everton & Fulham … their odds of 1.75 …</div>
//   <script type="application/ld+json"> … SportsEvent { name, homeTeam, awayTeam, startDate: "2026-12-06T14:00:00+00:00" }
// The visible time carries no date, so the kickoff comes from the JSON-LD event of the same match (exact, UTC).
// A tip is stored only while its match has not started (the version seen first is kept: unique source+date+rank).

import { parse } from 'node-html-parser';
import type { ExtScrapedTip } from './tiporacle';
import { noteNothingPublished } from './nothingPublished';
import { zagrebTime } from './footyaccumulators';

const URL = 'https://betclever.com/football-tips/bet-of-the-day/';
const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36';

interface LdEvent {
  name?: string;
  startDate?: string;
  homeTeam?: { name?: string };
  awayTeam?: { name?: string };
}

/** Every SportsEvent in the page's JSON-LD blocks (a block may be an object, an array or carry an @graph). */
function ldEvents(html: string): LdEvent[] {
  const found: LdEvent[] = [];
  const walk = (node: unknown): void => {
    if (Array.isArray(node)) return node.forEach(walk);
    if (!node || typeof node !== 'object') return;
    const o = node as Record<string, unknown>;
    const type = o['@type'];
    if ((type === 'SportsEvent' || (Array.isArray(type) && type.includes('SportsEvent'))) && typeof o.startDate === 'string') {
      found.push(o as LdEvent);
    }
    if (o['@graph']) walk(o['@graph']);
  };
  for (const m of html.matchAll(/<script[^>]*application\/ld\+json[^>]*>([\s\S]*?)<\/script>/gi)) {
    try {
      walk(JSON.parse(m[1]));
    } catch {
      /* a broken block of some other schema is not our problem */
    }
  }
  return found;
}

const norm = (s: string | undefined) =>
  (s ?? '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/&/g, 'and')
    .replace(/[^a-z0-9]/g, '');

/**
 * The free pick of the page as one single tip, or [] when there is no free pick or its match has already started.
 * Throws when a pick is there but cannot be read (page layout changed?), so the breakage shows in the log.
 */
export function parseBetClever(html: string, now = Date.now()): ExtScrapedTip[] {
  const root = parse(html);
  const pick = root.querySelector('.tips-pick');
  if (!pick) {
    console.log('  [BetClever] no free pick on the page');
    noteNothingPublished('BETCLEVER');
    return [];
  }

  const meta = pick.querySelector('.tips-pick__meta');
  const matchText = (meta?.querySelector('div')?.text ?? '').replace(/\s+/g, ' ').trim(); // "Everton vs Fulham"
  const names = matchText.split(/\s+vs\.?\s+/i).map((t) => t.trim());
  const rawMarket = meta?.querySelector('b')?.text ?? '';
  const confidence = rawMarket.match(/\(\s*(\d+)\s*%\s*confidence\s*\)/i);
  const market = rawMarket.replace(/\(\s*\d+\s*%\s*confidence\s*\)/i, '').replace(/\s+/g, ' ').trim(); // "Both Teams to Score"
  if (names.length !== 2 || !names[0] || !names[1] || !market) {
    throw new Error(`betclever: cannot read teams/market from the free pick "${matchText}" / "${rawMarket.trim()}" (page layout changed?)`);
  }

  // The bookmakers' price is quoted in the tip description ("… with their odds of 1.75 …"); no odds → no profit to track.
  const description = root.querySelector('.tipJustification')?.text.replace(/\s+/g, ' ') ?? '';
  const odd = parseFloat(description.match(/odds of (\d+(?:\.\d+)?)/i)?.[1] ?? '');
  if (!(odd > 1 && odd < 10)) {
    throw new Error(`betclever: no usable odds in the tip description for ${matchText}: "${description.slice(0, 160)}" (page layout changed?)`);
  }
  const league = description.match(/\bin the (.+?) match between\b/i)?.[1].trim() ?? '';

  const event = ldEvents(html).find(
    (e) =>
      (norm(e.homeTeam?.name) === norm(names[0]) && norm(e.awayTeam?.name) === norm(names[1])) ||
      norm(e.name) === norm(`${names[0]} vs ${names[1]}`)
  );
  const kickoffMs = Date.parse(event?.startDate ?? '');
  if (Number.isNaN(kickoffMs)) {
    throw new Error(`betclever: no JSON-LD kickoff for ${matchText} (page layout changed?)`);
  }
  if (kickoffMs <= now) {
    console.log(`  [BetClever] ${matchText} has already started — not stored`);
    return [];
  }

  const kickoffIso = new Date(kickoffMs).toISOString();
  return [
    {
      source: 'BETCLEVER',
      date: kickoffIso.slice(0, 10),
      rank: 1,
      homeTeam: names[0],
      awayTeam: names[1],
      league,
      market,
      pick: market,
      kickoff: zagrebTime(kickoffIso),
      odd,
      confidence: confidence ? parseInt(confidence[1], 10) : null,
      sourceUrl: URL,
    },
  ];
}

// The site may refuse GitHub's datacenter IPs (it also closes the connection on direct requests from some networks),
// and r.jina.ai may serve a cached copy of yesterday's page. So: every route is tried, a page that shows no upcoming pick
// sends us on to the next route (the cache-bypassing one), and the keyed Jina request (costs tokens) is the last resort.
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

type Route = { name: string; url: string; headers: Record<string, string>; keyed?: boolean };

function routes(): Route[] {
  const jinaKey = process.env.JINA_API_KEY;
  return [
    { name: 'direct', url: URL, headers: { 'User-Agent': UA, 'Accept-Language': 'en' } },
    { name: 'r.jina.ai (no key)', url: `https://r.jina.ai/${URL}`, headers: { 'X-Return-Format': 'html' } },
    { name: 'r.jina.ai (no key, no-cache)', url: `https://r.jina.ai/${URL}`, headers: { 'X-Return-Format': 'html', 'X-No-Cache': 'true' } },
    ...(jinaKey
      ? [
          {
            name: 'r.jina.ai (key, no-cache)',
            url: `https://r.jina.ai/${URL}`,
            headers: { 'X-Return-Format': 'html', 'X-No-Cache': 'true', Authorization: `Bearer ${jinaKey}` },
            keyed: true,
          },
        ]
      : []),
  ];
}

export async function scrapeBetCleverToday(): Promise<ExtScrapedTip[]> {
  const failures: string[] = [];
  for (let attempt = 1; attempt <= 2; attempt++) {
    let pageSeen = false;
    for (const r of routes()) {
      if (r.keyed && pageSeen) continue; // a page was read already: do not spend tokens
      try {
        const res = await fetch(r.url, { headers: r.headers, signal: AbortSignal.timeout(30_000) });
        const body = await res.text();
        if (!res.ok || !body.includes('match-hero')) {
          failures.push(`${r.name}#${attempt}: HTTP ${res.status}, ${body.length}B "${body.replace(/\s+/g, ' ').slice(0, 100)}"`);
          continue;
        }
        pageSeen = true;
        const tips = parseBetClever(body);
        if (tips.length > 0) {
          console.log(`  (betclever fetched via ${r.name}#${attempt})`);
          return tips;
        }
        failures.push(`${r.name}#${attempt}: page read, no upcoming free pick`);
      } catch (e) {
        failures.push(`${r.name}#${attempt}: ${e instanceof Error ? e.message : e}`);
        if (e instanceof Error && e.message.startsWith('betclever:')) throw e; // unreadable pick: another route will not help
      }
    }
    if (pageSeen) return []; // the page itself was fine: nothing to store today (yet)
    if (attempt < 2) await sleep(5_000);
  }
  throw new Error(`betclever: no page from any route —\n    ${failures.join('\n    ')}`);
}
