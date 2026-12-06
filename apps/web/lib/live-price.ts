'use client';

import { useEffect, useState } from 'react';
import { mockFeedAbi } from './abi';
import { TESTNET_MOCKS } from './chain';
import { publicClient } from './network';

export interface LiveBtcUsd {
  /** USD price per cirBTC (1 BTC) from the testnet USD feed; null until it is read or when the read fails. */
  usd: number | null;
  /** Unix seconds of the feed's last update. */
  updatedAt: number | null;
  state: 'loading' | 'live' | 'unavailable';
}

/**
 * Reads the Arc Testnet cirBTC/USD feed once, when the page loads (no polling, no key).
 * Used by the landing illustration only. A failed read is reported, never replaced with a made-up price.
 */
export function useLiveBtcUsd(): LiveBtcUsd {
  const [s, setS] = useState<LiveBtcUsd>({ usd: null, updatedAt: null, state: 'loading' });
  useEffect(() => {
    let cancelled = false;
    const feed = TESTNET_MOCKS.feeds.USD as `0x${string}`;
    (async () => {
      try {
        const c = publicClient('testnet');
        const [rd, decimals] = await Promise.all([
          c.readContract({ address: feed, abi: mockFeedAbi, functionName: 'latestRoundData' }),
          c.readContract({ address: feed, abi: mockFeedAbi, functionName: 'decimals' }),
        ]);
        const price = Number(rd[1]) / 10 ** Number(decimals);
        if (!cancelled && price > 0) setS({ usd: price, updatedAt: Number(rd[3]), state: 'live' });
        else if (!cancelled) setS({ usd: null, updatedAt: null, state: 'unavailable' });
      } catch {
        if (!cancelled) setS({ usd: null, updatedAt: null, state: 'unavailable' });
      }
    })();
    return () => { cancelled = true; };
  }, []);
  return s;
}
