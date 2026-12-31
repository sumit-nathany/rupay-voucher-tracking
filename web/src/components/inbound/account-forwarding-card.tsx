'use client';

import * as React from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Copy,
  ExternalLink,
  Loader2,
  Mail,
  RefreshCw,
  ShieldOff,
} from 'lucide-react';
import {
  enableInboundMailboxAction,
  enableWorkspaceInboundMailboxAction,
  revokeInboundMailboxAction,
  revokeWorkspaceInboundMailboxAction,
  rotateInboundMailboxAction,
  rotateWorkspaceInboundMailboxAction,
} from '@/actions/inbound-email';
import { messageFor } from '@/components/holders/form-kit';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import type { InboundMailboxView } from '@/domain/inbound-email';
import { sanitizeErrorMessage } from '@/lib/safe-error';
import { cn } from '@/lib/utils';

export interface AccountForwardingCardProps {
  portalAccountId?: string | null;
  accountLabel: string;
  initialMailbox: InboundMailboxView | null;
  showInboxLink?: boolean;
}

type ConfirmAction = 'rotate' | 'revoke' | null;

export function AccountForwardingCard({
  portalAccountId,
  accountLabel,
  initialMailbox,
  showInboxLink = true,
}: AccountForwardingCardProps) {
  const router = useRouter();
  const [mailbox, setMailbox] = React.useState<InboundMailboxView | null>(initialMailbox);
  const [pending, setPending] = React.useState(false);
  const [confirmAction, setConfirmAction] = React.useState<ConfirmAction>(null);
  const [copied, setCopied] = React.useState(false);
  const [feedback, setFeedback] = React.useState<string | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const copyTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);

  React.useEffect(() => {
    setMailbox(initialMailbox);
  }, [initialMailbox]);

  React.useEffect(() => {
    setConfirmAction(null);
    setCopied(false);
    setFeedback(null);
    setError(null);
  }, [portalAccountId]);

  React.useEffect(() => {
    return () => {
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
    };
  }, []);

  async function handleCopyAddress() {
    if (!mailbox) return;
    setError(null);
    try {
      await navigator.clipboard.writeText(mailbox.aliasAddress);
      setCopied(true);
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
      copyTimerRef.current = setTimeout(() => setCopied(false), 2000);
    } catch (err) {
      console.error('[AccountForwardingCard] copy failed:', err);
      setError('Could not copy address to clipboard. Select and copy it manually.');
    }
  }

  async function handleEnable() {
    setPending(true);
    setError(null);
    setFeedback(null);
    try {
      const created = portalAccountId
        ? await enableInboundMailboxAction(portalAccountId)
        : await enableWorkspaceInboundMailboxAction();
      setMailbox(created);
      setFeedback('Email forwarding enabled. Copy the address below into your email filter.');
      router.refresh();
    } catch (err) {
      console.error('[AccountForwardingCard] enable failed:', err);
      setError(
        sanitizeErrorMessage(
          messageFor(err, 'Could not enable email forwarding.'),
          'Could not enable email forwarding.',
        ),
      );
    } finally {
      setPending(false);
    }
  }

  async function handleRotate() {
    setPending(true);
    setError(null);
    setFeedback(null);
    try {
      const rotated = portalAccountId
        ? await rotateInboundMailboxAction(portalAccountId)
        : await rotateWorkspaceInboundMailboxAction();
      setMailbox(rotated);
      setConfirmAction(null);
      setCopied(false);
      setFeedback('Forwarding address rotated. Update your email filter to use the new address.');
      router.refresh();
    } catch (err) {
      console.error('[AccountForwardingCard] rotate failed:', err);
      setError(
        sanitizeErrorMessage(
          messageFor(err, 'Could not rotate forwarding address.'),
          'Could not rotate forwarding address.',
        ),
      );
    } finally {
      setPending(false);
    }
  }

  async function handleRevoke() {
    setPending(true);
    setError(null);
    setFeedback(null);
    try {
      if (portalAccountId) {
        await revokeInboundMailboxAction(portalAccountId);
      } else {
        await revokeWorkspaceInboundMailboxAction();
      }
      setMailbox(null);
      setConfirmAction(null);
      setCopied(false);
      setFeedback('Forwarding address revoked. Emails sent to the previous address will be ignored.');
      router.refresh();
    } catch (err) {
      console.error('[AccountForwardingCard] revoke failed:', err);
      setError(
        sanitizeErrorMessage(
          messageFor(err, 'Could not revoke forwarding address.'),
          'Could not revoke forwarding address.',
        ),
      );
    } finally {
      setPending(false);
    }
  }

  const isActive = mailbox !== null && mailbox.status === 'active';

  return (
    <div className="rounded-xl border border-border/70 bg-card/60 p-4 space-y-3">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <h4 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground flex items-center gap-1.5">
            <Mail className="h-3.5 w-3.5" aria-hidden />
            Email Forwarding
          </h4>
          <Badge
            variant="outline"
            className={cn(
              'text-[10px] py-0 px-1.5 font-semibold',
              isActive
                ? 'border-primary/30 bg-primary/10 text-primary dark:text-primary'
                : 'border-muted-foreground/40 bg-muted/30 text-muted-foreground',
            )}
          >
            {isActive ? 'Active' : 'Not enabled'}
          </Badge>
        </div>

        {showInboxLink && (
          <Link
            href="/inbox"
            className="text-[11px] font-semibold text-primary hover:underline inline-flex items-center gap-1 shrink-0"
          >
            Review inbox
            <ExternalLink className="h-3 w-3" aria-hidden />
          </Link>
        )}
      </div>

      <p className="text-[11px] text-muted-foreground leading-relaxed">
        Forward RuPay order confirmation and voucher delivery emails for{' '}
        <span className="font-medium text-foreground">{accountLabel}</span> to automatically match
        and update mapped card benefits.
      </p>

      {feedback && (
        <div
          role="status"
          className="rounded-lg border border-primary/30 bg-primary/10 p-2.5 text-xs text-primary dark:text-primary flex items-start gap-2"
        >
          <CheckCircle2 className="h-4 w-4 shrink-0 text-primary dark:text-primary mt-0.5" aria-hidden />
          <span>{feedback}</span>
        </div>
      )}

      {error && (
        <div
          role="alert"
          className="rounded-lg border border-destructive/30 bg-destructive/10 p-2.5 text-xs text-destructive flex items-start gap-2"
        >
          <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" aria-hidden />
          <span>{error}</span>
        </div>
      )}

      {isActive && mailbox ? (
        <div className="space-y-3">
          <div className="space-y-1.5">
            <p className="text-[11px] font-medium text-foreground">Private forwarding address</p>
            <div className="flex items-center gap-2 rounded-lg border border-border/70 bg-muted/30 px-2.5 py-2">
              <code className="flex-1 min-w-0 font-mono text-[11px] text-foreground break-all select-all">
                {mailbox.aliasAddress}
              </code>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => void handleCopyAddress()}
                className="h-7 shrink-0 gap-1 text-xs"
                aria-label="Copy forwarding email address"
              >
                {copied ? (
                  <>
                    <Check className="h-3 w-3 text-primary dark:text-primary" aria-hidden />
                    Copied
                  </>
                ) : (
                  <>
                    <Copy className="h-3 w-3" aria-hidden />
                    Copy
                  </>
                )}
              </Button>
            </div>
          </div>

          <div className="rounded-lg border border-border/50 bg-muted/20 p-2.5 text-[11px] text-muted-foreground space-y-1">
            <p className="font-medium text-foreground">How to set up forwarding</p>
            <p className="leading-relaxed">
              Create a Gmail/Outlook filter for RuPay / GyFTR order and voucher emails and forward
              matching messages to this address, or forward an individual email here. Uncertain
              matches appear in the{' '}
              <Link href="/inbox" className="font-medium text-primary hover:underline">
                Email Review Queue
              </Link>
              .
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={pending || confirmAction !== null}
              onClick={() => {
                setError(null);
                setFeedback(null);
                setConfirmAction('rotate');
              }}
              className="h-7 text-xs gap-1.5"
            >
              <RefreshCw className="h-3 w-3" aria-hidden />
              Rotate Address
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={pending || confirmAction !== null}
              onClick={() => {
                setError(null);
                setFeedback(null);
                setConfirmAction('revoke');
              }}
              className="h-7 text-xs gap-1.5 text-destructive hover:bg-destructive/10 hover:text-destructive"
            >
              <ShieldOff className="h-3 w-3" aria-hidden />
              Revoke
            </Button>
          </div>

          {confirmAction !== null && (
            <div className="rounded-lg border border-warning/40 bg-warning/10 p-3 space-y-2.5 text-xs">
              <p className="text-foreground leading-relaxed">
                {confirmAction === 'rotate'
                  ? 'Rotating generates a new forwarding address and immediately stops accepting emails at the current address.'
                  : 'Revoking disables email forwarding for this account. Emails sent to the current address will be ignored.'}
              </p>
              <div className="flex items-center gap-2">
                <Button
                  type="button"
                  size="sm"
                  variant={confirmAction === 'revoke' ? 'destructive' : 'default'}
                  disabled={pending}
                  onClick={() => {
                    if (confirmAction === 'rotate') void handleRotate();
                    else void handleRevoke();
                  }}
                  className="h-7 text-xs gap-1.5"
                >
                  {pending && <Loader2 className="h-3 w-3 animate-spin" aria-hidden />}
                  {confirmAction === 'rotate' ? 'Confirm Rotate' : 'Confirm Revoke'}
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={pending}
                  onClick={() => setConfirmAction(null)}
                  className="h-7 text-xs"
                >
                  Cancel
                </Button>
              </div>
            </div>
          )}
        </div>
      ) : (
        <div className="pt-0.5">
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={pending}
            onClick={() => void handleEnable()}
            className="h-8 text-xs font-semibold gap-1.5"
          >
            {pending ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />
            ) : (
              <Mail className="h-3.5 w-3.5" aria-hidden />
            )}
            Enable Email Forwarding
          </Button>
        </div>
      )}
    </div>
  );
}
