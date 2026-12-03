// src/lib/services/extTipEvaluator.ts
// Settles tips written in the vocabulary of TipOracle / FootyAccumulators / FootballPark
// ("Home Win", "No Goal", "Over 2.5", "Sweden Win & Over 2.5" …).
// Returns null for markets it cannot settle, so the tip stays PENDING instead of being counted as VOID.

import { teamsMatch } from './fstResultFetcher';

type Result = 'WIN' | 'LOSS';

function evaluateLeg(leg: string, home: number, away: number): Result | null {
  const m = leg.toLowerCase().replace(/\s+/g, ' ').trim();
  const total = home + away;
  const both = home > 0 && away > 0;
  const w = (ok: boolean): Result => (ok ? 'WIN' : 'LOSS');

  // Half / team-specific markets cannot be settled from the full-time score alone.
  if (/half|1st|2nd|corner|card|\bfor\b|team (total|goals)/.test(m)) return null;

  const ou = m.match(/^(over|under)\s*(\d+(?:\.\d+)?)(?:\s*(?:match\s+)?goals?)?$/);
  if (ou) return w(ou[1] === 'over' ? total > +ou[2] : total < +ou[2]);

  // "<team> to win to nil" (written as "home to win to nil" after team-name substitution)
  const nil = m.match(/^(home|away) (?:to )?win to nil$/);
  if (nil) return w(nil[1] === 'home' ? home > away && away === 0 : away > home && home === 0);

  // Whole/half-goal handicap on a team ("France -1"). Level after the handicap: in a plain/Asian handicap that is a push,
  // which can't be WIN/LOSS → null; in a three-way "Handicap Result" bet ("Home -2 (3-way)") it is the handicap draw → LOSS.
  const hc = m.match(/^(home|away) ([+-]\d+(?:\.[05])?)( \(3-way\))?$/);
  if (hc) {
    const adj = (hc[1] === 'home' ? home - away : away - home) + +hc[2];
    if (adj === 0) return hc[3] ? 'LOSS' : null;
    return w(adj > 0);
  }

  if (m === 'home win' || m === 'home' || m === '1') return w(home > away);
  if (m === 'away win' || m === 'away' || m === '2') return w(away > home);
  if (m === 'draw' || m === 'x') return w(home === away);
  if (m === 'home or draw' || m === 'home win or draw' || m === '1x') return w(home >= away);
  if (m === 'draw or away' || m === 'draw or away win' || m === 'x2') return w(away >= home);
  if (m === 'home or away win' || m === 'home or away' || m === '12') return w(home !== away);

  if (m === 'both teams to score' || m === 'btts' || m === 'btts yes' || m === 'btts - yes' || m === 'goal') return w(both);
  if (m === 'no goal' || m === 'btts no' || m === 'btts - no' || m === 'both teams not to score') return w(!both);

  return null;
}

const loose = (n: string) =>
  n
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/\brep\.?(\s+of)?\b/g, 'republic of')
    .replace(/[^a-z0-9]/g, '');

/** Replace a leading team name by "home"/"away" so "Sweden Win" reads like "Away Win". */
function withSides(leg: string, homeTeam?: string, awayTeam?: string): string {
  const l = leg.trim();
  const starts = (team?: string) => !!team && l.toLowerCase().startsWith(team.toLowerCase() + ' ');
  if (starts(homeTeam)) return 'home' + l.slice(homeTeam!.length);
  if (starts(awayTeam)) return 'away' + l.slice(awayTeam!.length);

  // Names written differently ("Rep. Ireland" vs "Republic of Ireland"): split "<name> <market…>" and compare loosely.
  const m = l.match(/^(.+?)\s+((?:to )?win\b.*|[+-]\d.*)$/i);
  if (m) {
    const name = loose(m[1]);
    // Loose compare first; then the shared matcher, which knows aliases and abbreviations ("Paris SG" = Paris Saint-Germain).
    const same = (team?: string) => {
      const t = team ? loose(team) : '';
      if (!t) return false;
      return name === t || (Math.min(name.length, t.length) >= 5 && (name.includes(t) || t.includes(name))) || teamsMatch(m[1], team!);
    };
    if (same(homeTeam)) return 'home ' + m[2];
    if (same(awayTeam)) return 'away ' + m[2];
  }

  // Last resort: a leg that is ONLY a team name ("Bayern Munich and Both Teams To Score") means that team wins. It must not
  // contain any market word, otherwise "<team> to win to nil" or "<team> -1" would be read as a plain win.
  if (homeTeam && awayTeam && !/\b(win|wins|draw|nil|over|under|btts|goal|goals|score|yes|no|to|or)\b|[+-]\d/i.test(l)) {
    const h = teamsMatch(l, homeTeam);
    const a = teamsMatch(l, awayTeam);
    if (h && !a) return 'home win';
    if (a && !h) return 'away win';
  }
  return l;
}

