'use client';

import * as React from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Clock,
  CreditCard,
  Loader2,
  Mail,
  Sparkles,
  Tag,
  X,
} from 'lucide-react';
import {
  acceptInboundMatchAction,
  rejectInboundMessageAction,
} from '@/actions/inbound-email';
import { messageFor } from '@/components/holders/form-kit';
import { EmptyState } from '@/components/layout/empty-state';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import type {
  InboundReviewCandidateView,
  InboundReviewItemView,
} from '@/domain/inbound-email';
import { sanitizeErrorMessage } from '@/lib/safe-error';
import { cn } from '@/lib/utils';

const IST_DATE_TIME_FORMATTER = new Intl.DateTimeFormat('en-IN', {
  day: 'numeric',
  month: 'short',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  hour12: true,
  timeZone: 'Asia/Kolkata',
});

function formatReceivedAt(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return `${IST_DATE_TIME_FORMATTER.format(date)} IST`;
}

function formatReviewReason(reason: string | null): string {
  switch (reason) {
    case 'unrecognized_template':
      return 'Unrecognized email template';
    case 'no_matching_instance':
      return 'No matching card benefit found';
    case 'ambiguous_candidates':
      return 'Multiple matching card benefits';
    case 'low_confidence':
      return 'Uncertain match confidence';
    case 'llm_requires_review':
      return 'AI-extracted email requires review';
    case 'conflict_booking_id':
      return 'Booking reference conflicts with existing order';
    case 'conflict_existing_code':
      return 'Benefit already has a voucher code';
    case 'conflict_expiry':
      return 'Expiry date conflicts with existing value';
    case 'conflict_status':
      return 'Benefit status is not eligible for auto-update';
    case 'missing_voucher_code':
      return 'Voucher details missing in delivery email';
    default:
      return 'Manual review required';
  }
}

function formatMatchReason(reason: string): string {
  switch (reason) {
    case 'booking_id_exact':
      return 'Booking reference match';
    case 'card_last4_and_merchant':
      return 'Card last 4 & merchant match';
    case 'card_last4_only':
      return 'Card last 4 match';
    case 'merchant_only':
      return 'Merchant match';
    case 'account_eligible_only':
      return 'Portal account match';
    case 'manual_selection':
      return 'Manual selection';
    default:
      return reason.replace(/_/g, ' ');
  }
}

function formatFieldNames(fields: string[]): string {
  if (fields.length === 0) return 'no fields changed';
  const labels = fields.map((f) => {
    switch (f) {
      case 'orderStatus':
        return 'order status';
      case 'orderDate':
        return 'order date';
      case 'expiryDate':
        return 'expiry date';
      case 'codeEncrypted':
        return 'voucher code';
      case 'rupayBookingId':
        return 'booking reference';
      case 'portalAccountId':
        return 'portal account';
      default:
        return f;
    }
  });
  return labels.join(', ');
}

function confidenceBadgeClass(confidence: InboundReviewCandidateView['confidence']): string {
  switch (confidence) {
    case 'high':
      return 'border-primary/30 bg-primary/10 text-primary dark:text-primary';
    case 'medium':
      return 'border-warning/40 bg-warning/10 text-warning dark:text-warning';
    default:
      return 'border-muted-foreground/40 bg-muted/30 text-muted-foreground';
  }
}

function extractedTypeLabel(type: InboundReviewItemView['extractedType']): string {
  if (type === 'order_confirmation') return 'Order confirmation';
  if (type === 'voucher_delivery') return 'Voucher delivery';
  return 'Unclassified email';
}

export interface ReviewQueueProps {
  items: InboundReviewItemView[];
}

