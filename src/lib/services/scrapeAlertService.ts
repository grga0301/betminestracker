// src/lib/services/scrapeAlertService.ts
// When a source cannot be scraped at all today: one Telegram message with the page to read and a link to the form where
// the tip can be typed in, so the day is not lost.

import { randomBytes } from 'node:crypto';
import type { ScrapeAlert } from '@prisma/client';
import { prisma } from '../db/prisma';
import { MANUAL_SOURCES, buildManualTip, type ManualInput } from '../manualTip';
import { isNothingPublished } from '../scraper/nothingPublished';
import { fillFreeRanks } from '../scraper/zulubet';
import { getStoredMatches, saveExtTips } from './extTipService';
import { saveDouble } from './doubleService';
import { saveFstTip } from './fstService';
import { saveFtTip } from './ftService';
import { escapeHtml, sendTelegramMessage, sourceLabel } from './telegramService';

const SITE = 'https://betminestracker.vercel.app';

/** One failed run is often cured by the next one, and before 08 UTC there are more runs to come. */
export const ALERT_AFTER_FAILURES = 2;
export const ALERT_FROM_UTC_HOUR = 8;
/** By then every source has normally published and been read several times. */
export const MISSING_FROM_UTC_HOUR = 12;
/** Tips older than this are given up on by the resolver, so the form closes then too. */
export const LINK_VALID_DAYS = 7;

export const shouldAlert = (failures: number, utcHour: number): boolean =>
  failures >= ALERT_AFTER_FAILURES && utcHour >= ALERT_FROM_UTC_HOUR;

const utcToday = () => new Date().toISOString().slice(0, 10);

async function hasTip(source: string, date: string | { gte: string }): Promise<boolean> {
  const where = { date };
  const row =
    source === 'BETMINES' ? await prisma.betDouble.findFirst({ where })
    : source === 'FST' ? await prisma.fstTip.findFirst({ where })
    : source === 'FT' ? await prisma.ftTip.findFirst({ where })
    : await prisma.extTip.findFirst({ where: { ...where, source } });
  return row !== null;
}

