// src/lib/manualTip.ts
// Manual entry of a tip whose scraper failed: what each source needs, and the check of what was typed in. Pure (no
// database, no Node APIs), because the form in the browser uses it too.

import type { ExtLeg, ExtScrapedTip, ExtSourceKey } from './scraper/tiporacle';
import type { ScrapedDouble } from './types';

/** single = one match; ticket = several matches, one bet; picks = up to `max` separate one-match bets. */
export type ManualShape = 'single' | 'ticket' | 'picks';

export interface ManualSource {
  url: string;
  shape: ManualShape;
  min: number;
  max: number;
  hint?: string;
}

const single = (url: string): ManualSource => ({ url, shape: 'single', min: 1, max: 1 });

/** Every source that is still scraped. A new source must be added here too, otherwise its failures are not reported. */
export const MANUAL_SOURCES: Record<string, ManualSource> = {
  BETMINES: { url: 'https://betmines.com/daily-bets-football', shape: 'ticket', min: 2, max: 4, hint: 'Kartica "Double".' },
  BETMINES_RISK: { url: 'https://betmines.com/daily-bets-football', shape: 'ticket', min: 2, max: 6, hint: 'Kartica "Risk".' },
  FST: single('https://www.freesupertips.com/bet-of-the-day-tips/'),
  FT: single('https://www.freetips.com/betting/bet-of-the-day/'),
  FREETIPS_DOUBLE: { url: 'https://www.freetips.com/betting/daily-double-tips/', shape: 'ticket', min: 2, max: 4 },
  TIPORACLE_PICK: single('https://www.tiporacle.com/oracle-picks-today'),
  TIPORACLE_3ODDS: { url: 'https://www.tiporacle.com/3-odds-tips', shape: 'ticket', min: 2, max: 6 },
  FOOTYACCA: single('https://footyaccumulators.com/football-tips/bet-of-the-day'),
  FOOTBALLPARK: single('https://footballpark.com/betting/tips/bet-of-the-day'),
  FOOTBALLSUPER: single('https://www.footballsuper.tips/football-accumulators-tips/football-tips-prediction-of-the-day/'),
  BETCLEVER: single('https://betclever.com/football-tips/bet-of-the-day/'),
  ZULUBET: {
    url: 'https://www.zulubet.com/',
    shape: 'picks',
    min: 1,
    max: 3,
    hint: 'Do 3 para s tipom 1, X ili 2 i koeficijentom 1.70-2.20, redom od najveće vjerojatnosti.',
  },
};

const LINES = ['0.5', '1.5', '2.5', '3.5', '4.5', '5.5'];

/** Bets the resolvers settle from the final score alone (vocabulary of extTipEvaluator). */
export const PLAIN_MARKETS: { value: string; label: string }[] = [
  { value: 'Home Win', label: '1 (domaćin)' },
  { value: 'Draw', label: 'X (neriješeno)' },
  { value: 'Away Win', label: '2 (gost)' },
  { value: 'Home or Draw', label: '1X' },
  { value: 'Draw or Away', label: 'X2' },
  { value: 'Home or Away', label: '12' },
  { value: 'BTTS - Yes', label: 'Oba daju gol (GG)' },
  { value: 'BTTS - No', label: 'Oba ne daju gol (NG)' },
  ...LINES.map((l) => ({ value: `Over ${l} Goals`, label: `Više od ${l}` })),
  ...LINES.map((l) => ({ value: `Under ${l} Goals`, label: `Manje od ${l}` })),
];

export const COMBINED_MARKETS: { value: string; label: string }[] = [
  { value: 'Home Win & Over 1.5 Goals', label: '1 i više od 1.5' },
  { value: 'Home Win & Over 2.5 Goals', label: '1 i više od 2.5' },
  { value: 'Home Win & BTTS - Yes', label: '1 i GG' },
  { value: 'Away Win & Over 1.5 Goals', label: '2 i više od 1.5' },
  { value: 'Away Win & Over 2.5 Goals', label: '2 i više od 2.5' },
  { value: 'Away Win & BTTS - Yes', label: '2 i GG' },
  { value: 'BTTS - Yes & Over 2.5 Goals', label: 'GG i više od 2.5' },
];

const OUTCOMES = ['Home Win', 'Draw', 'Away Win'];

