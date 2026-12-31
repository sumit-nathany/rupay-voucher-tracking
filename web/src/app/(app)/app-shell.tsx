'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { LogOut, Menu, PanelLeftClose, PanelLeftOpen } from 'lucide-react';
import { signOut } from '@/app/auth/actions';
import { Button } from '@/components/ui/button';
import { Sheet, SheetContent, SheetTitle } from '@/components/ui/sheet';
import { cn } from '@/lib/utils';
import { NavigationProgressProvider } from '@/components/layout/navigation-progress';
import { AttentionBell } from '@/components/layout/attention-bell';
import type { AttentionBucketCounts } from '@/domain/instance-queries';
import { BrandMark } from './brand-mark';
import { NavLinks } from './nav-links';

const SIDEBAR_PINNED_KEY = 'rupay_nav_pinned';

export interface AppShellUser {
  email: string | null;
  role: string;
  isSystemAdmin?: boolean;
}

export function AppShell({
  showAdmin,
  user,
  attentionCounts = null,
  attentionBell,
  children,
}: {
  showAdmin: boolean;
  user?: AppShellUser;
  attentionCounts?: AttentionBucketCounts | null;
  attentionBell?: React.ReactNode;
  children: React.ReactNode;
}) {
  // true = keep nav bar always (pinned desktop sidebar); false = hide nav bar
  const [pinned, setPinned] = useState(true);
  const [mobileOpen, setMobileOpen] = useState(false);

  useEffect(() => {
    const stored = localStorage.getItem(SIDEBAR_PINNED_KEY);
    if (stored !== null) {
      setPinned(stored === 'true');
    }
  }, []);

  const togglePinned = () => {
    setPinned((prev) => {
      const next = !prev;
      localStorage.setItem(SIDEBAR_PINNED_KEY, String(next));
      return next;
    });
  };

  const closeMobile = () => setMobileOpen(false);

  return (
    <NavigationProgressProvider>
      <div className="min-h-dvh flex">
      {/* Desktop sidebar: visible only on lg+ when pinned */}
      <aside
        className={cn(
          'fixed inset-y-0 left-0 z-50 flex-col border-r border-sidebar-border bg-sidebar px-3.5 py-4 transition-all duration-200 ease-in-out',
          pinned ? 'hidden lg:flex lg:w-56' : 'hidden',
        )}
      >
        <div className="flex items-center justify-between px-1">
          <BrandMark />
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="h-7 w-7 text-muted-foreground hover:text-foreground"
            onClick={togglePinned}
            title="Hide navigation bar"
            aria-label="Hide navigation bar"
          >
            <PanelLeftClose className="h-3.5 w-3.5" />
          </Button>
        </div>

        <div className="my-3.5 h-px bg-sidebar-border" />

        <nav className="flex flex-1 flex-col gap-0.5 overflow-y-auto" aria-label="Main navigation">
          <NavLinks variant="sidebar" showAdmin={showAdmin} />
        </nav>

        <div className="mt-3 border-t border-sidebar-border pt-3 space-y-1">
          {user && (
            <Link
              href="/profile"
              className="flex items-center gap-2.5 rounded-lg px-2 py-1.5 text-xs font-medium text-muted-foreground hover:bg-sidebar-accent hover:text-foreground transition-colors group"
              title="View Profile & Settings"
            >
              <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-primary/10 text-primary font-semibold text-[11px] uppercase">
                {user.email ? user.email.slice(0, 2).toUpperCase() : 'U'}
              </div>
              <div className="flex min-w-0 flex-1 flex-col text-left">
                <span className="truncate text-xs font-medium text-foreground group-hover:text-primary transition-colors">
                  {user.email ?? 'My Profile'}
                </span>
                <span className="truncate text-[10px] text-muted-foreground capitalize">
                  {user.isSystemAdmin ? 'System Admin' : user.role === 'admin' ? 'Workspace Admin' : 'Member'}
                </span>
              </div>
            </Link>
          )}

          <form action={signOut}>
            <Button
              type="submit"
              variant="ghost"
              size="sm"
              className="w-full justify-start gap-2 rounded-lg px-2 text-xs text-muted-foreground hover:bg-sidebar-accent hover:text-foreground"
            >
              <LogOut className="h-3.5 w-3.5" /> Sign out
            </Button>
          </form>
        </div>
      </aside>

      {/* Main content wrapper */}
      <div
        className={cn(
          'flex min-w-0 flex-1 flex-col transition-[padding] duration-200 ease-in-out',
          pinned ? 'lg:pl-56' : 'lg:pl-0',
        )}
      >
        {/* Top header bar */}
        <header className="sticky top-0 z-40 flex items-center justify-between gap-2 border-b border-border bg-background/90 px-4 py-2 backdrop-blur-xl sm:px-6 lg:px-8">
          <div className="flex min-w-0 items-center gap-2 lg:gap-3">
            {/* Mobile menu trigger */}
            <Button
              type="button"
              variant="ghost"
              size="icon"
              className="shrink-0 text-muted-foreground lg:hidden"
              aria-label="Open navigation menu"
              aria-expanded={mobileOpen}
              onClick={() => setMobileOpen(true)}
            >
              <Menu className="h-5 w-5" />
            </Button>

            {/* Desktop toggle button when sidebar is hidden */}
            <Button
              type="button"
              variant="ghost"
              size="icon"
              className={cn(
                'hidden h-8 w-8 text-muted-foreground hover:text-foreground',
                !pinned && 'lg:inline-flex',
              )}
              onClick={togglePinned}
              title="Open sidebar"
              aria-label="Open sidebar"
            >
              <PanelLeftOpen className="h-4 w-4" />
            </Button>

            {/* When sidebar is hidden or on mobile, show brandmark in topbar */}
            <div className={cn(pinned && 'lg:hidden')}>
              <BrandMark />
            </div>

            {/* Topbar navigation links when sidebar is hidden on desktop */}
            {!pinned && (
              <nav className="hidden lg:flex items-center gap-1 ml-2" aria-label="Main navigation">
                <NavLinks variant="topbar" showAdmin={showAdmin} />
              </nav>
            )}
          </div>

          <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">
            {user && (attentionBell ?? <AttentionBell counts={attentionCounts} />)}

            {/* Show profile & sign-out in topbar only when sidebar is unpinned or on mobile (otherwise they live in the sidebar footer) */}
            {user && (
              <Link
                href="/profile"
                className={cn(
                  'flex items-center gap-2 rounded-lg px-2 py-1.5 text-xs font-medium text-muted-foreground hover:bg-muted hover:text-foreground transition-colors',
                  pinned && 'lg:hidden',
                )}
                title={user.email ?? 'View Profile & Settings'}
              >
                <div className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-primary/10 text-primary font-semibold text-[10px] uppercase">
                  {user.email ? user.email.slice(0, 2).toUpperCase() : 'U'}
                </div>
                <span className="hidden xl:inline-block max-w-[120px] truncate text-xs font-medium text-foreground">
                  {user.email ?? 'Profile'}
                </span>
              </Link>
            )}

            <form action={signOut} className={cn(pinned && 'lg:hidden')}>
              <Button
                type="submit"
                variant="ghost"
                size="sm"
                className="hidden xl:inline-flex text-muted-foreground hover:text-foreground gap-1.5 px-2 text-xs"
              >
                <LogOut className="h-3.5 w-3.5" /> Sign out
              </Button>
              <Button
                type="submit"
                variant="ghost"
                size="icon"
                className="xl:hidden h-8 w-8 text-muted-foreground hover:text-foreground"
                aria-label="Sign out"
              >
                <LogOut className="h-4 w-4" />
              </Button>
            </form>
          </div>
        </header>

        {/* Page content */}
        <main
          data-nav-pinned={pinned ? 'true' : 'false'}
          className={cn(
            'flex-1 px-3 py-4 sm:px-5 sm:py-6 lg:px-8 lg:pb-10 w-full',
            !pinned && 'nav-unpinned',
          )}
        >
          {children}
        </main>
      </div>

      {/* Mobile Drawer (Sheet) */}
      <Sheet open={mobileOpen} onOpenChange={setMobileOpen}>
        <SheetContent side="left" className="gap-0 bg-sidebar shadow-none" aria-describedby={undefined}>
          <SheetTitle className="sr-only">Main navigation</SheetTitle>
          <div className="flex h-full flex-col px-4 py-6">
            <BrandMark />
            <div className="my-5 h-px bg-border" />
            <nav className="flex flex-1 flex-col gap-0.5" aria-label="Main">
              <p className="eyebrow mb-2 px-3 text-muted-foreground/70">Navigate</p>
              <NavLinks variant="sidebar" showAdmin={showAdmin} onNavigate={closeMobile} />
            </nav>

            <div className="mt-4 border-t border-border pt-3 space-y-1">
              {user && (
                <Link
                  href="/profile"
                  onClick={closeMobile}
                  className="flex items-center gap-3 rounded-xl px-2.5 py-2 text-sm font-medium text-muted-foreground hover:bg-muted hover:text-foreground transition-colors group"
                  title="View Profile & Settings"
                >
                  <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary font-bold text-xs uppercase ring-1 ring-primary/20">
                    {user.email ? user.email.slice(0, 2).toUpperCase() : 'U'}
                  </div>
                  <div className="flex min-w-0 flex-1 flex-col text-left">
                    <span className="truncate text-xs font-semibold text-foreground group-hover:text-primary transition-colors">
                      {user.email ?? 'My Profile'}
                    </span>
                    <span className="truncate text-[10px] text-muted-foreground capitalize">
                      {user.isSystemAdmin ? 'System Admin' : user.role === 'admin' ? 'Workspace Admin' : 'Member'}
                    </span>
                  </div>
                </Link>
              )}

              <form action={signOut}>
                <Button
                  type="submit"
                  variant="ghost"
                  className="w-full justify-start rounded-xl text-muted-foreground hover:text-foreground"
                  onClick={closeMobile}
                >
                  <LogOut className="h-4 w-4" /> Sign out
                </Button>
              </form>
            </div>
          </div>
        </SheetContent>
      </Sheet>
        </div>
      </NavigationProgressProvider>
  );
}
