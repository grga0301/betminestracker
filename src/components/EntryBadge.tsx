import type { TipEntry } from '@/lib/types';

/** Marks a tip typed in by hand; amber when that happened after kickoff, because such a tip proves less. */
export function EntryBadge({ entry }: { entry: TipEntry }) {
  if (!entry) return null;
  const late = entry === 'MANUAL_LATE';
  return (
    <span
      title={late ? 'Tip je upisan ručno nakon početka utakmice' : 'Tip je upisan ručno prije početka utakmice'}
      className={`inline-block whitespace-nowrap rounded border px-1.5 py-0.5 text-[10px] ${late ? 'border-amber-500/50 text-amber-300' : 'border-[var(--border-strong)] text-[var(--chalk-dim)]'}`}
    >
      {late ? 'ručno, nakon početka' : 'ručno'}
    </span>
  );
}
