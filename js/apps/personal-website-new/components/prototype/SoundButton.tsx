'use client';

import { FiVolume2, FiVolumeX } from "react-icons/fi";
import { useSpeaker } from "@/state/SpeakerProvider";

/** The floor's lightest texture (a damp patch at the light pool's centre), so the button sits in with the ground. */
const COLOUR = "#8992a8";

/** Sound on/off, top left: off pauses the page's audio; on asks the browser to play sound. */
export default function SoundButton() {
  const { status, audio, requestSpeaker } = useSpeaker();
  const on = status === "allowed";
  return (
    <button
      type="button"
      aria-label="Sound"
      aria-pressed={on}
      title={on ? "Sound on: click to turn off" : "Sound off: click to turn on"}
      onClick={() => void (on ? audio?.suspend() : requestSpeaker())}
      style={{ color: COLOUR }}
      className={`absolute left-4 top-4 z-10 flex h-10 w-10 items-center justify-center rounded-full text-xl transition-opacity duration-200 focus-visible:outline-2 focus-visible:outline-current ${
        on ? "opacity-100" : "opacity-60 hover:opacity-100"
      }`}
    >
      {on ? <FiVolume2 /> : <FiVolumeX />}
    </button>
  );
}
