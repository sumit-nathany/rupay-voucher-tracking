'use client';

import { AlertTriangle } from 'lucide-react';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet';

export interface AccountEditFormProps {
  label: string;
  onLabelChange: (value: string) => void;
  phoneNumber: string;
  onPhoneNumberChange: (value: string) => void;
  loginId: string;
  onLoginIdChange: (value: string) => void;
  password: string;
  onPasswordChange: (value: string) => void;
  pin: string;
  onPinChange: (value: string) => void;
  error: string | null;
}

export function AccountEditForm({
  label,
  onLabelChange,
  phoneNumber,
  onPhoneNumberChange,
  loginId,
  onLoginIdChange,
  password,
  onPasswordChange,
  pin,
  onPinChange,
  error,
}: AccountEditFormProps) {
  return (
    <div className="space-y-5">
      <SheetHeader>
        <SheetTitle>Edit RuPay Account</SheetTitle>
        <SheetDescription>
          Update account label, OTP mobile number, and portal credentials.
        </SheetDescription>
      </SheetHeader>

      {error && (
        <div className="rounded-xl border border-destructive/30 bg-destructive/10 p-3 text-xs text-destructive flex items-center gap-2">
          <AlertTriangle className="h-4 w-4 shrink-0 text-destructive" />
          <span>{error}</span>
        </div>
      )}

      <div className="space-y-4">
        <div className="space-y-1.5">
          <Label htmlFor="sheet-label" className="text-xs font-medium">
            Account Label / Email
          </Label>
          <Input
            id="sheet-label"
            name="label"
            value={label}
            onChange={(e) => onLabelChange(e.target.value)}
            required
            className="h-9 text-sm"
          />
        </div>

        <div className="space-y-1.5">
          <Label htmlFor="sheet-phoneNumber" className="text-xs font-medium">
            Registered Mobile Number (optional)
          </Label>
          <Input
            id="sheet-phoneNumber"
            name="phoneNumber"
            value={phoneNumber}
            onChange={(e) => onPhoneNumberChange(e.target.value)}
            placeholder="e.g. 9876543210"
            className="h-9 text-sm font-mono"
          />
          <p className="text-[11px] text-muted-foreground">
            Mobile number registered with this RuPay account, used on payment gateways during checkout.
          </p>
        </div>

        <div className="pt-2 border-t border-border/40 space-y-3">
          <p className="text-xs font-medium text-foreground">Update Portal Credentials (optional)</p>
          <p className="text-[11px] text-muted-foreground">
            Leave all credential fields blank to keep existing credentials. To update them, enter both the login ID and password.
          </p>

          <div className="space-y-1.5">
            <Label htmlFor="sheet-loginId" className="text-xs font-medium">
              New Login ID / Email
            </Label>
            <Input
              id="sheet-loginId"
              name="loginId"
              placeholder="Leave blank to keep existing"
              value={loginId}
              onChange={(e) => onLoginIdChange(e.target.value)}
              className="h-9 text-sm bg-card"
              autoComplete="off"
            />
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="sheet-password" className="text-xs font-medium">
              New Password
            </Label>
            <Input
              id="sheet-password"
              name="portal-password"
              type="password"
              placeholder="Leave blank to keep existing"
              value={password}
              onChange={(e) => onPasswordChange(e.target.value)}
              className="h-9 text-sm bg-card"
              autoComplete="off"
              data-bwignore="true"
              data-1p-ignore="true"
              data-lpignore="true"
            />
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="sheet-pin" className="text-xs font-medium">
              Security PIN (optional)
            </Label>
            <Input
              id="sheet-pin"
              name="pin"
              placeholder="Optional portal PIN"
              value={pin}
              onChange={(e) => onPinChange(e.target.value)}
              className="h-9 text-sm bg-card"
              autoComplete="off"
            />
          </div>
        </div>
      </div>
    </div>
  );
}
