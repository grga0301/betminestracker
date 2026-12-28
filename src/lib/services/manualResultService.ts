// src/lib/services/manualResultService.ts
// Tips whose result no source has found a day after the match (page /unresolved): enter the score or the outcome by hand, or
// correct the kickoff so the resolvers look on the right day.

import type { Prisma } from '@prisma/client';
import { prisma } from '../db/prisma';
import type { ExtLeg } from '../scraper/tiporacle';
import { ManualInputError, zagrebToUtc } from '../manualTip';
import { matchTime } from '../matchTime';
import { ticketResult } from '../ticketLegs';
import { evaluateExtMarket } from './extTipEvaluator';
import { evaluateStrict } from './geminiEvaluator';
import { evaluateDouble } from './resultEvaluator';
import { sourceLabel } from './telegramService';
import { UNRESOLVED_AFTER_DAYS } from './unresolvedService';

const OPEN = ['PENDING', 'UNRESOLVED'];
/** The resolvers get a day before a tip is listed: some sources report a result only the next morning. */
export const LIST_AFTER_MS = 24 * 3600e3;

export interface OpenMatch {
  /** "fst:ID" | "ft:ID" | "ext:ID" | "ext:ID:LEG" | "bet:SELECTION_ID" */
  ref: string;
  source: string;
  date: string;
  homeTeam: string;
  awayTeam: string;
  bet: string;
  kickoffIso: string | null;
  givenUp: boolean;
  /** "2 / 3" on a multi-match ticket, null for a single tip. */
  leg: string | null;
}

export async function listOpenMatches(now = Date.now()): Promise<OpenMatch[]> {
  const where = { status: { in: OPEN } };
  const [doubles, fst, ft, ext] = await Promise.all([
    prisma.betDouble.findMany({ where, include: { selections: { orderBy: { id: 'asc' } } } }),
    prisma.fstTip.findMany({ where }),
    prisma.ftTip.findMany({ where }),
    prisma.extTip.findMany({ where }),
  ]);
  const out: (OpenMatch & { ms: number })[] = [];
  const add = (m: Omit<OpenMatch, 'kickoffIso'>, kickoffMs: number | undefined) => {
    const known = kickoffMs !== undefined && !Number.isNaN(kickoffMs);
    const ms = known ? kickoffMs : Date.parse(m.date) + 864e5; // no kickoff: the end of its day
    if (now >= ms + LIST_AFTER_MS) out.push({ ...m, kickoffIso: known ? new Date(ms).toISOString() : null, ms });
  };

  for (const d of doubles) {
    d.selections.forEach((s, i) => {
      if (!OPEN.includes(s.resultStatus)) return;
      add({
        ref: `bet:${s.id}`, source: sourceLabel('BETMINES'), date: d.date, homeTeam: s.homeTeam, awayTeam: s.awayTeam, bet: s.market,
        givenUp: s.resultStatus === 'UNRESOLVED', leg: `${i + 1} / ${d.selections.length}`,
      }, Date.parse(s.kickoff));
    });
  }
  for (const [kind, key, tips] of [['fst', 'FST', fst], ['ft', 'FT', ft]] as const) {
    for (const t of tips) {
      add({
        ref: `${kind}:${t.id}`, source: sourceLabel(key), date: t.date, homeTeam: t.homeTeam, awayTeam: t.awayTeam,
        bet: t.pick === t.market ? t.pick : `${t.market}: ${t.pick}`, givenUp: t.status === 'UNRESOLVED', leg: null,
      }, matchTime(t).kickoffMs);
    }
  }
  for (const t of ext) {
    const base = { source: sourceLabel(t.source), date: t.date, givenUp: t.status === 'UNRESOLVED' };
    if (!t.legs) {
      add({ ...base, ref: `ext:${t.id}`, homeTeam: t.homeTeam, awayTeam: t.awayTeam, bet: t.market, leg: null }, matchTime(t).kickoffMs);
      continue;
    }
    const legs = JSON.parse(t.legs) as ExtLeg[];
    legs.forEach((l, i) => {
      if (l.status !== 'PENDING') return;
      add({ ...base, ref: `ext:${t.id}:${i}`, homeTeam: l.homeTeam, awayTeam: l.awayTeam, bet: l.market, leg: `${i + 1} / ${legs.length}` }, Date.parse(l.kickoffIso));
    });
  }
  return out.sort((a, b) => b.ms - a.ms).map(({ ms: _ms, ...m }) => m);
}

