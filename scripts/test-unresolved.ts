// npm run test:unresolved — entering results by hand, moved matches, the page password, FreeSuperTips sides (no network, no database).
import { newSession, passwordMatches, sessionValid } from '../src/lib/adminAuth';
import { ManualInputError } from '../src/lib/manualTip';
import { lookupDay, matchTime } from '../src/lib/matchTime';
import { ukToZagreb } from '../src/lib/clock';
import { missingPart } from '../src/lib/scraper/betmines';
import { summarize } from '../src/lib/services/dashboardService';
import { kickoffMsFrom } from '../src/lib/services/fstResultFetcher';
import { mergeLegs, ticketResult } from '../src/lib/ticketLegs';
import { fstTeams } from '../src/lib/scraper/freesupertips';
import { checkNewKickoff, checkResultInput } from '../src/lib/services/manualResultService';
import type { ExtLeg } from '../src/lib/scraper/tiporacle';

let total = 0;
let bad = 0;
function check(name: string, got: unknown, want: unknown) {
  total++;
  if (JSON.stringify(got) === JSON.stringify(want)) return;
  bad++;
  console.log(`FAIL ${name} | got ${JSON.stringify(got)} | expected ${JSON.stringify(want)}`);
}
const refused = (fn: () => unknown) => { try { fn(); return false; } catch (e) { return e instanceof ManualInputError; } };

const leg = (status: ExtLeg['status'], kickoffIso = '2026-12-27T22:00:00.000Z', homeScore: number | null = null): ExtLeg =>
  ({ homeTeam: 'A', awayTeam: 'B', market: 'Home Win', kickoffIso, status, homeScore, awayScore: homeScore });
check('ticket: one loss decides', ticketResult([leg('PENDING'), leg('LOSS')]), 'LOSS');
check('ticket: all won', ticketResult([leg('WIN'), leg('WIN')]), 'WIN');
check('ticket: still open', ticketResult([leg('WIN'), leg('PENDING')]), null);
check('merge: result of the run is taken', mergeLegs([leg('PENDING')], [leg('WIN')])[0].status, 'WIN');
check('merge: result entered by hand is kept', mergeLegs([leg('LOSS', undefined, 1)], [leg('WIN', undefined, 2)])[0], leg('LOSS', undefined, 1));
check('merge: a run that found nothing changes nothing', mergeLegs([leg('WIN')], [leg('PENDING')])[0].status, 'WIN');
check('merge: match moved meanwhile stays open', mergeLegs([leg('PENDING', '2026-12-29T22:00:00.000Z')], [leg('WIN')])[0], leg('PENDING', '2026-12-29T22:00:00.000Z'));

const movedTo = new Date('2026-12-29T22:00:00Z');
check('time: stored day and clock', matchTime({ date: '2026-12-27', kickoff: '18:30', movedTo: null }), { date: '2026-12-27', kickoffMs: Date.parse('2026-12-27T17:30:00Z') });
const ko = (date: string, clock: string) => new Date(kickoffMsFrom(date, clock)!).toISOString().slice(5, 16);
check('time: Zagreb clock, winter and summer', [ko('2026-12-28', '21:45'), ko('2026-07-10', '21:00')], ['12-28T20:45', '07-10T19:00']);
check('time: past midnight in Zagreb belongs to the evening of the stored UTC day',
  [ko('2026-11-18', '00:30'), ko('2026-10-07', '01:30'), ko('2026-10-29', '01:00')], ['11-18T23:30', '10-07T23:30', '10-29T00:00']);
check('time: UK to Zagreb', ['20:45', '9:05', '23:30', ''].map(ukToZagreb), ['21:45', '10:05', '00:30', '']);

const day = (date: string, ...st: ('WIN' | 'LOSS')[]) => st.map((status) => ({ date, status, odd: 2 }));
const streak = (...tips: ReturnType<typeof day>[]) => summarize('x', 'x', tips.flat()).currentStreak;
check('streak: one lost ticket is one day, whatever the days before were',
  streak(day('2026-12-26', 'LOSS', 'WIN'), day('2026-12-27', 'WIN'), day('2026-12-28', 'WIN', 'LOSS')), { type: 'LOSS', tickets: 1, days: 1 });
