// npm run test:scrapers — FreeTips handicap legs and the FootyAccumulators stale-cache retry (no network, no database).
import {
  legsMissingHandicap,
  mapDoubleMarket,
  parseFreeTipsDouble,
  parsePreviewHandicap,
  ukTimeToUtc,
} from '../src/lib/scraper/freetipsdouble';
import { FA_CATEGORIES, scrapeFootyAccumulatorsCategory } from '../src/lib/scraper/footyaccumulators';
import { evaluateExtMarket, isHandicapMarket } from '../src/lib/services/extTipEvaluator';
import { ORACLE_SLIPS, mapOracleCode, parseOracleSlip } from '../src/lib/scraper/tiporacle';
import { parseBetClever } from '../src/lib/scraper/betclever';
import { correctKickoffs, findKickoff } from '../src/lib/scraper/betminesKickoffs';
import { fillFreeRanks } from '../src/lib/scraper/zulubet';
import { footballSuperHasNoTip, parseFootballSuper } from '../src/lib/scraper/footballsuper';
import { checksMissingTips, workflowsForSlot } from '../src/lib/cronSlots';
import { sourceHealth } from '../src/lib/sourceHealth';

let total = 0;
let bad = 0;
function check(name: string, got: unknown, want: unknown) {
  total++;
  if (JSON.stringify(got) === JSON.stringify(want)) return;
  bad++;
  console.log(`FAIL ${name} | got ${JSON.stringify(got)} | expected ${JSON.stringify(want)}`);
}

// ── FreeTips Daily Double: card without a handicap line, line read from the preview ──
const PREVIEW_URL = 'https://www.freetips.com/football/ajax-vs-den-bosch-predictions-betting-tips-20261202-0013/';
const cardLeg = (time: string, market: string, match: string, pick: string, odd: string, reason: string, preview = '') => `
  <li><div class="matchlist betacctime"><span class="tm" data-bettime="2026/12/03 ${time}">x</span>
  <span class="tur-name"><div class="match-name"><span>${market}</span><span class="m-name">${match}</span></div>
  <span class="plr-name">${pick}</span></span><span class="ods" data-ods="${odd}">${odd}</span></div>
  <div class="reasonForTipM"><p>${reason}</p>${preview ? `<a href="${preview}" class="seeFullPreviewLink">See full preview</a>` : ''}</div></li>`;
const card = `<ul>${cardLeg('05:00:00 PM', 'Total Goals', 'HNK Rijeka v Dinamo Zagreb', 'Over (17/20)', '1.85', 'Dinamo have seen over 2.5 goals')}
  ${cardLeg('08:00:00 PM', 'Alternative Handicap Result', 'Ajax v FC Den Bosch', 'Ajax (8/13)', '1.62', 'Ajax have won by 3+ goals', PREVIEW_URL)}</ul>
  <span class="tot-ods">2.99</span>`;

const bet = (n: number, text: string, market: string, odd: string) =>
  `<div style="display:none"><b>Best Bet${n}:</b> ${text} <span class="market">${market}</span> <span class="odds"> @${odd} </span> at <a href="#">Stake.com</a> - 2 Units</div>`;
const preview = bet(1, 'Ajax -2', 'Handicap', '1.67') + bet(2, 'Ajax -3', 'Handicap', '2.45') + bet(3, 'Ajax Win 5-0', 'Correct Score', '11.00');

check('missing line is detected', legsMissingHandicap(card), [{ previewUrl: PREVIEW_URL, team: 'Ajax', odd: 1.62 }]);
check('line picked by price (-2)', parsePreviewHandicap(preview, 'Ajax', 1.62), '-2');
check('line picked by price (-3)', parsePreviewHandicap(preview, 'Ajax', 2.4), '-3');
check('no row near the card price', parsePreviewHandicap(preview, 'Ajax', 5), null);
check('row names another team', parsePreviewHandicap(preview, 'Feyenoord', 1.62), null);
check('two lines at a similar price', parsePreviewHandicap(bet(1, 'Ajax -2', 'Handicap', '1.67') + bet(2, 'Ajax -1.5', 'Asian Handicap', '1.60'), 'Ajax', 1.62), null);
check('FC prefix differs', parsePreviewHandicap(bet(1, 'Den Bosch +2', 'Handicap', '1.90'), 'FC Den Bosch', 1.9), '+2');
// r.jina.ai (the route GitHub needs) gets American odds
const american = bet(1, 'Ajax -2', 'Handicap', '-149.25') + bet(2, 'Ajax -3', 'Handicap', '145.00');
check('American odds, favourite', parsePreviewHandicap(american, 'Ajax', 1.62), '-2');
check('American odds, outsider', parsePreviewHandicap(american, 'Ajax', 2.4), '-3');
check('American odds written with +', parsePreviewHandicap(bet(1, 'Ajax -3', 'Handicap', '+145'), 'Ajax', 2.45), '-3');

