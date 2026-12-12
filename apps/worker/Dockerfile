# Lifebook worker: background jobs, including media processing with ffmpeg.
# Build from the repository root:  docker build -f apps/worker/Dockerfile -t lifebook-worker .
# Works on arm64 and amd64 (Debian's ffmpeg is built for both).

FROM node:26-bookworm-slim AS build
WORKDIR /repo
# Node 26 no longer ships corepack; install the pnpm version pinned in package.json.
RUN npm install --global pnpm@12.28.0
COPY . .
# Install scripts are skipped: the only ones are developer git hooks (lefthook), and the image has no git.
RUN pnpm install --frozen-lockfile --ignore-scripts --filter @lifebook/worker...
RUN pnpm --filter @lifebook/worker build
# Production dependencies only; workspace packages are already bundled into dist/.
RUN pnpm --filter @lifebook/worker deploy --prod /out && cp -r apps/worker/dist /out/dist

FROM node:26-bookworm-slim
# ffmpeg and ffprobe validate and convert recordings (docs/SPEC.md Section 13.4).
RUN apt-get update \
 && apt-get install -y --no-install-recommends ffmpeg \
 && rm -rf /var/lib/apt/lists/*
ENV NODE_ENV=production
WORKDIR /app
COPY --from=build /out/node_modules ./node_modules
COPY --from=build /out/dist ./dist
COPY --from=build /out/package.json ./package.json
USER node
CMD ["node", "dist/main.js"]
