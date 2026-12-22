import { securityHeaders } from './lib/security-headers.mjs';

/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  // Old routes keep working: Dashboard became Home, Protection became Protect.
  async redirects() {
    return [
      { source: '/dashboard', destination: '/home', permanent: false },
      { source: '/protection', destination: '/protect', permanent: false },
    ];
  },
  // Security headers on every route: CSP (lib/security-headers.mjs), HSTS, no framing.
  async headers() {
    return [{ source: '/:path*', headers: securityHeaders() }];
  },
};
export default nextConfig;
