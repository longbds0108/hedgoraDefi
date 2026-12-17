import type { Metadata, Viewport } from 'next';
import { Geist, Geist_Mono } from 'next/font/google';
import './globals.css';

const geist = Geist({ subsets: ['latin'], variable: '--font-geist', display: 'swap', weight: ['300', '400', '500', '600'] });
const geistMono = Geist_Mono({ subsets: ['latin'], variable: '--font-geist-mono', display: 'swap', weight: ['400', '500'] });

export const metadata: Metadata = {
  title: 'Hedgora: protect your loans from liquidation',
  description: 'Loan protection on Arc: programmable risk policies and USDC or EURC reserves. Arc Testnet build, not audited.',
};
export const viewport: Viewport = {
  // Browser UI colour (meta tag): must be a literal value.
  themeColor: [{ media: '(prefers-color-scheme: dark)', color: '#080c14' }, { media: '(prefers-color-scheme: light)', color: '#f5f7fb' }],
};

const themeScript = `try{var t=localStorage.getItem('hedgora:theme');if(t)document.documentElement.dataset.theme=t}catch(e){}`;

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" data-theme="dark" suppressHydrationWarning className={`${geist.variable} ${geistMono.variable}`}>
      <head><script dangerouslySetInnerHTML={{ __html: themeScript }} /></head>
      <body>
        <a href="#main" className="skip-link">Skip to content</a>
        {children}
      </body>
    </html>
  );
}
