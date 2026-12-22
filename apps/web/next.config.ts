import type { NextConfig } from 'next';

const development = process.env.NODE_ENV === 'development';

/**
 * Recordings upload straight to the storage bucket, whose address only the API knows, so any https
 * address may be connected to; the two local ones cover development. Pages are built ahead of
 * time, so Next's inline start-up scripts cannot carry a per-request nonce.
 */
const contentSecurityPolicy = [
  "default-src 'self'",
  `script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval' https://challenges.cloudflare.com${development ? " 'unsafe-eval'" : ''}`,
  "style-src 'self' 'unsafe-inline'",
  "font-src 'self' data:",
  "img-src 'self' https: http://localhost:* data: blob:",
  "media-src 'self' https: http://localhost:* blob:",
  "connect-src 'self' https: http://localhost:* http://127.0.0.1:* ws://localhost:*",
  "worker-src 'self' blob:",
  // Cloudflare's bot check on the sign-in forms.
  'frame-src https://challenges.cloudflare.com',
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join('; ');

const config: NextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  // Repo conventions live in the root CLAUDE.md; do not generate per-app agent files.
  agentRules: false,
  experimental: { agentUpgrade: false },
  // Workspace packages ship TypeScript source.
  transpilePackages: ['@lifebook/shared', '@lifebook/api-client', '@lifebook/crypto'],
  headers: () =>
    Promise.resolve([
      {
        source: '/:path*',
        headers: [
          { key: 'Content-Security-Policy', value: contentSecurityPolicy },
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'X-Frame-Options', value: 'DENY' },
          { key: 'Cross-Origin-Opener-Policy', value: 'same-origin' },
          { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
          { key: 'Permissions-Policy', value: 'camera=(self), microphone=(self), geolocation=()' },
        ],
      },
    ]),
};

export default config;
