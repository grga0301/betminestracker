// npm run test:manual — manual entry of a tip and the "scraping failed" alert rules (no network, no database).
import { MANUAL_SOURCES, buildManualTip, marketsFor, zagrebToUtc, type ManualMatch } from '../src/lib/manualTip';
import { alertText, mayAlert, shortReason, shouldAlert } from '../src/lib/services/scrapeAlertService';
import { parseBetClever } from '../src/lib/scraper/betclever';
import { parseFootyAccumulators } from '../src/lib/scraper/footyaccumulators';
import { isNothingPublished } from '../src/lib/scraper/nothingPublished';
import { EXT_SOURCES } from '../src/lib/services/extTipService';
import { evaluateExtMarket } from '../src/lib/services/extTipEvaluator';
import { evaluateStrict } from '../src/lib/services/geminiEvaluator';

const faPage = (offsetMs: number) => `<script id="__NEXT_DATA__" type="application/json">${JSON.stringify({
  component: 'Tipster',
  data: { tips: [{ meta: { title: 'Bet of the Day', bestOdds: '1/1', grid: [{ match: { team_a_name: 'A', team_b_name: 'B', date_iso: new Date(Date.now() + offsetMs).toISOString() }, selection: { headline: 'A Win' } }] } }] },
})}</script>`;

delete process.env.GEMINI_API_KEY; // local rules only
console.warn = () => {};

let total = 0;
let bad = 0;
function check(name: string, got: unknown, want: unknown) {
  total++;
  if (JSON.stringify(got) === JSON.stringify(want)) return;
  bad++;
  console.log(`FAIL ${name} | got ${JSON.stringify(got)} | expected ${JSON.stringify(want)}`);
}

const DATE = '2026-12-28';
const match = (o: Partial<ManualMatch> = {}): ManualMatch => ({ homeTeam: 'Porto', awayTeam: 'Nacional', market: 'Home Win', kickoff: `${DATE}T20:45`, odd: 1.85, ...o });
const second = match({ homeTeam: 'Ajax', awayTeam: 'Den Bosch', kickoff: `${DATE}T18:00`, odd: 2 });
const error = (source: string, matches: ManualMatch[], totalOdds: number | null = null) => {
  try { buildManualTip(source, DATE, { matches, totalOdds }); return 'ok'; } catch (e) { return (e as Error).message; }
};

/** What each bet must settle to, worked out from the score independently of the evaluators. */
function expected(market: string, h: number, a: number): string {
  const one = (m: string): boolean => {
    const ou = m.match(/^(Over|Under) (\d\.5)/);
    if (ou) return ou[1] === 'Over' ? h + a > +ou[2] : h + a < +ou[2];
    const rules: Record<string, boolean> = {
      'Home Win': h > a, Draw: h === a, 'Away Win': h < a, 'Home or Draw': h >= a, 'Draw or Away': h <= a, 'Home or Away': h !== a,
      'BTTS - Yes': h > 0 && a > 0, 'BTTS - No': h === 0 || a === 0,
    };
    if (!(m in rules)) throw new Error(`no rule for ${m}`);
    return rules[m];
  };
  return market.split(' & ').every(one) ? 'WIN' : 'LOSS';
}

