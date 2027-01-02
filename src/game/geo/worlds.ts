// The worlds the game can load. "classic" is the 3x compressed map every mode, record and course
// is built on, and it must not change. "real" is Nepal at true scale.
import { mercatorProjection, type Projection } from "./projection";

export type WorldId = "classic" | "real";

export interface WorldProfile {
  id: WorldId;
  /** What to download: the whole height map, or the tile manifest of a streamed world. */
  terrainUrl: string;
}

export const WORLDS: Record<WorldId, WorldProfile> = {
  classic: { id: "classic", terrainUrl: "/terrain/nepal-v1.bin" },
  // tiles made by scripts/build-world.mjs; the folder name is the data version
  real: { id: "real", terrainUrl: "/world/r6-1/manifest.json" },
};

/** True-scale Nepal. The origin is mid-country; lengths are right to about 0.5% near Kathmandu and Everest, and 3% in the far north. */
export const REAL_PROJECTION: Projection = mercatorProjection(84.2, 28.4, 27.8);

export function chooseWorld(realWanted: boolean): WorldProfile {
  return realWanted ? WORLDS.real : WORLDS.classic;
}
