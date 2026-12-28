// src/lib/cronSlots.ts
// Which GitHub workflows each Vercel Cron slot (hour, UTC) starts. Pure, so it can be tested.

const BETMINES_SLOTS = ['06', '08', '10'];
const BET_OF_THE_DAY_SLOTS = ['08', '12', '15'];

/**
 * Whether the Vercel route itself looks for missing tips, in case GitHub does not run: in the slots after the GitHub check
 * (12 UTC) has had its time, or at once when from 12 UTC on GitHub refuses to start the run that does it.
 */
export function checksMissingTips(slot: string, utcHour: number, dispatchFailed: boolean): boolean {
  return utcHour >= 12 && (dispatchFailed || slot === '15' || slot === '18');
}

/** BetMines costs Scrape.do credits and publishes overnight, so it is started only up to 11 UTC, whoever calls the route. */
export function workflowsForSlot(slot: string, utcHour: number): string[] {
  return [
    'daily-ext-tips.yml',
    ...(BETMINES_SLOTS.includes(slot) && utcHour <= 11 ? ['daily-scrape.yml'] : []),
    ...(BET_OF_THE_DAY_SLOTS.includes(slot) ? ['daily-scrape-ft.yml', 'daily-scrape-fst.yml'] : []),
  ];
}
