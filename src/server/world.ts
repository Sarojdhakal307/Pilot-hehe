// Serves the Real Nepal map tiles (/world/...) from a folder next to the app, outside the build and
// the Docker image. Made by scripts/build-world.mjs.
import { createReadStream } from "node:fs";
import { stat } from "node:fs/promises";
import type { IncomingMessage, ServerResponse } from "node:http";
import path from "node:path";

// version/manifest.json or version/z/x/y.bin and nothing else, so a request can't leave the folder
const FILE = /^\/world\/([a-z0-9-]{1,32}\/(?:manifest\.json|\d{1,2}\/\d{1,5}\/\d{1,5}\.bin))$/;

export function worldFile(url: string | undefined): string | null {
  return FILE.exec((url ?? "").split("?")[0])?.[1] ?? null;
}

/** True when the request was for the map (and has been answered). */
export async function serveWorld(req: IncomingMessage, res: ServerResponse, root: string): Promise<boolean> {
  if (!req.url?.startsWith("/world/")) return false;
  const rel = worldFile(req.url);
  const file = rel && (req.method === "GET" || req.method === "HEAD") ? path.join(root, rel) : null;
  const info = file ? await stat(file).catch(() => null) : null;
  if (!file || !info?.isFile()) {
    res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" });
    res.end("Not found");
    return true;
  }
  res.writeHead(200, {
    "Content-Type": file.endsWith(".json") ? "application/json" : "application/octet-stream",
    "Content-Length": info.size,
    // the folder name is the version, so files never change
    "Cache-Control": "public, max-age=31536000, immutable",
  });
  if (req.method === "HEAD") res.end();
  else createReadStream(file).on("error", () => res.destroy()).pipe(res);
  return true;
}
