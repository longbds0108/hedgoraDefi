'use client';

import { useApp } from '@/lib/app-state';
import { IMoon, ISun } from './icons';

/**
 * Theme switch for the app shell. The landing and the docs have their own (site.tsx), so the landing never imports lib/app-state,
 * which pulls in wagmi and RainbowKit.
 */
export function ThemeToggle() {
  const { theme, toggleTheme } = useApp();
  const next = theme === 'dark' ? 'light' : 'dark';
  return (
    <button className="icon-btn" onClick={toggleTheme} aria-label={`Switch to ${next} theme`} title={`Switch to ${next} theme`}>
      {theme === 'dark' ? <ISun size={19} /> : <IMoon size={19} />}
    </button>
  );
}
