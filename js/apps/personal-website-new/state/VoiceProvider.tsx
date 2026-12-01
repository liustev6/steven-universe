'use client';

import { createContext, useCallback, useContext, useEffect, useMemo, useState, useSyncExternalStore, type ReactNode } from "react";

/**
 * Whether this site may use the microphone:
 * - "prompt": not decided yet; asking shows the browser's prompt
 * - "granted" / "denied": the visitor's answer (denied can only be undone in the browser's site settings)
 * - "unsupported": no microphone access here (an old browser, or a page not on https or localhost)
 */
export type VoicePermission = "prompt" | "granted" | "denied" | "unsupported";

type Voice = {
  permission: VoicePermission;
  /** Ask for the microphone (shows the browser's prompt if not decided yet). Resolves to whether it's granted. */
  requestVoice: () => Promise<boolean>;
};

const VoiceContext = createContext<Voice | null>(null);

const canAsk = () => Boolean(navigator.mediaDevices?.getUserMedia);
const never = () => () => {};

/**
 * Tracks the microphone permission, including changes the visitor makes in the browser's site
 * settings. Some browsers (Firefox) can't report it up front: then it reads "prompt" until asked.
 */
export function VoiceProvider({ children }: { children: ReactNode }) {
  const [answer, setAnswer] = useState<Exclude<VoicePermission, "unsupported">>("prompt");
  // Fixed for the page's life; the server render assumes it's there.
  const supported = useSyncExternalStore(never, canAsk, () => true);
  const permission: VoicePermission = supported ? answer : "unsupported";

  useEffect(() => {
    if (!canAsk()) return;
    let status: PermissionStatus | null = null;
    let cancelled = false;
    const update = () => {
      if (status) setAnswer(status.state);
    };
    navigator.permissions
      ?.query({ name: "microphone" as PermissionName })
      .then((s) => {
        if (cancelled) return;
        status = s;
        update();
        s.addEventListener("change", update);
      })
      .catch(() => {
        // This browser can't report it: stays "prompt" until asked.
      });
    return () => {
      cancelled = true;
      status?.removeEventListener("change", update);
    };
  }, []);

  const requestVoice = useCallback(async () => {
    if (!canAsk()) return false;
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      // Only the permission was wanted here: let the microphone go straight away.
      stream.getTracks().forEach((track) => track.stop());
      setAnswer("granted");
      return true;
    } catch (error) {
      // Refused (now or before). Other failures, like no microphone plugged in, leave the permission as it was.
      if (error instanceof DOMException && error.name === "NotAllowedError") setAnswer("denied");
      return false;
    }
  }, []);

  const value = useMemo(() => ({ permission, requestVoice }), [permission, requestVoice]);
  return <VoiceContext.Provider value={value}>{children}</VoiceContext.Provider>;
}

/** The microphone permission, and `requestVoice` to ask for it. Inside `<AppProviders>` only. */
export function useVoice(): Voice {
  const voice = useContext(VoiceContext);
  if (!voice) throw new Error("useVoice must be used inside <VoiceProvider> (see state/AppProviders.tsx)");
  return voice;
}
