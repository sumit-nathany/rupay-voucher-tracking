'use client';
import * as React from 'react';
import * as SheetPrimitive from '@radix-ui/react-dialog';
import { X } from 'lucide-react';
import { cn } from '@/lib/utils';

export const Sheet = SheetPrimitive.Root;
export const SheetTrigger = SheetPrimitive.Trigger;
export const SheetClose = SheetPrimitive.Close;

export const SheetOverlay = React.forwardRef<
  React.ElementRef<typeof SheetPrimitive.Overlay>,
  React.ComponentPropsWithoutRef<typeof SheetPrimitive.Overlay>
>(({ className, ...props }, ref) => (
  <SheetPrimitive.Overlay
    ref={ref}
    className={cn('fixed inset-0 z-50 bg-[#1C1917]/35 backdrop-blur-[2px] animate-[fade-in_200ms_ease-out]', className)}
    {...props}
  />
));
SheetOverlay.displayName = 'SheetOverlay';

type SheetContentProps = React.ComponentPropsWithoutRef<typeof SheetPrimitive.Content> & {
  /** `left` — full-height nav drawer; default — bottom sheet / right panel. */
  side?: 'default' | 'left';
};

/** Helper to detect browser extension elements (Bitwarden, 1Password, LastPass, etc.) */
export function isExtensionElement(target: EventTarget | null, event?: Event): boolean {
  if (event && typeof (event as { composedPath?: () => EventTarget[] }).composedPath === 'function') {
    const path = (event as { composedPath: () => EventTarget[] }).composedPath();
    for (const node of path) {
      if (node instanceof Element) {
        const id = node.id || '';
        const tag = node.tagName?.toLowerCase() || '';
        if (
          id.startsWith('bit-') ||
          tag.startsWith('com-1password') ||
          node.hasAttribute('data-lastpass-root') ||
          node.closest?.(
            '#bit-notification-bar-root, [id^="bit-"], [data-lastpass-root], #one-password-banner, com-1password-button, com-1password-menu, iframe[src*="-extension://"]',
          )
        ) {
          return true;
        }
      }
    }
  }
  if (!target || !(target instanceof Element)) return false;
  const id = target.id || '';
  const tag = target.tagName?.toLowerCase() || '';
  if (id.startsWith('bit-') || tag.startsWith('com-1password') || target.hasAttribute('data-lastpass-root')) {
    return true;
  }
  return Boolean(
    target.closest?.(
      '#bit-notification-bar-root, [id^="bit-"], [data-lastpass-root], #one-password-banner, com-1password-button, com-1password-menu, iframe[src*="-extension://"]',
    ),
  );
}

/** Right-side panel on >=640px, bottom sheet below. */
export const SheetContent = React.forwardRef<
  React.ElementRef<typeof SheetPrimitive.Content>,
  SheetContentProps
>(({ className, side = 'default', children, onPointerDownOutside, onInteractOutside, onFocusOutside, ...props }, ref) => (
  <SheetPrimitive.Portal>
    <SheetOverlay />
    <SheetPrimitive.Content
      ref={ref}
      onFocusOutside={(e) => {
        onFocusOutside?.(e);
        if (e.defaultPrevented) return;
        const orig = (e as unknown as { detail?: { originalEvent?: Event } }).detail?.originalEvent;
        const target = (orig?.target ?? e.target) as HTMLElement | null;
        if (isExtensionElement(target, orig)) {
          return;
        }
        e.preventDefault();
      }}
      onPointerDownOutside={(e) => {
        onPointerDownOutside?.(e);
        if (e.defaultPrevented) return;
        const orig = (e as unknown as { detail?: { originalEvent?: Event } }).detail?.originalEvent;
        const target = (orig?.target ?? e.target) as HTMLElement | null;
        if (isExtensionElement(target, orig) || (target && !document.body.contains(target))) {
          e.preventDefault();
        }
      }}
      onInteractOutside={(e) => {
        onInteractOutside?.(e);
        if (e.defaultPrevented) return;
        const orig = (e as unknown as { detail?: { originalEvent?: Event } }).detail?.originalEvent;
        const target = (orig?.target ?? e.target) as HTMLElement | null;
        if (isExtensionElement(target, orig) || (target && !document.body.contains(target))) {
          e.preventDefault();
        }
      }}
      className={cn(
        'fixed z-50 flex flex-col gap-4 overflow-y-auto bg-card p-6 shadow-[var(--shadow-stage)] focus:outline-none',
        side === 'left' &&
          'inset-y-0 left-0 h-full w-64 max-w-[min(16rem,85vw)] rounded-none border-r border-sidebar-border bg-sidebar p-0 animate-[sheet-in-left_280ms_cubic-bezier(0.22,1,0.36,1)]',
        side === 'default' && [
          'inset-x-0 bottom-0 max-h-[90dvh] rounded-t-2xl border-t animate-[sheet-in-bottom_280ms_cubic-bezier(0.22,1,0.36,1)]',
          'sm:inset-x-auto sm:inset-y-0 sm:right-0 sm:max-h-none sm:h-full sm:w-full sm:max-w-lg sm:rounded-none sm:border-t-0 sm:border-l sm:animate-[sheet-in-right_280ms_cubic-bezier(0.22,1,0.36,1)]',
        ],
        className,
      )}
      {...props}
    >
      {children}
      <SheetPrimitive.Close className="absolute right-4 top-4 rounded-sm opacity-70 hover:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
        <X className="h-4 w-4" />
        <span className="sr-only">Close</span>
      </SheetPrimitive.Close>
    </SheetPrimitive.Content>
  </SheetPrimitive.Portal>
));
SheetContent.displayName = 'SheetContent';

export function SheetHeader({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) {
  return <div className={cn('flex flex-col gap-1.5 pr-6', className)} {...props} />;
}
export function SheetFooter({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) {
  return <div className={cn('mt-auto flex flex-col-reverse gap-2 sm:flex-row sm:justify-end', className)} {...props} />;
}
export const SheetTitle = React.forwardRef<
  React.ElementRef<typeof SheetPrimitive.Title>,
  React.ComponentPropsWithoutRef<typeof SheetPrimitive.Title>
>(({ className, ...props }, ref) => (
  <SheetPrimitive.Title ref={ref} className={cn('font-display font-normal text-2xl leading-tight text-foreground', className)} {...props} />
));
SheetTitle.displayName = 'SheetTitle';
export const SheetDescription = React.forwardRef<
  React.ElementRef<typeof SheetPrimitive.Description>,
  React.ComponentPropsWithoutRef<typeof SheetPrimitive.Description>
>(({ className, ...props }, ref) => (
  <SheetPrimitive.Description ref={ref} className={cn('text-sm text-muted-foreground', className)} {...props} />
));
SheetDescription.displayName = 'SheetDescription';
