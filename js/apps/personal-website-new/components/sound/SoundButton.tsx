'use client';

import { usePathname } from "next/navigation";
import { FiVolume2, FiVolumeX } from "react-icons/fi";
import { useSpeaker } from "@/state/SpeakerProvider";

/** The floor's lightest texture (a damp patch at the light pool's centre), so the button sits in with the ground. */
const COLOUR = "#8992a8";

/**
 * Sound on/off on every page (app/layout.tsx), above each site's own UI: off pauses the site's
 * audio; on asks the browser to play sound. Top left, except on the 2D site, whose navbar has its
 * logo there: bottom left.
 */
export default function SoundButton() {
  const { status, audio, requestSpeaker } = useSpeaker();
  const on = status === "allowed";
  const corner = usePathname().startsWith("/2d") ? "bottom-4" : "top-4";
  return (
    <button
      type="button"
      aria-label="Sound"
      aria-pressed={on}
      title={on ? "Sound on: click to turn off" : "Sound off: click to turn on"}
      onClick={() => void (on ? audio?.suspend() : requestSpeaker())}
      style={{ color: COLOUR }}
      className={`fixed left-4 ${corner} z-[60] flex cursor-pointer h-10 w-10 items-center justify-center rounded-full text-xl transition-opacity duration-200 focus-visible:outline-2 focus-visible:outline-current ${
        on ? "opacity-100" : "opacity-60 hover:opacity-100"
      }`}
    >
      {on ? <FiVolume2 /> : <FiVolumeX />}
    </button>
  );
}
