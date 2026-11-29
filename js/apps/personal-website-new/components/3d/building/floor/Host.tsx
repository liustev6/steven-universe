'use client';

import { useEffect, useRef } from "react";
import { useFrame } from "@react-three/fiber";
import { useGLTF } from "@react-three/drei";
import { AnimationClip, AnimationMixer, Quaternion, Vector3, type Object3D } from "three";
import { buildingConfig } from "../common/buildingConfig";
import type { HostPlacement } from "./floors";
import { HostLook } from "./hostLook";

const { assets, host: hostConfig } = buildingConfig;
const UP = new Vector3(0, 1, 0);
const ACROSS = new Vector3(1, 0, 0);
/** Props in host.glb (Blender: parented to the host's bones), shown only where a floor lists them. */
const PROPS = ["Host_camera"];

/** The rig's transform as exported (where Blender placed it in the lobby), to put it back. */
const exported = new WeakMap<Object3D, { position: Vector3; quaternion: Quaternion }>();

/**
 * The host (host.glb), as a floor places it (floors.ts): the receptionist behind the lobby's desk,
 * looking at you; sitting on the theatre's sofa, watching the screen; lying on the server room's
 * bed; the gallery's photographer. One GLB, cached and shared: whichever floor you're on moves its
 * rig into place and plays its clip (Idle, Sit, LieBed, Photo: one NLA track each in Blender).
 *
 * Never hit-tested: posing all ~25k of its vertices on the CPU for every pointer move costs a lot,
 * and nothing about the host is clickable (it doesn't hide what's behind it either).
 */
export function Host({ placement, offset }: { placement: HostPlacement; offset: [number, number, number] }) {
  const host = useGLTF(assets.host);
  const rig = useRef<{ mixer: AnimationMixer; look: HostLook | null } | null>(null);

  useEffect(() => {
    host.scene.traverse((o) => {
      o.raycast = () => {};
    });
    const body = host.scene.getObjectByName(hostConfig.look.body);
    if (!body) throw new Error(`Host node "${hostConfig.look.body}" is missing from the GLB`);
    if (!exported.has(body)) exported.set(body, { position: body.position.clone(), quaternion: body.quaternion.clone() });
    // Where this floor wants it (as its Blender copy stands), or where Blender placed it.
    if (placement.rig) {
      body.position.set(...placement.rig.position);
      // Pitch first, then yaw: Blender's XYZ order (its Z is Y here).
      const pitch = new Quaternion().setFromAxisAngle(ACROSS, ((placement.rig.pitchDegrees ?? 0) * Math.PI) / 180);
      body.quaternion.setFromAxisAngle(UP, (placement.rig.yawDegrees * Math.PI) / 180).multiply(pitch);
    } else {
      const { position, quaternion } = exported.get(body)!;
      body.position.copy(position);
      body.quaternion.copy(quaternion);
    }
    for (const name of PROPS) {
      const prop = host.scene.getObjectByName(name);
      if (prop) prop.visible = placement.props?.includes(name) ?? false;
    }
    const clip = AnimationClip.findByName(host.animations, placement.clip);
    if (!clip) throw new Error(`Host clip "${placement.clip}" is missing from the GLB`);
    const mixer = new AnimationMixer(host.scene);
    mixer.clipAction(clip).play(); // loops by default; the clip's last pose matches its first
    rig.current = { mixer, look: placement.look ? new HostLook(body, { ...hostConfig.look, ...placement.lookTuning }) : null };
    return () => {
      mixer.stopAllAction();
      mixer.uncacheRoot(host.scene);
      rig.current = null;
    };
  }, [host, placement]);

  useFrame(({ camera }, delta) => {
    if (!rig.current) return;
    const dt = Math.min(delta, 0.1);
    rig.current.mixer.update(dt); // the clip's pose...
    rig.current.look?.update(dt, camera.position); // ...then turned to look at you
  });

  return <primitive object={host.scene} position={offset} />;
}
