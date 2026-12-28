// src/lib/services/fstResultFetcher.ts
// Fetches match results: TheSportsDB → ESPN → SofaScore
//
// Two rules hold for every source here: a result is taken only from the same side of a club (first team / youth / reserves /
// women, see teamSides.ts) and only from the same home/away order — a "swapped" pairing is another fixture.

import { zagrebToUtc } from '../manualTip';
import { sideKey } from './teamSides';

// Compact names that sources spell very differently.
const TEAM_ALIASES: Record<string, string> = {
  hearts: 'heartofmidlothian',
  psg: 'parissaintgermain',
  parissg: 'parissaintgermain',
  parissaintgermain: 'parissaintgermain',
  // Spellings seen in the [NameMiss] audit (2026-10): same club, different wording between sources.
  staderennais: 'rennes',
  slaviaprague: 'slaviapraha',
  mkdons: 'miltonkeynesdons',
  fccologne: 'fckoln',
  cologne: 'fckoln',
  koln: 'fckoln',
  borussiamgladbach: 'borussiamonchengladbach',
  eszarzis: 'esperencesportivedezarzis',
  esperancesportivedezarzis: 'esperencesportivedezarzis',
  celtadevigoii: 'rcceltafortuna',
  lyon: 'olympiquelyonnais',
  psvii: 'jongpsv',
  psv2: 'jongpsv',
  bayernmunchen: 'bayernmunich',
  manutd: 'manchesterunited',
  mancity: 'manchestercity',
  spurs: 'tottenhamhotspur',
  wolves: 'wolverhamptonwanderers',
  inter: 'internazionale',
  intermilan: 'internazionale',
  // "CS U Craiova" (FreeTips) = "Universitatea Craiova" (ESPN, SportsAPIPro) = "Univ. Craiova" (LiveFootballAPI).
  csucraiova: 'universitateacraiova',
  csuniversitateacraiova: 'universitateacraiova',
  univcraiova: 'universitateacraiova',
  // "Gualberto Villarroel SJ" (FootballPark) = "GV San José" (ESPN), Bolivia.
  gualbertovillarroelsj: 'gvsanjose',
  gualbertovillarroelsanjose: 'gvsanjose',
  // "Sebat Genclikspor" (FreeTips, Zulubet) = "Sebatspor" (TheSportsDB) = "Sebat Spor Kulübü" (SportsAPIPro), Turkey.
  sebatspor: 'sebatgenclikspor',
  sebatsporkulubu: 'sebatgenclikspor',
};

// Club-name filler words that differ between sources ("Celta de Vigo" vs "Celta Vigo").
const TEAM_STOPWORDS = new Set(['fc', 'cf', 'afc', 'sc', 'fk', 'sk', 'cd', 'ud', 'rc', 'de', 'of', 'the', 'club']);

// Letters that Unicode decomposition leaves alone ("Lillestrøm" must equal "Lillestrom").
const SPECIAL_LETTERS: Record<string, string> = { 'ø': 'o', 'æ': 'ae', 'œ': 'oe', 'ß': 'ss', 'ł': 'l', 'đ': 'd', 'ð': 'd', 'þ': 'th', 'ı': 'i' };

function stripMarks(name: string): string {
  return name
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[øæœßłđðþıØÆŒŁĐÐÞ]/g, (c) => SPECIAL_LETTERS[c.toLowerCase()] ?? c);
}

// Clubs whose names are a word-prefix of a different club (compact, without filler): never the same team.
const DISTINCT_CLUBS = new Set(['parisfc|parissaintgermain', 'dundee|dundeeunited', 'inter|intermiami', 'fortunakoln|koln', 'cologne|fortunakoln', 'fccologne|fortunakoln', 'fckoln|fortunakoln', 'gualbertovillarroelsanjose|sanjose', 'gualbertovillarroelsj|sanjose', 'gvsanjose|sanjose', 'clubsanjose|gvsanjose']);

function compactOf(name: string): string {
  return stripMarks(name).toLowerCase().replace(/[^a-z0-9]/g, '');
}

function normalize(name: string): string {
  const compact = compactOf(name);
  return TEAM_ALIASES[compact] ?? compact;
}

