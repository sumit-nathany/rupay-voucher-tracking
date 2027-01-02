import { NextRequest, NextResponse } from 'next/server';
import { eq, and, gt, or } from 'drizzle-orm';
import { db } from '@/db';
import {
  automationTables,
  benefitInstances,
  benefitOptions,
  workspaces,
} from '@/db/tables';
import { getTelegramClient } from '@/lib/telegram-client';
import { maskIdentifier } from '@/lib/log-redact';
import { computeDueReminders } from '@/domain/reminders';
import { today as istToday } from '@/lib/periods';

const {
  automationSettings,
  portalOrderOtpChallenges,
  portalOrderPreorderSessions,
} = automationTables;

function getBenefitEmoji(type: string): string {
  const t = (type || '').toLowerCase();
  if (t.includes('cab') || t.includes('ride')) return '🚕';
  if (t.includes('ott') || t.includes('entertainment') || t.includes('movie') || t.includes('stream')) return '🎬';
  if (t.includes('spa') || t.includes('salon') || t.includes('wellness') || t.includes('massage')) return '💆';
  if (t.includes('gym') || t.includes('fitness') || t.includes('workout')) return '🏋️';
  if (t.includes('food') || t.includes('dining') || t.includes('restaurant')) return '🥗';
  if (t.includes('health') || t.includes('checkup') || t.includes('medical')) return '🩺';
  if (t.includes('shopping') || t.includes('grocery') || t.includes('groceries')) return '🛒';
  if (t.includes('music')) return '🎵';
  if (t.includes('golf')) return '⛳';
  return '🎁';
}

function formatPreorderBenefitLabel(
  benefit: {
    benefitType?: string;
    benefitProvider?: string;
    exactBenefit?: string;
    cashValue?: string;
  },
  isCurrent: boolean,
): string {
  const category = (benefit.benefitType || '').trim() || 'Benefit';
  const provider = (benefit.benefitProvider || '').trim();
  const emoji = getBenefitEmoji(category);

  const numericVal = benefit.cashValue ? Number(benefit.cashValue) : 0;
  const valPart =
    Number.isFinite(numericVal) && numericVal > 0
      ? ` (₹${Number.isInteger(numericVal) ? numericVal : benefit.cashValue!.trim()})`
      : '';

  const exact = (benefit.exactBenefit || '').trim();
  const isGenericProvider =
    provider.length > 0 &&
    /\bany\s+one\s+of\b|\b\d+\s+offers?\b|\bmultiple\s+(offers?|brands?|merchants?)\b/i.test(provider);

  let namePart: string;
  if (provider && !isGenericProvider) {
    namePart = provider;
  } else if (provider && isGenericProvider) {
    namePart = provider.toLowerCase() !== category.toLowerCase() ? `${category} · ${provider}` : provider;
  } else if (exact && exact.toLowerCase() !== category.toLowerCase()) {
    const shortExact = exact.length > 32 ? `${exact.slice(0, 29)}...` : exact;
    namePart = `${category} · ${shortExact}`;
  } else {
    namePart = category;
  }

  const currentTag = isCurrent ? ' • Current' : '';
  return `${emoji} ${namePart}${valPart}${currentTag}`;
}

export const preferredRegion = 'bom1';

