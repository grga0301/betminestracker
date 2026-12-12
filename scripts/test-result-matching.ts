// npm run test:results — which finished match may settle a tip (no network, no database). Every negative case here once
// produced a wrong result: a UEFA Youth League score, a women's match with home and away swapped, a tip settled before kickoff.
import {
  espnRegulationScore, findInEspnEvents, findInSportsDBEvents, matchCanBeOver, sofaRegulationGoals, teamsMatch,
} from '../src/lib/services/fstResultFetcher';
import { pickZuluScore, sameTeam, type ZuluRow } from '../src/lib/scraper/zulubet';
import { sideKey } from '../src/lib/services/teamSides';
import { shouldFetchDay } from '../src/lib/services/liveFootballApiFetcher';

let bad = 0;
let total = 0;
function eq(label: string, got: unknown, want: unknown) {
  total++;
  if (JSON.stringify(got) === JSON.stringify(want)) return;
  bad++;
  console.log('FAIL', label, '| got', JSON.stringify(got), '| expected', JSON.stringify(want));
}
const score = (homeScore: number, awayScore: number) => ({ homeScore, awayScore });

// Side of a club
for (const [name, key] of [
  ['Slavia Praha', ''], ['Slavia Praha U19', 'U19'], ['Slavia Praha U-19', 'U19'], ['Real Madrid W', 'W'], ['Arsenal (W)', 'W'],
  ['Arsenal Women', 'W'], ['OL Lyonnes W', 'W'], ['Instituto Res.', 'R'], ['Jong PSV', 'R'], ['PSV II', 'R'], ['Barcelona B', 'R'],
  ['Man City U21 W', 'U21,W'], ['B 93', ''], ['W Connection', ''], ['CS U Craiova', ''],
]) eq(`sideKey ${name}`, sideKey(name), key);

for (const [a, b] of [
  ['Slavia Praha', 'Slavia Praha U19'], ['Instituto', 'Instituto Res.'], ['Real Madrid', 'Real Madrid W'], ['Arsenal', 'Arsenal (W)'],
  ['Manchester United', 'Manchester United Women'], ['Barcelona', 'Barcelona B'], ['Sporting CP', 'Sporting CP U19'],
]) {
  eq(`teamsMatch ${a} / ${b}`, teamsMatch(a, b), false);
  eq(`sameTeam ${a} / ${b}`, sameTeam(a, b), false);
}
for (const [a, b] of [['Real Madrid W', 'Real Madrid Women'], ['Instituto Res.', 'Instituto Res.'], ['Slavia Praha U19', 'Slavia Praha U19']]) {
  eq(`teamsMatch ${a} / ${b}`, teamsMatch(a, b), true);
  eq(`sameTeam ${a} / ${b}`, sameTeam(a, b), true);
}

// Zulubet: the youth match is listed first on the same day
const row = (kickoffIso: string, homeTeam: string, awayTeam: string, s: ReturnType<typeof score> | null): ZuluRow =>
  ({ kickoffIso, homeTeam, awayTeam, score: s, league: '', probs: [0, 0, 0], tip: '1', odds: [2, 3, 4] });
const day = [
  row('2026-11-25T12:00:00.000Z', 'Slavia Praha U19', 'Villarreal U19', score(1, 2)),
  row('2026-11-25T17:45:00.000Z', 'Slavia Praha', 'Villarreal', score(0, 1)),
];
const pick = (rows: ZuluRow[], h: string, a: string) => pickZuluScore(rows, h, a, '2026-11-24', '2026-11-26');
eq('zulu senior, not U19', pick(day, 'Slavia Praha', 'Villarreal'), score(0, 1));
eq('zulu U19 tip', pick(day, 'Slavia Praha U19', 'Villarreal U19'), score(1, 2));
eq('zulu senior not played yet', pick([day[0]], 'Slavia Praha', 'Villarreal'), null);
eq('zulu swapped pairing', pick(day, 'Villarreal', 'Slavia Praha'), null);

// ESPN: women's teams carry the men's names; the competition id tells them apart
const event = (league: number, home: string, away: string, hs: number, as: number, status = 'STATUS_FULL_TIME') => ({
  uid: `s:600~l:${league}~e:1`,
  competitions: [{
    status: { type: { name: status } },
    competitors: [
      { homeAway: 'home', score: String(hs), team: { displayName: home } },
      { homeAway: 'away', score: String(as), team: { displayName: away } },
    ],
  }],
});
const wsl = event(8097, 'Aston Villa', 'Manchester United', 0, 1);
const wslSameOrder = event(8097, 'Manchester United', 'Aston Villa', 1, 0);
const mensLater = event(700, 'Manchester United', 'Aston Villa', 0, 0, 'STATUS_SCHEDULED');
const mensDone = event(700, 'Manchester United', 'Aston Villa', 4, 4);
eq('espn women swapped', findInEspnEvents([wsl, mensLater], 'Manchester United', 'Aston Villa'), null);
eq('espn women same order', findInEspnEvents([wslSameOrder, mensLater], 'Manchester United', 'Aston Villa'), null);
eq('espn men after women', findInEspnEvents([wslSameOrder, mensDone], 'Manchester United', 'Aston Villa'), score(4, 4));
eq('espn short name', findInEspnEvents([mensDone], 'Man Utd', 'Aston Villa'), score(4, 4));
eq('espn swapped men', findInEspnEvents([mensDone], 'Aston Villa', 'Manchester United'), null);
const uwcl = event(19483, 'Real Madrid', 'Internazionale', 3, 1);
eq("espn women's tip", findInEspnEvents([uwcl], 'Real Madrid W', 'Inter Milano W'), score(3, 1));
eq("espn men's tip, women's match", findInEspnEvents([uwcl], 'Real Madrid', 'Inter'), null);
eq("espn women's tip, men's match", findInEspnEvents([mensDone], 'Manchester United W', 'Aston Villa W'), null);

