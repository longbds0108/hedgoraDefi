import { fallback, http, type Transport } from 'viem';

export interface RpcOptions { timeout: number; retryCount: number; retryDelay: number }

/**
 * Reads try the URLs in order. The next URL is used when one refuses (429), times out or fails. Every URL must serve the
 * same chain; the chain id is what the caller checks. With a backup, retries per URL are capped at 2, so a refused
 * endpoint hands over within a few seconds instead of after the full retry budget.
 */
export function rpcTransport(urls: string[], opts: RpcOptions): Transport {
  if (urls.length === 0) throw new Error('rpcTransport: no RPC URL');
  if (urls.length === 1) return http(urls[0], opts);
  const perUrl = { ...opts, retryCount: Math.min(opts.retryCount, 2) };
  return fallback(urls.map((u) => http(u, perUrl)), { rank: false });
}
