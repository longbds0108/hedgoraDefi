'use client';

import { useApp } from '@/lib/app-state';
import { IMoon, ISun } from './icons';

/**
 * Theme switch for the app shell. Lives apart from landing-parts.tsx so the landing never imports lib/app-state,
 * which pulls in wagmi and RainbowKit.
 */
export function ThemeToggle() {
  const { theme, toggleTheme } = useApp();
  return (
    <button className="icon-btn" onClick={toggleTheme} aria-label={`Switch to ${theme === 'dark' ? 'light' : 'dark'} theme`}>
      {theme === 'dark' ? <ISun size={18} /> : <IMoon size={18} />}
    </button>
  );
}
