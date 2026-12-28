// src/app/api/cron/[slot]/route.ts
// Vercel Cron (vercel.json) → GitHub workflow_dispatch of the scrapers. GitHub runs this repo's own schedules hours late,
// so a late or refused fetch could cost the day's tip (BetMines 2026-12-09 and 12-10). lib/cronSlots.ts maps slot → workflows.
// The route is public unless CRON_SECRET is set in Vercel; a workflow is not started if its last run began under 30 min ago.

import { NextResponse } from 'next/server';
import { checksMissingTips, workflowsForSlot } from '@/lib/cronSlots';
import { alertMissingTips } from '@/lib/services/scrapeAlertService';

export const dynamic = 'force-dynamic';

const WORKFLOWS_API = 'https://api.github.com/repos/grga0301/betminestracker/actions/workflows';
const MIN_GAP_MS = 30 * 60 * 1000;

interface Outcome { workflow: string; triggered: boolean; reason?: string; error?: string }

async function startWorkflow(workflow: string, headers: Record<string, string>): Promise<Outcome> {
  try {
    const runs = await fetch(`${WORKFLOWS_API}/${workflow}/runs?per_page=1`, { headers, cache: 'no-store' });
    if (!runs.ok) return { workflow, triggered: false, error: `GitHub API error listing runs: HTTP ${runs.status}` };
    const last: string | undefined = (await runs.json()).workflow_runs?.[0]?.created_at;
    if (last && Date.now() - Date.parse(last) < MIN_GAP_MS) {
      return { workflow, triggered: false, reason: `a run already started at ${last}` };
    }
    const res = await fetch(`${WORKFLOWS_API}/${workflow}/dispatches`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ ref: 'main' }),
      cache: 'no-store',
    });
    if (!res.ok) return { workflow, triggered: false, error: `GitHub API error starting the run: HTTP ${res.status}` };
    return { workflow, triggered: true };
  } catch (e) {
    return { workflow, triggered: false, error: e instanceof Error ? e.message : String(e) };
  }
}

export async function GET(request: Request, { params }: { params: Promise<{ slot: string }> }) {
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

  const { slot } = await params;
  const utcHour = new Date().getUTCHours();
  const results = await Promise.all(workflowsForSlot(slot, utcHour).map((w) => startWorkflow(w, headers)));
  // Works without GitHub: Telegram and the database are reached from here.
  const checkedMissing = checksMissingTips(slot, utcHour, results.some((r) => r.workflow === 'daily-ext-tips.yml' && r.error));
  if (checkedMissing) await alertMissingTips(utcHour, { firstOnly: true });
  return NextResponse.json({ results, checkedMissing }, { status: results.some((r) => r.error) ? 502 : 200 });
}
