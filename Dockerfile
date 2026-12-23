# syntax=docker/dockerfile:1.7
# Himal Jet: Next.js app + multiplayer WebSocket server in one Node process.
# Small runtime image: Next's "standalone" output (only the traced files of next/react) plus the game
# server bundled into one file with its own dependencies (pg, ioredis, ws).

FROM node:22-alpine AS base
ENV PNPM_HOME=/pnpm PATH=/pnpm:$PATH NEXT_TELEMETRY_DISABLED=1
RUN corepack enable && corepack prepare pnpm@10.22.0 --activate
WORKDIR /app

# all dependencies, for the build
FROM base AS deps
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
RUN --mount=type=cache,id=pnpm,target=/pnpm/store pnpm install --frozen-lockfile

# next build (standalone) + the custom server bundled into dist/server.mjs; only `next` stays external
FROM base AS build
COPY --from=deps /app/node_modules ./node_modules
COPY . .
ENV NEXT_OUTPUT=standalone
RUN pnpm exec next build \
  && pnpm exec esbuild server/index.ts --bundle --platform=node --target=node22 --format=esm --minify-syntax \
    --external:next --external:'next/*' --external:@next/env --external:pg-native --external:bufferutil --external:utf-8-validate \
    --define:process.env.HJ_BUNDLED=true \
    --banner:js="import { createRequire as __cr } from 'node:module'; import { fileURLToPath as __fu } from 'node:url'; import { dirname as __dn } from 'node:path'; const require = __cr(import.meta.url); const __filename = __fu(import.meta.url); const __dirname = __dn(__filename);" \
    --outfile=dist/server.mjs \
  && rm -f .next/standalone/.env* \
  # the standalone server.js is replaced by ours
  && rm -f .next/standalone/server.js

FROM node:22-alpine AS runner
# npm, corepack and yarn aren't needed at runtime (~25 MB)
RUN rm -rf /usr/local/lib/node_modules/npm /usr/local/lib/node_modules/corepack /opt/yarn-* \
    /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack /usr/local/bin/yarn /usr/local/bin/yarnpkg \
  && addgroup -S app && adduser -S -G app app
WORKDIR /app
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 PORT=3000 HOSTNAME=0.0.0.0 HJ_STANDALONE=1
COPY --from=build --chown=app:app /app/.next/standalone ./
COPY --from=build --chown=app:app /app/.next/static ./.next/static
COPY --from=build --chown=app:app /app/public ./public
COPY --from=build --chown=app:app /app/dist/server.mjs ./dist/server.mjs
USER app
EXPOSE 3000
HEALTHCHECK --interval=15s --timeout=4s --start-period=30s --retries=3 \
  CMD wget -qO- http://127.0.0.1:3000/api/health >/dev/null || exit 1
CMD ["node", "dist/server.mjs"]
