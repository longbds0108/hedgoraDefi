/**
 * KEEPER_RPC_URLS: optional comma-separated HTTP RPC URLs, tried in order. Unset or empty: the single ARC_RPC_URL,
 * exactly as before. Only http(s) URLs are accepted; a malformed entry stops the keeper at start.
 */
export function parseRpcUrls(text, single) {
  const list = String(text ?? '').split(',').map((s) => s.trim()).filter(Boolean);
  if (!list.length) return { urls: [single], fallback: false };
  for (const u of list) {
    let ok = false;
    try { ok = ['http:', 'https:'].includes(new URL(u).protocol); } catch { ok = false; }
    if (!ok) throw new Error(`KEEPER_RPC_URLS: not an http(s) URL: ${u.slice(0, 60)}`);
  }
  return { urls: list, fallback: list.length > 1 };
}

/** Host names only, for logs: an RPC URL can carry an API key in its path or query. */
export const rpcHosts = (urls) => urls.map((u) => new URL(u).host);
