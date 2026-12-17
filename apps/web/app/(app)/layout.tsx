import { AppShell } from '@/components/app-shell';
import { WalletProvider } from '@/components/wallet-provider';
import { AppProvider } from '@/lib/app-state';
import { PortfolioProvider } from '@/lib/portfolio';
import './app.css';

/**
 * The wallet stack (wagmi, RainbowKit) and app state live here, not in the root layout, so the landing and /docs
 * never load them. Every app route is under this group.
 */
export default function AppLayout({ children }: { children: React.ReactNode }) {
  return (
    <WalletProvider>
      <AppProvider>
        <PortfolioProvider><AppShell>{children}</AppShell></PortfolioProvider>
      </AppProvider>
    </WalletProvider>
  );
}
