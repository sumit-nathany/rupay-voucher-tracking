'use client';

import { useId } from 'react';
import { useTheme } from '@/components/theme-provider';

export function ThemeSelect() {
  const id = useId();
  const { theme, setTheme } = useTheme();

  return (
    <div className="flex items-center justify-between gap-2 px-2.5 py-1.5">
      <label htmlFor={id} className="text-xs font-medium text-muted-foreground">Theme</label>
      <select
        id={id}
        value={theme}
        onChange={(event) => setTheme(event.target.value as 'light' | 'dark' | 'system')}
        className="h-9 min-w-0 rounded-lg border border-input bg-card pl-2 text-xs text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <option value="system">System</option>
        <option value="light">Light</option>
        <option value="dark">Dark</option>
      </select>
    </div>
  );
}
