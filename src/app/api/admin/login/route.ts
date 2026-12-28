import { NextResponse } from 'next/server';
import { ADMIN_COOKIE, MIN_PASSWORD_LENGTH, SESSION_DAYS, adminPassword, newSession, passwordMatches } from '@/lib/adminAuth';

export const dynamic = 'force-dynamic';

export async function POST(req: Request) {
  if (!adminPassword()) {
    return NextResponse.json({ error: `Lozinka nije postavljena: dodaj ADMIN_PASSWORD (najmanje ${MIN_PASSWORD_LENGTH} znakova) u Vercel.` }, { status: 503 });
  }
  const body = await req.json().catch(() => null);
  if (!passwordMatches(body?.password)) {
    await new Promise((r) => setTimeout(r, 1500)); // slows guessing down
    return NextResponse.json({ error: 'Pogrešna lozinka.' }, { status: 401 });
  }
  const res = NextResponse.json({ ok: true });
  res.cookies.set(ADMIN_COOKIE, newSession(), {
    httpOnly: true, secure: process.env.NODE_ENV === 'production', sameSite: 'strict', path: '/', maxAge: SESSION_DAYS * 86400,
  });
  return res;
}
