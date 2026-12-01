'use client';

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";

/**
 * Whether this page may play sound. Browsers keep a page silent until the visitor interacts with
 * it (a click, tap or key press): before that, sound is "blocked"; after, "allowed". The device's
 * own mute switch and volume are never visible to a web page, so "allowed" means the browser will
 * play it, not that it's audible.
 */
export type SpeakerStatus = "blocked" | "allowed";

type Speaker = {
  status: SpeakerStatus;
  /** The page's shared audio context, once sound is allowed: play everything through it. */
  audio: AudioContext | null;
  /** Ask to play sound. Call it from a click or key handler: the browser only allows it there. Resolves to whether it worked. */
  requestSpeaker: () => Promise<boolean>;
};

const SpeakerContext = createContext<Speaker | null>(null);

/** Firefox can say up front whether audio may start (`navigator.getAutoplayPolicy`); other browsers can't. */
type AutoplayNavigator = Navigator & { getAutoplayPolicy?: (type: "audiocontext") => "allowed" | "allowed-muted" | "disallowed" };

/** Already allowed: the visitor interacted earlier in this tab, or the browser says audio may start. */
function allowedAlready() {
  return navigator.userActivation?.hasBeenActive || (navigator as AutoplayNavigator).getAutoplayPolicy?.("audiocontext") === "allowed";
}

/**
 * Tracks whether sound is allowed, and turns it on at the visitor's first interaction anywhere on
 * the page (so most pages never need to ask). The audio context is made then, not before:
 * browsers warn about one made while sound is still blocked.
 */
export function SpeakerProvider({ children }: { children: ReactNode }) {
  const [status, setStatus] = useState<SpeakerStatus>("blocked");
  const [audio, setAudio] = useState<AudioContext | null>(null);
  const context = useRef<AudioContext | null>(null);

  const requestSpeaker = useCallback(async () => {
    context.current ??= new AudioContext();
    const ctx = context.current;
    if (ctx.state !== "running") {
      try {
        await ctx.resume();
      } catch {
        // Not in a click or key handler: still blocked.
      }
    }
    const ok = ctx.state === "running";
    setAudio(ctx);
    setStatus(ok ? "allowed" : "blocked");
    return ok;
  }, []);

  useEffect(() => {
    if (allowedAlready()) void requestSpeaker();
    // The first interaction allows sound: turn it on then.
    const events = ["pointerdown", "keydown", "touchend"] as const;
    const onFirst = () => {
      void requestSpeaker().then((ok) => {
        if (ok) events.forEach((type) => window.removeEventListener(type, onFirst, true));
      });
    };
    events.forEach((type) => window.addEventListener(type, onFirst, true));
    return () => events.forEach((type) => window.removeEventListener(type, onFirst, true));
  }, [requestSpeaker]);

  // The browser can suspend audio again (e.g. iOS after a phone call or the tab in the background).
  useEffect(() => {
    if (!audio) return;
    const onChange = () => setStatus(audio.state === "running" ? "allowed" : "blocked");
    audio.addEventListener("statechange", onChange);
    return () => audio.removeEventListener("statechange", onChange);
  }, [audio]);

  const value = useMemo(() => ({ status, audio, requestSpeaker }), [status, audio, requestSpeaker]);
  return <SpeakerContext.Provider value={value}>{children}</SpeakerContext.Provider>;
}

/** Whether this page may play sound, its audio context, and `requestSpeaker` to ask. Inside `<AppProviders>` only. */
export function useSpeaker(): Speaker {
  const speaker = useContext(SpeakerContext);
  if (!speaker) throw new Error("useSpeaker must be used inside <SpeakerProvider> (see state/AppProviders.tsx)");
  return speaker;
}
