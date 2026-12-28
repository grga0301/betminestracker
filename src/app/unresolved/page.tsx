// src/app/unresolved/page.tsx — tips without a result a day after the match
import type { Metadata } from 'next';
import { cookies } from 'next/headers';
import Link from 'next/link';
import { AdminLogin } from '@/components/AdminLogin';
import { OpenMatchCard } from '@/components/OpenMatchCard';
import { ADMIN_COOKIE, sessionValid } from '@/lib/adminAuth';
import { listOpenMatches } from '@/lib/services/manualResultService';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Neriješeni tipovi', robots: { index: false, follow: false } };

export default async function UnresolvedPage() {
  const signedIn = sessionValid((await cookies()).get(ADMIN_COOKIE)?.value);
  const matches = signedIn ? await listOpenMatches() : [];
  return (
    <main className="relative z-10 mx-auto max-w-xl px-4 py-8">
      <h1 className="text-xl font-bold">Neriješeni tipovi</h1>
      {!signedIn ? (
        <AdminLogin />
      ) : (
        <>
          <p className="mt-1 text-sm text-[var(--chalk-dim)]">
            {matches.length === 0 ? 'Svi tipovi imaju rezultat.' : 'Parovi za koje ni dan nakon utakmice nije pronađen rezultat. Upiši rezultat nakon 90 minuta, bez produžetaka.'}
          </p>
          <div className="mt-6 space-y-4">{matches.map((m) => <OpenMatchCard key={`${m.ref}|${m.kickoffIso}`} match={m} />)}</div>
        </>
      )}
      <Link href="/" className="mt-8 inline-block text-xs text-[var(--chalk-dim)] underline">Na početnu</Link>
    </main>
  );
}
