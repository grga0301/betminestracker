// scripts/resolve-ext.ts — npm run resolve:ext
import { giveUpOldPending } from '../src/lib/services/unresolvedService';
import { withLossStreakAlert } from '../src/lib/services/streakAlertService';
import {
  getLostTicketsWithOpenLegs, getPendingExtTips, getScoredExtTips, updateExtTipResult, updateExtTipLegs,
} from '../src/lib/services/extTipService';
import { evaluateExtMarket, isHandicapMarket } from '../src/lib/services/extTipEvaluator';
import { fetchZulubetScore } from '../src/lib/scraper/zulubet';
import { fetchScoreFromSportsDB, kickoffMsFrom, matchCanBeOver } from '../src/lib/services/fstResultFetcher';
import { sameSide } from '../src/lib/services/teamSides';
import { evaluateWithGemini } from '../src/lib/services/geminiEvaluator';
import type { ExtLeg } from '../src/lib/scraper/tiporacle';

const GIVE_UP_AFTER_DAYS = 7;

// Team names differ per site ("Atlético de Madrid" vs "Atletico Madrid"): drop accents and filler words.
const teamKey = (n: string) =>
  n.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
    .replace(/\b(de|fc|cf|club|afc|sc)\b/g, '').replace(/[^a-z0-9]/g, '');
const sameTeam = (a: string, b: string) => {
  const x = teamKey(a), y = teamKey(b);
  return !!x && !!y && sameSide(a, b) && (x === y || (Math.min(x.length, y.length) >= 5 && (x.includes(y) || y.includes(x))));
};

type Settled = 'WIN' | 'LOSS';

/** Settles one market from a final score: local rules first, Gemini only for unknown markets. */
async function settle(
  market: string, homeTeam: string, awayTeam: string, hs: number, as: number, freeOnly = false
): Promise<Settled | null> {
  const local = evaluateExtMarket(market, hs, as, homeTeam, awayTeam);
  if (local) return local;
  if (freeOnly || isHandicapMarket(market) || !process.env.GEMINI_API_KEY) return null;
  const g = await evaluateWithGemini(market, market, homeTeam, awayTeam, hs, as);
  return g === 'VOID' ? null : g; // Gemini answers VOID on API errors too — don't trust it to settle
}

async function resolveLegs(legs: ExtLeg[], freeOnly = false): Promise<ExtLeg[]> {
  const out: ExtLeg[] = [];
  for (const leg of legs) {
    if (leg.status !== 'PENDING' || !matchCanBeOver(leg.kickoffIso.slice(0, 10), Date.parse(leg.kickoffIso))) {
      out.push(leg);
      continue;
    }
    console.log(`    leg: ${leg.homeTeam} vs ${leg.awayTeam} | ${leg.market}`);
    const score = await fetchScoreFromSportsDB(
      leg.homeTeam, leg.awayTeam, leg.kickoffIso.slice(0, 10), Date.parse(leg.kickoffIso), { freeOnly }
    );
    if (!score) {
      console.log('      ⏳ no final score yet');
      out.push(leg);
      continue;
    }
    const status = await settle(leg.market, leg.homeTeam, leg.awayTeam, score.homeScore, score.awayScore, freeOnly);
    if (!status) {
      console.log(`      ⏳ could not settle "${leg.market}"`);
      out.push(leg);
      continue;
    }
    console.log(`      ${status === 'WIN' ? '🟢' : '🔴'} ${score.homeScore}-${score.awayScore} → ${status}`);
    out.push({ ...leg, status, homeScore: score.homeScore, awayScore: score.awayScore });
  }
  return out;
}

async function main() {
  const pending = await getPendingExtTips();
  console.log(`Found ${pending.length} pending external tip(s)\n`);
  const cutoff = new Date(Date.now() - GIVE_UP_AFTER_DAYS * 864e5).toISOString().slice(0, 10);

  const scored = await getScoredExtTips(cutoff);

  for (const tip of pending) {
    if (tip.date < cutoff) continue;
    console.log(`─── ${tip.source} ${tip.date}: ${tip.homeTeam} vs ${tip.awayTeam} | ${tip.market}`);

    // Multi-match ticket: LOSS as soon as one leg loses, WIN only when every leg has won.
    if (tip.legs) {
      const legs = await resolveLegs(JSON.parse(tip.legs) as ExtLeg[]);
      const status = legs.some((l) => l.status === 'LOSS')
        ? 'LOSS'
        : legs.every((l) => l.status === 'WIN')
        ? 'WIN'
        : 'PENDING';
      await updateExtTipLegs(tip.id, status, legs);
      const done = legs.filter((l) => l.status !== 'PENDING').length;
      console.log(`  ${status === 'WIN' ? '🟢' : status === 'LOSS' ? '🔴' : '⏳'} ${status} (${done}/${legs.length} legs settled)\n`);
      continue;
    }

    // Before the tipped match can be over there is nothing to look up (see matchCanBeOver).
    if (!matchCanBeOver(tip.date, kickoffMsFrom(tip.date, tip.kickoff))) {
      console.log('  ⏳ match not over yet — keeping PENDING\n');
      continue;
    }

    // Zulubet tips are settled from Zulubet's own result pages first (covers small leagues), then the cascade.
    let score = tip.source === 'ZULUBET' ? await fetchZulubetScore(tip.homeTeam, tip.awayTeam, tip.date) : null;
    // Same match already settled under another source (names spelled differently there)?
    const known = scored.find((t) => t.date === tip.date && sameTeam(t.homeTeam, tip.homeTeam) && sameTeam(t.awayTeam, tip.awayTeam));
    if (!score && known) {
      console.log('  [Fetch] reused score from another source');
      score = { homeScore: known.homeScore!, awayScore: known.awayScore! };
    }
    score ??= await fetchScoreFromSportsDB(tip.homeTeam, tip.awayTeam, tip.date, kickoffMsFrom(tip.date, tip.kickoff));
    if (!score) {
      console.log('  ⏳ no final score yet — keeping PENDING\n');
      continue;
    }
    const status = await settle(tip.market, tip.homeTeam, tip.awayTeam, score.homeScore, score.awayScore);
    if (!status) {
      console.log(`  ⏳ could not settle "${tip.market}" — keeping PENDING\n`);
      continue;
    }
    await updateExtTipResult(tip.id, status, score.homeScore, score.awayScore);
    console.log(`  ${status === 'WIN' ? '🟢' : '🔴'} ${score.homeScore}-${score.awayScore} → ${status}\n`);
  }

  await fillLostTickets(cutoff);
}

/**
 * A ticket is lost with its first losing match; its other matches still get their result, so the ticket can be read in
 * full. Cosmetic, therefore only free sources; the ticket stays LOSS.
 */
async function fillLostTickets(cutoff: string) {
  for (const tip of await getLostTicketsWithOpenLegs(cutoff)) {
    const before = JSON.parse(tip.legs!) as ExtLeg[];
    const over = before.some((l) => l.status === 'PENDING' && matchCanBeOver(l.kickoffIso.slice(0, 10), Date.parse(l.kickoffIso)));
    if (!over) continue;
    console.log(`─── ${tip.source} ${tip.date} (lost, matches without a result)`);
    const legs = await resolveLegs(before, true);
    if (legs.some((l, i) => l.status !== before[i].status)) await updateExtTipLegs(tip.id, 'LOSS', legs);
  }
}

withLossStreakAlert(async () => { await main(); await giveUpOldPending(); }).catch((err) => {
  console.error('✗ resolve-ext failed:', err);
  process.exit(1);
});
