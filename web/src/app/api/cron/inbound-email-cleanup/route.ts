import { NextRequest, NextResponse } from 'next/server';
import { timingSafeEqual } from 'node:crypto';
import { purgeExpiredInboundPayloads } from '@/domain/inbound-email';
import { redactLogText } from '@/lib/log-redact';

export const dynamic = 'force-dynamic';
export const preferredRegion = 'bom1';

function isValidBearerToken(
  authHeader: string | null,
  expectedSecret: string | undefined,
): boolean {
  if (!expectedSecret || expectedSecret.trim().length === 0) {
    return false;
  }
  if (!authHeader) {
    return false;
  }
  const match = /^Bearer\s+(\S+)$/i.exec(authHeader.trim());
  if (!match) {
    return false;
  }

  const providedBuf = Buffer.from(match[1], 'utf8');
  const expectedBuf = Buffer.from(expectedSecret, 'utf8');
  if (providedBuf.length !== expectedBuf.length) {
    return false;
  }

  return timingSafeEqual(providedBuf, expectedBuf);
}

export async function POST(req: NextRequest) {
  if (!isValidBearerToken(req.headers.get('authorization'), process.env.CRON_SECRET)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  try {
    const { db } = await import('@/db');
    const { purgedCount } = await purgeExpiredInboundPayloads(db);
    return NextResponse.json({ ok: true, purgedCount }, { status: 200 });
  } catch (err) {
    const safeMsg = redactLogText(err instanceof Error ? err.message : String(err));
    console.error('[inbound-email-cleanup] Purge failed:', safeMsg);
    return NextResponse.json({ error: 'Internal Error' }, { status: 500 });
  }
}
