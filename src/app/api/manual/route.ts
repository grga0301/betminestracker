// src/app/api/manual/route.ts
// Stores a tip typed in on /manual/<token>. The token from the Telegram alert is the only permission: it opens exactly one
// source and day, and only until a tip for it is stored.

import { NextResponse } from 'next/server';
import { ManualInputError } from '@/lib/manualTip';
import { getScrapeAlert, saveManualTip } from '@/lib/services/scrapeAlertService';

export const dynamic = 'force-dynamic';

const fail = (error: string, status: number) => NextResponse.json({ error }, { status });

export async function POST(req: Request) {
  const body = await req.json().catch(() => null);
  if (!body || typeof body.token !== 'string') return fail('Neispravan zahtjev.', 400);
  try {
    const alert = await getScrapeAlert(body.token);
    if (!alert) return fail('Link nije valjan.', 404);
    if (alert.state === 'filled') return fail('Tip za taj dan je već spremljen.', 409);
    if (alert.state === 'expired') return fail('Link je istekao.', 410);
    const saved = await saveManualTip(alert, { matches: body.matches, totalOdds: body.totalOdds ?? null });
    return saved ? NextResponse.json({ saved: true }) : fail('Taj par ili tip za taj dan je već spremljen.', 409);
  } catch (err) {
    if (err instanceof ManualInputError) return fail(err.message, 400);
    console.error('[API /manual]', err);
    return fail('Spremanje nije uspjelo, pokušaj ponovno.', 500);
  }
}