check('streak: several tickets a day', streak(day('2026-12-26', 'WIN', 'LOSS'), day('2026-12-27', 'LOSS', 'LOSS')), { type: 'LOSS', tickets: 3, days: 2 });
check('streak: no results', streak(), { type: 'NONE', tickets: 0, days: 0 });

const row = (o = {}) => missingPart({ homeTeam: 'A', awayTeam: 'B', marketLabel: 'Number of goals', pick: '+2.5', odd: 1.6, ...o });
check('betmines: a readable row', [row(), row({ marketLabel: '1X2', pick: '1' }), row({ marketLabel: 'Over 2.5', pick: '' })], [null, null, null]);
check('betmines: missing odds or bet is never filled in',
  [row({ odd: null }), row({ marketLabel: '', pick: '' }), row({ marketLabel: '1X2', pick: '' }), row({ marketLabel: 'BTTS', pick: '' })],
  ['no odds for A vs B', 'no bet for A vs B', 'no bet for A vs B', 'no bet for A vs B']);
check('time: moved', matchTime({ date: '2026-12-27', kickoff: '18:30', movedTo }), { date: '2026-12-29', kickoffMs: movedTo.getTime() });
check('double: normal match under the day of the double', lookupDay('2026-12-27', '2026-12-28T00:30:00.000Z'), '2026-12-27');
check('double: moved match under its own day', lookupDay('2026-12-27', movedTo.toISOString()), '2026-12-29');
check('double: no kickoff', lookupDay('2026-12-27', ''), '2026-12-27');

const now = Date.parse('2026-12-28T18:00:00Z');
check('new kickoff is Zagreb time', checkNewKickoff('2026-12-29T23:00', now).toISOString(), '2026-12-29T22:00:00.000Z');
check('new kickoff refused', ['', '2026-12-01T20:00', '2028-01-01T20:00'].map((k) => refused(() => checkNewKickoff(k, now))), [true, true, true]);
check('result refused', [['AUTO', null, null], ['AUTO', 1, null], ['WIN', null, 2], ['AUTO', -1, 0], ['AUTO', 1.5, 0], ['AUTO', NaN, 0], ['AUTO', '1', 0], ['X', 1, 0]]
  .map(([outcome, homeScore, awayScore]) => refused(() => checkResultInput({ outcome, homeScore, awayScore } as never))), Array(8).fill(true));
check('outcome without a score is fine', refused(() => checkResultInput({ outcome: 'WIN', homeScore: null, awayScore: null })), false);

delete process.env.ADMIN_PASSWORD;
check('no password set: nobody gets in', [passwordMatches(''), passwordMatches(undefined), sessionValid('1.x')], [false, false, false]);
process.env.ADMIN_PASSWORD = 'short';
check('too short a password does not count', passwordMatches('short'), false);
process.env.ADMIN_PASSWORD = 'a-long-test-password';
const cookie = newSession(now);
check('password', [passwordMatches('a-long-test-password'), passwordMatches('a-long-test-passwore')], [true, false]);
check('session', [sessionValid(cookie, now), sessionValid(cookie, now + 91 * 864e5), sessionValid(cookie.replace(/^\d/, '9'), now), sessionValid(undefined, now)], [true, false, false, false]);
process.env.ADMIN_PASSWORD = 'another-long-password';
check('changing the password ends sessions', sessionValid(cookie, now), false);

check('fst: "at" = picked team away', fstTeams('Wrexham to Win', 'at Stoke City', []), ['Stoke City', 'Wrexham']);
check('fst: "vs" = picked team at home', fstTeams('Worthing to Win', 'vs Aldershot', []), ['Worthing', 'Aldershot']);
check('fst: team images decide', fstTeams('Both Teams To Score', '', ['Elgin', 'Forfar']), ['Elgin', 'Forfar']);

console.log(bad === 0 ? `ALL OK (${total} cases)` : `${bad} of ${total} cases failed`);
process.exit(bad === 0 ? 0 : 1);
