'use client';

import { usePathname } from "next/navigation";
import { FiVolume2, FiVolumeX } from "react-icons/fi";
import { useMusic } from "@/app/_shared/state/MusicProvider";

/** The floor's lightest texture (a damp patch at the light pool's centre), so the button sits in with the ground. */
const COLOUR = "#8992a8";

/**
 * Background music on/off, bottom left (app/layout.tsx): on the landing page, the 2.5D site and
 * the 2D site. The 3D site has its own, among its hints at the top right (MusicHint).
 */
export default function MusicButton() {
  const { playing, toggle } = useMusic();
  const pathname = usePathname();
  if (pathname.startsWith("/3d")) return null;
  return (
    <button
      type="button"
      aria-label="Background music"
      aria-pressed={playing}
      title={playing ? "Music on: click to turn off" : "Music off: click to turn on"}
      onClick={() => void toggle()}
      style={{ color: COLOUR }}
      className={`fixed bottom-4 left-4 z-[60] flex h-10 w-10 cursor-pointer items-center justify-center rounded-full text-xl transition-opacity duration-200 focus-visible:outline-2 focus-visible:outline-current ${
        playing ? "opacity-100" : "opacity-60 hover:opacity-100"
      }`}
    >
      {playing ? <FiVolume2 /> : <FiVolumeX />}
    </button>
  );
}