const withLine = parseFreeTipsDouble(card, 0, new Map([[PREVIEW_URL, '-2']]))[0];
check('leg gets the preview line', withLine?.legs?.[1].market, 'Home -2 (3-way)');
check('ticket label', withLine?.market, '2-fold: Over 2.5 Goals / Home -2 (3-way)');
check('without a line the leg is left as written', parseFreeTipsDouble(card, 0)[0]?.legs?.[1].market, 'Alternative Handicap Result: Ajax');
check('line printed on the card', mapDoubleMarket('Handicap Result', 'Roma (-1) (8/13)', 'Roma', 'Cagliari'), 'Home -1 (3-way)');
check('printed line without brackets', mapDoubleMarket('Handicap Result', 'Cagliari +1 (8/13)', 'Roma', 'Cagliari'), 'Away +1 (3-way)');
check('asian handicap stays two-way', mapDoubleMarket('Asian Handicap', 'Roma (-1) (8/13)', 'Roma', 'Cagliari'), 'Home -1');

// The card prints UK time; the ticket shows ours (one hour later), legs are stored in UTC
check('ticket time is Zagreb time', [withLine?.date, withLine?.kickoff, withLine?.legs?.[0].kickoffIso], ['2026-12-03', '18:00', '2026-12-03T17:00:00.000Z']);
check('UK summer time', new Date(ukTimeToUtc(2026, 8, 15, 15, 0)).toISOString(), '2026-08-15T14:00:00.000Z');
check('UK winter time', new Date(ukTimeToUtc(2026, 12, 3, 20, 0)).toISOString(), '2026-12-03T20:00:00.000Z');

// ── Settling handicaps ──
const ev = (market: string, h: number, a: number) => evaluateExtMarket(market, h, a, 'Ajax', 'FC Den Bosch');
check('3-way: wins by 3', ev('Home -2 (3-way)', 3, 0), 'WIN');
check('3-way: wins by exactly 2', ev('Home -2 (3-way)', 2, 0), 'LOSS');
check('3-way: wins by 1', ev('Home -2 (3-way)', 1, 0), 'LOSS');
check('3-way away +1: loses by exactly 1', ev('Away +1 (3-way)', 1, 0), 'LOSS');
check('asian push is not settled', ev('Home -2', 2, 0), null);
check('positive line, draw', ev('Home +1', 1, 1), 'WIN');
check('positive line, push', ev('Home +1', 0, 1), null);
check('positive line written with the team', ev('FC Den Bosch +2', 1, 0), 'WIN');
check('"+" still joins two bets', ev('Home Win + Over 2.5', 2, 0), 'LOSS');
check('handicap never goes to the LLM', ['Home -2', 'Home -2 (3-way)', 'Alternative Handicap Result: Ajax', 'Over 2.5 Goals', 'BTTS - Yes'].map(isHandicapMarket), [true, true, true, false, false]);

// ── TipOracle: the pick of the day and the 3 odds slip ──
const [pickSlip, oddsSlip] = ORACLE_SLIPS;
const later = Date.parse('2026-12-04T15:15:00Z');
const before = later - 3600_000;
const toLeg = (when: string, match: string, code: string, odd: string, chance: string) =>
  `<li data-c="${code}"><span class="when">${when}</span><span class="m"><a href="#">${match}</a><small>Spain · La Liga</small></span><span class="p"><span class="pk-tag">${code}</span><small class="slip-po"><b>@${odd}</b><i>${chance}%</i></small></span></li>`;
const kickoff = (ms: number) => `<time data-ts="${ms / 1000}">x</time>`;
const toPage = (id: string, total: string, legsHtml: string) =>
  `<article class="slip s-open" id="${id}"><div class="slip-o"><small>Total odds</small><b>${total}</b></div><ol class="legs">${legsHtml}</ol><footer><b class="slip-ch">42%</b></footer></article>`;
