'use client';

/**
 * Public network heartbeat for Arc Testnet — one shared poller for every status readout.
 * Reads only the latest block number from the public RPC. Never fabricates a value:
 * if the RPC cannot be reached the status says so.
 */
import { useSyncExternalStore } from 'react';
import { createPublicClient, http } from 'viem';
import { arcTestnet } from './chain';

export interface NetStatus { state: 'checking' | 'online' | 'offline'; block: bigint | null; latency: number | null; at: number | null }

const client = createPublicClient({ chain: arcTestnet, transport: http(undefined, { timeout: 8_000, retryCount: 1 }) });
let snap: NetStatus = { state: 'checking', block: null, latency: null, at: null };
const subs = new Set<() => void>();
let timer: ReturnType<typeof setInterval> | null = null;
const SERVER: NetStatus = { state: 'checking', block: null, latency: null, at: null };

async function poll() {
  const t0 = performance.now();
  try {
    const block = await client.getBlockNumber({ cacheTime: 0 });
    snap = { state: 'online', block, latency: Math.round(performance.now() - t0), at: Date.now() };
  } catch {
    snap = { ...snap, state: 'offline', latency: null };
  }
  subs.forEach((f) => f());
}

function subscribe(fn: () => void) {
  subs.add(fn);
  if (!timer) { poll(); timer = setInterval(() => { if (!document.hidden) poll(); }, 15_000); }
  return () => { subs.delete(fn); if (!subs.size && timer) { clearInterval(timer); timer = null; } };
}

export function useNetworkStatus(): NetStatus {
  return useSyncExternalStore(subscribe, () => snap, () => SERVER);
}

export const fmtBlock = (b: bigint | null) => (b === null ? '—' : b.toLocaleString('en-US'));