export type OwnTextResult = Result | 'VOID' | null;

/**
 * Picks whose market label says something else than the bet: FreeSuperTips files "Sweden Double Chance (Win or Draw)" and
 * "Australia Draw No Bet" under "Draw" and "Spain To Win To Nil" under "Home", and "<team> Over 1.5 Team Goals" reads like
 * a match total. They are settled from the pick text only — never from the label, and never by asking an LLM.
 * undefined = not such a pick (the normal rules apply); null = it is one, but the score cannot settle it (stays PENDING).
 */
export function evaluateOwnText(
  pick: string,
  home: number,
  away: number,
  homeTeam: string,
  awayTeam: string,
  market = ''
): OwnTextResult | undefined {
  const text = pick.replace(/\s+/g, ' ').trim();
  // Who scored cannot be read from the score. FreeTips puts only the player in the pick and the bet in the market.
  if (/\b(to score (anytime|at any time|first|last)|goal ?scorer)\b/i.test(`${market} | ${text}`)) return null;
  if (!/double chance|draw no bet|to nil|team (total )?goals/i.test(text)) return undefined;

  /** Goals of [the named team, its opponent]; null when the name does not point to exactly one side. */
  const goals = (name: string): [number, number] | null => {
    const isHome = /^home$/i.test(name) || teamsMatch(name, homeTeam);
    const isAway = /^away$/i.test(name) || teamsMatch(name, awayTeam);
    if (isHome === isAway) return null;
    return isHome ? [home, away] : [away, home];
  };
  const w = (ok: boolean): Result => (ok ? 'WIN' : 'LOSS');
  const settle = (pattern: RegExp, rule: (own: number, other: number, m: RegExpMatchArray) => OwnTextResult) => {
    const m = text.match(pattern);
    if (!m) return undefined;
    const g = goals(m[1]);
    return g ? rule(g[0], g[1], m) : null;
  };

  const rules = [
    () => settle(/^(.+?) double chance(?: \(win or draw\))?$/i, (own, other) => w(own >= other)),
    () => settle(/^(.+?) draw no bet$/i, (own, other) => (own === other ? 'VOID' : w(own > other))),
    () => settle(/^(.+?) (?:to )?win to nil$/i, (own, other) => w(own > other && other === 0)),
    () =>
      settle(/^(.+?) (over|under) (\d+(?:\.\d+)?) team (?:total )?goals$/i, (own, _, m) =>
        own === +m[3] ? null : w(m[2].toLowerCase() === 'over' ? own > +m[3] : own < +m[3])
      ),
  ];
  for (const rule of rules) {
    const result = rule();
    if (result !== undefined) return result;
  }
  return null; // one of these bets in a wording (or combination) not covered above
}

/**
 * A handicap the local rules cannot settle (a push, or a line nobody could read) must stay PENDING: an LLM asked about
 * "Alternative Handicap Result: Ajax" has no line to go by and would be guessing.
 */
export function isHandicapMarket(market: string): boolean {
  return /handicap/i.test(market) || /^(home|away) [+-]\d+(?:\.\d+)?(?: \(3-way\))?$/i.test(market.trim());
}

/**
 * @param homeTeam/awayTeam optional — lets "Sweden Win & Over 2.5" resolve to away win + over 2.5.
 * Combined picks (legs joined by &, + or "and") win only when every leg wins.
 */
export function evaluateExtMarket(
  market: string,
  home: number,
  away: number,
  homeTeam?: string,
  awayTeam?: string
): Result | null {
  // FreeTips Daily Double tickets stored before its "To Win to Nil" market was mapped carry the label in front of the bet.
  // Only dropped when the bet itself says "win to nil", so a bare team name can never turn into a plain win.
  const bet = market.replace(/^\s*to win to nil\s*:\s*(?=.*\bwin to nil\s*$)/i, '');
  // A "+" directly before a digit is a handicap ("Home +1"), not a joiner: splitting there once read it as a plain win.
  const legs = bet.split(/\s*(?:&|\+(?!\d)|\band\b)\s*/i).filter(Boolean);
  const results = legs.map((l) => evaluateLeg(withSides(l, homeTeam, awayTeam).replace(/\s+to win$/i, ' win'), home, away));
  if (results.length === 0 || results.some((r) => r === null)) return null;
  return results.every((r) => r === 'WIN') ? 'WIN' : 'LOSS';
}
