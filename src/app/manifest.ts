import type { MetadataRoute } from "next";

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "Himal Jet — Nepal Flight Game",
    short_name: "Himal Jet",
    description: "Fly a fighter jet low over a real-elevation map of Nepal and visit the great himals.",
    start_url: "/play",
    scope: "/",
    display: "fullscreen",
    orientation: "landscape",
    background_color: "#0b1430",
    theme_color: "#0b1430",
    categories: ["games"],
    icons: [
      { src: "/icons/192", sizes: "192x192", type: "image/png", purpose: "any" },
      { src: "/icons/512", sizes: "512x512", type: "image/png", purpose: "any" },
      { src: "/icons/512", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
  };
}
