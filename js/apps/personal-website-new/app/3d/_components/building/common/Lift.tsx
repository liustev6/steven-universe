'use client';

import { useEffect, useState, type RefObject } from "react";
import { useFrame, useThree } from "@react-three/fiber";
import { useGLTF } from "@react-three/drei";
import { DoorAutomation } from "./doorAutomation";
import { DoorController } from "./doorController";
import { LIFT_FLOORS } from "../floor/floors";
import { useButtons } from "./interaction";
import type { LiftScreenState } from "./liftScreenPainter";
import { buildingConfig, type Interactable } from "./buildingConfig";
import { prepareGlb } from "./prepareGlb";
import { useLiftScreen } from "./useLiftScreen";

const { assets, door: doorConfig, player } = buildingConfig;

useGLTF.preload(assets.shell);

/** The lift's buttons, its floor buttons named after the floors that are built. */
const LIFT_BUTTONS: Record<string, Interactable> = Object.fromEntries(
  Object.entries(buildingConfig.interactables).map(([name, item]) => {
    if (item.action.type !== "floor") return [name, item];
    const n = item.action.floor;
    const floor = LIFT_FLOORS.find((f) => f.number === n);
    const label = floor ? `Floor ${n} · ${floor.name}${floor.built ? "" : " (coming soon)"}` : `Floor ${n}`;
    return [name, { ...item, label }];
  }),
);

/**
 * The lift (shell.glb): the car, its sliding doors and their controller, and its buttons. It's
 * the same on every floor and stays mounted while floors change round it.
 *
 * The doors open on their own as you walk up (DoorAutomation), except while the building is
 * changing floor (`busyRef`): then the floor manager works them.
 */
export function Lift({
  doorRef,
  automationRef,
  busyRef,
  screenRef,
  onLoaded,
}: {
  doorRef: RefObject<DoorController | null>;
  /** The door's automation, for the building to hold it open (on arriving at a floor). */
  automationRef: RefObject<DoorAutomation | null>;
  busyRef: RefObject<boolean>;
  /** What the control screen shows (the building keeps it up to date). */
  screenRef: RefObject<LiftScreenState | null>;
  onLoaded: () => void;
}) {
  const shell = useGLTF(assets.shell);
  // three.js objects are read through get() so they're mutated outside React's render.
  const get = useThree((s) => s.get);
  prepareGlb(shell.scene, { maxAnisotropy: get().gl.capabilities.getMaxAnisotropy(), glbLights: false });
  useButtons(shell.scene, LIFT_BUTTONS);
  useLiftScreen(shell.scene, screenRef);
  const [automation] = useState(() => new DoorAutomation({ ...doorConfig, playerRadius: player.radius }));
  useEffect(() => {
    automationRef.current = automation;
    return () => {
      automationRef.current = null;
    };
  }, [automation, automationRef]);

  useEffect(() => {
    const door = new DoorController(shell.scene, shell.animations, doorConfig);
    doorRef.current = door;
    return () => {
      door.dispose();
      doorRef.current = null;
    };
  }, [shell, doorRef]);

  useEffect(() => onLoaded(), [onLoaded]);

  useFrame(({ camera }, delta) => {
    const door = doorRef.current;
    if (!door) return;
    const dt = Math.min(delta, 0.1);
    if (!busyRef.current) automation.update(dt, { x: camera.position.x, z: camera.position.z }, door);
    door.update(dt);
  });

  return <primitive object={shell.scene} position={buildingConfig.worldOffset} />;
}