export function ReviewQueue({ items: initialItems }: ReviewQueueProps) {
  const router = useRouter();
  const [items, setItems] = React.useState<InboundReviewItemView[]>(initialItems);
  const [selectedByMessage, setSelectedByMessage] = React.useState<Record<string, string>>(() => {
    const init: Record<string, string> = {};
    for (const item of initialItems) {
      if (item.candidates.length > 0) {
        init[item.id] = item.candidates[0].instanceId;
      }
    }
    return init;
  });
  const [pendingAction, setPendingAction] = React.useState<{
    messageId: string;
    kind: 'accept' | 'reject';
  } | null>(null);
  const [errorsByMessage, setErrorsByMessage] = React.useState<Record<string, string>>({});
  const [feedback, setFeedback] = React.useState<string | null>(null);

  React.useEffect(() => {
    setItems(initialItems);
    setSelectedByMessage((prev) => {
      const next: Record<string, string> = {};
      for (const item of initialItems) {
        const existing = prev[item.id];
        if (existing && item.candidates.some((c) => c.instanceId === existing)) {
          next[item.id] = existing;
        } else if (item.candidates.length > 0) {
          next[item.id] = item.candidates[0].instanceId;
        }
      }
      return next;
    });
  }, [initialItems]);

  async function handleAccept(item: InboundReviewItemView) {
    const instanceId = selectedByMessage[item.id] ?? item.candidates[0]?.instanceId;
    if (!instanceId || !item.hasExtractedData) return;

    setPendingAction({ messageId: item.id, kind: 'accept' });
    setFeedback(null);
    setErrorsByMessage((prev) => {
      const copy = { ...prev };
      delete copy[item.id];
      return copy;
    });

    try {
      const res = await acceptInboundMatchAction({
        messageId: item.id,
        instanceId,
      });
      setItems((prev) => prev.filter((m) => m.id !== item.id));
      const changedSummary = formatFieldNames(res.fieldsChanged);
      setFeedback(`Applied email update (${changedSummary}) for ${item.portalAccountLabel}.`);
      router.refresh();
    } catch (err) {
      console.error('[ReviewQueue] accept failed:', err);
      const msg = sanitizeErrorMessage(
        messageFor(err, 'Could not apply email update to selected benefit.'),
        'Could not apply email update to selected benefit.',
      );
      setErrorsByMessage((prev) => ({ ...prev, [item.id]: msg }));
    } finally {
      setPendingAction(null);
    }
  }

  async function handleReject(item: InboundReviewItemView) {
    setPendingAction({ messageId: item.id, kind: 'reject' });
    setFeedback(null);
    setErrorsByMessage((prev) => {
      const copy = { ...prev };
      delete copy[item.id];
      return copy;
    });

    try {
      await rejectInboundMessageAction({ messageId: item.id });
      setItems((prev) => prev.filter((m) => m.id !== item.id));
      setFeedback(`Rejected email from ${item.senderDomain ?? 'unknown sender'}.`);
      router.refresh();
    } catch (err) {
      console.error('[ReviewQueue] reject failed:', err);
      const msg = sanitizeErrorMessage(
        messageFor(err, 'Could not reject email.'),
        'Could not reject email.',
      );
      setErrorsByMessage((prev) => ({ ...prev, [item.id]: msg }));
    } finally {
      setPendingAction(null);
    }
  }

  return (
    <div className="space-y-4">
      {items.length > 0 && (
        <div className="flex items-baseline justify-between gap-3">
          <h2 className="font-display text-xl text-foreground">Review queue</h2>
          <span className="text-xs text-muted-foreground tabular-nums">{items.length} awaiting review</span>
        </div>
      )}
      {feedback && (
        <div
          role="status"
          className="rounded-xl border border-primary/30 bg-primary/10 p-3 text-xs text-primary dark:text-primary flex items-center gap-2"
        >
          <CheckCircle2 className="h-4 w-4 shrink-0 text-primary dark:text-primary" aria-hidden />
          <span>{feedback}</span>
        </div>
      )}

      {items.length === 0 ? (
        <EmptyState
          title="Inbox is clear"
          description="All forwarded order confirmations and voucher emails have been reviewed. New emails needing confirmation will appear here."
          action={
            <Button variant="outline" size="sm" asChild>
              <Link href="/accounts">Manage Email Forwarding</Link>
            </Button>
          }
        />
      ) : (
        <ul className="space-y-4">
          {items.map((item) => {
            const selectedInstanceId = selectedByMessage[item.id] ?? '';
            const selectedCandidate =
              item.candidates.find((c) => c.instanceId === selectedInstanceId) ?? null;
            const itemError = errorsByMessage[item.id];
            const isItemPending = pendingAction?.messageId === item.id;
            const isAnyPending = pendingAction !== null;
            const canAccept = item.hasExtractedData && Boolean(selectedInstanceId);

            return (
              <li key={item.id}>
                <Card className="rounded-2xl border-border bg-card shadow-2xs">
                  <CardHeader className="pb-3">
                    <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
                      <div className="min-w-0 space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <Badge variant="secondary">
                            <Mail className="h-3 w-3" aria-hidden />
                            {item.portalAccountLabel}
                          </Badge>
                          <Badge variant="outline">
                            {extractedTypeLabel(item.extractedType)}
                          </Badge>
                          <Badge variant="warning">
                            {formatReviewReason(item.reviewReason)}
                          </Badge>
                        </div>
                        <CardTitle className="font-display text-xl font-normal leading-tight break-words pt-1">
                          {item.subjectRedacted || 'Forwarded voucher email'}
                        </CardTitle>
                        <CardDescription className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
                          <span>From: {item.senderDomain ?? 'Unknown sender'}</span>
                          <span className="inline-flex items-center gap-1">
                            <Clock className="h-3 w-3" aria-hidden />
                            {formatReceivedAt(item.receivedAt)}
                          </span>
                          {item.parserId && (
                            <span className="inline-flex items-center gap-1">
                              <Sparkles className="h-3 w-3" aria-hidden />
                              Parser: {item.parserId}
                            </span>
                          )}
                        </CardDescription>
                      </div>
                    </div>
                  </CardHeader>

                  <CardContent className="space-y-4">
                    {/* Safe extracted metadata summary — never voucher codes, PINs, or booking IDs */}
                    {item.extractedSummary && (
                      <div className="rounded-xl border border-border/70 bg-muted/25 p-4">
                        <p className="eyebrow mb-3">
                          Extracted Summary
                        </p>
                        <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-xs sm:grid-cols-5">
                          <div>
                            <dt className="text-[11px] text-muted-foreground">Merchant</dt>
                            <dd className="font-medium text-foreground truncate">
                              {item.extractedSummary.merchant ?? '—'}
                            </dd>
                          </div>
                          <div>
                            <dt className="text-[11px] text-muted-foreground">Card</dt>
                            <dd className="font-mono font-medium text-foreground">
                              {item.extractedSummary.cardLast4
                                ? `••${item.extractedSummary.cardLast4}`
                                : '—'}
                            </dd>
                          </div>
                          <div>
                            <dt className="text-[11px] text-muted-foreground">Value</dt>
                            <dd className="font-medium text-foreground">
                              {item.extractedSummary.cashValue != null
                                ? `₹${item.extractedSummary.cashValue}`
                                : '—'}
                            </dd>
                          </div>
                          <div>
                            <dt className="text-[11px] text-muted-foreground">Order date</dt>
                            <dd className="font-medium text-foreground">
                              {item.extractedSummary.orderDate ?? '—'}
                            </dd>
                          </div>
                          <div>
                            <dt className="text-[11px] text-muted-foreground">Expiry date</dt>
                            <dd className="font-medium text-foreground">
                              {item.extractedSummary.expiryDate ?? '—'}
                            </dd>
                          </div>
                        </dl>
                      </div>
                    )}

                    {/* Candidate selection via native <select> */}
                    {item.hasExtractedData && item.candidates.length > 0 ? (
                      <div className="space-y-2.5">
                        <div className="space-y-1.5">
                          <label
                            htmlFor={`candidate-select-${item.id}`}
                            className="block text-xs font-medium text-foreground"
                          >
                            Target Card Benefit ({item.candidates.length}{' '}
                            {item.candidates.length === 1 ? 'candidate' : 'candidates'})
                          </label>
                          <select
                            id={`candidate-select-${item.id}`}
                            value={selectedInstanceId}
                            disabled={isAnyPending}
                            onChange={(e) => {
                              const value = e.target.value;
                              setSelectedByMessage((prev) => ({
                                ...prev,
                                [item.id]: value,
                              }));
                            }}
                            className="h-10 w-full rounded-lg border border-input bg-card px-3 text-sm font-medium text-foreground shadow-xs focus:outline-none focus:ring-2 focus:ring-primary/20 disabled:opacity-50"
                          >
                            {item.candidates.map((c) => (
                              <option key={c.instanceId} value={c.instanceId}>
                                {c.cardLabel} — {c.benefitLabel} ({c.periodLabel}) [{c.orderStatus}]
                              </option>
                            ))}
                          </select>
                        </div>

                        {selectedCandidate && (
                          <div className="flex flex-wrap items-center gap-2 rounded-lg border border-border/50 bg-muted/15 px-3 py-2 text-xs">
                            <span className="inline-flex items-center gap-1 font-medium text-foreground">
                              <CreditCard className="h-3.5 w-3.5 text-muted-foreground" aria-hidden />
                              {selectedCandidate.cardLabel}
                            </span>
                            <span className="text-muted-foreground">•</span>
                            <span className="inline-flex items-center gap-1 text-foreground">
                              <Tag className="h-3.5 w-3.5 text-muted-foreground" aria-hidden />
                              {selectedCandidate.benefitLabel} ({selectedCandidate.periodLabel})
                            </span>
                            <Badge
                              variant="outline"
                              className={cn(
                                'text-[10px] py-0 px-1.5 capitalize',
                                confidenceBadgeClass(selectedCandidate.confidence),
                              )}
                            >
                              {selectedCandidate.confidence} confidence
                            </Badge>
                            <span className="text-[11px] text-muted-foreground">
                              {formatMatchReason(selectedCandidate.matchReason)} • Current:{' '}
                              {selectedCandidate.orderStatus}
                            </span>
                          </div>
                        )}
                      </div>
                    ) : (
                      <div className="rounded-lg border border-dashed border-border/80 bg-muted/15 p-3 text-xs text-muted-foreground">
                        {!item.hasExtractedData
                          ? 'No structured voucher or order data could be retained for this message. Reject to dismiss it from the queue and update the benefit manually if needed.'
                          : 'No eligible card benefits matched this email automatically. Check that the card is mapped to this RuPay account, or reject to dismiss this email.'}
                      </div>
                    )}

                    {itemError && (
                      <div
                        role="alert"
                        className="rounded-lg border border-destructive/30 bg-destructive/10 p-2.5 text-xs text-destructive flex items-start gap-2"
                      >
                        <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" aria-hidden />
                        <span>{itemError}</span>
                      </div>
                    )}

                    <div className="flex flex-wrap items-center justify-end gap-2 pt-1 border-t border-border/40">
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        disabled={isAnyPending}
                        onClick={() => void handleReject(item)}
                        className="gap-1.5 text-xs text-destructive hover:bg-destructive/10 hover:text-destructive"
                      >
                        {isItemPending && pendingAction?.kind === 'reject' ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />
                        ) : (
                          <X className="h-3.5 w-3.5" aria-hidden />
                        )}
                        Reject
                      </Button>

                      <Button
                        type="button"
                        size="sm"
                        disabled={isAnyPending || !canAccept}
                        onClick={() => void handleAccept(item)}
                        className="gap-1.5 text-xs"
                      >
                        {isItemPending && pendingAction?.kind === 'accept' ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />
                        ) : (
                          <Check className="h-3.5 w-3.5" aria-hidden />
                        )}
                        Apply Match
                      </Button>
                    </div>
                  </CardContent>
                </Card>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