// Bets settle on the score after 90 minutes
const aet = { ...event(700, 'Alcoyano', 'Mallorca', 1, 3, 'STATUS_FINAL_AET'), id: '401928505' };
eq('espn extra time is marked', findInEspnEvents([aet], 'Alcoyano', 'Mallorca'), { ...score(1, 3), extraTime: { eventId: '401928505', shootout: false } });
eq('espn shootout is marked', findInEspnEvents([event(700, 'Rayo Majadahonda', 'Mallorca', 1, 1, 'STATUS_FINAL_PEN')], 'Rayo Majadahonda', 'Mallorca'),
  { ...score(1, 1), extraTime: { eventId: '', shootout: true } });
const periods = (home: number[], away: number[]) =>
  [['home', home], ['away', away]].map(([homeAway, line]) => ({ homeAway, linescores: (line as number[]).map((v) => ({ displayValue: String(v) })) }));
eq('after 90: two late goals', espnRegulationScore(periods([1, 0, 0, 0], [1, 0, 0, 2]), score(1, 3), false), score(1, 1));
eq('after 90: 3-3 that ended 4-5', espnRegulationScore(periods([1, 2, 0, 1], [2, 1, 1, 1]), score(4, 5), false), score(3, 3));
eq('after 90: shootout column dropped', espnRegulationScore(periods([0, 0, 0, 1, 4], [0, 0, 1, 0, 3]), score(1, 1), true), score(0, 0));
eq('after 90: periods do not add up', espnRegulationScore(periods([0, 0, 0, 0, 7], [0, 0, 0, 0, 6]), score(2, 2), true), null);
eq('after 90: no periods', espnRegulationScore([], score(2, 1), false), null);
eq('after 90: negative period', espnRegulationScore(periods([0, 2, -1, 0, 4], [1, 1, -1, 0, 3]), score(1, 1), true), null);

const tsdb = (strStatus: string) => [{ strStatus, strHomeTeam: 'Bayer Leverkusen', strAwayTeam: 'RB Leipzig', intHomeScore: '4', intAwayScore: '5' }];
eq('sportsdb AET score is not used', findInSportsDBEvents(tsdb('AET'), 'Bayer Leverkusen', 'RB Leipzig'), null);
eq('sportsdb PEN score is not used', findInSportsDBEvents(tsdb('PEN'), 'Bayer Leverkusen', 'RB Leipzig'), null);
eq('sportsdb full time', findInSportsDBEvents(tsdb('FT'), 'Bayer Leverkusen', 'RB Leipzig'), score(4, 5));

eq('sofa normaltime wins', sofaRegulationGoals({ current: 5, normaltime: 3, overtime: 1, penalties: 1 }, 120), 3);
eq('sofa regular match', sofaRegulationGoals({ current: 2 }, 100), 2);
eq('sofa extra time without normaltime', sofaRegulationGoals({ current: 4 }, 110), null);
eq('sofa overtime field without normaltime', sofaRegulationGoals({ current: 4, overtime: 1 }), null);

// Nothing is looked up before the match can be over
const now = Date.parse('2026-11-08T16:07:00Z');
eq('before kickoff', matchCanBeOver('2026-11-08', Date.parse('2026-11-08T16:30:00Z'), now), false);
eq('in play', matchCanBeOver('2026-11-08', Date.parse('2026-11-08T14:30:00Z'), now), false);
eq('over', matchCanBeOver('2026-11-08', Date.parse('2026-11-08T13:00:00Z'), now), true);
eq('no kickoff, same day', matchCanBeOver('2026-11-08', undefined, now), false);
eq('no kickoff, day before', matchCanBeOver('2026-11-07', undefined, now), true);
eq('bad kickoff, same day', matchCanBeOver('2026-11-08', NaN, now), false);

// LiveFootballAPI has 500 credits in total: a day is fetched once, when it is complete
const at = (s: string) => Date.parse(s);
const lfa = (fetched: string | null, unfinished: boolean, when: string) =>
  shouldFetchDay('2026-12-11', fetched === null ? null : at(fetched), unfinished, at(when));
eq('lfa day still running', lfa(null, false, '2026-12-11T22:00:00Z'), false);
eq('lfa too early next morning', lfa(null, false, '2026-12-12T05:59:00Z'), false);
eq('lfa complete and not cached', lfa(null, false, '2026-12-12T06:00:00Z'), true);
eq('lfa partial copy is replaced', lfa('2026-12-11T18:00:00Z', false, '2026-12-12T07:00:00Z'), true);
eq('lfa full copy is kept', lfa('2026-12-12T07:00:00Z', false, '2026-12-15T07:00:00Z'), false);
eq('lfa unfinished match, same day', lfa('2026-12-12T07:00:00Z', true, '2026-12-12T20:00:00Z'), false);
eq('lfa unfinished match, a day later', lfa('2026-12-12T07:00:00Z', true, '2026-12-13T07:00:00Z'), true);
eq('lfa only one retry', lfa('2026-12-13T07:00:00Z', true, '2026-12-16T07:00:00Z'), false);

console.log(bad === 0 ? `ALL OK (${total} checks)` : `${bad} of ${total} checks failed`);
process.exit(bad === 0 ? 0 : 1);
