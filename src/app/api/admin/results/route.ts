// src/app/api/admin/results/route.ts — enter a result or move a match (page /unresolved, behind the password)
import { cookies } from 'next/headers';
import { NextResponse } from 'next/server';
import { ADMIN_COOKIE, sessionValid } from '@/lib/adminAuth';
import { ManualInputError } from '@/lib/manualTip';
import { moveMatch, settleMatch } from '@/lib/services/manualResultService';
import { withLossStreakAlert } from '@/lib/services/streakAlertService';

export const dynamic = 'force-dynamic';

export async function POST(req: Request) {
  if (!sessionValid((await cookies()).get(ADMIN_COOKIE)?.value)) {
    return NextResponse.json({ error: 'Prijava je istekla. Osvježi stranicu.' }, { status: 401 });
  }
  const body = await req.json().catch(() => null);
  try {
    if (body?.action === 'move') await moveMatch(body.ref, body.kickoff);
    else if (body?.action === 'settle') {
      const input = { outcome: body.outcome, homeScore: body.homeScore ?? null, awayScore: body.awayScore ?? null };
      // A loss entered by hand can complete a losing streak just like one found by a resolver.
      await withLossStreakAlert(() => settleMatch(body.ref, input));
    } else return NextResponse.json({ error: 'Neispravan zahtjev.' }, { status: 400 });
    return NextResponse.json({ ok: true });
  } catch (err) {
    if (err instanceof ManualInputError) return NextResponse.json({ error: err.message }, { status: 400 });
    console.error('[API /admin/results]', err);
    return NextResponse.json({ error: 'Spremanje nije uspjelo, pokušaj ponovno.' }, { status: 500 });
  }
}