const single = toPage('banker', '1.79', toLeg(kickoff(later), 'Al-Ahli Jeddah v Al-Faisaly FC', 'GG', '1.79', '62'));
const double = toPage('3-odds', '2.81', toLeg(kickoff(later + 7200_000), 'Ajax v Den Bosch', 'O1.5', '1.65', '65') + toLeg(kickoff(later), 'CD Coria v Malaga', 'X2', '1.70', '64'));

const picked = parseOracleSlip(single, pickSlip, before)[0];
check('pick of the day: single tip', [picked?.source, picked?.date, picked?.homeTeam, picked?.awayTeam, picked?.market, picked?.odd, picked?.confidence, picked?.kickoff, picked?.legs], ['TIPORACLE_PICK', '2026-12-04', 'Al-Ahli Jeddah', 'Al-Faisaly FC', 'BTTS - Yes', 1.79, 62, '16:15', undefined]);
const slip3 = parseOracleSlip(double, oddsSlip, before)[0];
check('3 odds: ticket in kickoff order', [slip3?.source, slip3?.market, slip3?.odd, slip3?.confidence, slip3?.legs?.map((l) => l.homeTeam + ' | ' + l.market)], ['TIPORACLE_3ODDS', '2-fold: Draw or Away / Over 1.5 Goals', 2.81, 42, ['CD Coria | Draw or Away', 'Ajax | Over 1.5 Goals']]);
const quiet = console.log;
console.log = () => {};
const startedLive = parseOracleSlip(toPage('3-odds', '2.81', toLeg('<span class="live">83\'</span>', 'CD Coria v Malaga', 'GG', '1.70', '64') + toLeg(kickoff(later), 'Ajax v Den Bosch', 'GG', '1.65', '65')), oddsSlip, before);
const startedByClock = parseOracleSlip(single, pickSlip, later + 1);
console.log = quiet;
check('a live leg: not stored', startedLive, []);
check('kickoff passed: not stored', startedByClock, []);
let missing = 'no error';
try { parseOracleSlip('<main>redesigned</main>', pickSlip, before); } catch { missing = 'error'; }
check('missing slip is reported, not silently empty', missing, 'error');
check('codes read by the evaluator', ['1', 'X', '2', '1X', 'X2', '12', 'GG', 'NG', 'O1.5', 'O2.5', 'U2.5', 'U3.5'].map((c) => evaluateExtMarket(mapOracleCode(c), 2, 1, 'A', 'B')), ['WIN', 'LOSS', 'LOSS', 'WIN', 'LOSS', 'WIN', 'WIN', 'LOSS', 'WIN', 'WIN', 'LOSS', 'WIN']);
check('unknown code stays unsettled', evaluateExtMarket(mapOracleCode('HT1', 'HT 1'), 2, 1), null);

// ── BetClever: the one free pick of the day (excerpt of the real page of 2026-12-06) ──
const bcPick = (match: string, market: string, desc: string) =>
  `<div class="match-hero__part">Todays Best Bet</div><div class="tips-pick"><a href="/h2h/x/" class="tips-pick__logos"><img alt="A"></a>
   <div class="tips-pick__meta"><span class="tips-pick__time">Sunday 14:00 PM</span><div>${match}</div>
   <b>${market} <span style="color: x">(70% confidence)</span></b></div></div>
   <div class="tipJustification"><h3>Tip Description</h3><p>${desc}</p></div>`;
const bcLd = (home: string, away: string, start: string) =>
  `<script type="application/ld+json">{ "@context": "https://schema.org", "@graph": [ { "@type": "SportsEvent", "name": "${home} vs ${away}", "homeTeam": { "@type": "SportsTeam", "name": "${home}" }, "awayTeam": { "@type": "SportsTeam", "name": "${away}" }, "startDate": "${start}" } ] }</script>`;
