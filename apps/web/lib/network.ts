'use client';

/**
 * Network selection + public heartbeats for Arc Mainnet and Testnet.
 * - The selected network is shared by the landing page and the app (localStorage `hedgora:network`).
 * - Each network has its own lazy poller; both can run side by side (Settings shows them together).
 * Reads only the latest block number from the public RPC. Never fabricates a value:
 * if the RPC cannot be reached the status says so.
 */
import { useSyncExternalStore } from 'react';
import { createPublicClient, type PublicClient } from 'viem';
import { NETWORKS, NETWORK_IDS, rpcUrlsOf, type NetworkId } from './chain';
import { rpcTransport } from './rpc-transport';

/* ---------- selected network ---------- */
const KEY = 'hedgora:network';
let selected: NetworkId = 'testnet';
let loaded = false;
const selSubs = new Set<() => void>();
function loadSelected() {
  if (loaded || typeof window === 'undefined') return;
  loaded = true;
  const v = localStorage.getItem(KEY);
  // Arc Mainnet is hidden from the app: a stored 'mainnet' choice falls back to testnet.
  if (v === 'testnet') selected = v;
}
export function setSelectedNetwork(id: NetworkId) {
  selected = id;
  localStorage.setItem(KEY, id);
  selSubs.forEach((f) => f());
}
function subscribeSelected(fn: () => void) { loadSelected(); selSubs.add(fn); return () => { selSubs.delete(fn); }; }
const getSelected = () => { loadSelected(); return selected; };
const getSelectedServer = (): NetworkId => 'testnet';
export function useSelectedNetwork(): NetworkId {
  return useSyncExternalStore(subscribeSelected, getSelected, getSelectedServer);
}

/* ---------- public clients (one per network, shared) ---------- */
const clients = {} as Record<NetworkId, PublicClient>;
export function publicClient(id: NetworkId): PublicClient {
  return (clients[id] ??= createPublicClient({ chain: NETWORKS[id].chain, cacheTime: 0, transport: rpcTransport(rpcUrlsOf(id), { timeout: 12_000, retryCount: 3, retryDelay: 400 }) }) as PublicClient);
}

/* ---------- heartbeats ---------- */
export interface NetStatus { state: 'checking' | 'online' | 'offline'; block: bigint | null; latency: number | null; at: number | null }
const INITIAL: NetStatus = { state: 'checking', block: null, latency: null, at: null };

const pollers = Object.fromEntries(NETWORK_IDS.map((id) => [id, { snap: INITIAL, subs: new Set<() => void>(), timer: null as ReturnType<typeof setInterval> | null }])) as
  Record<NetworkId, { snap: NetStatus; subs: Set<() => void>; timer: ReturnType<typeof setInterval> | null }>;

async function poll(id: NetworkId) {
  const p = pollers[id];
  const t0 = performance.now();
  try {
    const block = await publicClient(id).getBlockNumber({ cacheTime: 0 });
    p.snap = { state: 'online', block, latency: Math.round(performance.now() - t0), at: Date.now() };
  } catch {
    p.snap = { ...p.snap, state: 'offline', latency: null };
  }
  p.subs.forEach((f) => f());
}

function subscribe(id: NetworkId, fn: () => void) {
  const p = pollers[id];
  p.subs.add(fn);
  if (!p.timer) { poll(id); p.timer = setInterval(() => { if (!document.hidden) poll(id); }, 15_000); }
  return () => { p.subs.delete(fn); if (!p.subs.size && p.timer) { clearInterval(p.timer); p.timer = null; } };
}

// Stable per-network functions so React never re-subscribes (which would re-poll) on render.
const SUB = Object.fromEntries(NETWORK_IDS.map((id) => [id, (fn: () => void) => subscribe(id, fn)])) as Record<NetworkId, (fn: () => void) => () => void>;
const GET = Object.fromEntries(NETWORK_IDS.map((id) => [id, () => pollers[id].snap])) as Record<NetworkId, () => NetStatus>;
const getInitial = () => INITIAL;

/** Heartbeat of one network; defaults to the selected one. */
export function useNetworkStatus(id?: NetworkId): NetStatus {
  const sel = useSelectedNetwork();
  const net = id ?? sel;
  return useSyncExternalStore(SUB[net], GET[net], getInitial);
}

export const fmtBlock = (b: bigint | null) => (b === null ? '—' : b.toLocaleString('en-US'));