function nameTokens(name: string): string[] {
  return stripMarks(name)
    .toLowerCase()
    .replace(/\b(?:[a-z]\.){2,}/g, (m) => m.replace(/\./g, '')) // "F.C." / "A.F.C." -> "fc" / "afc"
    .split(/[^a-z0-9]+/)
    .filter((t) => t && !TEAM_STOPWORDS.has(t));
}

export function teamsMatch(a: string, b: string): boolean {
  const na = normalize(a);
  const nb = normalize(b);
  if (na === nb) return true;
  if (sideKey(a) !== sideKey(b)) return false; // first team vs reserve / youth / women's side ("PSV" vs "Jong PSV")
  if (DISTINCT_CLUBS.has([compactOf(a), compactOf(b)].sort().join('|'))) return false;
  // One compact name at the start or end of the other, from 4 letters on ("Farnham" / "Farnham Town", "Roma" / "AS Roma").
  // Matches in the middle do not count ("Aris" in "Paris", "Sport" in "Esperence Sportive"); whole words in the middle are
  // handled by the token rule below.
  const [shortC, longC] = na.length <= nb.length ? [na, nb] : [nb, na];
  if (shortC.length >= 4 && (longC.startsWith(shortC) || longC.endsWith(shortC))) return true;
  // Token fallback: every meaningful word of the shorter name matches a word of the longer one.
  const ta = nameTokens(a);
  const tb = nameTokens(b);
  const [small, big] = ta.length <= tb.length ? [ta, tb] : [tb, ta];
  // Prefixes and spelling differences are only trusted when both names have several words, so a second word has to agree too
  // ("Hearts" is not "Sacred Heart", "Atalanta" is not "Atlanta United", "Bay FC" is not "Bayern").
  const loose = ta.length >= 2 && tb.length >= 2;
  if (small.length > 0 && small.every((t) => big.some((u) => tokenMatch(t, u, loose)))) return true;
  return abbreviatedMatch(ta, tb);
}

/** "O. Petrolero" = "Oriente Petrolero": same word count (>= 2), first word an initial of the other, the rest matching. */
function abbreviatedMatch(a: string[], b: string[]): boolean {
  if (a.length !== b.length || a.length < 2) return false;
  const [x, y] = [a[0], b[0]];
  const initial = (x.length === 1 && y.startsWith(x)) || (y.length === 1 && x.startsWith(y));
  return initial && a.slice(1).every((t, i) => tokenMatch(t, b[i + 1], true));
}

function editDistance(a: string, b: string): number {
  const dp = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) dp[0][j] = j;
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      dp[i][j] = Math.min(dp[i - 1][j] + 1, dp[i][j - 1] + 1, dp[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
  }
  return dp[a.length][b.length];
}

/** Two words of a club name that plausibly denote the same word: equal, prefix ("Uni" / Universitario), or a small spelling difference. */
function tokenMatch(x: string, y: string, loose: boolean): boolean {
  if (x === y) return true;
  if (!loose) return false;
  const [short, long] = x.length <= y.length ? [x, y] : [y, x];
  if (short.length >= 3 && long.startsWith(short)) return true;
  if (Math.abs(x.length - y.length) > 1) return false;
  // Spelling differences: 1 letter from 5 letters up, 2 letters only from 7 ("Akhdoud" / "Okhdood" yes, "Torino" / "Toronto" no).
  const d = editDistance(x, y);
  return (short.length >= 5 && d <= 1) || (short.length >= 7 && d <= 2);
}

// ── [NameMiss] diagnostics (log only, never changes resolving) ───────────────
// When a source has a FINISHED match on the right date in which exactly ONE of the tip's teams matches, the other
// name is probably spelled differently there — worth an alias. At most 5 distinct lines per tip.
let nameMissLogged = 0;
const nameMissSeen = new Set<string>();

export function resetNameMissLog(): void {
  nameMissLogged = 0;
  nameMissSeen.clear();
}

