// src/lib/scraper/nothingPublished.ts
// Sources whose page was read in this run and shows that no tip is published today. An empty scraper result alone does not
// say that: it also happens when the match has already started.

import type { ExtSourceKey } from './tiporacle';

const sources = new Set<string>();

export const noteNothingPublished = (source: ExtSourceKey): void => { sources.add(source); };
export const isNothingPublished = (source: string): boolean => sources.has(source);