/** Markets offered for a source, and whether a bet may also be typed in freely. */
export function marketsFor(source: string) {
  if (source === 'ZULUBET') return { options: PLAIN_MARKETS.filter((m) => OUTCOMES.includes(m.value)), free: false };
  // The BetMines resolver has no separate pick text: anything beyond a plain market could be settled as another bet.
  if (source === 'BETMINES') return { options: PLAIN_MARKETS, free: false };
  return { options: [...PLAIN_MARKETS, ...COMBINED_MARKETS], free: true };
}

export interface ManualMatch {
  homeTeam: string;
  awayTeam: string;
  market: string;
  /** Zagreb clock time, "YYYY-MM-DDTHH:MM" (what <input type="datetime-local"> gives). */
  kickoff: string;
  odd: number | null;
}

export interface ManualInput {
  matches: ManualMatch[];
  /** Tickets only. */
  totalOdds: number | null;
}

export interface FixedTip {
  date: string;
  homeTeam: string;
  awayTeam: string;
  pick: string;
  market: string;
  kickoff: string;
  odd: number;
}

/** `firstKickoffMs`: whether the tip was typed in before or after its (first) match started. */
export type ManualTip = { firstKickoffMs: number } & (
  | { kind: 'betmines'; double: ScrapedDouble }
  | { kind: 'fst'; tip: FixedTip }
  | { kind: 'ft'; tip: FixedTip }
  | { kind: 'ext'; tips: ExtScrapedTip[] }
);

/** A mistake in what was typed in; the message is shown to the user. */
export class ManualInputError extends Error {}

/** UTC instant (ms) of a Zagreb clock time, winter or summer; NaN when unreadable. */
export function zagrebToUtc(local: string): number {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(local)) return NaN;
  const wall = Date.parse(`${local}:00Z`);
  if (Number.isNaN(wall)) return NaN;
  const shownAt = (ms: number) => Date.parse(`${new Date(ms).toLocaleString('sv-SE', { timeZone: 'Europe/Zagreb' }).replace(' ', 'T')}Z`);
  const guess = wall - (shownAt(wall) - wall);
  return guess - (shownAt(guess) - wall); // the first guess can fall on the other side of a clock change
}

const text = (v: unknown, what: string): string => {
  const s = typeof v === 'string' ? v.replace(/\s+/g, ' ').trim() : '';
  if (!s) throw new ManualInputError(`${what}: obavezno polje.`);
  if (s.length > 100) throw new ManualInputError(`${what}: predugačak tekst.`);
  return s;
};

const price = (v: unknown, what: string): number => {
  if (typeof v !== 'number' || !Number.isFinite(v) || v <= 1 || v > 1000) {
    throw new ManualInputError(`${what}: koeficijent mora biti broj veći od 1.`);
  }
  return Math.round(v * 100) / 100;
};

/** The labels the fixed-table scrapers store ("Home", "BTTS", "Over 2.5"), so history looks the same. */
function shortMarket(market: string): string {
  const known: Record<string, string> = { 'Home Win': 'Home', 'Away Win': 'Away', 'BTTS - Yes': 'BTTS', 'BTTS - No': 'No BTTS' };
  return known[market] ?? market.replace(/^((?:Over|Under) \d\.5) Goals$/, '$1');
}