export function noteNameMiss(tipHome: string, tipAway: string, srcHome: string, srcAway: string, source: string, date: string): void {
  if (nameMissLogged >= 5) return;
  const straight = Number(teamsMatch(srcHome, tipHome)) + Number(teamsMatch(srcAway, tipAway));
  const swapped = Number(teamsMatch(srcHome, tipAway)) + Number(teamsMatch(srcAway, tipHome));
  if (straight === 2 || swapped === 2) return; // full match, nothing missed
  if (straight !== 1 && swapped !== 1) return; // neither team matched: unrelated match
  const line = `  [NameMiss] tip: ${tipHome} vs ${tipAway} | izvor: ${srcHome} vs ${srcAway} (${source}, ${date})`;
  if (nameMissSeen.has(line)) return;
  nameMissSeen.add(line);
  nameMissLogged++;
  console.log(line);
}

// Bets settle on the score after 90 minutes. TheSportsDB's score of an "AET"/"PEN" match includes extra time, so
// those statuses are deliberately not accepted here.
function isFinished(strStatus: string): boolean {
  const s = (strStatus ?? '').toLowerCase();
  return s === 'match finished' || s === 'ft';
}

interface MatchScore {
  homeScore: number;
  awayScore: number;
}

/**
 * Goals after 90 minutes from a SofaScore-shaped score ({ current, normaltime, overtime, penalties … }). `current`
 * includes extra time, so without `normaltime` it counts only for a match that did not go further.
 */
export function sofaRegulationGoals(score: any, statusCode?: number): number | null {
  if (typeof score?.normaltime === 'number') return score.normaltime;
  const wentFurther =
    statusCode === 110 || statusCode === 120 || score?.overtime != null || score?.extra1 != null || score?.penalties != null;
  return !wentFurther && typeof score?.current === 'number' ? score.current : null;
}

async function fetchJson(url: string, timeoutMs = 10_000, extraHeaders: Record<string, string> = {}): Promise<any> {
  try {
    const res = await fetch(url, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
        'Accept': 'application/json, text/plain, */*',
        'Accept-Language': 'en-US,en;q=0.9',
        ...extraHeaders,
      },
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) {
      const host = new URL(url).hostname;
      console.log(`  [HTTP] ${res.status} from ${host}`);
      return null;
    }
    return await res.json();
  } catch {
    return null;
  }
}

// ── TheSportsDB ───────────────────────────────────────────────────────────────

export function findInSportsDBEvents(events: any[], homeTeam: string, awayTeam: string, date = ''): MatchScore | null {
  for (const ev of events) {
    if (!isFinished(ev.strStatus ?? '')) continue;
    const evHome = ev.strHomeTeam ?? '';
    const evAway = ev.strAwayTeam ?? '';
    noteNameMiss(homeTeam, awayTeam, evHome, evAway, 'TheSportsDB', date);
    if (!teamsMatch(evHome, homeTeam) || !teamsMatch(evAway, awayTeam)) continue;
    const intHome = parseInt(ev.intHomeScore ?? '', 10);
    const intAway = parseInt(ev.intAwayScore ?? '', 10);
    if (isNaN(intHome) || isNaN(intAway)) continue;
    return { homeScore: intHome, awayScore: intAway };
  }
  return null;
}

// TheSportsDB's old free key "3" was permanently disabled (403); "123" is the current public test key.
const SPORTSDB_KEY = '123';

// The public key is rate limited (~30 requests/minute, Cloudflare 1015 beyond that) — space the calls out.
let lastSportsDbCall = 0;
async function sportsDbJson(url: string): Promise<any> {
  const wait = lastSportsDbCall + 2100 - Date.now();
  if (wait > 0) await new Promise((r) => setTimeout(r, wait));
  lastSportsDbCall = Date.now();
  return fetchJson(url);
}

/** Query strings for searchevents: full names, filler words dropped, and first significant word only. */
function sportsDbQueries(homeTeam: string, awayTeam: string): string[] {
  const first = (n: string) => nameTokens(n)[0] ?? n;
  const stripped = (n: string) => nameTokens(n).join(' ') || n;
  const variants = [
    [homeTeam, awayTeam],
    [stripped(homeTeam), stripped(awayTeam)],
    [first(homeTeam), first(awayTeam)],
  ];
  const out = new Set(variants.map(([h, a]) => `${h} vs ${a}`));
  return [...out].map((q) => encodeURIComponent(q));
}

