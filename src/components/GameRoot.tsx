"use client";

import dynamic from "next/dynamic";
import { useEffect } from "react";
import { Splash } from "./ui/Splash";

// The game shell touches window, WebGL, AudioContext and localStorage, so it never renders on the server.
const GameApp = dynamic(() => import("./GameApp"), { ssr: false, loading: () => <Splash progress={0.01} label="Loading" /> });

export default function GameRoot() {
  useEffect(() => {
    if (process.env.NODE_ENV === "production" && "serviceWorker" in navigator) {
      navigator.serviceWorker.register("/sw.js", { scope: "/", updateViaCache: "none" }).catch(() => {});
    }
    // block iOS pinch-zoom gestures that ignore user-scalable=no
    const stop = (e: Event) => e.preventDefault();
    document.addEventListener("gesturestart", stop);
    return () => document.removeEventListener("gesturestart", stop);
  }, []);
  return <GameApp />;
}