const bcDesc = 'We have selected <b>Both Teams to Score</b> in the England Premier League match between Everton &amp; Fulham because it provides us with a value bet. The bookies have given this selection a probability of 57% with their odds of 1.75. We believe the probability of this selection winning is 70%.';
const bcPage = bcPick('Everton vs Fulham', 'Both Teams to Score', bcDesc) + bcLd('Everton', 'Fulham', '2026-12-06T14:00:00+00:00');
const bcNow = Date.parse('2026-12-06T09:00:00Z');
const quiet2 = console.log;
console.log = () => {};
const bc = parseBetClever(bcPage, bcNow)[0];
const bcStarted = parseBetClever(bcPage, Date.parse('2026-12-06T14:00:01Z'));
const bcNoPick = parseBetClever('<div class="match-hero__part">Todays Best Bet</div><div class="bc-locked-list">9 more picks</div>', bcNow);
console.log = quiet2;
check('BetClever: tip read', [bc?.source, bc?.date, bc?.rank, bc?.homeTeam, bc?.awayTeam, bc?.league, bc?.market, bc?.pick, bc?.odd, bc?.confidence], ['BETCLEVER', '2026-12-06', 1, 'Everton', 'Fulham', 'England Premier League', 'Both Teams to Score', 'Both Teams to Score', 1.75, 70]);
check('BetClever: kickoff shown in Zagreb time (UTC+1 in winter)', bc?.kickoff, '15:00');
check('BetClever: kickoff passed: not stored', bcStarted, []);
check('BetClever: no free pick: nothing, no error', bcNoPick, []);
const bcThrows = (html: string) => { try { console.log = () => {}; parseBetClever(html, bcNow); return 'no error'; } catch { return 'error'; } finally { console.log = quiet2; } };
check('BetClever: no odds in the description is reported', bcThrows(bcPick('Everton vs Fulham', 'Both Teams to Score', 'A value bet.') + bcLd('Everton', 'Fulham', '2026-12-06T14:00:00+00:00')), 'error');
check('BetClever: no JSON-LD kickoff is reported', bcThrows(bcPick('Everton vs Fulham', 'Both Teams to Score', bcDesc)), 'error');
check('BetClever: JSON-LD of another match is not used', bcThrows(bcPick('Everton vs Fulham', 'Both Teams to Score', bcDesc) + bcLd('Arsenal', 'Chelsea', '2026-12-06T14:00:00+00:00')), 'error');
check('BetClever: accents and "&" do not break the pairing', parseBetClever(bcPick('Bayer Leverkusen vs Borussia Mönchengladbach', 'Both Teams to Score', bcDesc) + bcLd('Bayer Leverkusen', 'Borussia Monchengladbach', '2026-12-06T14:00:00Z'), bcNow)[0]?.awayTeam, 'Borussia Mönchengladbach');
// the markets seen on the site are settled by the shared evaluator
check('BetClever: BTTS', [evaluateExtMarket('Both Teams to Score', 1, 1, 'Everton', 'Fulham'), evaluateExtMarket('Both Teams to Score', 2, 0, 'Everton', 'Fulham')], ['WIN', 'LOSS']);
check('BetClever: Over 2.5 Match Goals', [evaluateExtMarket('Over 2.5 Match Goals', 2, 1, 'Brentford', 'Manchester City'), evaluateExtMarket('Over 2.5 Match Goals', 1, 1, 'Brentford', 'Manchester City')], ['WIN', 'LOSS']);
check('BetClever: <team> WIN', [evaluateExtMarket('Aston Villa WIN', 1, 0, 'Aston Villa', 'Crystal Palace'), evaluateExtMarket('Aston Villa WIN', 1, 2, 'Aston Villa', 'Crystal Palace'), evaluateExtMarket('Aston Villa WIN', 1, 1, 'Aston Villa', 'Crystal Palace')], ['WIN', 'LOSS', 'LOSS']);

// ── Stale-source banner: a new source without tips is "waiting" for a few days ──
const hs = (key: string, last: string | null, today: string) => { const h = sourceHealth(key, last, today); return [h.stale, h.waiting]; };
check('health: new source, day 0, no tip yet', hs('BETCLEVER', null, '2026-12-06'), [false, true]);
check('health: new source, day 2, no tip yet', hs('BETCLEVER', null, '2026-12-08'), [false, true]);
check('health: new source, day 3, still nothing: stale again', hs('BETCLEVER', null, '2026-12-09'), [true, false]);
check('health: first tip arrived, fresh', hs('BETCLEVER', '2026-12-07', '2026-12-07'), [false, false]);
check('health: after the first tip the normal rule applies', hs('BETCLEVER', '2026-12-07', '2026-12-10'), [true, false]);
check('health: other sources without tips are stale at once', hs('ZULUBET', null, '2026-12-06'), [true, false]);
check('health: tip of yesterday is fresh, 2 days old is stale', [hs('ZULUBET', '2026-12-05', '2026-12-06')[0], hs('ZULUBET', '2026-12-04', '2026-12-06')[0]], [false, true]);
check('health: tip scheduled for tomorrow is fresh', sourceHealth('FOOTYACCA', '2026-12-07', '2026-12-06').ageDays, 0);

