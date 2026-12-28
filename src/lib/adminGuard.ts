// For API routes that start scrapers or resolvers: they cost API credits and GitHub runs, and the site is public.
import { cookies } from 'next/headers';
import { NextResponse } from 'next/server';
import { ADMIN_COOKIE, sessionValid } from './adminAuth';

/** A 401 answer when the visitor is not signed in, otherwise null. */
export async function refuseVisitor(): Promise<NextResponse | null> {
  if (sessionValid((await cookies()).get(ADMIN_COOKIE)?.value)) return null;
  return NextResponse.json({ error: 'Potrebna je lozinka: prijavi se na stranici "Neriješeni tipovi" pa pokušaj ponovno.' }, { status: 401 });
}
