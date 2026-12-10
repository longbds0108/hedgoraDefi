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
};
export default nextConfig;
