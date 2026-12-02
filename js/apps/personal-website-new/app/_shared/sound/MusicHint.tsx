'use client';

import { FiVolume2, FiVolumeX } from "react-icons/fi";
import { useMusic } from "@/app/_shared/state/MusicProvider";

/**
 * Background music on/off in the 3D site, as one of its hints at the top right (the same dark
 * glass pill as "Click to look around"), clickable while the mouse is free.
 */
export default function MusicHint() {
  const { playing, toggle } = useMusic();
  return (
    <button
      type="button"
      aria-label="Background music"
      aria-pressed={playing}
      onClick={() => void toggle()}
      className="pointer-events-auto flex cursor-pointer items-center gap-1.5 rounded-lg bg-black/45 px-3 py-2 text-xs text-white/85 backdrop-blur transition-colors hover:bg-black/60 focus-visible:outline-2 focus-visible:outline-white/70"
    >
      {playing ? <FiVolume2 className="text-sm" /> : <FiVolumeX className="text-sm" />}
      {playing ? "Music on" : "Music off"}
    </button>
  );
}
