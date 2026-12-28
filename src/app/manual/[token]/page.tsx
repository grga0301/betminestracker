// src/app/manual/[token]/page.tsx — opened from the "scraping failed" Telegram alert
import type { Metadata } from 'next';
import { ManualTipForm } from '@/components/ManualTipForm';
import { MANUAL_SOURCES } from '@/lib/manualTip';
import { getScrapeAlert } from '@/lib/services/scrapeAlertService';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Ručni unos tipa', robots: { index: false, follow: false }, referrer: 'no-referrer' };

const CLOSED = { filled: 'Tip za taj dan je već spremljen.', expired: 'Link je istekao.' };

export default async function ManualPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const alert = await getScrapeAlert(token);

  return (
    <main className="relative z-10 mx-auto max-w-xl px-4 py-8">
      <h1 className="text-xl font-bold">Ručni unos tipa</h1>
      {!alert ? (
        <p className="mt-4 text-sm text-[var(--chalk-dim)]">Link nije valjan.</p>
      ) : (
        <>
          <p className="mt-1 text-sm text-[var(--chalk-dim)]">{alert.label} · {alert.date}</p>
          <a
            href={MANUAL_SOURCES[alert.source].url}
            target="_blank"
            rel="noopener noreferrer"
            className="mt-4 block rounded-lg border border-[var(--border-strong)] px-4 py-3 text-center text-sm font-medium text-accent"
          >
            Otvori izvor ↗
          </a>
          {alert.state === 'open' ? (
            <ManualTipForm token={token} source={alert.source} date={alert.date} />
          ) : (
            <p className="mt-6 text-sm">{CLOSED[alert.state]}</p>
          )}
        </>
      )}
      <a href="/" className="mt-8 inline-block text-xs text-[var(--chalk-dim)] underline">Na početnu</a>
    </main>
  );
}
