'use client';

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";

type Music = {
  /** Whether the background music is playing. Off until the visitor turns it on. */
  playing: boolean;
  /** The music's own audio context, made the first time it's turned on; the music plays through it. */
  audio: AudioContext | null;
  /** Turn the music on or off. Call it from a click or key handler: browsers only allow sound to start there. */
  toggle: () => Promise<void>;
};

const MusicContext = createContext<Music | null>(null);

/**
 * The site's background music, and only that (other sounds, like a voice, get their own): off on
 * every visit until the visitor turns it on, then on from page to page until they turn it off.
 * Off pauses its audio context, so the music picks up where it stopped. If the browser pauses it
 * (iOS during a call, say), it reads as off and the visitor can turn it on again.
 */
export function MusicProvider({ children }: { children: ReactNode }) {
  const [playing, setPlaying] = useState(false);
  const [audio, setAudio] = useState<AudioContext | null>(null);
  const context = useRef<AudioContext | null>(null);

  const toggle = useCallback(async () => {
    const ctx = context.current;
    if (ctx?.state === "running") {
      await ctx.suspend();
    } else {
      context.current ??= new AudioContext();
      try {
        await context.current.resume();
      } catch {
        // Not in a click or key handler: stays off.
      }
      setAudio(context.current);
    }
    setPlaying(context.current?.state === "running");
  }, []);

  useEffect(() => {
    if (!audio) return;
    const onChange = () => setPlaying(audio.state === "running");
    audio.addEventListener("statechange", onChange);
    return () => audio.removeEventListener("statechange", onChange);
  }, [audio]);

  const value = useMemo(() => ({ playing, audio, toggle }), [playing, audio, toggle]);
  return <MusicContext.Provider value={value}>{children}</MusicContext.Provider>;
}

/** The background music: whether it's playing, its audio context, and `toggle`. Inside `<AppProviders>` only. */
export function useMusic(): Music {
  const music = useContext(MusicContext);
  if (!music) throw new Error("useMusic must be used inside <MusicProvider> (see state/AppProviders.tsx)");
  return music;
}
