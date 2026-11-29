// src/lib/services/teamSides.ts
// Which side of a club a name denotes. "Slavia Praha U19", "Instituto Res." and "Real Madrid W" are not the teams
// "Slavia Praha", "Instituto" and "Real Madrid", even though one name contains the other. Every result matcher must
// compare this key before it compares names: a youth match once settled a Champions League tip with the wrong score.

const ANYWHERE: Record<string, string> = {
  women: 'W', womens: 'W', ladies: 'W', lionesses: 'W', lyonnes: 'W', feminin: 'W', feminine: 'W', femenil: 'W', femenino: 'W',
  femminile: 'W', fem: 'W', frauen: 'W', vrouwen: 'W',
  jong: 'R', reserves: 'R', reserve: 'R', youth: 'Y',
};

// Short markers count only after the club name ("Barcelona B", "Instituto Res."), so "B 93" or "W Connection" stay first teams.
const SUFFIX_ONLY: Record<string, string> = { w: 'W', b: 'R', ii: 'R', res: 'R', iii: 'R3' };

/** '' for a first team, otherwise its sorted side classes, e.g. 'U19', 'W', 'R', 'U21,W'. */
export function sideKey(name: string): string {
  const tokens = name
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/\b(?:u|under)[\s-]?(1[4-9]|2[0-3])\b/g, 'u$1')
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
  const found = new Set<string>();
  tokens.forEach((t, i) => {
    if (/^u(1[4-9]|2[0-3])$/.test(t)) found.add(t.toUpperCase());
    else if (ANYWHERE[t]) found.add(ANYWHERE[t]);
    else if (i > 0 && SUFFIX_ONLY[t]) found.add(SUFFIX_ONLY[t]);
  });
  return [...found].sort().join(',');
}

export const sameSide = (a: string, b: string) => sideKey(a) === sideKey(b);
