'use client';

import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { useFrame, useThree, type ThreeEvent } from "@react-three/fiber";
import type { Object3D } from "three";
import { findInteractable, pressTargetsIn } from "./interactables";
import { buildingConfig, type Interactable, type InteractionAction } from "./buildingConfig";
import { isPointerLocked, mouseUsesCrosshair } from "./PlayerControls";
import { giveOwnMaterial, setGlow } from "./prepareGlb";
import { pointerGrab } from "./pointerGrab";

const { interaction } = buildingConfig;

/** A clickable surface with its own spots, like the welcome board's tiles. */
export type Surface = {
  /**
   * What's under the pointer, if anything: a key, its label, and what clicking it does, or what
   * dragging it does (pressing on it grabs the pointer: moving it then drags this, not the view).
   */
  hit(e: ThreeEvent<PointerEvent | MouseEvent>): {
    key: string;
    label: string;
    activate?: () => void;
    drag?: (dxPixels: number) => void;
  } | null;
  /** Light up the spot with this key (or none). */
  setHovered(key: string | null): void;
};

/**
 * What can be pointed at and clicked right now: buttons and surfaces, added by whatever is
 * mounted (the lift, the floor you're on) and removed when it unmounts, so a floor that's gone
 * can't be clicked.
 */
type Registry = {
  /** Hit object → the button it presses. */
  targets: Map<Object3D, Object3D>;
  /** Button → what it is. */
  buttons: Map<Object3D, Interactable>;
  surfaces: Map<Object3D, Surface>;
};

const RegistryContext = createContext<Registry | null>(null);

function useRegistry() {
  const registry = useContext(RegistryContext);
  if (!registry) throw new Error("Clickable things must be inside <Interactive>");
  return registry;
}

/** Make the buttons in `items` clickable, looked up in this GLB (`root`), while mounted. */
export function useButtons(root: Object3D, items: Record<string, Interactable>) {
  const registry = useRegistry();
  useEffect(() => {
    const targets = pressTargetsIn(root, items);
    const buttons = new Set(targets.values());
    for (const [part, button] of targets) registry.targets.set(part, button);
    for (const button of buttons) {
      giveOwnMaterial(button);
      registry.buttons.set(button, items[button.name]);
    }
    return () => {
      for (const part of targets.keys()) registry.targets.delete(part);
      for (const button of buttons) registry.buttons.delete(button);
    };
  }, [registry, root, items]);
}

/** Make a surface (e.g. the welcome board's mesh) clickable while mounted. */
export function useSurface(object: Object3D | null, surface: Surface | null) {
  const registry = useRegistry();
  useEffect(() => {
    if (!object || !surface) return;
    registry.surfaces.set(object, surface);
    return () => {
      registry.surfaces.delete(object);
    };
  }, [registry, object, surface]);
}

/**
 * The building's clickable world: everything inside is hit-tested, and the nearest hit wins
 * (walls hide buttons behind them). Buttons glow and show their label while pointed at; a mouse
 * aims with the crosshair while captured, touch taps directly.
 */