/** First line only, without anything that could be a key: the message goes to a chat. */
export function shortReason(err: unknown): string {
  const msg = (err instanceof Error ? err.message : String(err)).split('\n')[0];
  return msg.replace(/((?:token|key|apikey|api_key)=)[^&\s"]+/gi, '$1***').replace(/\s+/g, ' ').trim().slice(0, 200);
}

/** Headline and detail of the message, so it is clear at once whether anything has to be typed in. */
export function alertText(failures: number, lastReason: string, nothingPublished: boolean): [headline: string, detail: string] {
  if (nothingPublished) {
    return ['ℹ️ Izvor danas nije objavio tip.', 'Stranica je pročitana i na njoj nema tipa. Ako ga ni ti ne vidiš, ne treba ništa upisivati.'];
  }
  if (failures > 0) return ['⚠️ Scrapanje nije uspjelo, upiši tip ručno.', `${failures}× zaredom: ${lastReason}`];
  return ['⚠️ Tip za danas nije spremljen, provjeri izvor.', 'Utakmica je možda već počela ili se scraper nije pokrenuo. Ako tip postoji, upiši ga ručno.'];
}

const newToken = () => randomBytes(18).toString('base64url');

/**
 * Whether a message is due, given what was sent today. One per source and day, except that "nothing published" may be
 * followed by one more: when the scraper then fails repeatedly, or finds a tip too late to store it.
 */
export function mayAlert(row: { sentAt: Date | null; sentEmpty: boolean; failures: number }, nothingPublished: boolean): boolean {
  if (row.sentAt === null) return true;
  return row.sentEmpty && !nothingPublished && (row.failures === 0 || row.failures >= ALERT_AFTER_FAILURES);
}

/** Sends the message if it is due. The row is claimed first, so two workflows at once cannot both send it. */
async function sendAlert(row: ScrapeAlert, nothingPublished: boolean): Promise<void> {
  if (!mayAlert(row, nothingPublished)) return;
  const [headline, detail] = alertText(row.failures, row.lastReason, nothingPublished);
  const claimed = await prisma.scrapeAlert.updateMany({
    where: { id: row.id, sentAt: row.sentAt, sentEmpty: row.sentEmpty, filledAt: null },
    data: { sentAt: new Date(), sentEmpty: nothingPublished },
  });
  if (claimed.count === 0) return;
  const sent = await sendTelegramMessage(
    `<b>${escapeHtml(sourceLabel(row.source))}</b> · ${row.date}\n${headline}\n<i>${escapeHtml(detail)}</i>\n\n` +
      `🔗 Izvor: ${escapeHtml(MANUAL_SOURCES[row.source].url)}\n` +
      `✍️ Upiši ručno: ${SITE}/manual/${row.token}`,
    { linkPreview: false }
  ).catch(() => false);
  if (!sent) await prisma.scrapeAlert.update({ where: { id: row.id }, data: { sentAt: row.sentAt, sentEmpty: row.sentEmpty } }); // the next run tries again
}

/**
 * The safety net: from MISSING_FROM_UTC_HOUR on, every source without a tip for today gets its message, whatever the reason
 * (nothing published, match already started, its scraper never ran). No source may lose a day unnoticed. Never throws.
 * `firstOnly` is for a caller that has not read the pages itself (Vercel): it cannot tell whether a follow-up is due.
 */
export async function alertMissingTips(utcHour = new Date().getUTCHours(), opts: { firstOnly?: boolean } = {}): Promise<void> {
  if (utcHour < MISSING_FROM_UTC_HOUR) return;
  const date = utcToday();
  for (const source of Object.keys(MANUAL_SOURCES)) {
    try {
      if (await hasTip(source, { gte: date })) continue;
      const row = await prisma.scrapeAlert.upsert({
        where: { source_date: { source, date } },
        create: { source, date, token: newToken() },
        update: {},
      });
      console.log(`[ScrapeAlert] ${source}: no tip for ${date}${row.sentAt ? ', alert already sent' : ''}`);
      if (opts.firstOnly && row.sentAt) continue;
      await sendAlert(row, isNothingPublished(source));
    } catch (e) {
      console.warn(`[ScrapeAlert] ${source}: check failed:`, e instanceof Error ? e.message : e);
    }
  }
}

/** Records one failed scrape of a source and sends the alert when it is due (once per source and day). Never throws. */
export async function reportScrapeFailure(source: string, err: unknown): Promise<void> {
  try {
    const cfg = MANUAL_SOURCES[source];
    if (!cfg) return console.warn(`[ScrapeAlert] ${source} is missing in MANUAL_SOURCES, failure not reported`);
    const date = utcToday();
    if (await hasTip(source, { gte: date })) return; // some sites publish days ahead: then nothing is missing

    const lastReason = shortReason(err);
    const row = await prisma.scrapeAlert.upsert({
      where: { source_date: { source, date } },
      create: { source, date, token: newToken(), failures: 1, lastReason },
      update: { failures: { increment: 1 }, lastReason },
    });
    console.log(`  [ScrapeAlert] ${source} ${date}: ${row.failures} failure(s) in a row${row.sentAt ? ', alert already sent' : ''}`);
    if (!shouldAlert(row.failures, new Date().getUTCHours())) return;

    await sendAlert(row, false);
  } catch (e) {
    console.warn('[ScrapeAlert] could not report the failure:', e instanceof Error ? e.message : e);
  }
}

/** The page could be read (even if it had no tip): earlier failures of the day no longer count. Never throws. */
export async function reportScrapeOk(source: string): Promise<void> {
  try {
    await prisma.scrapeAlert.updateMany({ where: { source, date: utcToday(), OR: [{ sentAt: null }, { sentEmpty: true }] }, data: { failures: 0 } });
  } catch (e) {
    console.warn('[ScrapeAlert] could not reset failures:', e instanceof Error ? e.message : e);
  }
}

export type AlertState = 'open' | 'filled' | 'expired';

export async function getScrapeAlert(token: string) {
  const row = await prisma.scrapeAlert.findUnique({ where: { token } });
  if (!row || !MANUAL_SOURCES[row.source]) return null;
  const expired = Date.now() - Date.parse(row.date) > LINK_VALID_DAYS * 864e5;
  // The scraper may have succeeded after the alert.
  const state: AlertState = row.filledAt || (await hasTip(row.source, row.date)) ? 'filled' : expired ? 'expired' : 'open';
  return { id: row.id, source: row.source, date: row.date, label: sourceLabel(row.source), state };
}

/** Stores a typed-in tip. false = a tip for that day (or the same match) is already stored. Throws ManualInputError. */
export async function saveManualTip(alert: { id: number; source: string; date: string }, input: ManualInput): Promise<boolean> {
  const built = buildManualTip(alert.source, alert.date, input);
  const entry = built.firstKickoffMs > Date.now() ? 'MANUAL' : 'MANUAL_LATE';
  let saved: boolean;
  if (built.kind === 'betmines') saved = (await saveDouble(built.double, entry)) !== null;
  else if (built.kind === 'fst') saved = (await saveFstTip(built.tip, entry)).saved;
  else if (built.kind === 'ft') saved = (await saveFtTip(built.tip, entry)).saved;
  else {
    const tips = alert.source === 'ZULUBET'
      ? fillFreeRanks(built.tips, await getStoredMatches('ZULUBET', built.tips[0].date))
      : built.tips;
    saved = tips.length > 0 && (await saveExtTips(tips, entry)) > 0;
  }
  if (saved) await prisma.scrapeAlert.update({ where: { id: alert.id }, data: { filledAt: new Date() } });
  return saved;
}
