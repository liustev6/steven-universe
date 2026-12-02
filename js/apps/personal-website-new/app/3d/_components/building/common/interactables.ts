import type { Object3D } from "three";
import type { Interactable } from "./buildingConfig";

/**
 * A node by name, below `root` (never `root` itself): a GLB's top node is named after its Blender
 * scene ("Floor 1" → "Floor_1"), which can be a button's name too (the lift's Floor_1).
 */
function findBelow(root: Object3D, name: string): Object3D | null {
  for (const child of root.children) {
    const found = child.getObjectByName(name);
    if (found) return found;
  }
  return null;
}

/**
 * The objects that press each button in one GLB: each button, and the parts of its hit area, →
 * the button. The lift's buttons are looked up in the lift's GLB, a floor's in the floor's.
 * Hits are matched by object, not name, so a parent that happens to share a button's name (a
 * GLB's top node, a collection) never makes everything under it clickable.
 */
export function pressTargetsIn(root: Object3D, items: Record<string, Interactable>) {
  const targets = new Map<Object3D, Object3D>();
  for (const [name, item] of Object.entries(items)) {
    const button = findBelow(root, name);
    if (!button) continue;
    targets.set(button, button);
    for (const extra of item.hitArea ?? []) {
      const part = findBelow(root, extra);
      if (part) targets.set(part, button);
    }
  }
  return targets;
}

/**
 * The button pressed by hitting `object`: the nearest clickable ancestor (or the object itself),
 * or the button whose hit area it belongs to.
 */
export function findInteractable(object: Object3D | null, pressTargets: ReadonlyMap<Object3D, Object3D>): Object3D | null {
  for (let o = object; o; o = o.parent) {
    const button = pressTargets.get(o);
    if (button) return button;
  }
  return null;
}
