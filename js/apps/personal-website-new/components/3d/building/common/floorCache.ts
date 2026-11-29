import { useGLTF } from "@react-three/drei";
import type { Material, Mesh, Object3D, Texture } from "three";
import type { FloorConfig, FloorId } from "../floor/floors";

/**
 * Which floors stay in memory: the last `keep` floors visited (the one you're on, and the one
 * before, so going back is instant). Older ones are dropped: `visit` says which.
 */
export class FloorCache {
  private recent: FloorId[] = [];

  constructor(private readonly keep: number) {}

  /** You're now on `floor`: the floors that should go (none until more than `keep` were visited). */
  visit(floor: FloorId): FloorId[] {
    this.recent = [floor, ...this.recent.filter((f) => f !== floor)];
    const drop = this.recent.slice(this.keep);
    this.recent = this.recent.slice(0, this.keep);
    return drop;
  }
}

/** Each floor's GLB scene, once it has loaded (to free it later). */
const scenes = new Map<FloorId, Object3D>();

export const rememberFloorScene = (floor: FloorId, scene: Object3D) => scenes.set(floor, scene);

/**
 * Free a floor that isn't mounted any more: its geometry, materials and textures on the GPU, and
 * its GLB in drei's cache (it downloads again if you go back). Its host goes with it.
 */
export function disposeFloor(floor: FloorConfig, hostAsset: string) {
  scenes.get(floor.id)?.traverse((o) => {
    const mesh = o as Mesh;
    if (!mesh.isMesh) return;
    mesh.geometry.dispose();
    for (const material of ([] as Material[]).concat(mesh.material)) {
      for (const value of Object.values(material)) {
        if ((value as Texture | null)?.isTexture) (value as Texture).dispose();
      }
      material.dispose();
    }
  });
  scenes.delete(floor.id);
  useGLTF.clear(floor.asset);
  if (floor.host) useGLTF.clear(hostAsset);
}
