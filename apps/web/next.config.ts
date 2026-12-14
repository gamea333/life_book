import type { NextConfig } from 'next';

const config: NextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  // Repo conventions live in the root CLAUDE.md; do not generate per-app agent files.
  agentRules: false,
  experimental: { agentUpgrade: false },
  // Workspace packages ship TypeScript source.
  transpilePackages: ['@lifebook/shared', '@lifebook/api-client', '@lifebook/crypto'],
};

export default config;
