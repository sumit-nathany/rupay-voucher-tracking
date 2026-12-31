import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { processInboundEmail } from '@/domain/inbound-email';
import { getEmailClient } from '@/lib/email-client';
import { verifyInboundSignature } from '@/lib/inbound-email-signature';
import { redactLogText } from '@/lib/log-redact';
import { today as istToday } from '@/lib/periods';
import { getTelegramClient } from '@/lib/telegram-client';
import { getWorkspaceAdminEmails } from '@/lib/workspace-emails';

export const dynamic = 'force-dynamic';
export const preferredRegion = 'bom1';

const MAX_INBOUND_BODY_BYTES = 3_500_000;

const inboundEmailPayloadSchema = z.object({
  providerEventId: z.string().trim().min(1).max(500),
  to: z.string().trim().min(1).max(2000),
  from: z.string().nullish(),
  subject: z.string().nullish(),
  messageId: z.string().nullish(),
  receivedAt: z.string().nullish(),
  rawBase64: z.string().nullish(),
  text: z.string().nullish(),
  html: z.string().nullish(),
});

export async function GET() {
  return NextResponse.json({ status: 'ok', service: 'email-inbound-webhook' });
}

export async function POST(req: NextRequest) {
  try {
    const contentLengthHeader = req.headers.get('content-length');
    if (contentLengthHeader) {
      const contentLength = Number(contentLengthHeader);
      if (Number.isFinite(contentLength) && contentLength > MAX_INBOUND_BODY_BYTES) {
        return NextResponse.json({ error: 'Payload too large' }, { status: 413 });
      }
    }

    const rawBody = await req.text();
    if (Buffer.byteLength(rawBody, 'utf8') > MAX_INBOUND_BODY_BYTES) {
      return NextResponse.json({ error: 'Payload too large' }, { status: 413 });
    }

    const verification = verifyInboundSignature({
      rawBody,
      timestampHeader: req.headers.get('x-inbound-timestamp'),
      signatureHeader: req.headers.get('x-inbound-signature'),
      secret: process.env.INBOUND_EMAIL_WEBHOOK_SECRET,
    });

    if (!verification.ok) {
      console.warn(`[email-inbound-webhook] Unauthorized: reason=${verification.reason}`);
      return NextResponse.json(
        { error: 'Unauthorized', reason: verification.reason },
        { status: 401 },
      );
    }

    let rawJson: unknown;
    try {
      rawJson = JSON.parse(rawBody);
    } catch {
      return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 });
    }

    const parsed = inboundEmailPayloadSchema.safeParse(rawJson);
    if (!parsed.success) {
      return NextResponse.json({ error: 'Invalid payload' }, { status: 400 });
    }

    const { db } = await import('@/db');
    const result = await processInboundEmail({ db, today: istToday() }, parsed.data, {
      telegram: getTelegramClient(),
      emailClient: getEmailClient(),
      resolveWorkspaceEmails: (workspaceId) => getWorkspaceAdminEmails(db, workspaceId),
      appUrl: process.env.NEXT_PUBLIC_APP_URL,
    });

    console.log(
      `[email-inbound-webhook] Processed status=${result.status}${result.parseSource ? ` parseSource=${result.parseSource}` : ''}${result.reviewReason ? ` reviewReason=${result.reviewReason}` : ''}`,
    );

    return NextResponse.json(
      {
        status: result.status,
        ...(result.messageId ? { messageId: result.messageId } : {}),
        ...(result.reviewReason ? { reviewReason: result.reviewReason } : {}),
        ...(result.parseSource ? { parseSource: result.parseSource } : {}),
      },
      { status: 200 },
    );
  } catch (err) {
    const safeMsg = redactLogText(err instanceof Error ? err.message : String(err));
    console.error('[email-inbound-webhook] Processing failed:', safeMsg);
    return NextResponse.json({ error: 'Internal Error' }, { status: 500 });
  }
}