export function Interactive({
  hover,
  onHoverChange,
  onHoverAction,
  onAction,
  children,
}: {
  /**
   * Track what the pointer is over (glow + label). Off for touch, which has no hover: without
   * hover handlers, R3F skips hit-testing on every finger move and only tests taps.
   */
  hover: boolean;
  onHoverChange: (label: string | null) => void;
  /** A button started being pointed at (to get ready for it, e.g. download its floor). */
  onHoverAction?: (action: InteractionAction) => void;
  onAction: (action: InteractionAction) => void;
  children: ReactNode;
}) {
  const [registry] = useState<Registry>(() => ({ targets: new Map(), buttons: new Map(), surfaces: new Map() }));
  // three.js objects are read through get() so they're mutated outside React's render.
  const get = useThree((s) => s.get);
  const hovered = useRef<Object3D | null>(null);
  const hoveredSurface = useRef<{ surface: Surface; key: string } | null>(null);
  const hoverLabel = useRef<string | null>(null);
  /** The last pointer was a mouse (aims with the crosshair) rather than touch (taps). */
  const usingMouse = useRef(true);
  /** The current press may click (not the click that captures the mouse). */
  const armed = useRef(false);

  /** What's pointed at: a button (it glows) or a spot on a surface (it lights up), or nothing. */
  const setHovered = (button: Object3D | null, spot: { surface: Surface; key: string; label: string } | null = null) => {
    const prev = hovered.current;
    if (prev !== button) {
      if (prev) setGlow(prev, false);
      if (button) setGlow(button, true);
      hovered.current = button;
      const item = button ? registry.buttons.get(button) : undefined;
      if (item) onHoverAction?.(item.action);
    }
    const prevSpot = hoveredSurface.current;
    if (prevSpot && (prevSpot.surface !== spot?.surface || prevSpot.key !== spot?.key)) prevSpot.surface.setHovered(null);
    if (spot) spot.surface.setHovered(spot.key);
    hoveredSurface.current = spot ? { surface: spot.surface, key: spot.key } : null;
    const label = button ? (registry.buttons.get(button)?.label ?? null) : (spot?.label ?? null);
    if (label !== hoverLabel.current) {
      hoverLabel.current = label;
      onHoverChange(label);
    }
  };

  useFrame(({ events, gl }) => {
    // Re-aim every frame while a mouse is aiming (captured, or dragging when capture is refused),
    // so walking with the keys updates what's under the crosshair or cursor, and its reach.
    // Once a captured mouse is released (Esc), nothing is aimed at.
    if (isPointerLocked(gl.domElement) || (usingMouse.current && !mouseUsesCrosshair())) events.update?.();
    else if (usingMouse.current && (hovered.current || hoveredSurface.current)) setHovered(null);
    // A button can go away while pointed at (its floor unmounted): let go of it.
    if (hovered.current && !registry.buttons.has(hovered.current)) setHovered(null);
  });

  // Clear the glow if this unmounts while something is pointed at.
  useEffect(
    () => () => {
      if (hovered.current) setGlow(hovered.current, false);
    },
    [],
  );

  /** What the pointer is over and within reach of: a spot on a surface, or a button. */
  const aimAt = (e: ThreeEvent<PointerEvent | MouseEvent>) => {
    const surface = registry.surfaces.get(e.object);
    if (surface) {
      const spot = surface.hit(e);
      return { button: null, spot: spot ? { ...spot, surface } : null };
    }
    const button = findInteractable(e.object, registry.targets);
    return { button: button && e.distance <= interaction.maxReach ? button : null, spot: null };
  };

  // A mouse aims with the crosshair, so it only interacts while captured; touch (and a mouse the
  // browser won't capture) clicks directly.
  const canAim = (e: ThreeEvent<PointerEvent>) =>
    e.pointerType !== "mouse" || !mouseUsesCrosshair() || isPointerLocked(get().gl.domElement);

  // Only the nearest hit counts (stopPropagation), so walls hide buttons behind them.
  const onPointerMove = (e: ThreeEvent<PointerEvent>) => {
    e.stopPropagation();
    usingMouse.current = e.pointerType === "mouse";
    if (!canAim(e)) return setHovered(null);
    const { button, spot } = aimAt(e);
    setHovered(button, spot);
  };
  const onPointerOut = () => setHovered(null);
  const onPointerDown = (e: ThreeEvent<PointerEvent>) => {
    e.stopPropagation();
    usingMouse.current = e.pointerType === "mouse";
    armed.current = canAim(e);
    // Pressing on something draggable grabs the pointer until it's let go (PlayerControls).
    if (armed.current) pointerGrab.drag = aimAt(e).spot?.drag ?? null;
  };
  const onClick = (e: ThreeEvent<MouseEvent>) => {
    e.stopPropagation();
    if (!armed.current) return; // the click that captured the mouse
    if (e.delta > interaction.clickTolerancePx) return; // that was a drag (to look around, or a grab)
    const { button, spot } = aimAt(e);
    if (spot) spot.activate?.();
    else if (button) {
      const item = registry.buttons.get(button);
      if (item) onAction(item.action);
    }
  };

  return (
    <RegistryContext.Provider value={registry}>
      <group
        onPointerMove={hover ? onPointerMove : undefined}
        onPointerOut={hover ? onPointerOut : undefined}
        onPointerDown={onPointerDown}
        onClick={onClick}
      >
        {children}
      </group>
    </RegistryContext.Provider>
  );
}