(async () => {
  check('every live source has a form', EXT_SOURCES.filter((s) => !MANUAL_SOURCES[s]), ['TIPORACLE', 'FOOTYACCA_BTTS', 'FOOTYACCA_OVER25']);

  // Every bet offered must be settled correctly by the resolver of its table.
  const scores = [[0, 0], [1, 0], [0, 1], [1, 1], [2, 1], [1, 2], [3, 0], [0, 3], [3, 3]];
  for (const source of ['BETMINES', 'FST', 'FT', 'FOOTBALLPARK', 'ZULUBET']) {
    for (const { value } of marketsFor(source).options) {
      const ms = source === 'BETMINES' ? [match({ market: value }), second] : [match({ market: value })];
      const tip = buildManualTip(source, DATE, { matches: ms, totalOdds: null });
      for (const [h, a] of scores) {
        const got =
          tip.kind === 'betmines' ? await evaluateStrict(tip.double.selections[0].market, 'Porto', 'Nacional', h, a, tip.double.selections[0].line)
          : tip.kind === 'ext' ? evaluateExtMarket(tip.tips[0].market, h, a, 'Porto', 'Nacional')
          : await evaluateStrict(tip.tip.market, 'Porto', 'Nacional', h, a, null, tip.tip.pick);
        check(`${source} ${value} ${h}-${a}`, got, expected(value, h, a));
      }
    }
  }
  // A typed-in half-time bet must not be read as a full-time one.
  const half = buildManualTip('FST', DATE, { matches: [match({ market: 'Over 0.5 first half goals' })], totalOdds: null });
  check('typed-in half-time bet stays open', half.kind === 'fst' && (await evaluateStrict(half.tip.market, 'Porto', 'Nacional', 2, 0, null, half.tip.pick)), null);

  check('winter time', new Date(zagrebToUtc('2026-12-28T20:45')).toISOString(), '2026-12-28T19:45:00.000Z');
  check('summer time', new Date(zagrebToUtc('2026-07-01T20:45')).toISOString(), '2026-07-01T18:45:00.000Z');
  check('day of the clock change', new Date(zagrebToUtc('2026-10-25T03:30')).toISOString(), '2026-10-25T02:30:00.000Z');
  check('unreadable time', Number.isNaN(zagrebToUtc('sutra')), true);

  const ticket = buildManualTip('TIPORACLE_3ODDS', DATE, { matches: [match(), second], totalOdds: 3.7 });
  check('ticket: legs by kickoff, total odds', ticket.kind === 'ext' && [ticket.tips[0].homeTeam, ticket.tips[0].odd, ticket.tips[0].legs?.map((l) => l.kickoffIso)],
    ['Ajax', 3.7, ['2026-12-28T17:00:00.000Z', '2026-12-28T19:45:00.000Z']]);
  const dbl = buildManualTip('BETMINES', DATE, { matches: [match(), second], totalOdds: null });
  check('double: total is the product', dbl.kind === 'betmines' && [dbl.double.date, dbl.double.totalOdds], [DATE, 3.7]);

  check('too few matches', error('BETMINES', [match()]), 'Broj parova mora biti od 2 do 4.');
  check('same match twice', error('TIPORACLE_3ODDS', [match(), match()], 3), 'Par 2: isti par je upisan dvaput.');
  check('ticket without total odds', error('TIPORACLE_3ODDS', [match(), second]), 'Ukupno: koeficijent mora biti broj veći od 1.');
  check('odds of 1', error('FT', [match({ odd: 1 })]), 'Par 1: koeficijent mora biti broj veći od 1.');
  check('free text refused for BetMines', error('BETMINES', [match({ market: 'Porto -1' }), second]), 'Par 1: tip nije s popisa.');
  check('Zulubet odds range', error('ZULUBET', [match({ odd: 3 })]), 'Par 1: koeficijent mora biti 1.70-2.20.');
  check('date far away', error('FT', [match({ kickoff: '2026-11-28T20:45' })]), `Par 1: datum utakmice je predaleko od ${DATE}.`);
  check('garbage input', error('FT', null as never), 'Potrebno je parova: 1.');
  check('empty match', error('FT', [null as never]), 'Par 1, domaćin: obavezno polje.');

  check('alert: first failure waits', shouldAlert(1, 12), false);
  check('alert: not at night', shouldAlert(5, 6), false);
  check('alert: second failure in the morning', shouldAlert(2, 8), true);
  const sentAt = new Date();
  check('second message: after an ordinary alert never', mayAlert({ sentAt, sentEmpty: false, failures: 5 }, false), false);
  check('second message: still nothing published', mayAlert({ sentAt, sentEmpty: true, failures: 0 }, true), false);
  check('second message: one failure waits', mayAlert({ sentAt, sentEmpty: true, failures: 1 }, false), false);
  check('second message: failing repeatedly', mayAlert({ sentAt, sentEmpty: true, failures: 2 }, false), true);
  check('second message: tip appeared but was missed', mayAlert({ sentAt, sentEmpty: true, failures: 0 }, false), true);
  check('text: page without a tip', alertText(0, '', true)[0], 'ℹ️ Izvor danas nije objavio tip.');
  check('text: failed scrape', alertText(2, 'HTTP 403', false), ['⚠️ Scrapanje nije uspjelo, upiši tip ručno.', '2× zaredom: HTTP 403']);
  check('text: read, but nothing stored', alertText(0, '', false)[0], '⚠️ Tip za danas nije spremljen, provjeri izvor.');
  parseBetClever('<p>no pick</p>');
  parseFootyAccumulators(faPage(-24 * 3600e3));
  check('no tip on the page is noted', ['BETCLEVER', 'FOOTYACCA', 'FOOTBALLPARK'].map(isNothingPublished), [true, true, false]);
  check('reason: one line, keys hidden', shortReason(new Error('HTTP 502 https://x/?token=abc123&url=1\nsecond line')), 'HTTP 502 https://x/?token=***&url=1');

  console.log(bad === 0 ? `ALL OK (${total} cases)` : `${bad} of ${total} cases failed`);
  process.exit(bad === 0 ? 0 : 1);
})();
