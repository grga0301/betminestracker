// npm run test:picks — how a stored FreeSuperTips / FreeTips pick is judged from a final score (no network, no database).
// Add a case when a new wording appears. Every "label lies" case below once produced a wrong result.
import { evaluateStrict } from '../src/lib/services/geminiEvaluator';

delete process.env.GEMINI_API_KEY; // local rules only

type Want = 'WIN' | 'LOSS' | 'VOID' | null;
const cases: [market: string, home: string, away: string, hs: number, as: number, pick: string, want: Want][] = [
  // The label lies: double chance and draw no bet are filed under "Draw", win to nil under "Home"
  ['Draw', 'Coventry', 'Newcastle', 4, 1, 'Coventry Double Chance (Win or Draw)', 'WIN'],
  ['Draw', 'Poland', 'Sweden', 1, 1, 'Sweden Double Chance (Win or Draw)', 'WIN'],
  ['Draw', 'Gais', 'AIK', 2, 1, 'AIK Double Chance (Win or Draw)', 'LOSS'],
  ['Draw', 'Chelsea', 'Tottenham Hotspur', 0, 1, 'Tottenham Hotspur Double Chance (Win or Draw)', 'WIN'],
  ['Draw', 'Paraguay', 'Australia', 0, 0, 'Australia Draw No Bet', 'VOID'],
  ['Draw', 'Paraguay', 'Australia', 0, 1, 'Australia Draw No Bet', 'WIN'],
  ['Draw', 'Paraguay', 'Australia', 1, 0, 'Australia Draw No Bet', 'LOSS'],
  ['Home', 'Spain', 'Belgium', 2, 1, 'Spain To Win To Nil', 'LOSS'],
  ['Home', 'Spain', 'Belgium', 2, 0, 'Spain To Win To Nil', 'WIN'],
  ['Home', 'Spain', 'Belgium', 0, 0, 'Spain To Win To Nil', 'LOSS'],
  ['To Win to Nil', 'Al-Nassr Riyadh', 'Al Kholood', 5, 3, 'Al-Nassr Riyadh to win to nil', 'LOSS'],
  ['Barcelona Over 2.5 Team Goals', 'Galatasaray', 'Barcelona', 3, 1, 'Barcelona Over 2.5 Team Goals', 'LOSS'],
  ['Barcelona Over 2.5 Team Goals', 'Galatasaray', 'Barcelona', 1, 4, 'Barcelona Over 2.5 Team Goals', 'WIN'],
  ['Manchester City Over 1.5 Team Goals', 'Liverpool', 'Manchester City', 3, 1, 'Manchester City Over 1.5 Team Goals', 'LOSS'],
  // Cannot be settled from a score: stays PENDING
  ['Harry Kane To Score Anytime', 'Bayern Munich', 'Arsenal', 2, 2, 'Harry Kane To Score Anytime', null],
  ['To Score at Any Time', 'PSV', 'Heerenveen', 2, 0, 'Sven Mijnans', null], // FreeTips: the bet is only in the market
  ['Draw', 'Spain', 'Belgium', 2, 1, 'Someone Else Double Chance (Win or Draw)', null],
  ['Home', 'Spain', 'Belgium', 2, 0, 'Spain To Win To Nil and Over 2.5 Match Goals', null],
  // Ordinary picks keep working
  ['Home', 'Borussia Dortmund', 'Bayer Leverkusen', 2, 1, 'Borussia Dortmund to Win', 'WIN'],
  ['Away', 'Torino', 'Lazio', 1, 2, 'Lazio to Win', 'WIN'],
  ['Draw', 'Belgium', 'Italy', 1, 1, 'Draw', 'WIN'],
  ['BTTS', 'Bayern Munich', 'Borussia Dortmund', 2, 2, 'Bayern Munich and Both Teams To Score', 'LOSS'],
  ['BTTS', 'Real Madrid', 'PSV', 5, 1, 'Real Madrid & Yes', 'WIN'],
  ['BTTS', 'Liverpool', 'Arsenal', 0, 1, 'Both Teams To Score', 'LOSS'],
  ['Away & Over 2.5', 'Hull City', 'Brighton', 2, 0, 'Brighton to Win and Over 2.5 Match Goals', 'LOSS'],
  ['Home', 'Arsenal', 'Burnley', 1, 0, 'Arsenal to Win and Under 3.5 Match Goals', 'WIN'],
  ['Over 2.5', 'FC Groningen', 'Willem II', 1, 1, 'Over 2.5', 'LOSS'],
  ['Over 2.5 Match Goals', 'Morocco', 'Madagascar', 4, 0, 'Over 2.5 Match Goals', 'WIN'],
  ['Spain -2', 'Spain', 'Saudi Arabia', 4, 0, 'Spain -2', 'WIN'],
  ['Full Time Result', 'Rio Ave', 'Nacional', 3, 2, 'Home Win', 'WIN'],
];

(async () => {
  let bad = 0;
  for (const [market, home, away, hs, as, pick, want] of cases) {
    const got = await evaluateStrict(market, home, away, hs, as, null, pick);
    if (got === want) continue;
    bad++;
    console.log(`FAIL [${market}] "${pick}" ${home} ${hs}-${as} ${away} | got ${got} | expected ${want}`);
  }
  console.log(bad === 0 ? `ALL OK (${cases.length} cases)` : `${bad} of ${cases.length} cases failed`);
  process.exit(bad === 0 ? 0 : 1);
})();
