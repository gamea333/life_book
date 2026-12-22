# The whole Lifebook backend in one container, for Render's free instance (512 MB, 0.1 CPU).
# Build from the repository root:  docker build -f infra/render/Dockerfile -t lifebook-render .

FROM node:26-alpine AS build
WORKDIR /repo
RUN npm install --global pnpm@12.28.0
# Downloading packages depends on the lockfile alone, so code changes reuse this layer.
COPY pnpm-lock.yaml pnpm-workspace.yaml package.json ./
RUN pnpm fetch
COPY . .
RUN pnpm install --offline --frozen-lockfile --ignore-scripts --filter @lifebook/api... --filter @lifebook/worker...
RUN pnpm --filter @lifebook/api build && pnpm --filter @lifebook/worker build
RUN pnpm --filter @lifebook/api deploy --prod /out/api && cp -r apps/api/dist /out/api/dist \
 && pnpm --filter @lifebook/worker deploy --prod /out/worker && cp -r apps/worker/dist /out/worker/dist \
 && cp -r packages/db/migrations /out/api/migrations
# The local search model is never loaded here; its runtime is hundreds of megabytes.
RUN find /out -type d \( -name 'onnxruntime-*' -o -path '*/@huggingface' \) -prune -exec rm -rf {} +

# Alpine, because ffmpeg opens visitors' files and Debian's version had unpatched critical flaws.
FROM node:26-alpine
RUN apk upgrade --no-cache \
 && apk add --no-cache ffmpeg redis tini \
 && rm -rf /usr/local/lib/node_modules/npm /usr/local/bin/npm /usr/local/bin/npx
WORKDIR /app
COPY --from=build /out/api/node_modules ./api/node_modules
COPY --from=build /out/api/dist ./api/dist
COPY --from=build /out/api/package.json ./api/package.json
COPY --from=build /out/api/migrations ./api/migrations
COPY --from=build /out/worker/node_modules ./worker/node_modules
COPY --from=build /out/worker/dist ./worker/dist
COPY --from=build /out/worker/package.json ./worker/package.json
COPY infra/render/start.sh infra/render/ai.yaml ./
ENV NODE_ENV=production \
    REDIS_URL=redis://127.0.0.1:6379 \
    AI_CONFIG_PATH=/app/ai.yaml \
    VIDEO_PROCESSING=light \
    RECOVER_JOBS_ON_START=true \
    OUTBOX_POLL_MS=1000
USER node
ENTRYPOINT ["tini", "--"]
CMD ["./start.sh"]
