// Himal Jet server: Next.js (pages + /api) and the multiplayer game socket (/ws) on one port.
import { createServer } from "node:http";
import { readFileSync } from "node:fs";
import path from "node:path";
import * as nextEnvNs from "@next/env";
import * as nextNs from "next";

// CommonJS packages: the default export lands differently under tsx (CJS) and the ESM bundle
function unwrap<T>(m: unknown, ok: (v: unknown) => boolean): T {
  let v = m;
  for (let i = 0; i < 3 && !ok(v) && v && typeof v === "object" && "default" in v; i++) v = (v as { default: unknown }).default;
  return v as T;
}
const nextEnv = unwrap<typeof import("@next/env")>(nextEnvNs, (v) => typeof (v as { loadEnvConfig?: unknown })?.loadEnvConfig === "function");
const next = unwrap<typeof import("next").default>(nextNs, (v) => typeof v === "function");

// the esbuild bundle (dist/server.mjs) defines HJ_BUNDLED, so `node dist/server.mjs` is production by default
const bundled = String(process.env.HJ_BUNDLED) === "true";
const dev = process.env.NODE_ENV ? process.env.NODE_ENV !== "production" : !bundled;
if (!dev) (process.env as Record<string, string>).NODE_ENV = "production";
const dir = process.cwd();
// load .env* like `next dev` does, before anything reads DATABASE_URL
nextEnv.loadEnvConfig(dir, dev);

// Docker image (Next "standalone" output): next.config.ts isn't shipped; use the config serialized at
// build time, as Next's own standalone server.js does
if (!dev && process.env.HJ_STANDALONE === "1" && !process.env.__NEXT_PRIVATE_STANDALONE_CONFIG) {
  const files = JSON.parse(readFileSync(path.join(dir, ".next", "required-server-files.json"), "utf8")) as { config: unknown };
  process.env.__NEXT_PRIVATE_STANDALONE_CONFIG = JSON.stringify(files.config);
}

const port = Number(process.env.PORT ?? 3000);
const hostname = process.env.HOSTNAME ?? "0.0.0.0";

async function main() {
  // imported after the env is loaded
  const { createGameServer } = await import("../src/server/game/ws");
  const { loadServerTerrain } = await import("../src/server/game/terrain");
  const { closeDb, dbConfigured, dbReady } = await import("../src/server/db");
  const { closeRedis, redis } = await import("../src/server/redis");
  const { adminForCookie, isAdminPath } = await import("../src/server/admin");
  const { startAnalyticsRollup } = await import("../src/server/analytics");

  const { serveWorld } = await import("../src/server/world");
  const { serveLive } = await import("../src/server/live");
  const worldDir = process.env.WORLD_DIR || path.join(dir, "world-data");

  const t0 = Date.now();
  loadServerTerrain(dir);
  console.log(`> terrain loaded in ${Date.now() - t0} ms`);
  redis(); // connect early when REDIS_URL is set (rate limits, session and leaderboard caches)
  if (dbConfigured()) {
    void dbReady().then((ok) => {
      console.log(ok ? "> database ready" : "> database unavailable: online saves disabled");
      if (ok) startAnalyticsRollup((m) => console.log(m));
    });
  }
  else console.log("> no DATABASE_URL: multiplayer works, accounts and leaderboards are off");

  const app = next({ dev, dir, hostname, port });
  const handle = app.getRequestHandler();
  await app.prepare();
  const nextUpgrade = app.getUpgradeHandler();

  /** The path as Next will route it: decoded, slashes collapsed, lower case for the check. */
  const routePath = (url: string | undefined): string => {
    const raw = (url ?? "/").split("?")[0];
    let p = raw;
    try { p = decodeURIComponent(raw); } catch { /* keep raw */ }
    return p.replace(/\\/g, "/").replace(/\/{2,}/g, "/").toLowerCase();
  };
  const server = createServer((req, res) => {
    // the admin dashboard and its API: admins only, checked before Next sees the request
    if (isAdminPath(routePath(req.url))) {
      void adminForCookie(req.headers.cookie).then((admin) => {
        if (admin) { void handle(req, res); return; }
        res.writeHead(403, { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store", "X-Robots-Tag": "noindex, nofollow" });
        res.end("403 Forbidden");
      });
      return;
    }
    // Real Nepal map tiles: plain files, no need to go through Next
    if (req.url?.startsWith("/world/")) { void serveWorld(req, res, worldDir); return; }
    if (req.url === "/live.json") { void serveLive(req, res); return; }
    void handle(req, res);
  });
  server.keepAliveTimeout = 65_000; // longer than typical load-balancer idle timeouts
  const game = createGameServer();
  server.on("upgrade", (req, socket, head) => {
    if (game.handleUpgrade(req, socket, head)) return;
    // everything else (Next's dev hot-reload socket) goes to Next
    void nextUpgrade(req, socket, head);
  });

  server.listen(port, hostname, () => {
    console.log(`> Himal Jet ready on http://localhost:${port} (${dev ? "development" : "production"})`);
  });

  let closing = false;
  const shutdown = async (signal: string) => {
    if (closing) return;
    closing = true;
    console.log(`> ${signal}: shutting down`);
    const force = setTimeout(() => process.exit(1), 10_000);
    force.unref();
    await game.close().catch(() => {});
    await new Promise<void>((r) => server.close(() => r()));
    await closeDb().catch(() => {});
    await closeRedis().catch(() => {});
    process.exit(0);
  };
  process.on("SIGTERM", () => void shutdown("SIGTERM"));
  process.on("SIGINT", () => void shutdown("SIGINT"));
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
