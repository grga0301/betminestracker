/** Shown instead of "no tips yet" when the data could not be loaded, so an outage does not look like an empty source. */
export function LoadError() {
  return (
    <p className="rounded-xl border border-red-500/30 bg-red-500/10 px-4 py-3 text-sm text-red-300" role="alert">
      ⚠ Podaci se trenutno ne mogu učitati. Osvježi stranicu za koju minutu.
    </p>
  );
}