export async function GET() {
  return NextResponse.json({ status: 'ok', service: 'telegram-webhook' });
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const telegram = getTelegramClient();

    // 1. Handle Telegram callback queries (inline button clicks)
    if (body.callback_query) {
      const cb = body.callback_query;
      const callbackQueryId = String(cb.id);
      const chat = cb.message?.chat;
      const chatId = chat?.id ? String(chat.id) : null;
      const messageId = cb.message?.message_id ? String(cb.message.message_id) : null;
      const data = typeof cb.data === 'string' ? cb.data : '';

      console.log(
        `[telegram-webhook] Callback query from chat ${maskIdentifier(chatId)}: action="${data.split(':').slice(0, 2).join(':')}"`,
      );

      if (data === 'cancel_relink') {
        await telegram.answerCallbackQuery(callbackQueryId, 'Cancelled');
        if (chatId && messageId) {
          await telegram.editMessageText(chatId, messageId, 'Cancelled — existing chat binding was kept unchanged.');
        }
        return NextResponse.json({ status: 'relink_cancelled' });
      }

      if (data.startsWith('relink:')) {
        const wsId = data.slice('relink:'.length).trim();
        const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
        if (!chatId || !UUID_RE.test(wsId)) {
          await telegram.answerCallbackQuery(callbackQueryId, 'Invalid workspace reference');
          return NextResponse.json({ status: 'invalid_relink' });
        }
        const [ws] = await db.select().from(workspaces).where(eq(workspaces.id, wsId)).limit(1);
        if (!ws) {
          await telegram.answerCallbackQuery(callbackQueryId, 'Workspace not found');
          return NextResponse.json({ status: 'workspace_not_found' });
        }
        await db
          .insert(automationSettings)
          .values({
            workspaceId: ws.id,
            enabled: false,
            telegramChatId: chatId,
            updatedAt: new Date(),
          })
          .onConflictDoUpdate({
            target: automationSettings.workspaceId,
            set: { telegramChatId: chatId, updatedAt: new Date() },
          });
        await telegram.answerCallbackQuery(callbackQueryId, 'Chat re-linked!');
        if (messageId) {
          await telegram.editMessageText(
            chatId,
            messageId,
            `✅ *Re-linked to RuPay Tracker!*\n\nWorkspace *${ws.name}* will now send OTP prompts and benefit reminders to this chat.`,
          );
        }
        return NextResponse.json({ status: 'relinked', workspaceId: ws.id });
      }

      if (data.startsWith('preorder:proceed:')) {
        const sessionId = data.slice('preorder:proceed:'.length);
        await Promise.all([
          telegram.answerCallbackQuery(callbackQueryId, 'Proceeding with order!'),
          db
            .update(portalOrderPreorderSessions)
            .set({ status: 'proceed', updatedAt: new Date() })
            .where(eq(portalOrderPreorderSessions.id, sessionId)),
        ]);

        if (chatId && messageId) {
          await telegram.editMessageText(
            chatId,
            messageId,
            '✅ *Order Confirmed:* Proceeding with order now...'
          );
        }
        return NextResponse.json({ status: 'proceed', sessionId });
      }

      // Show Main Benefit Category Menu (Level 1)
      if (data.startsWith('preorder:bmenu:')) {
        const sessionId = data.slice('preorder:bmenu:'.length);
        const [, [session]] = await Promise.all([
          telegram.answerCallbackQuery(callbackQueryId),
          db
            .select()
            .from(portalOrderPreorderSessions)
            .where(eq(portalOrderPreorderSessions.id, sessionId)),
        ]);

        if (!session) {
          return NextResponse.json({ status: 'session_not_found' });
        }

        // Extend countdown timer by 180s (3 mins) while user is browsing
        const extendedExpiry = new Date(Date.now() + 180000);
        await db
          .update(portalOrderPreorderSessions)
          .set({ status: 'browsing', expiresAt: extendedExpiry, updatedAt: new Date() })
          .where(eq(portalOrderPreorderSessions.id, sessionId));

        const meta = session.metadata;
        const availableBenefits: Array<{
          instanceId: string;
          benefitType: string;
          benefitProvider: string;
          exactBenefit: string;
          cashValue: string;
          optionCount: number;
        }> = meta?.availableBenefits ?? [];

        if (availableBenefits.length === 0) {
          if (chatId && messageId) {
            await telegram.editMessageText(
              chatId,
              messageId,
              '⚠️ No alternative benefits available for this card in this period.'
            );
          }
          return NextResponse.json({ status: 'no_benefits' });
        }

        const inlineKeyboard: Array<Array<{ text: string; callbackData: string }>> = availableBenefits.map(
          (b, idx) => {
            const isCurrent = b.instanceId === session.instanceId;
            return [
              {
                text: formatPreorderBenefitLabel(b, isCurrent),
                callbackData: `preorder:bpick:${sessionId}:${idx}`,
              },
            ];
          }
        );

        inlineKeyboard.push([
          {
            text: '⬅️ Keep Current & Return',
            callbackData: `preorder:return:${sessionId}`,
          },
        ]);

        if (chatId && messageId) {
          await telegram.editMessageText(
            chatId,
            messageId,
            '📋 *Choose a Benefit for this Card:*\n\nTap a benefit below to select (timer extended to 3 mins):',
            inlineKeyboard
          );
        }
        return NextResponse.json({ status: 'bmenu_shown', count: availableBenefits.length });
      }

      // User picked a Main Benefit Category
      if (data.startsWith('preorder:bpick:')) {
        const rest = data.slice('preorder:bpick:'.length);
        const [sessionId, idxStr] = rest.split(':');
        const benefitIdx = parseInt(idxStr, 10);

        const [, [session]] = await Promise.all([
          telegram.answerCallbackQuery(callbackQueryId),
          db
            .select()
            .from(portalOrderPreorderSessions)
            .where(eq(portalOrderPreorderSessions.id, sessionId)),
        ]);

        if (!session) {
          return NextResponse.json({ status: 'session_not_found' });
        }

        const meta = session.metadata;
        const availableBenefits = meta?.availableBenefits ?? [];
        const chosen = availableBenefits[benefitIdx];

        if (!chosen) {
          return NextResponse.json({ status: 'benefit_not_found' });
        }

        // Check if chosen instance has multiple options
        const [instRow] = await db
          .select({
            id: benefitInstances.id,
            generatedFromVersion: benefitInstances.generatedFromVersion,
          })
          .from(benefitInstances)
          .where(eq(benefitInstances.id, chosen.instanceId));

        let options: Array<{ id: string; provider: string; offerName: string }> = [];
        if (instRow?.generatedFromVersion) {
          options = await db
            .select({
              id: benefitOptions.id,
              provider: benefitOptions.provider,
              offerName: benefitOptions.offerName,
            })
            .from(benefitOptions)
            .where(eq(benefitOptions.versionId, instRow.generatedFromVersion));
        }

        if (options.length > 1) {
          // Show Offer Variations (Level 2)
          const extendedExpiry = new Date(Date.now() + 180000);
          await db
            .update(portalOrderPreorderSessions)
            .set({
              status: 'browsing',
              expiresAt: extendedExpiry,
              metadata: {
                ...meta,
                pendingInstanceId: chosen.instanceId,
                availableOptionIds: options.map((o) => o.id),
              },
              updatedAt: new Date(),
            })
            .where(eq(portalOrderPreorderSessions.id, sessionId));

          const inlineKeyboard: Array<Array<{ text: string; callbackData: string }>> = options.map(
            (opt, optIdx) => [
              {
                text: `${opt.provider}: ${opt.offerName}`,
                callbackData: `preorder:optpick:${sessionId}:${optIdx}`,
              },
            ]
          );
          inlineKeyboard.push([
            {
              text: '⬅️ Back to Benefits',
              callbackData: `preorder:bmenu:${sessionId}`,
            },
          ]);

          const emoji = getBenefitEmoji(chosen.benefitType);
          if (chatId && messageId) {
            await telegram.editMessageText(
              chatId,
              messageId,
              `${emoji} *Select ${chosen.benefitType} Offer:*\n\nChoose your preferred option below:`,
              inlineKeyboard
            );
          }
          return NextResponse.json({ status: 'options_shown', instanceId: chosen.instanceId });
        } else {
          // Single option or standard voucher -> finalize immediately!
          const singleOpt = options[0];
          await db
            .update(portalOrderPreorderSessions)
            .set({
              status: 'benefit_selected',
              selectedInstanceId: chosen.instanceId,
              selectedOptionId: singleOpt?.id ?? null,
              selectedOptionName: singleOpt?.offerName ?? chosen.exactBenefit,
              updatedAt: new Date(),
            })
            .where(eq(portalOrderPreorderSessions.id, sessionId));

          if (singleOpt) {
            await db
              .update(benefitInstances)
              .set({ chosenOptionId: singleOpt.id, updatedAt: new Date() })
              .where(eq(benefitInstances.id, chosen.instanceId));
          }

          if (chatId && messageId) {
            await telegram.editMessageText(
              chatId,
              messageId,
              `✅ *Benefit Swapped:* *${chosen.exactBenefit}* (${chosen.benefitType})\n\nProceeding with browser order now...`
            );
          }
          return NextResponse.json({ status: 'benefit_selected', instanceId: chosen.instanceId });
        }
      }

      // User picked an option variation from Level 2
      if (data.startsWith('preorder:optpick:')) {
        const rest = data.slice('preorder:optpick:'.length);
        const [sessionId, optIdxStr] = rest.split(':');
        const optIdx = parseInt(optIdxStr, 10);

        const [, [session]] = await Promise.all([
          telegram.answerCallbackQuery(callbackQueryId, 'Option confirmed!'),
          db
            .select()
            .from(portalOrderPreorderSessions)
            .where(eq(portalOrderPreorderSessions.id, sessionId)),
        ]);

        if (!session) {
          return NextResponse.json({ status: 'session_not_found' });
        }

        const meta = session.metadata;
        const optionId = meta?.availableOptionIds?.[optIdx];
        const targetInstanceId = meta?.pendingInstanceId || session.instanceId;

        if (!optionId) {
          return NextResponse.json({ status: 'option_not_found' });
        }

        const [opt] = await db
          .select()
          .from(benefitOptions)
          .where(eq(benefitOptions.id, optionId));

        if (!opt) {
          return NextResponse.json({ status: 'option_not_found' });
        }

        await db
          .update(portalOrderPreorderSessions)
          .set({
            status: 'option_selected',
            selectedInstanceId: targetInstanceId,
            selectedOptionId: optionId,
            selectedOptionName: opt.offerName,
            updatedAt: new Date(),
          })
          .where(eq(portalOrderPreorderSessions.id, sessionId));

        await db
          .update(benefitInstances)
          .set({ chosenOptionId: optionId, updatedAt: new Date() })
          .where(eq(benefitInstances.id, targetInstanceId));

        if (chatId && messageId) {
          await telegram.editMessageText(
            chatId,
            messageId,
            `✅ *Option Selected:* *${opt.offerName}* (${opt.provider})\n\nProceeding with browser order now...`
          );
        }
        return NextResponse.json({ status: 'option_selected', sessionId, optionId });
      }

      // Return to main pre-order interactive view
      if (data.startsWith('preorder:return:')) {
        const sessionId = data.slice('preorder:return:'.length);
        const [, [session]] = await Promise.all([
          telegram.answerCallbackQuery(callbackQueryId),
          db
            .select()
            .from(portalOrderPreorderSessions)
            .where(eq(portalOrderPreorderSessions.id, sessionId)),
        ]);

        if (!session) {
          return NextResponse.json({ status: 'session_not_found' });
        }

        const resetExpiry = new Date(Date.now() + 90000);
        await db
          .update(portalOrderPreorderSessions)
          .set({ status: 'pending', expiresAt: resetExpiry, updatedAt: new Date() })
          .where(eq(portalOrderPreorderSessions.id, sessionId));

        const meta = session.metadata;
        const availableBenefits = meta?.availableBenefits ?? [];
        const otherBenefitsCount = Math.max(0, availableBenefits.length - 1);

        const inlineKeyboard: Array<Array<{ text: string; callbackData: string }>> = [
          [{ text: '✅ Proceed Now (90s)', callbackData: `preorder:proceed:${sessionId}` }],
        ];
        if (otherBenefitsCount > 0) {
          inlineKeyboard.push([
            {
              text: `🔀 Change Benefit (${otherBenefitsCount} other available)`,
              callbackData: `preorder:bmenu:${sessionId}`,
            },
          ]);
        }
        inlineKeyboard.push([
          { text: '🛑 Skip This Card', callbackData: `preorder:skip:${sessionId}` },
        ]);

        if (chatId && messageId) {
          await telegram.editMessageText(
            chatId,
            messageId,
            `⏳ *RuPay Benefit Order Confirmation (90s window)*\n\nThe automation will automatically proceed with this order in 90 seconds unless you change the benefit or skip below:`,
            inlineKeyboard
          );
        }
        return NextResponse.json({ status: 'returned_to_main' });
      }

      if (data.startsWith('preorder:change:')) {
        const sessionId = data.slice('preorder:change:'.length);
        const [session] = await db
          .select()
          .from(portalOrderPreorderSessions)
          .where(eq(portalOrderPreorderSessions.id, sessionId));

        if (!session) {
          await telegram.answerCallbackQuery(callbackQueryId, 'Session not found.');
          return NextResponse.json({ status: 'session_not_found' });
        }

        // Extend countdown timer by 180s (3 mins) while user is browsing options
        const extendedExpiry = new Date(Date.now() + 180000);
        await db
          .update(portalOrderPreorderSessions)
          .set({ status: 'browsing', expiresAt: extendedExpiry, updatedAt: new Date() })
          .where(eq(portalOrderPreorderSessions.id, sessionId));

        const [instance] = await db
          .select({
            id: benefitInstances.id,
            generatedFromVersion: benefitInstances.generatedFromVersion,
          })
          .from(benefitInstances)
          .where(eq(benefitInstances.id, session.instanceId));

        let options: Array<{ id: string; provider: string; offerName: string }> = [];
        if (instance?.generatedFromVersion) {
          options = await db
            .select({
              id: benefitOptions.id,
              provider: benefitOptions.provider,
              offerName: benefitOptions.offerName,
            })
            .from(benefitOptions)
            .where(eq(benefitOptions.versionId, instance.generatedFromVersion));
        }

        if (options.length > 0) {
          const inlineKeyboard: Array<Array<{ text: string; callbackData: string }>> = options.map((opt) => [
            {
              text: `${opt.provider}: ${opt.offerName}`,
              callbackData: `preorder:opt:${sessionId}:${opt.id}`,
            },
          ]);
          inlineKeyboard.push([
            {
              text: '⬅️ Keep Current',
              callbackData: `preorder:proceed:${sessionId}`,
            },
          ]);

          if (chatId && messageId) {
            await telegram.editMessageText(
              chatId,
              messageId,
              '📋 *Choose an Alternative Benefit Option:*\n\nTap an option below to select:',
              inlineKeyboard
            );
          }
          await telegram.answerCallbackQuery(callbackQueryId);
          return NextResponse.json({ status: 'options_shown', sessionId, count: options.length });
        } else {
          await telegram.answerCallbackQuery(callbackQueryId, 'No alternative options available.');
          return NextResponse.json({ status: 'no_options', sessionId });
        }
      }

      if (data.startsWith('preorder:opt:')) {
        const rest = data.slice('preorder:opt:'.length);
        const parts = rest.split(':');
        const sessionId = parts[0];
        const optionId = parts[1];

        const [option] = await db
          .select()
          .from(benefitOptions)
          .where(eq(benefitOptions.id, optionId));

        if (!option) {
          await telegram.answerCallbackQuery(callbackQueryId, 'Option not found.');
          return NextResponse.json({ status: 'option_not_found' });
        }

        const [session] = await db
          .select()
          .from(portalOrderPreorderSessions)
          .where(eq(portalOrderPreorderSessions.id, sessionId));

        await db
          .update(portalOrderPreorderSessions)
          .set({
            status: 'option_selected',
            selectedOptionId: optionId,
            selectedOptionName: option.offerName,
            updatedAt: new Date(),
          })
          .where(eq(portalOrderPreorderSessions.id, sessionId));

        if (session) {
          await db
            .update(benefitInstances)
            .set({
              chosenOptionId: optionId,
              updatedAt: new Date(),
            })
            .where(eq(benefitInstances.id, session.instanceId));
        }

        if (chatId && messageId) {
          await telegram.editMessageText(
            chatId,
            messageId,
            `✅ *Option Selected:* *${option.offerName}* (${option.provider})\n\nProceeding with order now...`
          );
        }
        await telegram.answerCallbackQuery(callbackQueryId, 'Option updated!');
        return NextResponse.json({ status: 'option_selected', sessionId, optionId });
      }

      if (data.startsWith('preorder:skip:')) {
        const sessionId = data.slice('preorder:skip:'.length);
        await Promise.all([
          telegram.answerCallbackQuery(callbackQueryId, 'Skipped.'),
          db
            .update(portalOrderPreorderSessions)
            .set({
              status: 'skipped',
              updatedAt: new Date(),
            })
            .where(eq(portalOrderPreorderSessions.id, sessionId)),
        ]);

        if (chatId && messageId) {
          await telegram.editMessageText(
            chatId,
            messageId,
            '🛑 *Order Skipped.* Moving to next eligible card/benefit.'
          );
        }
        return NextResponse.json({ status: 'skipped', sessionId });
      }

      await telegram.answerCallbackQuery(callbackQueryId);
      return NextResponse.json({ status: 'ignored_callback' }, { status: 200 });
    }

    // 2. Normal text message handling
    const message = body.message;

    if (!message || !message.chat?.id || !message.text) {
      return NextResponse.json({ status: 'ignored' }, { status: 200 });
    }

    const chatId = String(message.chat.id);
    const text = message.text.trim();

    const maskedChatId = maskIdentifier(chatId);
    const kind = text.startsWith('/') ? text.split(/\s+/)[0] : 'text';

    console.log(`[telegram-webhook] Incoming message from chat ${maskedChatId} (kind=${kind}, len=${text.length})`);

    // Handle /remind command — instant summary of due benefits for linked workspace(s)
    if (text === '/remind' || text.startsWith('/remind ')) {
      const linkedWorkspaces = await db
        .select({
          workspaceId: automationSettings.workspaceId,
          workspaceName: workspaces.name,
        })
        .from(automationSettings)
        .innerJoin(workspaces, eq(workspaces.id, automationSettings.workspaceId))
        .where(eq(automationSettings.telegramChatId, chatId));

      if (linkedWorkspaces.length === 0) {
        await telegram.sendMessage(
          chatId,
          'ℹ️ This chat is not linked to any RuPay Tracker workspace yet. Open /automation or /profile in RuPay Tracker to connect.',
        );
        return NextResponse.json({ status: 'not_linked' });
      }

      const todayStr = istToday();
      let sentDigests = 0;
      for (const ws of linkedWorkspaces) {
        const due = await computeDueReminders(
          {
            userId: '00000000-0000-0000-0000-000000000000',
            workspaceId: ws.workspaceId,
            role: 'admin',
            db,
            today: todayStr,
          },
          { ignoreMuted: true, ignoreAlreadySent: true },
        );
        if (due.length === 0) {
          await telegram.sendMessage(
            chatId,
            `✅ *${ws.workspaceName}:* No urgent deadlines, expiring coupons, or stale orders right now.`,
          );
        } else {
          await telegram.sendReminderDigest({
            chatId,
            workspaceName: ws.workspaceName,
            items: due.map((d) => ({
              reminderType: d.reminderType,
              benefitLabel: d.benefitLabel,
              cardLabel: d.cardLabel,
              daysRemaining: d.daysRemaining,
              targetDate: d.targetDate,
            })),
          });
          sentDigests += 1;
        }
      }
      return NextResponse.json({ status: 'remind_sent', digests: sentDigests });
    }

    // Handle /start command
    if (text.startsWith('/start')) {
      const parts = text.split(/\s+/);
      const possibleWorkspaceId = parts[1]?.trim();

      if (possibleWorkspaceId && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(possibleWorkspaceId)) {
        const [ws] = await db
          .select()
          .from(workspaces)
          .where(eq(workspaces.id, possibleWorkspaceId));

        if (ws) {
          const [existing] = await db
            .select({ telegramChatId: automationSettings.telegramChatId })
            .from(automationSettings)
            .where(eq(automationSettings.workspaceId, ws.id))
            .limit(1);

          if (existing?.telegramChatId && existing.telegramChatId !== chatId) {
            await telegram.sendMessageWithInlineKeyboard(
              chatId,
              `⚠️ Workspace *${ws.name}* is already linked to another Telegram chat.\n\nDo you want to switch notifications & OTP prompts to this chat instead?`,
              [
                [
                  { text: '✅ Yes, link this chat', callbackData: `relink:${ws.id}` },
                  { text: 'Cancel', callbackData: 'cancel_relink' },
                ],
              ],
            );
            return NextResponse.json({ status: 'confirm_relink', workspaceId: ws.id });
          }

          await db
            .insert(automationSettings)
            .values({
              workspaceId: ws.id,
              enabled: false,
              telegramChatId: chatId,
              updatedAt: new Date(),
            })
            .onConflictDoUpdate({
              target: automationSettings.workspaceId,
              set: { telegramChatId: chatId, updatedAt: new Date() },
            });

          await telegram.sendMessage(
            chatId,
            `✅ *Connected to RuPay Tracker!*\n\n` +
            `Your Telegram Chat is linked to your workspace (*${ws.name}*).\n\n` +
            `You will receive bank OTP prompts and benefit reminders here. Send /remind anytime for a live summary.`
          );

          return NextResponse.json({ status: 'linked', workspaceId: ws.id });
        }
      }

      await telegram.sendMessage(
        chatId,
        `👋 *Welcome to RuPay Tracker Bot!*\n\n` +
        `Your Telegram Chat ID is:\n` +
        `\`${chatId}\`\n\n` +
        `Copy this Chat ID into your RuPay Tracker *Automation Settings* (/automation) to receive 3D-Secure bank OTP prompts directly in this chat!`
      );

      return NextResponse.json({ status: 'started', chatId });
    }

    // Extract 4 to 8 digit OTP
    const otpMatch = text.match(/\b\d{4,8}\b/);
    if (!otpMatch) {
      console.log('[telegram-webhook] No digit OTP pattern found in text.');
      return NextResponse.json({ status: 'no_otp' }, { status: 200 });
    }

    const otpCode = otpMatch[0];
    console.log(`[telegram-webhook] Detected OTP (len=${otpCode.length}) for chat ${maskedChatId}`);

    const now = new Date();

    const [challenge] = await db
      .select()
      .from(portalOrderOtpChallenges)
      .where(
        and(
          eq(portalOrderOtpChallenges.status, 'pending'),
          gt(portalOrderOtpChallenges.expiresAt, now),
          or(
            eq(portalOrderOtpChallenges.telegramChatId, chatId),
            eq(portalOrderOtpChallenges.phoneNumber, chatId),
          ),
        ),
      )
      .orderBy(portalOrderOtpChallenges.createdAt);

    if (!challenge) {
      console.log(`[telegram-webhook] No active pending challenge found for chat ${maskedChatId}.`);
      await telegram.sendMessage(
        chatId,
        `⚠️ No active pending bank OTP challenge found right now. If a checkout is in progress, the request may have expired or completed already.`
      );
      return NextResponse.json({ status: 'no_active_challenge' }, { status: 200 });
    }

    // Mark challenge as received and store OTP
    await db
      .update(portalOrderOtpChallenges)
      .set({
        status: 'received',
        otpCode,
        updatedAt: now,
      })
      .where(eq(portalOrderOtpChallenges.id, challenge.id));

    console.log(`[telegram-webhook] ✓ Challenge ${challenge.id} updated with OTP (len=${otpCode.length}).`);

    // Send immediate acknowledgment
    await telegram.sendMessage(
      chatId,
      `✅ Received OTP \`${otpCode}\`! Submitting to your bank verification now...`
    );

    return NextResponse.json({ status: 'success', challengeId: challenge.id });
  } catch (err) {
    console.error('[telegram-webhook] Webhook handling error:', err);
    return NextResponse.json({ error: 'Internal Error' }, { status: 500 });
  }
}
