// Temporary: one test message to prove the Telegram variables in Vercel are right. Removed after the check.
import { createHash } from 'node:crypto';
import { NextResponse } from 'next/server';
import { sendTelegramMessage } from '@/lib/services/telegramService';

export const dynamic = 'force-dynamic';

export async function POST(req: Request) {
  const key = req.headers.get('x-test-key') ?? '';
  if (createHash('sha256').update(key).digest('hex') !== 'c27f311adb78978331b87bc05052e45d8374a1045f91850685b80d9cf7a54194') return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const configured = { token: !!process.env.TELEGRAM_BOT_TOKEN, chat: !!process.env.TELEGRAM_CHAT_ID };
  const sent = await sendTelegramMessage('✅ Proba s Vercela: obavijesti rade i kad GitHub ne radi.').catch(() => false);
  return NextResponse.json({ configured, sent });
}
