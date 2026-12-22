/**
 * Response headers for every page and API route (next.config.mjs calls securityHeaders()).
 *
 * The Content-Security-Policy lists the hosts the browser really contacts:
 *  - Arc RPCs and explorers (reads, and the viem transports), Morpho's read API, Circle's CCTP attestation API,
 *  - the RPCs of the five top-up source chains (lib/cctp.ts), read by the browser,
 *  - WalletConnect and RainbowKit relay and verify endpoints (the wallet modal).
 * Extra RPC origins from NEXT_PUBLIC_ARC_RPC_URL and NEXT_PUBLIC_ARC_MAINNET_RPC_URL are added when set.
 *
 * Scripts: 'unsafe-inline' is needed for the theme script in app/layout.tsx and Next's inline hydration data.
 * A nonce-based policy needs a middleware; that is a later step. 'unsafe-eval' is added in development only (React
 * refresh). frame-ancestors 'none' stops other sites from framing the app (also sent as X-Frame-Options: DENY).
 *
 * Plain ESM so that tests/security-headers.test.ts can import it.
 */

export const ARC_HOSTS = [
  'https://rpc.testnet.arc.io', 'https://rpc.drpc.testnet.arc.io', 'https://rpc.blockdaemon.testnet.arc.io', 'https://rpc.quicknode.testnet.arc.io',
  'https://rpc.mainnet.arc.io', 'https://explorer.testnet.arc.io', 'https://explorer.arc.io',
];
export const OTHER_HOSTS = [
  'https://api.morpho.org', 'https://iris-api-sandbox.circle.com',
  'https://ethereum-sepolia-rpc.publicnode.com', 'https://sepolia.base.org', 'https://sepolia-rollup.arbitrum.io',
  'https://sepolia.optimism.io', 'https://api.avax-test.network',
  'https://*.walletconnect.com', 'https://*.walletconnect.org', 'wss://*.walletconnect.com', 'wss://*.walletconnect.org',
  'https://api.web3modal.org', 'https://pulse.walletconnect.org',
];

/** Origin of a URL from env, or nothing. */
const originOf = (u) => {
  try { return u ? new URL(u).origin : null; } catch { return null; }
};

/** The Content-Security-Policy string. `env` and `dev` are injected for tests. */
export function buildCsp(env = process.env, dev = process.env.NODE_ENV !== 'production') {
  const extra = [originOf(env.NEXT_PUBLIC_ARC_RPC_URL), originOf(env.NEXT_PUBLIC_ARC_MAINNET_RPC_URL)].filter(Boolean);
  const connect = ["'self'", ...ARC_HOSTS, ...OTHER_HOSTS, ...extra];
  const directives = {
    'default-src': ["'self'"],
    'script-src': ["'self'", "'unsafe-inline'", ...(dev ? ["'unsafe-eval'"] : [])],
    'style-src': ["'self'", "'unsafe-inline'"],
    'img-src': ["'self'", 'data:', 'blob:', 'https:'],
    'font-src': ["'self'", 'data:'],
    'connect-src': connect,
    'frame-src': ["'self'", 'https://verify.walletconnect.org', 'https://verify.walletconnect.com'],
    'worker-src': ["'self'", 'blob:'],
    'object-src': ["'none'"],
    'base-uri': ["'self'"],
    'form-action': ["'self'"],
    'frame-ancestors': ["'none'"],
  };
  return Object.entries(directives).map(([k, v]) => `${k} ${v.join(' ')}`).join('; ');
}

export function securityHeaders(env = process.env, dev = process.env.NODE_ENV !== 'production') {
  return [
    { key: 'Content-Security-Policy', value: buildCsp(env, dev) },
    { key: 'Strict-Transport-Security', value: 'max-age=63072000; includeSubDomains' },
    { key: 'X-Frame-Options', value: 'DENY' },
    { key: 'X-Content-Type-Options', value: 'nosniff' },
    { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
    { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=(), payment=()' },
  ];
}
