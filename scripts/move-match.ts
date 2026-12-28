// scripts/move-match.ts — npx tsx scripts/move-match.ts <SOURCE> <ticket date> <home> <away> <new kickoff, ISO UTC>
// Corrects the kickoff of one match on a multi-match ticket (table ExtTip) that was postponed or published under a wrong
// date. Results are only looked up within a day of the stored kickoff, so such a match would never be settled.
import { prisma } from '../src/lib/db/prisma';
import type { ExtLeg } from '../src/lib/scraper/tiporacle';

async function main() {
  const [source, date, home, away, kickoff] = process.argv.slice(2);
  if (!kickoff || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?Z$/.test(kickoff) || Number.isNaN(Date.parse(kickoff))) {
    throw new Error('Usage: move-match.ts <SOURCE> <ticket date> <home> <away> <new kickoff, e.g. 2026-12-29T22:00Z>');
  }
  const has = (name: string, part: string) => name.toLowerCase().includes(part.toLowerCase());
  const tickets = await prisma.extTip.findMany({ where: { source, date, status: 'PENDING', legs: { not: null } } });
  const hits = tickets.flatMap((t) => {
    const legs = JSON.parse(t.legs!) as ExtLeg[];
    return legs.flatMap((l, i) => (l.status === 'PENDING' && has(l.homeTeam, home) && has(l.awayTeam, away) ? [{ id: t.id, legs, i }] : []));
  });
  if (hits.length !== 1) throw new Error(`Expected exactly one pending match, found ${hits.length}. Nothing changed.`);

  const { id, legs, i } = hits[0];
  const old = legs[i].kickoffIso;
  legs[i] = { ...legs[i], kickoffIso: new Date(kickoff).toISOString() };
  // movedTo: the ticket is given up on 7 days after this kickoff, not after its own date.
  await prisma.extTip.update({ where: { id }, data: { legs: JSON.stringify(legs), movedTo: new Date(kickoff) } });
  console.log(`✓ ${source} ${date} (id=${id}): ${legs[i].homeTeam} vs ${legs[i].awayTeam} ${old} → ${legs[i].kickoffIso}`);
}

main()
  .catch((e) => { console.error('✗', e instanceof Error ? e.message : e); process.exitCode = 1; })
  .finally(() => prisma.$disconnect());
