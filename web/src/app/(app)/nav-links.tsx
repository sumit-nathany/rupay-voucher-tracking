'use client';
import { useState } from 'react';
import { Fragment } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import {
  LayoutDashboard,
  Gift,
  Ticket,
  Users,
  CreditCard,
  SlidersHorizontal,
  Library,
  Bot,
  KeyRound,
  Mail,
  Loader2,
  ChevronDown,
  MoreHorizontal,
  Cpu,
  type LucideIcon,
} from 'lucide-react';
import { cn } from '@/lib/utils';
import { useNavigationProgress } from '@/components/layout/navigation-progress';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';

export interface NavItem {
  href: string;
  label: string;
  emoji: string;
  icon: LucideIcon;
  hint?: string;
}

export const primaryLinks: NavItem[] = [
  { href: '/', label: 'Dashboard', emoji: '🏠', icon: LayoutDashboard, hint: 'Overview' },
  { href: '/benefits', label: 'Benefits', emoji: '🎁', icon: Gift, hint: 'Every voucher' },
  { href: '/coupons', label: 'Coupons', emoji: '🎟️', icon: Ticket, hint: 'Active & expired' },
  { href: '/cards', label: 'Cards', emoji: '💳', icon: CreditCard, hint: 'Plastic' },
  { href: '/accounts', label: 'Accounts', emoji: '🔑', icon: KeyRound, hint: 'Portal logins' },
  { href: '/automation', label: 'Automation', emoji: '🤖', icon: Bot, hint: 'Auto ordering' },
];

export const secondaryLinks: NavItem[] = [
  { href: '/holders', label: 'Holders', emoji: '👥', icon: Users, hint: 'Family members' },
  { href: '/overrides', label: 'Overrides', emoji: '🎛️', icon: SlidersHorizontal, hint: 'Catalog fixes' },
  { href: '/inbox', label: 'Email Inbox', emoji: '📬', icon: Mail, hint: 'Review queue' },
];

export const adminLink: NavItem = {
  href: '/admin/catalog',
  label: 'Catalog',
  emoji: '📚',
  icon: Library,
  hint: 'Shared card data',
};

export const adminWorkerLink: NavItem = {
  href: '/admin/worker',
  label: 'Cloud Worker',
  emoji: '☁️',
  icon: Cpu,
  hint: 'GCP worker & scheduler',
};

export const adminLinks: NavItem[] = [adminLink, adminWorkerLink];

function TopbarMoreMenu({
  items,
  pathname,
  navigatingHref,
  onNavigate,
}: {
  items: NavItem[];
  pathname: string;
  navigatingHref: string | null;
  onNavigate?: () => void;
}) {
  const [open, setOpen] = useState(false);
  const { startNavigation } = useNavigationProgress();

  const activeItem = items.find((item) =>
    item.href === '/' ? pathname === '/' : pathname.startsWith(item.href),
  );
  const isNavigating = items.some((item) => navigatingHref === item.href);

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          aria-expanded={open}
          className={cn(
            'group relative flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-sm font-medium transition-[color,background] duration-150 ease-out active:scale-[0.98]',
            isNavigating
              ? 'bg-primary/10 text-primary animate-pulse font-medium'
              : activeItem
              ? 'bg-primary/10 text-primary font-medium'
              : 'text-muted-foreground hover:bg-muted hover:text-foreground',
          )}
        >
          {isNavigating ? (
            <Loader2 className="h-4 w-4 shrink-0 animate-spin text-primary" />
          ) : activeItem ? (
            <span className="text-sm leading-none shrink-0" aria-hidden>{activeItem.emoji}</span>
          ) : (
            <MoreHorizontal className="h-4 w-4 shrink-0" />
          )}
          <span>{activeItem ? activeItem.label : 'More'}</span>
          <ChevronDown
            className={cn(
              'h-3.5 w-3.5 opacity-60 transition-transform duration-150',
              open && 'rotate-180',
            )}
          />
        </button>
      </PopoverTrigger>
      <PopoverContent
        align="start"
        sideOffset={6}
        className="w-56 p-1.5 rounded-xl border-border/80 shadow-md bg-popover"
      >
        <div className="flex flex-col gap-0.5">
          {items.map(({ href, label, emoji, hint }) => {
            const active = href === '/' ? pathname === '/' : pathname.startsWith(href);
            const isItemNavigating = navigatingHref === href;
            return (
              <Link
                key={href}
                href={href}
                aria-current={active ? 'page' : undefined}
                onClick={(e) => {
                  setOpen(false);
                  onNavigate?.();
                  if (href === pathname) return;
                  if (
                    e.defaultPrevented ||
                    e.button !== 0 ||
                    e.metaKey ||
                    e.ctrlKey ||
                    e.altKey ||
                    e.shiftKey
                  ) {
                    return;
                  }
                  e.preventDefault();
                  startNavigation(href);
                }}
                className={cn(
                  'flex items-center gap-2.5 rounded-lg px-2.5 py-2 text-xs transition-colors',
                  active
                    ? 'bg-primary/10 text-primary font-semibold'
                    : 'text-muted-foreground hover:bg-muted hover:text-foreground',
                )}
              >
                {isItemNavigating ? (
                  <Loader2 className="h-4 w-4 shrink-0 animate-spin text-primary" />
                ) : (
                  <span className="text-base leading-none shrink-0" aria-hidden>{emoji}</span>
                )}
                <div className="flex flex-col min-w-0">
                  <span className="font-medium text-foreground">{label}</span>
                  {hint && <span className="text-[10px] text-muted-foreground/80">{hint}</span>}
                </div>
              </Link>
            );
          })}
        </div>
      </PopoverContent>
    </Popover>
  );
}

