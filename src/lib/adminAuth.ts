// src/lib/adminAuth.ts
// One password (ADMIN_PASSWORD in Vercel) for the pages that change results. The cookie holds an expiry signed with a key
// derived from the password, so changing the password signs everyone out. Server only.
import { createHash, createHmac, timingSafeEqual } from 'node:crypto';

export const ADMIN_COOKIE = 'bt_admin';
export const SESSION_DAYS = 90;
export const MIN_PASSWORD_LENGTH = 12; // the site is public and has no login throttling beyond a delay

/** The configured password, or null when it is missing or too short to protect anything. */
export function adminPassword(): string | null {
  const p = process.env.ADMIN_PASSWORD?.trim() ?? '';
  return p.length >= MIN_PASSWORD_LENGTH ? p : null;
}

const digest = (s: string) => createHash('sha256').update(s).digest();
const same = (a: string, b: string) => timingSafeEqual(digest(a), digest(b));
const sign = (expires: number, password: string) => createHmac('sha256', password).update(`admin:${expires}`).digest('base64url');

export const passwordMatches = (given: unknown): boolean => {
  const p = adminPassword();
  return p !== null && typeof given === 'string' && same(given.trim(), p);
};

export function newSession(now = Date.now()): string {
  const p = adminPassword();
  if (!p) throw new Error('ADMIN_PASSWORD is not set');
  const expires = now + SESSION_DAYS * 864e5;
  return `${expires}.${sign(expires, p)}`;
}

export function sessionValid(cookie: string | undefined, now = Date.now()): boolean {
  const p = adminPassword();
  const m = cookie?.match(/^(\d{13})\.([\w-]+)$/);
  return p !== null && !!m && Number(m[1]) > now && same(m[2], sign(Number(m[1]), p));
}
