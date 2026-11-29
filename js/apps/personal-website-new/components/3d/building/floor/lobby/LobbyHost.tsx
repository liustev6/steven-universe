'use client';

import { useEffect, useRef } from "react";
import { useFrame } from "@react-three/fiber";
import { useGLTF } from "@react-three/drei";
import { AnimationClip, AnimationMixer } from "three";
import { HostLook } from "./hostLook";
import { buildingConfig } from "../../common/buildingConfig";

const { assets, host: hostConfig } = buildingConfig;

/**
 * The receptionist behind the desk (host.glb): loops its idle and looks at you, turning its body
 * when you walk too far round. Placed in Blender, so it only needs the lobby's offset.
 *
 * It's kept out of LobbyScene's clickable group on purpose: hit-testing an animated mesh means
 * posing all ~25k of its vertices on the CPU, and nothing about the host is clickable.
 */
export function LobbyHost() {
  const host = useGLTF(assets.host);
  const rig = useRef<{ mixer: AnimationMixer; look: HostLook } | null>(null);

  useEffect(() => {
    // Never hit-tested: posing all ~25k of its vertices on the CPU for every pointer move costs a
    // lot, and nothing about the host is clickable (it doesn't hide what's behind it either).
    host.scene.traverse((o) => {
      o.raycast = () => {};
    });
    const clip = AnimationClip.findByName(host.animations, hostConfig.idleClip);
    if (!clip) throw new Error(`Host clip "${hostConfig.idleClip}" is missing from the GLB`);
    const body = host.scene.getObjectByName(hostConfig.look.body);
    if (!body) throw new Error(`Host node "${hostConfig.look.body}" is missing from the GLB`);
    const mixer = new AnimationMixer(host.scene);
    mixer.clipAction(clip).play(); // loops by default; the clip's last pose matches its first
    rig.current = { mixer, look: new HostLook(body, hostConfig.look) };
    return () => {
      mixer.stopAllAction();
      mixer.uncacheRoot(host.scene);
      rig.current = null;
    };
  }, [host]);

  useFrame(({ camera }, delta) => {
    if (!rig.current) return;
    const dt = Math.min(delta, 0.1);
    rig.current.mixer.update(dt); // the idle pose...
    rig.current.look.update(dt, camera.position); // ...then turned to look at you
  });

  return <primitive object={host.scene} position={buildingConfig.worldOffset} />;
}