async function fetchFromSportsDB(homeTeam: string, awayTeam: string, date: string): Promise<MatchScore | null> {
  const base = `https://www.thesportsdb.com/api/v1/json/${SPORTSDB_KEY}`;
  const dayJson = await sportsDbJson(`${base}/eventsday.php?d=${date}&s=Soccer`);
  if (dayJson) {
    const found = findInSportsDBEvents(dayJson.events ?? [], homeTeam, awayTeam, date);
    if (found) return found;
  }

  // Some sources date a tip one day after the match — accept the previous day too.
  const prev = new Date(Date.parse(date) - 864e5).toISOString().slice(0, 10);
  for (const query of sportsDbQueries(homeTeam, awayTeam)) {
    const json = await sportsDbJson(`${base}/searchevents.php?e=${query}`);
    if (!json) continue;
    for (const day of [date, prev]) {
      const found = findInSportsDBEvents((json.event ?? []).filter((e: any) => e.dateEvent === day), homeTeam, awayTeam, day);
      if (found) return found;
    }
  }
  return null;
}

// ── ESPN ─────────────────────────────────────────────────────────────────────

const ESPN_LEAGUES = [
  'all',
  'eng.1', 'esp.1', 'ger.1', 'ita.1', 'fra.1',
  'ned.1', 'por.1', 'tur.1', 'bel.1', 'sco.1',
  'usa.1', 'gre.1', 'aut.1',
  'uefa.champions', 'uefa.europa', 'uefa.europa.conf',
];

// ESPN names women's teams exactly like the men's ("Manchester United"), so the competition id has to tell them apart.
// Ids of every competition ESPN lists with gender FEMALE (sports.core.api.espn.com/v2/sports/soccer/leagues, 2026-11-29),
// without 5692 (CONCACAF Champions Cup, a men's tournament that is mislabelled there).
const ESPN_WOMEN_LEAGUES = new Set(
  ('795 3923 3925 5342 5499 8097 8301 17915 18969 18992 19483 19728 19868 19945 20115 20226 20381 20566 20571 20649 20703 ' +
    '20865 20955 20956 21191 21211 22060 22946 23088 23286 23390 23523 23537 23541 23633 24079 24081 24405 24458').split(' ')
);

export interface EspnMatch extends MatchScore {
  /** Set when the match went beyond 90 minutes: the score above then includes extra time and must not settle anything. */
  extraTime?: { eventId: string; shootout: boolean };
}

// Every other finished status (STATUS_FINAL_AET, STATUS_FINAL_PEN, STATUS_FINAL_OT …) means more than 90 minutes.
const ESPN_REGULATION_STATUSES = new Set(['STATUS_FULL_TIME', 'STATUS_FINAL']);

/**
 * The score after 90 minutes of a match that went further, from the per-period line of ESPN's match summary (1st half,
 * 2nd half, extra time …, shootout). null when the periods do not add up to the match score — seen in minor cups, where
 * ESPN lists empty halves next to a 2-2.
 */
export function espnRegulationScore(competitors: any[], final: MatchScore, shootout: boolean): MatchScore | null {
  const after90 = (homeAway: 'home' | 'away', goals: number): number | null => {
    const line: number[] = (competitors.find((c) => c.homeAway === homeAway)?.linescores ?? []).map((l: any) =>
      parseInt(l.displayValue, 10)
    );
    const played = shootout ? line.slice(0, -1) : line;
    // A negative period (seen for PSG - Arsenal: "0,2,-1,0") can still add up to the score while the halves are wrong.
    if (played.length < 2 || played.some((n) => n < 0) || played.reduce((a, b) => a + b, 0) !== goals) return null;
    return played[0] + played[1];
  };
  const homeScore = after90('home', final.homeScore);
  const awayScore = after90('away', final.awayScore);
  return homeScore === null || awayScore === null ? null : { homeScore, awayScore };
}

/** Home and away team of an ESPN event; women's teams get a " W" suffix. */
function espnTeams(event: any): { home: any; away: any; homeName: string; awayName: string } | null {
  const competitors: any[] = event.competitions?.[0]?.competitors ?? [];
  const home = competitors.find((c) => c.homeAway === 'home');
  const away = competitors.find((c) => c.homeAway === 'away');
  if (!home || !away) return null;
  const women = ESPN_WOMEN_LEAGUES.has(String(event.uid ?? '').match(/~l:(\d+)/)?.[1] ?? '');
  const named = (team: any): string => {
    const name: string = team?.displayName ?? team?.name ?? '';
    return women && !sideKey(name).includes('W') ? `${name} W` : name;
  };
  return { home, away, homeName: named(home.team), awayName: named(away.team) };
}