// ── Zulubet: a stored match must not come back under another rank (2026-12-24, Göztepe stored as rank 1 and 2) ──
const zm = (homeTeam: string, rank: number) => ({ homeTeam, awayTeam: 'X', rank });
check('zulu: nothing stored', fillFreeRanks([zm('A', 1), zm('B', 2)], []), [zm('A', 1), zm('B', 2)]);
check('zulu: stored match dropped, others take free ranks', fillFreeRanks([zm('R', 1), zm('G', 2), zm('K', 3)], [zm('G', 1)]), [zm('R', 2), zm('K', 3)]);
check('zulu: never more than three a day', fillFreeRanks([zm('D', 1), zm('E', 2)], [zm('A', 1), zm('B', 3)]), [zm('D', 2)]);
check('zulu: day full', fillFreeRanks([zm('D', 1)], [zm('A', 1), zm('B', 2), zm('C', 3)]), []);

// ── BetMines: kickoffs are printed in the proxy's time zone ──
const bk = (homeTeam: string, awayTeam: string, hhmm: string) => ({ homeTeam, awayTeam, kickoff: `2026-12-24T${hhmm}:00.000Z` });
const fx = (homeTeam: string, awayTeam: string, iso: string) => ({ homeTeam, awayTeam, kickoffMs: Date.parse(iso) });
const fixed = (sel: ReturnType<typeof bk>[], fixtures: ReturnType<typeof fx>[]) => {
  const r = correctKickoffs(sel, fixtures);
  return [r.selections.map((s) => s.kickoff.slice(5, 16)), r.zoneHours, r.unsure];
};
const goz = bk('Göztepe', 'Çorum FK', '09:00');
const acre = bk('Hapoel Acre', 'Maccabi Ahi Nazareth', '12:00');
check('bm: US proxy, the shift moves the unlisted match too', fixed([goz, acre], [fx('Goztepe', 'Corum FK', '2026-12-24T14:00:00Z')]), [['12-24T14:00', '12-24T17:00'], -5, 0]);
check('bm: proxy one hour ahead', fixed([bk('Atalanta', 'Napoli', '20:45')], [fx('Atalanta', 'Napoli', '2026-12-24T19:45:00Z')]), [['12-24T19:45'], 1, 0]);
check('bm: late match lands on the next UTC day', fixed([bk('Atalanta', 'Napoli', '21:00')], [fx('Atalanta', 'Napoli', '2026-12-25T02:00:00Z')]), [['12-25T02:00'], -5, 0]);
check('bm: found matches disagree, the unlisted one is left alone', fixed([bk('Atalanta', 'Napoli', '12:00'), bk('Roma', 'Lazio', '12:00'), acre], [fx('Atalanta', 'Napoli', '2026-12-24T19:45:00Z'), fx('Roma', 'Lazio', '2026-12-24T16:30:00Z')]), [['12-24T19:45', '12-24T16:30', '12-24T12:00'], null, 1]);
check('bm: nothing listed, nothing changed', fixed([goz], []), [['12-24T09:00'], null, 1]);
check("bm: the women's match does not time the men's", fixed([bk('Juventus', 'Roma', '12:00')], [fx('Juventus W', 'Roma W', '2026-12-24T14:00:00Z')]), [['12-24T12:00'], null, 1]);

// ── FreeSuperTips: the card has no date, the match may be days ahead ──
const stoke = [fx('Stoke City', 'Wrexham', '2026-12-26T15:00:00Z'), fx('Wrexham', 'Stoke City', '2026-12-25T15:00:00Z')];
check('fst: match two days ahead', findKickoff('Stoke City', 'Wrexham', stoke, Date.parse('2026-12-24')), Date.parse('2026-12-26T15:00:00Z'));
check('fst: an earlier meeting is ignored', findKickoff('Stoke City', 'Wrexham', stoke, Date.parse('2026-12-27')), null);
check('fst: unknown match', findKickoff('Stoke City', 'Derby', stoke, Date.parse('2026-12-24')), null);