export function NavLinks({
  variant,
  showAdmin,
  onNavigate,
}: {
  variant: 'sidebar' | 'tabbar' | 'topbar';
  showAdmin?: boolean;
  onNavigate?: () => void;
}) {
  const pathname = usePathname();
  const { navigatingHref, startNavigation } = useNavigationProgress();
  const isActive = (href: string) => (href === '/' ? pathname === '/' : pathname.startsWith(href));

  // Topbar mode: primary links + sleek "More" dropdown
  if (variant === 'topbar') {
    const moreItems = showAdmin ? [...secondaryLinks, ...adminLinks] : secondaryLinks;

    return (
      <div className="flex items-center gap-1">
        {primaryLinks.map(({ href, label, emoji }) => {
          const active = isActive(href);
          const isNavigating = navigatingHref === href;
          return (
            <Link
              key={href}
              href={href}
              aria-current={active ? 'page' : undefined}
              onClick={(e) => {
                onNavigate?.();
                if (href === pathname) return;
                if (
                  e.defaultPrevented ||
                  e.button !== 0 ||
                  e.metaKey ||
                  e.ctrlKey ||
                  e.altKey ||
                  e.shiftKey
                ) {
                  return;
                }
                e.preventDefault();
                startNavigation(href);
              }}
              className={cn(
                'group relative flex items-center gap-2 rounded-lg px-2.5 py-1.5 text-sm font-medium transition-[color,background] duration-150 ease-out active:scale-[0.98]',
                isNavigating
                  ? 'bg-primary/10 text-primary animate-pulse font-medium'
                  : active
                  ? 'bg-primary/10 text-primary font-medium'
                  : 'text-muted-foreground hover:bg-muted hover:text-foreground',
              )}
            >
              {isNavigating ? (
                <Loader2 className="h-4 w-4 shrink-0 animate-spin text-primary" />
              ) : (
                <span className="text-base leading-none shrink-0 transition-transform duration-150 group-hover:scale-110" aria-hidden>{emoji}</span>
              )}
              <span>{label}</span>
            </Link>
          );
        })}

        <TopbarMoreMenu
          items={moreItems}
          pathname={pathname}
          navigatingHref={navigatingHref}
          onNavigate={onNavigate}
        />
      </div>
    );
  }

  // Sidebar / Mobile Drawer: compact single-line editorial rail
  const sidebarItems = [
    ...primaryLinks,
    ...secondaryLinks,
    ...(showAdmin ? adminLinks : []),
  ];

  return (
    <>
      {sidebarItems.map(({ href, label, emoji }) => {
        const active = isActive(href);
        const isNavigating = navigatingHref === href;
        const section = href === '/' ? 'Your benefits' : href === '/holders' ? 'Manage' : href === '/admin/catalog' ? 'Administration' : null;
        return (
          <Fragment key={href}>
          {section && <p className="eyebrow mb-1 mt-4 px-2.5 first:mt-1">{section}</p>}
          <Link
            href={href}
            aria-current={active ? 'page' : undefined}
            onClick={(e) => {
              onNavigate?.();
              if (href === pathname) return;
              if (
                e.defaultPrevented ||
                e.button !== 0 ||
                e.metaKey ||
                e.ctrlKey ||
                e.altKey ||
                e.shiftKey
              ) {
                return;
              }
              e.preventDefault();
              startNavigation(href);
            }}
            className={cn(
              'group relative flex items-center gap-2.5 rounded-lg px-2.5 py-2 text-[13px] transition-[color,background] duration-150 ease-out active:scale-[0.98]',
              isNavigating
                ? 'bg-primary/15 text-primary font-semibold'
                : active
                ? 'bg-primary/10 text-primary font-semibold'
                : 'text-muted-foreground hover:bg-sidebar-accent hover:text-foreground',
            )}
          >
            {isNavigating ? (
              <Loader2 className="h-4 w-4 shrink-0 animate-spin text-primary" />
            ) : (
              <span className="text-base leading-none shrink-0" aria-hidden>{emoji}</span>
            )}
            <span className="truncate">{label}</span>
          </Link>
          </Fragment>
        );
      })}
    </>
  );
}