/** Every match ESPN lists for a day, whatever its status, with the exact kickoff. Empty when ESPN does not answer. */
export async function fetchEspnFixtures(date: string): Promise<{ homeTeam: string; awayTeam: string; kickoffMs: number }[]> {
  const json = await fetchJson(
    `https://site.api.espn.com/apis/site/v2/sports/soccer/all/scoreboard?dates=${date.replace(/-/g, '')}&limit=500`,
    20_000
  );
  return ((json?.events ?? []) as any[]).flatMap((e) => {
    const teams = espnTeams(e);
    const kickoffMs = Date.parse(e.date ?? '');
    return teams && !isNaN(kickoffMs) ? [{ homeTeam: teams.homeName, awayTeam: teams.awayName, kickoffMs }] : [];
  });
}

export function findInEspnEvents(events: any[], homeTeam: string, awayTeam: string, date = ''): EspnMatch | null {
  for (const event of events) {
    const competition = event.competitions?.[0];
    if (!competition) continue;
    const statusName: string = competition.status?.type?.name ?? '';
    if (!statusName.includes('FINAL') && !statusName.includes('FULL')) continue;

    const teams = espnTeams(event);
    if (!teams) continue;
    const { home, away, homeName, awayName } = teams;
    noteNameMiss(homeTeam, awayTeam, homeName, awayName, 'ESPN', date);
    if (!teamsMatch(homeName, homeTeam) || !teamsMatch(awayName, awayTeam)) continue;

    const hs = parseInt(home.score ?? '', 10);
    const as_ = parseInt(away.score ?? '', 10);
    if (isNaN(hs) || isNaN(as_)) continue;
    if (ESPN_REGULATION_STATUSES.has(statusName)) return { homeScore: hs, awayScore: as_ };
    return { homeScore: hs, awayScore: as_, extraTime: { eventId: String(event.id ?? ''), shootout: statusName.includes('PEN') } };
  }
  return null;
}

async function fetchFromESPNLeagues(homeTeam: string, awayTeam: string, date: string, leagues: string[]): Promise<EspnMatch | null> {
  const d = date.replace(/-/g, '');
  const results = await Promise.allSettled(
    leagues.map((league) =>
      fetchJson(
        `https://site.api.espn.com/apis/site/v2/sports/soccer/${league}/scoreboard?dates=${d}&limit=500`,
        7_000
      )
    )
  );

  for (const result of results) {
    if (result.status !== 'fulfilled' || !result.value) continue;
    const found = findInEspnEvents(result.value.events ?? [], homeTeam, awayTeam, date);
    if (found) return found;
  }
  return null;
}

// ── SportAPI7 (RapidAPI → SofaScore data) ────────────────────────────────────
// SofaScore-compatible data via RapidAPI proxy — works from GitHub Actions IPs.
// Subscribe free at rapidapi.com/rapidsportapi/api/sportapi7 → add RAPIDAPI_KEY

async function fetchFromSportApi7(homeTeam: string, awayTeam: string, date: string): Promise<MatchScore | null> {
  const apiKey = process.env.RAPIDAPI_KEY;
  if (!apiKey) return null;

  const json = await fetchJson(
    `https://sportapi7.p.rapidapi.com/api/v1/sport/football/scheduled-events/${date}`,
    15_000,
    {
      'x-rapidapi-key': apiKey,
      'x-rapidapi-host': 'sportapi7.p.rapidapi.com',
    }
  );
  if (!json) return null;

  const events: any[] = json.events ?? [];
  console.log(`  [SportAPI7] Total events: ${events.length}`);
  if (events.length > 0) {
    const sample = events[0];
    console.log(`  [SportAPI7] Sample: ${sample.homeTeam?.name} vs ${sample.awayTeam?.name}, status code: ${sample.status?.code}`);
  }

  for (const event of events) {
    const statusCode: number = event.status?.code ?? 0;
    const evHome: string = event.homeTeam?.name ?? '';
    const evAway: string = event.awayTeam?.name ?? '';
    const pairing = teamsMatch(evHome, homeTeam) && teamsMatch(evAway, awayTeam);

    // Log when we find the match (regardless of status)
    if (pairing) {
      console.log(`  [SportAPI7] Found match: ${evHome} vs ${evAway}, status: ${statusCode}, score: ${event.homeScore?.current}-${event.awayScore?.current}`);
    }

    if (statusCode !== 100 && statusCode !== 110 && statusCode !== 120) continue;
    if (!pairing) continue;

    const hs = sofaRegulationGoals(event.homeScore, statusCode);
    const as_ = sofaRegulationGoals(event.awayScore, statusCode);
    if (hs === null || as_ === null) continue;

    return { homeScore: hs, awayScore: as_ };
  }
  return null;
}

