'use client';

import type { ReactNode } from "react";
import { SpeakerProvider } from "./SpeakerProvider";
import { VoiceProvider } from "./VoiceProvider";

/**
 * Every provider under state/, around the whole site (app/layout.tsx). Add new ones here.
 * - speaker: may the page play sound? `useSpeaker()`
 * - voice: may it use the microphone? `useVoice()`
 */
export function AppProviders({ children }: { children: ReactNode }) {
  return (
    <SpeakerProvider>
      <VoiceProvider>{children}</VoiceProvider>
    </SpeakerProvider>
  );
}