export type Outcome = 'AUTO' | 'WIN' | 'LOSS' | 'VOID';
export interface ResultInput { outcome: Outcome; homeScore: number | null; awayScore: number | null }

const gone = () => new ManualInputError('Ovaj tip je u međuvremenu riješen ili promijenjen. Osvježi stranicu.');
const changed = (r: { count: number }) => { if (r.count !== 1) throw gone(); };

function parseRef(ref: unknown): { kind: 'fst' | 'ft' | 'ext' | 'bet'; id: number; leg: number | null } {
  const m = typeof ref === 'string' ? ref.match(/^(?:(fst|ft|bet):(\d{1,9})|(ext):(\d{1,9})(?::(\d))?)$/) : null;
  if (!m) throw new ManualInputError('Neispravan zahtjev.');
  return { kind: (m[1] ?? m[3]) as 'fst', id: Number(m[2] ?? m[4]), leg: m[5] === undefined ? null : Number(m[5]) };
}

/** Checks what was typed in. Both goals or none; "AUTO" (judge the bet from the score) needs them. */
export function checkResultInput(input: ResultInput): ResultInput {
  const { outcome, homeScore: h, awayScore: a } = input;
  if (!['AUTO', 'WIN', 'LOSS', 'VOID'].includes(outcome)) throw new ManualInputError('Odaberi ishod.');
  if ((h === null) !== (a === null)) throw new ManualInputError('Upiši golove obje ekipe.');
  for (const g of [h, a]) if (g !== null && !(Number.isInteger(g) && g >= 0 && g <= 30)) throw new ManualInputError('Golovi moraju biti cijeli brojevi od 0 do 30.');
  if (outcome === 'AUTO' && h === null) throw new ManualInputError('Upiši rezultat ili odaberi ishod.');
  return { outcome, homeScore: h, awayScore: a };
}

/** The outcome to store; `judge` uses only the local rules, never an LLM. */
async function outcomeOf(input: ResultInput, judge: (h: number, a: number) => Promise<string | null> | string | null) {
  if (input.outcome !== 'AUTO') return input.outcome;
  const s = await judge(input.homeScore!, input.awayScore!);
  if (s !== 'WIN' && s !== 'LOSS' && s !== 'VOID') {
    throw new ManualInputError('Ovaj tip se ne može ocijeniti iz rezultata. Odaberi prošao ili nije prošao.');
  }
  return s;
}