// ── ESPN lookup with the 90-minute rule ──────────────────────────────────────

/** ESPN saw the match go beyond 90 minutes but its periods cannot be read. */
const UNREADABLE = 'unreadable';

const shiftDay = (date: string, n: number) => new Date(Date.parse(date) + n * 864e5).toISOString().slice(0, 10);

async function espnAfter90(hit: EspnMatch): Promise<MatchScore | typeof UNREADABLE> {
  const { extraTime, ...final } = hit;
  if (!extraTime) return final;
  const json = await fetchJson(`https://site.api.espn.com/apis/site/v2/sports/soccer/all/summary?event=${extraTime.eventId}`);
  const regulation = espnRegulationScore(json?.header?.competitions?.[0]?.competitors ?? [], final, extraTime.shootout);
  console.log(
    `  [ESPN] went beyond 90 minutes (ended ${final.homeScore}-${final.awayScore}) — after 90: ` +
      (regulation ? `${regulation.homeScore}-${regulation.awayScore}` : 'not readable')
  );
  return regulation ?? UNREADABLE;
}

async function fetchFromESPN(homeTeam: string, awayTeam: string, date: string): Promise<MatchScore | typeof UNREADABLE | null> {
  const found =
    (await fetchFromESPNLeagues(homeTeam, awayTeam, date, ESPN_LEAGUES)) ??
    // Some sources date a tip one day after the match was played (scraped late) — look at the day before too.
    (await fetchFromESPNLeagues(homeTeam, awayTeam, shiftDay(date, -1), ['all']));
  return found ? espnAfter90(found) : null;
}

/**
 * For score sources that do not say how long a match lasted (the BetMines pages): if ESPN saw the match go beyond 90
 * minutes, ESPN's 90-minute score replaces theirs — null (keep pending) when ESPN cannot tell it.
 */
export async function checkAgainstExtraTime(
  score: MatchScore, homeTeam: string, awayTeam: string, date: string
): Promise<MatchScore | null> {
  for (const day of [date, shiftDay(date, 1), shiftDay(date, -1)]) {
    const found = await fetchFromESPNLeagues(homeTeam, awayTeam, day, ['all']);
    if (!found) continue;
    if (!found.extraTime) return score;
    const regulation = await espnAfter90(found);
    return regulation === UNREADABLE ? null : regulation;
  }
  return score;
}

// ── API-Football (api-sports.io) ──────────────────────────────────────────────
// 100 free requests/day — use as fallback only

async function fetchFromApiFootball(homeTeam: string, awayTeam: string, date: string): Promise<MatchScore | null> {
  const apiKey = process.env.API_FOOTBALL_KEY;
  if (!apiKey) return null;

  const json = await fetchJson(
    `https://v3.football.api-sports.io/fixtures?date=${date}&status=FT-AET-PEN`,
    15_000,
    { 'x-apisports-key': apiKey }
  );
  if (!json) return null;

  for (const item of json.response ?? []) {
    const evHome: string = item.teams?.home?.name ?? '';
    const evAway: string = item.teams?.away?.name ?? '';
    if (!teamsMatch(evHome, homeTeam) || !teamsMatch(evAway, awayTeam)) continue;

    // `goals` includes extra time; `score.fulltime` is the score after 90 minutes.
    const regular = item.fixture?.status?.short === 'FT';
    const hs = item.score?.fulltime?.home ?? (regular ? item.goals?.home : null);
    const as_ = item.score?.fulltime?.away ?? (regular ? item.goals?.away : null);
    if (hs === null || hs === undefined || as_ === null || as_ === undefined) continue;

    return { homeScore: hs, awayScore: as_ };
  }
  return null;
}

