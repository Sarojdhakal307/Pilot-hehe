import type * as THREE from "three";
import type { TerrainQuality } from "./chunks";

/** A terrain renderer: the classic chunk rings or the streamed true-scale world. */
export interface TerrainView {
  readonly group: THREE.Group;
  /** For compiling their programs before the first mesh arrives. */
  readonly materials: THREE.Material[];
  /** Fires once there is enough terrain to start. */
  onInitialReady: (() => void) | null;
  readonly initialProgress: number;
  setQuality(q: TerrainQuality): void;
  setSun(dir: THREE.Vector3): void;
  /** Called every frame with the camera, and the aircraft's ground speed vector for loading ahead. */
  update(camX: number, camZ: number, camY: number, velX: number, velZ: number): void;
  /** Changes whenever the nearby trees do. */
  readonly treeVersion: number;
  forEachTrees(fn: (t: Float32Array) => void): void;
  readonly visibleChunks: number;
  dispose(): void;
}