// ── FootballSuper: a day without a pick ──
const fsEmpty = "<div class='noaccastodaynow'>No football accumulators tips for today.</div>";
check('footballsuper: empty day is recognised', [footballSuperHasNoTip(fsEmpty), parseFootballSuper(fsEmpty).length, footballSuperHasNoTip('<p>blocked</p>')], [true, 0, false]);
check('footballsuper: empty tip box is an empty day, a filled one is not', ['<div class="classchetips">\n \n</div>', '<div class="classchetips"><b>Ajax v PSV</b></div>'].map(footballSuperHasNoTip), [true, false]);

// ── Vercel cron: which workflows a slot starts ──
check('cron: morning slot also starts BetMines and FreeTips', workflowsForSlot('08', 8), ['daily-ext-tips.yml', 'daily-scrape.yml', 'daily-scrape-ft.yml', 'daily-scrape-fst.yml']);
check('cron: BetMines never outside its window', workflowsForSlot('08', 15), ['daily-ext-tips.yml', 'daily-scrape-ft.yml', 'daily-scrape-fst.yml']);
check('cron: evening slot', workflowsForSlot('18', 18), ['daily-ext-tips.yml']);
check('cron: missing-tip check without GitHub', [checksMissingTips('12', 12, false), checksMissingTips('12', 12, true), checksMissingTips('15', 15, false), checksMissingTips('18', 18, false)], [false, true, true, true]);
check('cron: no missing-tip check in the morning', [checksMissingTips('08', 8, true), checksMissingTips('15', 9, false)], [false, false]);

// ── FootyAccumulators: stale cached copies are asked for again ──
const faPage = (title: string, kickoff: string) =>
  `<script id="__NEXT_DATA__" type="application/json">${JSON.stringify({
    component: 'Tipster',
    data: { tips: [{ meta: { title, bestOdds: '2/1', grid: [{ match: { team_a_name: 'A', team_b_name: 'B', date_iso: kickoff }, selection: { headline: 'BTTS - Yes' } }] } }] },
  })}</script>`;
const soon = new Date(Date.now() + 864e5).toISOString();
const old = new Date(Date.now() - 7 * 864e5).toISOString();
const btts = FA_CATEGORIES[1];

async function faRun(answers: [cache: string, html: string, status?: number][]) {
  const real = globalThis.fetch;
  const log = console.log;
  let calls = 0;
  globalThis.fetch = (async () => {
    const [cache, html, status] = answers[Math.min(calls++, answers.length - 1)];
    return new Response(html, { status: status ?? 200, headers: { 'x-vercel-cache': cache } });
  }) as typeof fetch;
  console.log = () => {};
  try {
    const tips = await scrapeFootyAccumulatorsCategory(btts, [0, 0]);
    return { tips: tips.length, calls };
  } catch {
    return { tips: 'error', calls };
  } finally {
    globalThis.fetch = real;
    console.log = log;
  }
}

(async () => {
  check('fresh tip: one request', await faRun([['HIT', faPage("Friday's BTTS Tip", soon)]]), { tips: 1, calls: 1 });
  check('stale old copy, then fresh', await faRun([['STALE', faPage("Wednesday's BTTS Tip", old)], ['HIT', faPage("Friday's BTTS Tip", soon)]]), { tips: 1, calls: 2 });
  check('no tip at all: three requests, then give up', await faRun([['HIT', faPage("Wednesday's BTTS Tip", old)]]), { tips: 0, calls: 3 });
  check('stays stale but has an upcoming tip', await faRun([['STALE', faPage("Friday's BTTS Tip", soon)]]), { tips: 1, calls: 3 });
  check('later error keeps the tip already seen', await faRun([['STALE', faPage("Friday's BTTS Tip", soon)], ['HIT', '', 500]]), { tips: 1, calls: 3 });
  check('one HTTP error is retried', await faRun([['', '', 502], ['HIT', faPage("Friday's BTTS Tip", soon)]]), { tips: 1, calls: 2 });
  check('only errors: reported as failure', await faRun([['', '', 502]]), { tips: 'error', calls: 3 });

  console.log(bad === 0 ? `ALL OK (${total} cases)` : `${bad} of ${total} cases failed`);
  process.exit(bad === 0 ? 0 : 1);
})();
