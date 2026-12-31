'use client';

import * as React from 'react';
import { Check, Copy, Eye, EyeOff, Loader2, Pencil, Tag } from 'lucide-react';
import { revealCodeAction, setCodeAction } from '@/actions/instances';
import type { InstanceView, RevealedCode } from '@/domain/instances';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { AUTO_HIDE_MS, CODE_MASK, COPIED_MS, errorMessage, validateCode } from './helpers';

type CopyKey = 'code' | 'number' | 'pin';

export interface CodeSectionProps {
  inst: InstanceView;
  open: boolean;
  editable: boolean;
  applied: (v: InstanceView) => void;
}

export function CodeSection({ inst, open, editable, applied }: CodeSectionProps) {
  const [revealed, setRevealed] = React.useState<RevealedCode | null>(null);
  const [revealing, setRevealing] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [copied, setCopied] = React.useState<CopyKey | null>(null);
  const [copyError, setCopyError] = React.useState(false);
  const [editingCode, setEditingCode] = React.useState(false);
  const generation = React.useRef(0);
  const hideTimer = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  const copyTimer = React.useRef<ReturnType<typeof setTimeout> | null>(null);

  const hide = React.useCallback(() => {
    generation.current += 1;
    if (hideTimer.current) clearTimeout(hideTimer.current);
    hideTimer.current = null;
    setRevealed(null);
    setRevealing(false);
  }, []);

  React.useEffect(() => {
    if (!open) hide();
  }, [open, hide]);

  React.useEffect(
    () => () => {
      generation.current += 1;
      if (hideTimer.current) clearTimeout(hideTimer.current);
      if (copyTimer.current) clearTimeout(copyTimer.current);
    },
    [],
  );

  async function reveal() {
    const gen = ++generation.current;
    setRevealing(true);
    setError(null);
    try {
      const r = await revealCodeAction(inst.id);
      if (gen !== generation.current) return;
      if (!r) {
        setError('No code is stored for this benefit.');
        return;
      }
      setRevealed(r);
      if (hideTimer.current) clearTimeout(hideTimer.current);
      hideTimer.current = setTimeout(hide, AUTO_HIDE_MS);
    } catch {
      if (gen === generation.current) setError('Could not reveal the code. Please try again.');
    } finally {
      if (gen === generation.current) setRevealing(false);
    }
  }

  async function copy(text: string, key: CopyKey) {
    setCopyError(false);
    try {
      await navigator.clipboard.writeText(text);
      setCopied(key);
      if (copyTimer.current) clearTimeout(copyTimer.current);
      copyTimer.current = setTimeout(() => setCopied(null), COPIED_MS);
    } catch {
      setCopied(null);
      setCopyError(true);
    }
  }

  const CopyBtn = ({ text, k, label }: { text: string; k: CopyKey; label: string }) => (
    <Button
      variant="outline"
      size="sm"
      className="h-8 shrink-0 gap-1.5 px-2.5 text-xs font-medium"
      onClick={() => void copy(text, k)}
      aria-label={`Copy ${label}`}
    >
      {copied === k ? <Check className="h-3.5 w-3.5 text-success" /> : <Copy className="h-3.5 w-3.5" />}
      {copied === k ? 'Copied' : 'Copy'}
    </Button>
  );

  return (
    <div className="rounded-2xl border border-border/80 bg-card p-4 space-y-3 shadow-xs">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2">
          <div className="grid h-7 w-7 place-items-center rounded-lg bg-primary/10 text-primary">
            <Tag className="h-3.5 w-3.5" />
          </div>
          <div>
            <h4 className="text-xs font-semibold uppercase tracking-wider text-foreground">Voucher Code</h4>
          </div>
        </div>
        {inst.hasCode && editable && !editingCode && (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="h-7 gap-1 px-2 text-xs text-muted-foreground hover:text-foreground"
            onClick={() => setEditingCode(true)}
          >
            <Pencil className="h-3 w-3" /> Replace
          </Button>
        )}
      </div>

      {inst.hasCode ? (
        revealed ? (
          <div className="rounded-xl border border-dashed border-foreground/20 bg-[#FAF7F0] dark:bg-muted/20 p-3.5 space-y-3">
            <div className="flex items-center justify-between text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
              <span>Decrypted Voucher</span>
              <span>AES-256-GCM</span>
            </div>
            {revealed.number != null && revealed.pin != null ? (
              <div className="grid gap-2">
                <CodeRow
                  label="Card Number"
                  value={revealed.number}
                  action={<CopyBtn text={revealed.number} k="number" label="number" />}
                />
                <CodeRow
                  label="PIN"
                  value={revealed.pin}
                  action={<CopyBtn text={revealed.pin} k="pin" label="PIN" />}
                />
              </div>
            ) : (
              <CodeRow
                label="Code"
                value={revealed.code}
                action={<CopyBtn text={revealed.code} k="code" label="code" />}
              />
            )}
            <div className="flex items-center justify-between border-t border-dashed border-border pt-2.5">
              <span className="text-[11px] text-muted-foreground">Auto-hides in 30 seconds</span>
              <Button variant="ghost" size="sm" className="h-7 gap-1 px-2 text-xs text-muted-foreground hover:text-foreground" onClick={hide}>
                <EyeOff className="h-3 w-3" /> Hide
              </Button>
            </div>
          </div>
        ) : (
          <div className="rounded-xl border border-dashed border-foreground/20 bg-[#FAF7F0] dark:bg-muted/20 p-3.5 space-y-3">
            <div className="flex items-center justify-between text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
              <span>Encrypted Stub</span>
              <span>AES-256-GCM</span>
            </div>
            <div className="font-mono text-base font-semibold tracking-widest tabular-nums text-muted-foreground/85">
              {CODE_MASK}
            </div>
            <div className="flex items-center justify-between gap-2 border-t border-dashed border-border pt-2.5">
              <span className="text-[11px] text-muted-foreground">Tap reveal to decrypt</span>
              <Button
                variant="outline"
                size="sm"
                className="h-8 gap-1.5 px-3 text-xs font-medium"
                disabled={revealing}
                onClick={() => void reveal()}
              >
                {revealing ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Eye className="h-3.5 w-3.5" />}
                Reveal
              </Button>
            </div>
          </div>
        )
      ) : (
        !editingCode && (
          <div className="flex items-center justify-between rounded-xl border border-dashed border-border/80 bg-muted/20 px-3.5 py-3">
            <span className="text-xs text-muted-foreground">No voucher code stored</span>
            {editable && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="h-8 gap-1.5 px-3 text-xs font-medium"
                onClick={() => setEditingCode(true)}
              >
                Add code
              </Button>
            )}
          </div>
        )
      )}

      {error && <p role="alert" className="text-xs text-destructive">{error}</p>}
      {copyError && <p className="text-xs text-destructive">Copy failed. Select and copy manually.</p>}

      {/* Expandable Set / Replace code form */}
      {editingCode && editable && (
        <div className="pt-2.5 border-t border-border/50">
          <SetCodeForm
            inst={inst}
            onCancel={() => setEditingCode(false)}
            onSaved={(v) => {
              setEditingCode(false);
              hide();
              applied(v);
            }}
          />
        </div>
      )}
    </div>
  );
}

