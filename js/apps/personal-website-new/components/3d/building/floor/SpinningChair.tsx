'use client';

import { useEffect, useMemo, useRef } from "react";
import { useFrame } from "@react-three/fiber";
import { Box3, Group, Vector3, type Mesh, type MeshStandardMaterial, type Object3D } from "three";
import { buildingConfig } from "../common/buildingConfig";
import { useSurface, type Surface } from "../common/interaction";

/** How a push spins it: the speed it starts at slows by this much a second (a fraction per second, as friction). */
const FRICTION = 1.5;
/** One push turns it about once round before it stops (its start speed / FRICTION). */
const PUSH = 2 * Math.PI * FRICTION;
/** Stopped below this (radians a second). */
const REST = 0.02;
/** Its lift in brightness while pointed at (it has no glow of its own for a button's highlight). */
const HOVER_EMISSIVE = 0.07;

/**
 * An office chair you can spin, as in the 2D site's server room: clicking it gives it a push, and
 * it turns about its gas lift (its footprint's middle) and slows to a stop, about once round.
 * Pushing it again while it turns adds to the spin.
 */
export function SpinningChair({ root, name }: { root: Object3D; name: string }) {
  // The chair as the click registry's key (only read here; it's turned through `rig` below).
  const target = useMemo(() => root.getObjectByName(name) ?? null, [root, name]);
  const rig = useRef<{ pivot: Group; material: MeshStandardMaterial | null } | null>(null);
  const speed = useRef(0);

  useEffect(() => {
    const chair = root.getObjectByName(name);
    const parent = chair?.parent;
    if (!chair || !parent) return;
    // Turn it about a pivot standing at its middle: its own origin isn't there.
    const box = new Box3().setFromObject(chair);
    const middle = new Vector3((box.min.x + box.max.x) / 2, box.min.y, (box.min.z + box.max.z) / 2);
    const pivot = new Group();
    pivot.name = `${name} pivot`;
    parent.add(pivot);
    parent.updateWorldMatrix(true, false);
    pivot.position.copy(parent.worldToLocal(middle));
    pivot.updateMatrixWorld();
    pivot.attach(chair);
    // Its own material, to light up while pointed at.
    const mesh = chair as Mesh;
    const original = mesh.material;
    const own = mesh.isMesh && !Array.isArray(original) ? (original as MeshStandardMaterial).clone() : null;
    if (own) mesh.material = own;
    rig.current = { pivot, material: own };
    return () => {
      parent.attach(chair); // where it stopped, as it turned
      parent.remove(pivot);
      if (own) {
        mesh.material = original;
        own.dispose();
      }
      rig.current = null;
      speed.current = 0;
    };
  }, [root, name]);

  const surface = useMemo<Surface>(
    () => ({
      hit: (e) =>
        e.distance <= buildingConfig.interaction.maxReach
          ? { key: "spin", label: "Spin the chair", activate: () => (speed.current += PUSH) }
          : null,
      setHovered: (key) => rig.current?.material?.emissive.setScalar(key ? HOVER_EMISSIVE : 0),
    }),
    [],
  );
  useSurface(target, surface);

  useFrame((_, delta) => {
    if (!rig.current || speed.current < REST) return;
    const dt = Math.min(delta, 0.1);
    rig.current.pivot.rotation.y += speed.current * dt;
    speed.current *= Math.exp(-FRICTION * dt);
  });

  return null;
}
