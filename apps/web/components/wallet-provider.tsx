'use client';

import { useState, type ReactNode } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { WagmiProvider } from 'wagmi';
import { RainbowKitProvider, darkTheme } from '@rainbow-me/rainbowkit';
import '@rainbow-me/rainbowkit/styles.css';
import { wagmiConfig } from '@/lib/wallet-config';

/** Wallet connection for the whole site: wagmi for state, RainbowKit for the connect modal. */
export function WalletProvider({ children }: { children: ReactNode }) {
  const [queryClient] = useState(() => new QueryClient());
  return (
    <WagmiProvider config={wagmiConfig}>
      <QueryClientProvider client={queryClient}>
        <RainbowKitProvider
          // RainbowKit takes plain colour values, not CSS variables; these match --accent.
            theme={darkTheme({ accentColor: '#b4dfff', accentColorForeground: '#000000', borderRadius: 'none', fontStack: 'system' })}
          modalSize="compact"
          // The app is in English; without this the modal follows the browser language.
          locale="en-US"
        >
          {children}
        </RainbowKitProvider>
      </QueryClientProvider>
    </WagmiProvider>
  );
}