function CodeRow({ label, value, action }: { label: string; value: string; action: React.ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-2 rounded-xl border border-border/80 bg-muted/30 px-3 py-2">
      <div className="min-w-0 flex-1">
        <div className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">{label}</div>
        <div className="break-all font-mono text-sm font-medium text-foreground select-all">{value}</div>
      </div>
      {action}
    </div>
  );
}

function SetCodeForm({
  inst,
  onSaved,
  onCancel,
}: {
  inst: InstanceView;
  onSaved: (v: InstanceView) => void;
  onCancel: () => void;
}) {
  const [value, setValue] = React.useState('');
  const [show, setShow] = React.useState(true);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const id = React.useId();

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const v = validateCode(value);
    if (!v.ok) {
      setError(v.error);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const view = await setCodeAction({ instanceId: inst.id, code: v.value });
      setValue('');
      setShow(true);
      onSaved(view);
    } catch (err) {
      setError(errorMessage(err, 'Could not save the code.'));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form
      onSubmit={(e) => void submit(e)}
      className="space-y-2.5"
      noValidate
      autoComplete="off"
      data-bwignore="true"
      data-1p-ignore="true"
      data-lpignore="true"
      data-form-type="other"
    >
      <div>
        <Label htmlFor={id} className="text-xs font-semibold text-foreground">
          {inst.hasCode ? 'Replace voucher code' : 'Add voucher code'}
        </Label>
        <p id={`${id}-hint`} className="text-[11px] text-muted-foreground mt-0.5">
          For card number and PIN, separate them with a space.
        </p>
      </div>
      <div className="flex gap-2">
        <Input
          id={id}
          name="voucher-code"
          type={show ? 'text' : 'password'}
          value={value}
          onChange={(e) => setValue(e.target.value)}
          placeholder="Paste code or number PIN"
          autoComplete="off"
          autoCapitalize="off"
          autoCorrect="off"
          spellCheck={false}
          maxLength={500}
          className="h-9 text-xs"
          aria-describedby={`${id}-hint`}
          aria-invalid={error ? true : undefined}
          data-bwignore="true"
          data-1p-ignore="true"
          data-lpignore="true"
          data-form-type="other"
        />
        <Button
          type="button"
          variant="outline"
          size="icon"
          className="h-9 w-9 shrink-0"
          onClick={() => setShow((s) => !s)}
          aria-label={show ? 'Hide code input' : 'Show code input'}
        >
          {show ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
        </Button>
      </div>

      <div className="flex items-center justify-end gap-2 pt-1">
        <Button type="button" variant="ghost" size="sm" className="h-8 text-xs" onClick={onCancel} disabled={busy}>
          Cancel
        </Button>
        <Button type="submit" size="sm" className="h-8 text-xs font-medium" disabled={busy || value.trim() === ''}>
          {busy && <Loader2 className="h-3.5 w-3.5 animate-spin" />} Save code
        </Button>
      </div>

      {error && <p role="alert" className="text-xs text-destructive">{error}</p>}
    </form>
  );
}
