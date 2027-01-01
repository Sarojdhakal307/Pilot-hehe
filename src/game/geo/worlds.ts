// The worlds the game can load. "classic" is the 3x compressed map every mode, record and course
// is built on, and it must not change. "real" is Nepal at true scale.
import { mercatorProjection, type Projection } from "./projection";

export type WorldId = "classic" | "real";

export interface WorldProfile {
  id: WorldId;
  /** Terrain data to download, or null while the world has none and can't be played. */
  terrainUrl: string | null;
}

export const WORLDS: Record<WorldId, WorldProfile> = {
  classic: { id: "classic", terrainUrl: "/terrain/nepal-v1.bin" },
  // Phase R2 adds the data
  real: { id: "real", terrainUrl: null },
};

/** True-scale Nepal. The origin is mid-country; lengths are right to about 0.5% near Kathmandu and Everest. */
export const REAL_PROJECTION: Projection = mercatorProjection(84.2, 28.4, 27.8);

/** The real world only when it is asked for and has data; otherwise the classic one. */
export function chooseWorld(realWanted: boolean): WorldProfile & { terrainUrl: string } {
  const w = realWanted && WORLDS.real.terrainUrl ? WORLDS.real : WORLDS.classic;
  return w as WorldProfile & { terrainUrl: string };
}
