// src/app/api/cron/[slot]/route.ts
// Vercel Cron (vercel.json) → GitHub workflow_dispatch of the tip scraper. GitHub runs this repo's own schedules only a
// few times a day, hours late, so a single refused fetch could cost the day's tip. The slot only keeps the cron paths apart.
// The route is public unless CRON_SECRET is set in Vercel; either way it starts nothing if a run began in the last 30 min.

import { NextResponse } from 'next/server';

export const dynamic = 'force-dynamic';

const WORKFLOW_API = 'https://api.github.com/repos/grga0301/betminestracker/actions/workflows/daily-ext-tips.yml';
const MIN_GAP_MS = 30 * 60 * 1000;

export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET;
  if (secret && request.headers.get('authorization') !== `Bearer ${secret}`) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  const token = process.env.GITHUB_PAT;
  if (!token) {
    return NextResponse.json({ error: 'GitHub PAT not configured. Add GITHUB_PAT to Vercel environment variables.' }, { status: 500 });
  }
  const headers = {
    Authorization: `Bearer ${token}`,
    Accept: 'application/vnd.github.v3+json',
    'Content-Type': 'application/json',
  };

  const runs = await fetch(`${WORKFLOW_API}/runs?per_page=1`, { headers, cache: 'no-store' });
  if (!runs.ok) return NextResponse.json({ error: `GitHub API error listing runs: HTTP ${runs.status}` }, { status: 502 });
  const last: string | undefined = (await runs.json()).workflow_runs?.[0]?.created_at;
  if (last && Date.now() - Date.parse(last) < MIN_GAP_MS) {
    return NextResponse.json({ triggered: false, reason: `a run already started at ${last}` });
  }

  const res = await fetch(`${WORKFLOW_API}/dispatches`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ ref: 'main' }),
    cache: 'no-store',
  });
  if (!res.ok) return NextResponse.json({ error: `GitHub API error starting the run: HTTP ${res.status}` }, { status: 502 });
  return NextResponse.json({ triggered: true });
}
