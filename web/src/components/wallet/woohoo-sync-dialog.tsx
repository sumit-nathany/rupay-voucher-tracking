'use client';

import * as React from 'react';
import { AlertTriangle, CheckCircle2, Loader2, RefreshCw } from 'lucide-react';
import { syncWoohooExpiriesAction } from '@/actions/wallet';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import type { SyncMissingExpiriesResult, UpdatedExpiryEntry } from '@/domain/voucher-expiry-sync';

export function WoohooSyncDialog({
  open,
  onOpenChange,
  missingExpiryCount,
  onUpdated,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  missingExpiryCount: number;
  onUpdated: (entries: UpdatedExpiryEntry[]) => void;
}) {
  const [mode, setMode] = React.useState<'curl' | 'fields'>('curl');
  const [rawCurl, setRawCurl] = React.useState('');
  const [authorization, setAuthorization] = React.useState('');
  const [xAuthToken, setXAuthToken] = React.useState('');
  const [xUserEmail, setXUserEmail] = React.useState('');
  const [addMissing, setAddMissing] = React.useState(false);
  const [syncing, setSyncing] = React.useState(false);
  const [result, setResult] = React.useState<SyncMissingExpiriesResult | null>(null);
  const [submitError, setSubmitError] = React.useState<string | null>(null);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (syncing) return;
    setSubmitError(null);
    setResult(null);
    setSyncing(true);

    try {
      const res = await syncWoohooExpiriesAction(
        mode === 'curl'
          ? { rawCurl, addMissing }
          : { authorization, xAuthToken, xUserEmail, addMissing },
      );
      setResult(res);
      if (res.updatedItems.length > 0) {
        onUpdated(res.updatedItems);
      }
    } catch (err) {
      setSubmitError(err instanceof Error ? err.message : 'Sync failed. Please try again.');
    } finally {
      setSyncing(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-base">
            <RefreshCw className="h-4 w-4 text-primary" aria-hidden />
            Sync missing expiry dates
          </DialogTitle>
          <DialogDescription className="text-xs">
            Fill-only lookup via Woohoo wallet for{' '}
            <strong className="font-medium text-foreground">{missingExpiryCount}</strong> active{' '}
            {missingExpiryCount === 1 ? 'coupon' : 'coupons'} without an expiry date. Existing dates
            are never overwritten, and session tokens are not stored.
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4">
          <div className="grid grid-cols-2 gap-1 rounded-lg bg-muted p-1 text-xs font-medium">
            <button
              type="button"
              onClick={() => setMode('curl')}
              className={`rounded-md py-1.5 transition-colors ${
                mode === 'curl'
                  ? 'bg-background text-foreground shadow-2xs'
                  : 'text-muted-foreground hover:text-foreground'
              }`}
            >
              Paste cURL / headers
            </button>
            <button
              type="button"
              onClick={() => setMode('fields')}
              className={`rounded-md py-1.5 transition-colors ${
                mode === 'fields'
                  ? 'bg-background text-foreground shadow-2xs'
                  : 'text-muted-foreground hover:text-foreground'
              }`}
            >
              Enter 3 fields
            </button>
          </div>

          {mode === 'curl' ? (
            <div className="space-y-1.5">
              <Label htmlFor="woohoo-curl" className="text-xs">
                DevTools “Copy as cURL” from wallet.woohoo.in
              </Label>
              <textarea
                id="woohoo-curl"
                rows={4}
                value={rawCurl}
                onChange={(e) => setRawCurl(e.target.value)}
                placeholder={`curl 'https://wallet.woohoo.in/api/v1/graphql' -H 'authorization: Bearer ...' -H 'x-auth-token: ...' -H 'x-user-email: +91...'`}
                disabled={syncing}
                required
                className="w-full rounded-lg border border-input bg-background px-3 py-2 font-mono text-xs placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              />
            </div>
          ) : (
            <div className="space-y-2.5">
              <div className="space-y-1">
                <Label htmlFor="woohoo-auth" className="text-xs">
                  authorization
                </Label>
                <Input
                  id="woohoo-auth"
                  type="password"
                  value={authorization}
                  onChange={(e) => setAuthorization(e.target.value)}
                  placeholder="Bearer ..."
                  disabled={syncing}
                  required
                  className="font-mono text-xs"
                />
              </div>
              <div className="space-y-1">
                <Label htmlFor="woohoo-token" className="text-xs">
                  x-auth-token
                </Label>
                <Input
                  id="woohoo-token"
                  type="password"
                  value={xAuthToken}
                  onChange={(e) => setXAuthToken(e.target.value)}
                  placeholder="Token header"
                  disabled={syncing}
                  required
                  className="font-mono text-xs"
                />
              </div>
              <div className="space-y-1">
                <Label htmlFor="woohoo-email" className="text-xs">
                  x-user-email
                </Label>
                <Input
                  id="woohoo-email"
                  value={xUserEmail}
                  onChange={(e) => setXUserEmail(e.target.value)}
                  placeholder="+91XXXXXXXXXX"
                  disabled={syncing}
                  required
                  className="font-mono text-xs"
                />
              </div>
            </div>
          )}

          <label className="flex cursor-pointer items-start gap-2.5 rounded-lg border border-border/70 p-2.5 text-xs">
            <input
              type="checkbox"
              checked={addMissing}
              onChange={(e) => setAddMissing(e.target.checked)}
              disabled={syncing}
              className="mt-0.5 h-4 w-4"
            />
            <span className="space-y-0.5">
              <span className="block font-medium text-foreground">
                Also register missing PIN cards in Woohoo wallet
              </span>
              <span className="block text-muted-foreground">
                Off by default (read-only match). Adding binds a card to your Woohoo account.
              </span>
            </span>
          </label>

          {submitError && (
            <div
              role="alert"
              className="flex items-start gap-2 rounded-lg border border-destructive/35 bg-destructive/10 px-3 py-2 text-xs text-destructive"
            >
              <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              <span>{submitError}</span>
            </div>
          )}

          {result && (
            <div
              role="status"
              className={`space-y-1.5 rounded-lg border px-3 py-2.5 text-xs ${
                result.error || result.authRequired
                  ? 'border-destructive/35 bg-destructive/10 text-destructive'
                  : 'border-emerald-500/35 bg-emerald-500/10 text-emerald-800 dark:text-emerald-300'
              }`}
            >
              {result.error ? (
                <div className="flex items-start gap-2">
                  <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                  <span>{result.error}</span>
                </div>
              ) : (
                <div className="flex items-start gap-2 font-medium">
                  <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                  <span>
                    Updated {result.updated} of {result.checked} missing-expiry{' '}
                    {result.checked === 1 ? 'coupon' : 'coupons'}.
                  </span>
                </div>
              )}
              <p className="text-[11px] opacity-90">
                Skipped (no PIN): {result.skippedNoPin} · Not in wallet: {result.notInWallet}
                {result.added > 0 ? ` · Added: ${result.added}` : ''}
                {result.addFailed > 0 ? ` · Add failed: ${result.addFailed}` : ''}
                {result.noExpiryReturned > 0 ? ` · No expiry returned: ${result.noExpiryReturned}` : ''}
                {result.decryptFailed > 0 ? ` · Decrypt failed: ${result.decryptFailed}` : ''}
              </p>
            </div>
          )}

          <div className="flex items-center justify-end gap-2 pt-1">
            <Button type="button" variant="ghost" size="sm" onClick={() => onOpenChange(false)}>
              Close
            </Button>
            <Button type="submit" size="sm" disabled={syncing} className="gap-1.5">
              {syncing ? (
                <>
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  Syncing…
                </>
              ) : (
                <>
                  <RefreshCw className="h-3.5 w-3.5" aria-hidden />
                  Sync missing expiries
                </>
              )}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
