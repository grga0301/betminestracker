// src/lib/cronSlots.ts
// Which GitHub workflows each Vercel Cron slot (hour, UTC) starts. Pure, so it can be tested.

const BETMINES_SLOTS = ['06', '08', '10'];
const BET_OF_THE_DAY_SLOTS = ['08', '12', '15'];

/** BetMines costs Scrape.do credits and publishes overnight, so it is started only up to 11 UTC, whoever calls the route. */
export function workflowsForSlot(slot: string, utcHour: number): string[] {
  return [
    'daily-ext-tips.yml',
    ...(BETMINES_SLOTS.includes(slot) && utcHour <= 11 ? ['daily-scrape.yml'] : []),
    ...(BET_OF_THE_DAY_SLOTS.includes(slot) ? ['daily-scrape-ft.yml', 'daily-scrape-fst.yml'] : []),
  ];
}