/** Checks the input and turns it into what the scraper of that source would have stored. Throws ManualInputError. */
export function buildManualTip(source: string, date: string, input: ManualInput): ManualTip {
  const cfg = MANUAL_SOURCES[source];
  if (!cfg) throw new ManualInputError('Nepoznat izvor.');
  const rows = Array.isArray(input?.matches) ? input.matches : [];
  if (rows.length < cfg.min || rows.length > cfg.max) {
    throw new ManualInputError(cfg.min === cfg.max ? `Potrebno je parova: ${cfg.min}.` : `Broj parova mora biti od ${cfg.min} do ${cfg.max}.`);
  }

  const { options, free } = marketsFor(source);
  const listed = new Set(options.map((o) => o.value));
  const ownOdds = cfg.shape !== 'ticket' || source === 'BETMINES';
  const seen = new Set<string>();

  const matches = rows.map((m, i) => {
    const at = `Par ${i + 1}`;
    const homeTeam = text(m?.homeTeam, `${at}, domaćin`);
    const awayTeam = text(m?.awayTeam, `${at}, gost`);
    const market = text(m?.market, `${at}, tip`);
    if (homeTeam.toLowerCase() === awayTeam.toLowerCase()) throw new ManualInputError(`${at}: domaćin i gost su isti.`);
    const key = `${homeTeam}|${awayTeam}`.toLowerCase();
    if (seen.has(key)) throw new ManualInputError(`${at}: isti par je upisan dvaput.`);
    seen.add(key);
    if (!listed.has(market) && !free) throw new ManualInputError(`${at}: tip nije s popisa.`);

    const ms = zagrebToUtc(typeof m?.kickoff === 'string' ? m.kickoff : '');
    if (Number.isNaN(ms)) throw new ManualInputError(`${at}: nedostaje početak utakmice.`);
    const days = (ms - Date.parse(date)) / 864e5;
    if (days < -1 || days > 8) throw new ManualInputError(`${at}: datum utakmice je predaleko od ${date}.`);

    const odd = ownOdds ? price(m?.odd, at) : 0;
    if (source === 'ZULUBET' && (odd < 1.7 || odd > 2.2)) throw new ManualInputError(`${at}: koeficijent mora biti 1.70-2.20.`);
    return { homeTeam, awayTeam, market, iso: new Date(ms).toISOString(), clock: m.kickoff.slice(11, 16), odd, listed: listed.has(market) };
  });

  const firstKickoffMs = Math.min(...matches.map((m) => Date.parse(m.iso)));

  if (source === 'BETMINES') {
    const product = Math.round(matches.reduce((a, m) => a * m.odd, 1) * 100) / 100;
    return {
      firstKickoffMs,
      kind: 'betmines',
      double: {
        date, // like the scraper: the day of the double, not of its first match
        totalOdds: input.totalOdds ? price(input.totalOdds, 'Ukupno') : product,
        selections: matches.map((m) => ({
          homeTeam: m.homeTeam,
          awayTeam: m.awayTeam,
          market: shortMarket(m.market),
          line: parseFloat(m.market.match(/^(?:Over|Under) (\d\.5)/)?.[1] ?? '') || null,
          odd: m.odd,
          league: '',
          country: '',
          kickoff: m.iso,
        })),
      },
    };
  }

  if (source === 'FST' || source === 'FT') {
    const m = matches[0];
    return {
      firstKickoffMs,
      kind: source === 'FST' ? 'fst' : 'ft',
      tip: {
        date: m.iso.slice(0, 10),
        homeTeam: m.homeTeam,
        awayTeam: m.awayTeam,
        pick: m.market,
        // A typed-in bet must be settled from its own text, so its label must not look like a market.
        market: m.listed ? shortMarket(m.market) : 'Other',
        kickoff: m.clock,
        odd: m.odd,
      },
    };
  }

  const base = { source: source as ExtSourceKey, league: '', confidence: null, sourceUrl: cfg.url };
  if (cfg.shape !== 'ticket') {
    return {
      firstKickoffMs,
      kind: 'ext',
      tips: matches.map((m, i) => ({
        ...base,
        date: m.iso.slice(0, 10),
        rank: i + 1,
        homeTeam: m.homeTeam,
        awayTeam: m.awayTeam,
        market: m.market,
        pick: m.market,
        kickoff: m.clock,
        odd: m.odd,
      })),
    };
  }

  const sorted = [...matches].sort((a, b) => a.iso.localeCompare(b.iso));
  const legs: ExtLeg[] = sorted.map((m) => ({
    homeTeam: m.homeTeam,
    awayTeam: m.awayTeam,
    market: m.market,
    kickoffIso: m.iso,
    status: 'PENDING',
    homeScore: null,
    awayScore: null,
  }));
  const label = `${legs.length}-fold: ${[...new Set(legs.map((l) => l.market))].join(' / ')}`;
  return {
    firstKickoffMs,
    kind: 'ext',
    tips: [
      {
        ...base,
        date: source === 'BETMINES_RISK' ? date : sorted[0].iso.slice(0, 10),
        rank: 1,
        homeTeam: sorted[0].homeTeam,
        awayTeam: sorted[0].awayTeam,
        market: label,
        pick: label,
        kickoff: sorted[0].clock,
        odd: price(input.totalOdds, 'Ukupno'),
        legs,
      },
    ],
  };
}
