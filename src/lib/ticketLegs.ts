// src/lib/ticketLegs.ts — pure rules for multi-match tickets (ExtTip.legs)
import type { ExtLeg } from './scraper/tiporacle';

/** LOSS as soon as one match loses, WIN only when every match has won, otherwise null (still open). */
export function ticketResult(legs: Pick<ExtLeg, 'status'>[]): 'WIN' | 'LOSS' | null {
  if (legs.some((l) => l.status === 'LOSS')) return 'LOSS';
  return legs.every((l) => l.status === 'WIN') ? 'WIN' : null;
}

/**
 * A resolver run takes minutes and works on the legs it read at the start. Whatever was settled or moved by hand meanwhile
 * (`stored`) wins; only results of matches still open at the same kickoff are taken from the run (`found`).
 */
export function mergeLegs(stored: ExtLeg[], found: ExtLeg[]): ExtLeg[] {
  return stored.map((s, i) => {
    const f = found[i];
    return s.status === 'PENDING' && f && f.status !== 'PENDING' && f.kickoffIso === s.kickoffIso ? f : s;
  });
}
