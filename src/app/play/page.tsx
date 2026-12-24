import type { Metadata } from "next";
import GameRoot from "@/components/GameRoot";

export const metadata: Metadata = {
  title: "Play · Himal Jet",
  description: "Fly a fighter jet over a real-elevation map of Nepal: free flight, races, co-op strikes and dogfights.",
};

export default function Play() {
  return <GameRoot />;
}
