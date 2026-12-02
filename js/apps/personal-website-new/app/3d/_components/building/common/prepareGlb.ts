import { DoubleSide, type Light, type Mesh, type MeshStandardMaterial, type Object3D, type SpotLight, type Texture } from "three";
import { buildingConfig } from "./buildingConfig";

const { render, interaction } = buildingConfig;

/** GLB scenes are cached and shared, so they're prepared once, not once per mount. */
const prepared = new WeakSet<Object3D>();

/**
 * Get a GLB ready for the web, once: light units, which GLB lights are on, sharper textures at an
 * angle, and the Blender-only parts (meshes that are only for Blender, shadow-only meshes, lights
 * that cast shadows).
 */
export function prepareGlb(
  root: Object3D,
  {
    maxAnisotropy,
    glbLights,
    hidden = [],
    shadowOnly = [],
    shadowLights = [],
  }: {
    maxAnisotropy: number;
    glbLights: boolean;
    hidden?: string[];
    shadowOnly?: string[];
    shadowLights?: string[];
  },
) {
  if (prepared.has(root)) return;
  prepared.add(root);
  const anisotropy = Math.min(render.textureAnisotropy, maxAnisotropy);
  // Blender-only meshes go entirely: hidden would still catch clicks.
  for (const name of hidden) root.getObjectByName(name)?.removeFromParent();
  if (shadowLights.length) {
    root.traverse((o) => {
      if ((o as Mesh).isMesh) o.receiveShadow = true;
    });
    for (const name of shadowOnly) {
      root.getObjectByName(name)?.traverse((o) => {
        const mesh = o as Mesh;
        if (!mesh.isMesh) return;
        // Not drawn, not clickable, but in the shadow map (from either side: it's a flat frame).
        const material = (mesh.material as MeshStandardMaterial).clone();
        material.colorWrite = false;
        material.depthWrite = false;
        material.side = DoubleSide;
        material.shadowSide = DoubleSide;
        mesh.material = material;
        mesh.castShadow = true;
        mesh.receiveShadow = false;
        mesh.raycast = () => {};
      });
    }
    for (const name of shadowLights) {
      root.getObjectByName(name)?.traverse((o) => {
        const spot = o as SpotLight;
        if (!spot.isSpotLight) return;
        spot.castShadow = true;
        spot.shadow.mapSize.set(1024, 1024);
        spot.shadow.camera.near = 0.05;
        spot.shadow.camera.far = 12;
        spot.shadow.bias = -0.0005;
      });
    }
  }
  root.traverse((o) => {
    if ((o as Light).isLight) {
      (o as Light).intensity *= render.glbLightScale;
      o.visible = glbLights; // an invisible light costs nothing: three.js leaves it out of the shaders
    }
    const material = (o as Mesh).material as MeshStandardMaterial | undefined;
    if ((o as Mesh).isMesh && material) {
      for (const value of Object.values(material)) {
        if ((value as Texture | null)?.isTexture) (value as Texture).anisotropy = anisotropy;
      }
    }
  });
}

/** Buttons whose material is already their own (see giveOwnMaterial). */
const ownMaterial = new WeakSet<Object3D>();

/**
 * Give a button its own material, so its hover glow doesn't light up everything that shares it
 * (the floor buttons share the lift screen's material).
 */
export function giveOwnMaterial(button: Object3D) {
  if (ownMaterial.has(button)) return;
  ownMaterial.add(button);
  button.traverse((o) => {
    const mesh = o as Mesh;
    if (!mesh.isMesh) return;
    const material = (mesh.material as MeshStandardMaterial).clone();
    material.userData.baseEmissiveIntensity = material.emissiveIntensity;
    mesh.material = material;
  });
}

/** A button's hover glow. */
export function setGlow(target: Object3D, on: boolean) {
  target.traverse((o) => {
    const material = (o as Mesh).material as MeshStandardMaterial | undefined;
    if (!(o as Mesh).isMesh || !material || material.userData.baseEmissiveIntensity === undefined) return;
    const base = material.userData.baseEmissiveIntensity as number;
    material.emissiveIntensity = on ? base * interaction.hoverGlow : base;
  });
}
