# syntax=docker/dockerfile:1.7
# Himal Jet: Next.js app + multiplayer WebSocket server in one Node process.

FROM node:22-alpine AS base
ENV PNPM_HOME=/pnpm PATH=/pnpm:$PATH NEXT_TELEMETRY_DISABLED=1
RUN corepack enable && corepack prepare pnpm@10.22.0 --activate
WORKDIR /app

# all dependencies, for the build
FROM base AS deps
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
RUN --mount=type=cache,id=pnpm,target=/pnpm/store pnpm install --frozen-lockfile

# next build + bundle the custom server into dist/server.mjs
FROM base AS build
COPY --from=deps /app/node_modules ./node_modules
COPY . .
RUN pnpm build && rm -rf .next/cache

# runtime dependencies only
FROM base AS prod-deps
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
RUN --mount=type=cache,id=pnpm,target=/pnpm/store pnpm install --frozen-lockfile --prod \
  # Alpine is musl: drop the glibc builds of Next's compiler and sharp that pnpm also fetched (~200 MB)
  && rm -rf node_modules/.pnpm/*-linux-x64-gnu@* node_modules/.pnpm/*-linux-arm64-gnu@* \
    node_modules/.pnpm/@img+sharp-linux-x64@* node_modules/.pnpm/@img+sharp-libvips-linux-x64@* \
    node_modules/.pnpm/@img+sharp-linux-arm64@* node_modules/.pnpm/@img+sharp-libvips-linux-arm64@*

FROM node:22-alpine AS runner
WORKDIR /app
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 PORT=3000 HOSTNAME=0.0.0.0
RUN addgroup -S app && adduser -S -G app app
COPY --from=prod-deps --chown=app:app /app/node_modules ./node_modules
COPY --from=build --chown=app:app /app/.next ./.next
COPY --from=build --chown=app:app /app/dist ./dist
COPY --from=build --chown=app:app /app/public ./public
COPY --from=build --chown=app:app /app/package.json /app/next.config.ts ./
USER app
EXPOSE 3000
HEALTHCHECK --interval=15s --timeout=4s --start-period=30s --retries=3 \
  CMD wget -qO- http://127.0.0.1:3000/api/health >/dev/null || exit 1
CMD ["node", "dist/server.mjs"]
