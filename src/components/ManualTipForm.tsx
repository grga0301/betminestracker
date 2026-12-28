'use client';

import { useState } from 'react';
import { MANUAL_SOURCES, marketsFor } from '@/lib/manualTip';

const OTHER = '__other';
const input =
  'mt-1 w-full rounded-lg border border-[var(--border-strong)] bg-[var(--pitch-light)] px-3 py-2 text-base text-[var(--chalk)] [color-scheme:dark]';
const label = 'block text-xs text-[var(--chalk-dim)]';

interface Row { homeTeam: string; awayTeam: string; market: string; other: string; kickoff: string; odd: string }

/** "1,85" and "1.85" are both fine on a phone keyboard. */
const num = (s: string) => (s.trim() ? Number(s.trim().replace(',', '.')) : null);

export function ManualTipForm({ token, source, date }: { token: string; source: string; date: string }) {
  const cfg = MANUAL_SOURCES[source];
  const { options, free } = marketsFor(source);
  const ownOdds = cfg.shape !== 'ticket' || source === 'BETMINES';
  const empty = (): Row => ({ homeTeam: '', awayTeam: '', market: '', other: '', kickoff: `${date}T18:00`, odd: '' });

  const [rows, setRows] = useState<Row[]>(() => Array.from({ length: cfg.min }, empty));
  const [total, setTotal] = useState('');
  const [error, setError] = useState('');
  const [state, setState] = useState<'edit' | 'saving' | 'saved'>('edit');

  const set = (i: number, patch: Partial<Row>) => setRows((rs) => rs.map((r, j) => (j === i ? { ...r, ...patch } : r)));

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    setState('saving');
    try {
      const res = await fetch('/api/manual', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          token,
          totalOdds: num(total),
          matches: rows.map((r) => ({
            homeTeam: r.homeTeam,
            awayTeam: r.awayTeam,
            market: r.market === OTHER ? r.other : r.market,
            kickoff: r.kickoff,
            odd: num(r.odd),
          })),
        }),
      });
      if (res.ok) return setState('saved');
      setError((await res.json().catch(() => null))?.error ?? 'Spremanje nije uspjelo, pokušaj ponovno.');
    } catch {
      setError('Nema veze s poslužiteljem, pokušaj ponovno.');
    }
    setState('edit');
  }

  if (state === 'saved') return <p className="mt-6 text-sm text-accent" role="status">✓ Spremljeno. Rezultat će se upisati automatski.</p>;

  return (
    <form onSubmit={submit} className="mt-6 space-y-4">
      {cfg.hint && <p className="text-sm text-[var(--chalk-dim)]">{cfg.hint}</p>}
      {rows.map((r, i) => (
        <fieldset key={i} className="space-y-3 rounded-xl border border-[var(--border)] bg-[var(--pitch-mid)] p-4">
          {cfg.max > 1 && (
            <div className="flex justify-between text-sm font-medium">
              <span>Par {i + 1}</span>
              {rows.length > cfg.min && (
                <button type="button" onClick={() => setRows(rows.filter((_, j) => j !== i))} className="text-xs text-[var(--chalk-dim)] underline">
                  Ukloni
                </button>
              )}
            </div>
          )}
          <label className={label}>
            Domaćin
            <input className={input} required maxLength={100} value={r.homeTeam} onChange={(e) => set(i, { homeTeam: e.target.value })} />
          </label>
          <label className={label}>
            Gost
            <input className={input} required maxLength={100} value={r.awayTeam} onChange={(e) => set(i, { awayTeam: e.target.value })} />
          </label>
          <label className={label}>
            Tip
            <select className={input} required value={r.market} onChange={(e) => set(i, { market: e.target.value })}>
              <option value="">Odaberi…</option>
              {options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
              {free && <option value={OTHER}>Drugo (upiši)</option>}
            </select>
          </label>
          {r.market === OTHER && (
            <label className={label}>
              Tip kako piše na izvoru (engleski). Ako se ne može ocijeniti iz rezultata, ostaje neriješen.
              <input className={input} required maxLength={100} value={r.other} onChange={(e) => set(i, { other: e.target.value })} />
            </label>
          )}
          <label className={label}>
            Početak (naše vrijeme; engleske stranice obično pišu sat manje)
            <input type="datetime-local" className={input} required value={r.kickoff} onChange={(e) => set(i, { kickoff: e.target.value })} />
          </label>
          {ownOdds && (
            <label className={label}>
              Koeficijent (decimalni)
              <input className={input} required inputMode="decimal" placeholder="1.85" value={r.odd} onChange={(e) => set(i, { odd: e.target.value })} />
            </label>
          )}
        </fieldset>
      ))}
      {rows.length < cfg.max && (
        <button type="button" onClick={() => setRows([...rows, empty()])} className="w-full rounded-lg border border-[var(--border)] py-2 text-sm text-[var(--chalk-dim)]">
          + Dodaj par
        </button>
      )}
      {cfg.shape === 'ticket' && (
        <label className={label}>
          Ukupni koeficijent{source === 'BETMINES' ? ' (prazno = umnožak)' : ''}
          <input className={input} required={source !== 'BETMINES'} inputMode="decimal" value={total} onChange={(e) => setTotal(e.target.value)} />
        </label>
      )}
      {error && <p className="text-sm text-red-400" role="alert">{error}</p>}
      <button disabled={state === 'saving'} className="w-full rounded-lg bg-accent py-3 font-bold text-pitch disabled:opacity-50">
        {state === 'saving' ? 'Spremam…' : 'Spremi'}
      </button>
    </form>
  );
}
