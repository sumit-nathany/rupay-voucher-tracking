import { NextRequest, NextResponse } from 'next/server';
import { db } from '@/db';
import { redeemUnsubscribeToken } from '@/domain/reminders';

export const preferredRegion = 'bom1';

function htmlResponse(title: string, message: string, status = 200) {
  const html = `<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title}</title>
<style>body{font-family:system-ui,-apple-system,sans-serif;max-width:480px;margin:4rem auto;padding:0 1.25rem;line-height:1.5;color:#111}h1{font-size:1.25rem}a{color:#0f766e}</style>
</head>
<body><h1>${title}</h1><p>${message}</p><p><a href="/profile">Manage reminder settings in RuPay Tracker</a></p></body>
</html>`;
  return new NextResponse(html, {
    status,
    headers: { 'Content-Type': 'text/html; charset=utf-8' },
  });
}

export async function GET(req: NextRequest) {
  const token = req.nextUrl.searchParams.get('token') ?? '';
  if (!token) {
    return htmlResponse('Missing unsubscribe token', 'This unsubscribe link is incomplete.', 400);
  }
  const res = await redeemUnsubscribeToken(db, token);
  if (!res) {
    return htmlResponse(
      'Link expired or already used',
      'This email unsubscribe link is invalid, expired, or has already been used.',
      400,
    );
  }
  return htmlResponse(
    'Email reminders turned off',
    'Your workspace has been unsubscribed from future benefit reminder emails.',
    200,
  );
}

export async function POST(req: NextRequest) {
  let token = req.nextUrl.searchParams.get('token') ?? '';
  if (!token) {
    try {
      const form = await req.formData();
      token = String(form.get('token') ?? '');
    } catch {
      // ignore empty form body on RFC 8058 one-click POST
    }
  }
  if (!token) {
    return NextResponse.json({ ok: false, error: 'Missing token' }, { status: 400 });
  }
  const res = await redeemUnsubscribeToken(db, token);
  if (!res) {
    return NextResponse.json({ ok: false, error: 'Invalid or expired token' }, { status: 400 });
  }
  return NextResponse.json({ ok: true, unsubscribed: true });
}
