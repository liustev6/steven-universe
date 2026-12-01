'use client';

import type { ReactNode } from "react";
import { MusicProvider } from "./MusicProvider";
import { VoiceProvider } from "./VoiceProvider";

/**
 * Every provider under state/, around the whole site (app/layout.tsx). Add new ones here.
 * - music: the background music, on or off (off to start). `useMusic()`
 * - voice: may it use the microphone? `useVoice()`
 */
export function AppProviders({ children }: { children: ReactNode }) {
  return (
    <MusicProvider>
      <VoiceProvider>{children}</VoiceProvider>
    </MusicProvider>
  );
}
