// npm run test:scrapers — FreeTips handicap legs and the FootyAccumulators stale-cache retry (no network, no database).
import {
  legsMissingHandicap,
  mapDoubleMarket,
  parseFreeTipsDouble,
  parsePreviewHandicap,
} from '../src/lib/scraper/freetipsdouble';
import { FA_CATEGORIES, scrapeFootyAccumulatorsCategory } from '../src/lib/scraper/footyaccumulators';
import { evaluateExtMarket, isHandicapMarket } from '../src/lib/services/extTipEvaluator';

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
