'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import type { OpenMatch, Outcome } from '@/lib/services/manualResultService';

const field = 'mt-1 w-full rounded-lg border border-[var(--border-strong)] bg-[var(--pitch-light)] px-3 py-2 text-base text-[var(--chalk)] [color-scheme:dark]';
const label = 'block text-xs text-[var(--chalk-dim)]';

const when = (iso: string) =>
  new Date(iso).toLocaleString('hr-HR', { day: 'numeric', month: 'numeric', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Zagreb' });
const goals = (s: string) => (s.trim() === '' ? null : Number(s));

export function OpenMatchCard({ match: m }: { match: OpenMatch }) {
  const router = useRouter();
  const [home, setHome] = useState('');
  const [away, setAway] = useState('');
  const [outcome, setOutcome] = useState<Outcome>('AUTO');
  const [kickoff, setKickoff] = useState('');
  const [moving, setMoving] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState('');

  async function send(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      const res = await fetch('/api/admin/results', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(moving ? { action: 'move', ref: m.ref, kickoff } : { action: 'settle', ref: m.ref, outcome, homeScore: goals(home), awayScore: goals(away) }),
      });
      if (res.ok) {
        setDone(moving ? 'Datum je promijenjen, rezultat će se tražiti nakon utakmice.' : 'Rezultat je spremljen.');
        return router.refresh();
      }
      setError((await res.json().catch(() => null))?.error ?? 'Spremanje nije uspjelo, pokušaj ponovno.');
    } catch {
      setError('Nema veze s poslužiteljem, pokušaj ponovno.');
    }
    setBusy(false);
  }

  return (
    <form onSubmit={send} className="space-y-3 rounded-xl border border-[var(--border)] bg-[var(--pitch-mid)] p-4">
      <div>
        <p className="text-xs text-[var(--chalk-dim)]">
          {m.source} · {m.date}{m.leg && ` · par ${m.leg}`}{m.givenUp && ' · automatsko traženje je završeno'}
        </p>
        <p className="mt-1 font-medium">{m.homeTeam} – {m.awayTeam}</p>
        <p className="text-sm text-[var(--chalk-dim)]">Tip: {m.bet}{m.kickoffIso && ` · početak ${when(m.kickoffIso)}`}</p>
      </div>
      {done ? (
        <p className="text-sm text-accent" role="status">✓ {done}</p>
      ) : (
        <>
          {moving ? (
            <label className={label}>
              Novi početak (naše vrijeme)
              <input type="datetime-local" required className={field} value={kickoff} onChange={(e) => setKickoff(e.target.value)} />
            </label>
          ) : (
            <>
              <div className="grid grid-cols-2 gap-3">
                <label className={label}>Golovi domaćin<input className={field} inputMode="numeric" value={home} onChange={(e) => setHome(e.target.value)} /></label>
                <label className={label}>Golovi gost<input className={field} inputMode="numeric" value={away} onChange={(e) => setAway(e.target.value)} /></label>
              </div>
              <label className={label}>
                Ishod
                <select className={field} value={outcome} onChange={(e) => setOutcome(e.target.value as Outcome)}>
                  <option value="AUTO">Izračunaj iz rezultata</option>
                  <option value="WIN">Tip je prošao</option>
                  <option value="LOSS">Tip nije prošao</option>
                  <option value="VOID">{m.leg ? 'Poništi cijeli tiket (ne računa se)' : 'Poništen (ne računa se)'}</option>
                </select>
              </label>
            </>
          )}
          {error && <p className="text-sm text-red-400" role="alert">{error}</p>}
          <div className="flex items-center gap-4">
            <button disabled={busy} className="rounded-lg bg-accent px-5 py-2 font-bold text-pitch disabled:opacity-50">{busy ? 'Spremam…' : 'Spremi'}</button>
            <button type="button" onClick={() => { setMoving(!moving); setError(''); }} className="text-sm text-[var(--chalk-dim)] underline">
              {moving ? 'Upiši rezultat' : 'Utakmica je odgođena'}
            </button>
          </div>
        </>
      )}
    </form>
  );
}