// ── SofaScore ────────────────────────────────────────────────────────────────
// Covers all leagues globally, no API key required

async function fetchFromSofaScore(homeTeam: string, awayTeam: string, date: string): Promise<MatchScore | null> {
  const json = await fetchJson(
    `https://api.sofascore.com/api/v1/sport/football/scheduled-events/${date}`,
    10_000,
    {
      'Referer': 'https://www.sofascore.com/',
      'Origin': 'https://www.sofascore.com',
      'Cache-Control': 'no-cache',
    }
  );
  if (!json) return null;

  for (const event of json.events ?? []) {
    const statusCode: number = event.status?.code ?? 0;
    // SofaScore: code 100 = finished, 120 = after extra time, 110 = after penalties
    if (statusCode !== 100 && statusCode !== 110 && statusCode !== 120) continue;

    const evHome: string = event.homeTeam?.name ?? '';
    const evAway: string = event.awayTeam?.name ?? '';
    if (!teamsMatch(evHome, homeTeam) || !teamsMatch(evAway, awayTeam)) continue;

    const hs = sofaRegulationGoals(event.homeScore, statusCode);
    const as_ = sofaRegulationGoals(event.awayScore, statusCode);
    if (hs === null || as_ === null) continue;

    return { homeScore: hs, awayScore: as_ };
  }
  return null;
}

// ── Public API ────────────────────────────────────────────────────────────────

/**
 * Kickoff (ms) from a tip date + "HH:MM". The clock time is read as UTC on purpose: the sources publish local times (UTC+1/+2),
 * so this is later than the real kickoff, which keeps the "match is over" estimate on the safe side.
 */
/**
 * Kickoff of a stored tip: `date` is the match's UTC day, `hhmm` the Zagreb clock. A late match is past midnight in Zagreb
 * ("00:30" on the 7th = 23:30 UTC on the 7th), so its clock belongs to the next Zagreb day.
 */
export function kickoffMsFrom(date: string, hhmm?: string | null): number | undefined {
  const m = (hhmm ?? '').match(/^(\d{1,2}):(\d{2})/);
  if (!m) return undefined;
  const ms = zagrebToUtc(`${date}T${m[1].padStart(2, '0')}:${m[2]}`);
  return ms < Date.parse(date) ? ms + 864e5 : ms;
}

export const MATCH_DURATION_MS = 2.5 * 3600 * 1000;

/**
 * Whether the tipped match can be over. Until then nothing may settle the tip: the only finished game of the same two names
 * would be another one (a youth or women's match earlier that day, or the day before).
 */
export function matchCanBeOver(date: string, kickoffMs?: number, now = Date.now()): boolean {
  if (kickoffMs !== undefined && !Number.isNaN(kickoffMs)) return now >= kickoffMs + MATCH_DURATION_MS;
  return date < new Date(now).toISOString().slice(0, 10);
}

