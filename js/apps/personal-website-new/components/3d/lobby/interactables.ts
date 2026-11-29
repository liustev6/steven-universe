import type { Object3D } from "three";
import { lobbyConfig, type Interactable } from "./lobbyConfig";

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
 * The objects that press each button, found once in the button's own GLB (the lift's in the
 * shell, the call button in the floor): each button, and the parts of its hit area, → the button.
 * Hits are matched by object, not name, so a parent that happens to share a button's name (a GLB's
 * top node, a collection) never makes everything under it clickable.
 */
export function pressTargetsFor(
  shell: Object3D,
  floor: Object3D,
  floorItems: Record<string, Interactable>,
  liftItems: Record<string, Interactable> = lobbyConfig.interactables,
) {
  const targets = new Map<Object3D, Object3D>();
  const add = (root: Object3D, items: Record<string, Interactable>) => {
    for (const [name, item] of Object.entries(items)) {
      const button = findBelow(root, name);
      if (!button) continue;
      targets.set(button, button);
      for (const extra of item.hitArea ?? []) {
        const part = findBelow(root, extra);
        if (part) targets.set(part, button);
      }
    }
  };
  add(shell, liftItems);
  add(floor, floorItems);
  return targets;
}

/**
 * The button pressed by hitting `object`: the nearest clickable ancestor (or the object itself),
 * or the button whose hit area it belongs to.
 */
export function findInteractable(object: Object3D | null, pressTargets: Map<Object3D, Object3D>): Object3D | null {
  for (let o = object; o; o = o.parent) {
    const button = pressTargets.get(o);
    if (button) return button;
  }
  return null;
}
