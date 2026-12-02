'use client';

import { useEffect, useMemo, useRef } from "react";
import { Box3, Group, Vector3, type Object3D } from "three";
import { buildingConfig } from "../common/buildingConfig";
import { useSurface, type Surface } from "../common/interaction";

/** Radians it turns per pixel dragged (as the 2D site's server room's chair). */
const TURN_PER_PIXEL = 0.01;

/**
 * An office chair you can turn, as in the 2D site's server room: press on it and drag sideways,
 * and it swivels about its gas lift (its footprint's middle), following the pointer: drag right
 * and it turns anticlockwise seen from above (its near side goes right with the pointer). No
 * highlight: only its label while pointed at.
 */
export function SwivelChair({ root, name }: { root: Object3D; name: string }) {
  // The chair as the click registry's key (only read here; it's turned through `pivot` below).
  const target = useMemo(() => root.getObjectByName(name) ?? null, [root, name]);
  const pivot = useRef<Group | null>(null);

  useEffect(() => {
    const chair = root.getObjectByName(name);
    const parent = chair?.parent;
    if (!chair || !parent) return;
    // Turn it about a pivot standing at its middle: its own origin isn't there.
    const box = new Box3().setFromObject(chair);
    const middle = new Vector3((box.min.x + box.max.x) / 2, box.min.y, (box.min.z + box.max.z) / 2);
    const turner = new Group();
    turner.name = `${name} pivot`;
    parent.add(turner);
    parent.updateWorldMatrix(true, false);
    turner.position.copy(parent.worldToLocal(middle));
    turner.updateMatrixWorld();
    turner.attach(chair);
    pivot.current = turner;
    return () => {
      parent.attach(chair); // where it was left, as it was turned
      parent.remove(turner);
      pivot.current = null;
    };
  }, [root, name]);

  const surface = useMemo<Surface>(
    () => ({
      hit: (e) =>
        e.distance <= buildingConfig.interaction.maxReach
          ? {
              key: "turn",
              label: "Drag to turn the chair",
              drag: (dx) => {
                if (pivot.current) pivot.current.rotation.y += dx * TURN_PER_PIXEL;
              },
            }
          : null,
      setHovered: () => {}, // no highlight
    }),
    [],
  );
  useSurface(target, surface);

  return null;
}