export async function settleMatch(ref: unknown, raw: ResultInput): Promise<void> {
  const { kind, id, leg } = parseRef(ref);
  const input = checkResultInput(raw);
  const score = { homeScore: input.homeScore, awayScore: input.awayScore };
  const where = { id, status: { in: OPEN } };

  if (kind === 'fst' || kind === 'ft') {
    const t = kind === 'fst' ? await prisma.fstTip.findFirst({ where }) : await prisma.ftTip.findFirst({ where });
    if (!t) throw gone();
    const status = await outcomeOf(input, (h, a) => evaluateStrict(t.market, t.homeTeam, t.awayTeam, h, a, null, t.pick, true));
    const data = { ...score, status };
    changed(kind === 'fst' ? await prisma.fstTip.updateMany({ where, data }) : await prisma.ftTip.updateMany({ where, data }));
    return;
  }

  if (kind === 'ext') {
    const t = await prisma.extTip.findFirst({ where });
    if (!t || (t.legs === null) !== (leg === null)) throw gone();
    if (t.legs === null) {
      const status = await outcomeOf(input, (h, a) => evaluateExtMarket(t.market, h, a, t.homeTeam, t.awayTeam));
      changed(await prisma.extTip.updateMany({ where, data: { ...score, status } }));
      return;
    }
    const legs = JSON.parse(t.legs) as ExtLeg[];
    const l = legs[leg!];
    if (!l || l.status !== 'PENDING') throw gone();
    const status = await outcomeOf(input, (h, a) => evaluateExtMarket(l.market, h, a, l.homeTeam, l.awayTeam));
    // Only if nobody changed the legs since they were read.
    const unchanged = { ...where, legs: t.legs };
    if (status === 'VOID') {
      changed(await prisma.extTip.updateMany({ where: unchanged, data: { status: 'VOID' } }));
      return;
    }
    legs[leg!] = { ...l, ...score, status };
    changed(await prisma.extTip.updateMany({ where: unchanged, data: { legs: JSON.stringify(legs), status: ticketResult(legs) ?? t.status } }));
    return;
  }

  await prisma.$transaction(async (tx) => {
    const s = await tx.betSelection.findFirst({ where: { id, resultStatus: { in: OPEN } } });
    if (!s) throw gone();
    const status = await outcomeOf(input, (h, a) => evaluateStrict(s.market, s.homeTeam, s.awayTeam, h, a, s.line, undefined, true));
    const doubleId = s.doubleId;
    if (status === 'VOID') {
      await tx.betSelection.updateMany({ where: { doubleId, resultStatus: { in: OPEN } }, data: { resultStatus: 'VOID' } });
      await tx.betDouble.update({ where: { id: doubleId }, data: { status: 'VOID' } });
      return;
    }
    changed(await tx.betSelection.updateMany({ where: { id, resultStatus: { in: OPEN } }, data: { ...score, resultStatus: status } }));
    const all = await tx.betSelection.findMany({ where: { doubleId }, select: { resultStatus: true } });
    await tx.betDouble.update({ where: { id: doubleId }, data: { status: evaluateDouble(all.map((x) => x.resultStatus as 'PENDING')) } });
  });
}

/** Checks a new kickoff (Zagreb clock time). A match already given up on by age cannot be reopened: its result is typed in. */
export function checkNewKickoff(local: unknown, now = Date.now()): Date {
  const ms = zagrebToUtc(typeof local === 'string' ? local : '');
  if (Number.isNaN(ms)) throw new ManualInputError('Upiši novi datum i vrijeme.');
  if (ms < now - (UNRESOLVED_AFTER_DAYS - 1) * 864e5) throw new ManualInputError('Utakmica je prestara za automatsko traženje. Upiši rezultat.');
  if (ms > now + 120 * 864e5) throw new ManualInputError('Datum je predaleko.');
  return new Date(ms);
}

export async function moveMatch(ref: unknown, local: unknown): Promise<void> {
  const { kind, id, leg } = parseRef(ref);
  const movedTo = checkNewKickoff(local);
  const where = { id, status: { in: OPEN } };
  const data = { movedTo, status: 'PENDING' };

  if (kind === 'fst') return changed(await prisma.fstTip.updateMany({ where, data }));
  if (kind === 'ft') return changed(await prisma.ftTip.updateMany({ where, data }));
  if (kind === 'ext') {
    const t = await prisma.extTip.findFirst({ where });
    if (!t || (t.legs === null) !== (leg === null)) throw gone();
    if (t.legs === null) return changed(await prisma.extTip.updateMany({ where, data }));
    const legs = JSON.parse(t.legs) as ExtLeg[];
    if (legs[leg!]?.status !== 'PENDING') throw gone();
    legs[leg!] = { ...legs[leg!], kickoffIso: movedTo.toISOString() };
    // The ticket stays open until its last moved match.
    const last = t.movedTo && t.movedTo > movedTo ? t.movedTo : movedTo;
    return changed(await prisma.extTip.updateMany({ where: { ...where, legs: t.legs }, data: { legs: JSON.stringify(legs), movedTo: last, status: 'PENDING' } }));
  }
  await prisma.$transaction(async (tx: Prisma.TransactionClient) => {
    const s = await tx.betSelection.findFirst({ where: { id, resultStatus: { in: OPEN } } });
    if (!s) throw gone();
    await tx.betSelection.update({ where: { id }, data: { kickoff: movedTo.toISOString(), resultStatus: 'PENDING' } });
    await tx.betDouble.update({ where: { id: s.doubleId }, data: { status: 'PENDING' } });
  });
}
