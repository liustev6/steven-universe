'use client';

import { useSyncExternalStore } from "react";
import { isMoveKey } from "./PlayerControls";

/** Remembered once the visitor has walked, so a return visit doesn't show the hint again. */
const STORAGE_KEY = "steven-universe:walked";

const readWalked = () => {
  try {
    return window.localStorage.getItem(STORAGE_KEY) === "1";
  } catch {
    return false; // storage blocked (private mode, embeds): show it this visit
  }
};

let walked: boolean | null = null;
const getWalked = () => (walked ??= readWalked());

/** Listens for the first movement key, then stops listening. */
function subscribeWalked(onChange: () => void) {
  if (getWalked()) return () => {};
  const down = (e: KeyboardEvent) => {
    if (!isMoveKey(e)) return;
    walked = true;
    try {
      window.localStorage.setItem(STORAGE_KEY, "1");
    } catch {
      // not remembered past this visit; fine
    }
    window.removeEventListener("keydown", down);
    onChange();
  };
  window.addEventListener("keydown", down);
  return () => window.removeEventListener("keydown", down);
}

function Key({ children }: { children: string }) {
  return (
    <kbd className="flex h-[18px] w-[18px] items-center justify-center rounded border border-white/30 font-sans text-[10px] leading-none">
      {children}
    </kbd>
  );
}

/**
 * "WASD to move", beside the mouse hint, until the visitor first walks (WASD or an arrow key);
 * then it fades out and stays gone, on later visits too. The keys are drawn as a keyboard's
 * cluster: W over A S D.
 */
export function MoveHint() {
  // On the server (and the first render), as if already walked: nothing flashes before hydration.
  const hasWalked = useSyncExternalStore(subscribeWalked, getWalked, () => true);
  return (
    <p
      aria-hidden={hasWalked}
      className={`pointer-events-none flex items-center gap-2 rounded-lg bg-black/45 px-3 py-1.5 text-xs text-white/85 backdrop-blur transition-opacity duration-500 ${
        hasWalked ? "opacity-0" : "opacity-100"
      }`}
    >
      <span className="flex flex-col items-center gap-0.5" aria-label="W A S D">
        <Key>W</Key>
        <span className="flex gap-0.5">
          <Key>A</Key>
          <Key>S</Key>
          <Key>D</Key>
        </span>
      </span>
      to move
    </p>
  );
}
