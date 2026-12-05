import { AppShell } from '@/components/app-shell';
import { PortfolioProvider } from '@/lib/portfolio';

export default function AppLayout({ children }: { children: React.ReactNode }) {
  return <PortfolioProvider><AppShell>{children}</AppShell></PortfolioProvider>;
}