export async function fetchScoreFromSportsDB(
  homeTeam: string,
  awayTeam: string,
  date: string,
  kickoffMs?: number,
  opts: { freeOnly?: boolean } = {} // freeOnly: only sources without a daily or total call budget
): Promise<MatchScore | null> {
  if (!matchCanBeOver(date, kickoffMs)) {
    console.log('  [Fetch] match cannot be over yet — not looked up');
    return null;
  }
  resetNameMissLog();
  // Zulubet and ESPN come first: both are known to give the score after 90 minutes, which is what bets settle on.
  console.log(`  [Fetch] Zulubet...`);
  const { findZulubetScore } = await import('../scraper/zulubet');
  const zulu = await findZulubetScore(homeTeam, awayTeam, date).catch(() => null);
  if (zulu) { console.log(`  [Fetch] Zulubet: ${zulu.homeScore}-${zulu.awayScore}`); return zulu; }
  console.log(`  [Fetch] Zulubet: no result`);

  console.log(`  [Fetch] ESPN (${ESPN_LEAGUES.length} leagues parallel)...`);
  const espn = await fetchFromESPN(homeTeam, awayTeam, date);
  if (espn && espn !== UNREADABLE) { console.log(`  [Fetch] ESPN: ${espn.homeScore}-${espn.awayScore}`); return espn; }
  console.log(`  [Fetch] ESPN: no result`);
  // A match that went beyond 90 minutes: sources that cannot tell the two scores apart must not answer any more.
  const wentFurther = espn === UNREADABLE;

  if (!wentFurther) {
    console.log(`  [Fetch] TheSportsDB...`);
    const sportsDb = await fetchFromSportsDB(homeTeam, awayTeam, date);
    if (sportsDb) { console.log(`  [Fetch] TheSportsDB: ${sportsDb.homeScore}-${sportsDb.awayScore}`); return sportsDb; }
    console.log(`  [Fetch] TheSportsDB: no result`);
  }
  if (opts.freeOnly) return null;

  if (process.env.SPORTSAPIPRO_KEY) {
    console.log(`  [Fetch] SportsAPIPro...`);
    const { fetchScoreFromSportsApiPro } = await import('./sportsApiProFetcher');
    const sap = await fetchScoreFromSportsApiPro(homeTeam, awayTeam, date, kickoffMs);
    if (sap) { console.log(`  [Fetch] SportsAPIPro: ${sap.homeScore}-${sap.awayScore}`); return sap; }
    console.log(`  [Fetch] SportsAPIPro: no result`);
  }

  if (process.env.LIVEFOOTBALLAPI_KEY && !wentFurther) {
    console.log(`  [Fetch] LiveFootballAPI...`);
    const { fetchScoreFromLiveFootballApi } = await import('./liveFootballApiFetcher');
    const lfa = await fetchScoreFromLiveFootballApi(homeTeam, awayTeam, date, kickoffMs);
    if (lfa) { console.log(`  [Fetch] LiveFootballAPI: ${lfa.homeScore}-${lfa.awayScore}`); return lfa; }
    console.log(`  [Fetch] LiveFootballAPI: no result`);
  }

  console.log(`  [Fetch] SportAPI7 (RapidAPI)...`);
  const sportApi7 = await fetchFromSportApi7(homeTeam, awayTeam, date);
  if (sportApi7) { console.log(`  [Fetch] SportAPI7: ${sportApi7.homeScore}-${sportApi7.awayScore}`); return sportApi7; }
  console.log(`  [Fetch] SportAPI7: no result`);

  console.log(`  [Fetch] SofaScore...`);
  const sofa = await fetchFromSofaScore(homeTeam, awayTeam, date);
  if (sofa) { console.log(`  [Fetch] SofaScore: ${sofa.homeScore}-${sofa.awayScore}`); return sofa; }
  console.log(`  [Fetch] SofaScore: no result`);

  if (process.env.API_FOOTBALL_KEY) {
    console.log(`  [Fetch] API-Football...`);
    const apiFb = await fetchFromApiFootball(homeTeam, awayTeam, date);
    if (apiFb) { console.log(`  [Fetch] API-Football: ${apiFb.homeScore}-${apiFb.awayScore}`); return apiFb; }
    console.log(`  [Fetch] API-Football: no result`);
  }

  // Web search (Jina) — accepted only when two different sites state the same score.
  if (process.env.JINA_API_KEY && !wentFurther) {
    console.log(`  [Fetch] Web search...`);
    const { fetchScoreViaSearch } = await import('./searchScoreFetcher');
    const found = await fetchScoreViaSearch(homeTeam, awayTeam, date, kickoffMs);
    if (found) { console.log(`  [Fetch] Web search: ${found.homeScore}-${found.awayScore}`); return found; }
    console.log(`  [Fetch] Web search: no result`);
  }

  // Final fallback: Gemini with Google Search grounding
  if (process.env.GEMINI_API_KEY && !wentFurther) {
    console.log(`  [Fetch] Gemini Search...`);
    const { fetchScoreWithGemini } = await import('./geminiEvaluator');
    const gemini = await fetchScoreWithGemini(homeTeam, awayTeam, date);
    if (gemini) { console.log(`  [Fetch] Gemini: ${gemini.homeScore}-${gemini.awayScore}`); return gemini; }
    console.log(`  [Fetch] Gemini: no result`);
  }

  return null;
}
