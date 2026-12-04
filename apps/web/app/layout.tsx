import type { Metadata, Viewport } from 'next';
import { Inter, JetBrains_Mono, Space_Grotesk } from 'next/font/google';
import { AppProvider } from '@/lib/app-state';
import './globals.css';

const inter = Inter({ subsets: ['latin'], variable: '--font-inter', display: 'swap' });
const space = Space_Grotesk({ subsets: ['latin'], variable: '--font-space', display: 'swap' });
const mono = JetBrains_Mono({ subsets: ['latin'], variable: '--font-jetbrains', display: 'swap' });

export const metadata: Metadata = {
  title: 'ArcShield: Autonomous Loan Protection on Arc',
  description: 'Your collateral falls. Your debt adjusts. Automatically. USDC-reserve loan protection with user-defined, on-chain bounded policies.',
};
export const viewport: Viewport = {
  themeColor: [{ media: '(prefers-color-scheme: dark)', color: '#070b14' }, { media: '(prefers-color-scheme: light)', color: '#f5f7fa' }],
};

const themeScript = `try{var t=localStorage.getItem('arcshield:theme');if(t)document.documentElement.dataset.theme=t}catch(e){}`;

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" data-theme="dark" suppressHydrationWarning className={`${inter.variable} ${space.variable} ${mono.variable}`}>
      <head><script dangerouslySetInnerHTML={{ __html: themeScript }} /></head>
      <body>
        <a href="#main" className="skip-link">Skip to content</a>
        <AppProvider>{children}</AppProvider>
      </body>
    </html>
  );
}
