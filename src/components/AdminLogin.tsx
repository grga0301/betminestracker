'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';

export function AdminLogin() {
  const router = useRouter();
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      const res = await fetch('/api/admin/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password }) });
      if (res.ok) return router.refresh();
      setError((await res.json().catch(() => null))?.error ?? 'Prijava nije uspjela.');
    } catch {
      setError('Nema veze s poslužiteljem, pokušaj ponovno.');
    }
    setBusy(false);
  }

  return (
    <form onSubmit={submit} className="mt-6 space-y-3">
      <label className="block text-xs text-[var(--chalk-dim)]">
        Lozinka
        <input
          type="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)}
          className="mt-1 w-full rounded-lg border border-[var(--border-strong)] bg-[var(--pitch-light)] px-3 py-2 text-base text-[var(--chalk)]"
        />
      </label>
      {error && <p className="text-sm text-red-400" role="alert">{error}</p>}
      <button disabled={busy} className="w-full rounded-lg bg-accent py-3 font-bold text-pitch disabled:opacity-50">{busy ? 'Prijava…' : 'Prijavi se'}</button>
    </form>
  );
}
