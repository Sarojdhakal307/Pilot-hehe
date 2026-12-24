import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // the Docker build sets NEXT_OUTPUT=standalone: only the traced node_modules files are shipped
  output: process.env.NEXT_OUTPUT === "standalone" ? "standalone" : undefined,
  // no next/image in this app: keeps sharp out of the standalone trace
  images: { unoptimized: true },
  reactStrictMode: true,
  poweredByHeader: false,
  compress: true,
  // invite links from before the game moved to /play (the query string is carried over)
  redirects: async () => [
    { source: "/", has: [{ type: "query", key: "room" }], destination: "/play", permanent: false },
    // the help page lives at /guide
    { source: "/help", destination: "/guide", permanent: false },
  ],
  headers: async () => [
    {
      // terrain data is versioned by filename, so it can be cached forever
      source: "/terrain/:file*",
      headers: [
        { key: "Cache-Control", value: "public, max-age=31536000, immutable" },
        { key: "Content-Type", value: "application/octet-stream" },
      ],
    },
    {
      // the service worker must always be revalidated so updates roll out
      source: "/sw.js",
      headers: [
        { key: "Cache-Control", value: "no-cache, no-store, must-revalidate" },
        { key: "Service-Worker-Allowed", value: "/" },
      ],
    },
  ],
};

export default nextConfig;
