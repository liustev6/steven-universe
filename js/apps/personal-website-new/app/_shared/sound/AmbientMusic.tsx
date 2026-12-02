'use client';

import { useEffect } from "react";
import { useMusic } from "@/app/_shared/state/MusicProvider";

/**
 * The site's music, on every page (app/layout.tsx), so it carries on from the landing page into
 * the 3D site: a soft ambient loop made by the browser's own synth (no audio file), Am – F – C – G,
 * two bars each at 72 bpm: a slow pad, a low bass note and a gentle arpeggio with an echo. It plays
 * through the music's own audio context (state/MusicProvider.tsx), so the music button turns it on
 * and off (off pauses the context, and with it the music, which resumes where it was).
 */
const BPM = 72;
const EIGHTH = 60 / BPM / 2;
const STEPS_PER_CHORD = 16;
/** MIDI notes: bass, then three chord tones. */
const CHORDS = [
  [45, 57, 60, 64], // Am
  [41, 57, 60, 65], // F
  [48, 55, 60, 64], // C
  [43, 55, 59, 62], // G
];
/** Which chord tones the arpeggio climbs through, an octave up. */
const ARPEGGIO = [1, 2, 3, 2, 1, 3, 2, 3];

const hz = (midi: number) => 440 * 2 ** ((midi - 69) / 12);

/** One note: an oscillator through a soft envelope (rise, hold, fade out). */
function note(ctx: AudioContext, out: AudioNode, midi: number, start: number, length: number, type: OscillatorType, peak: number, attack: number, detune = 0) {
  const osc = new OscillatorNode(ctx, { type, frequency: hz(midi), detune });
  const gain = new GainNode(ctx, { gain: 0 });
  gain.gain.setValueAtTime(0, start);
  gain.gain.linearRampToValueAtTime(peak, start + attack);
  gain.gain.setTargetAtTime(0, start + Math.max(attack, length - 0.4), length / 4);
  osc.connect(gain).connect(out);
  osc.start(start);
  osc.stop(start + length + 2);
}

export default function AmbientMusic() {
  const { audio } = useMusic();

  useEffect(() => {
    if (!audio) return;
    const ctx = audio;
    // Everything → a warm low-pass → a quiet master volume that fades in.
    const master = new GainNode(ctx, { gain: 0 });
    master.gain.setTargetAtTime(0.5, ctx.currentTime, 1.5);
    const tone = new BiquadFilterNode(ctx, { type: "lowpass", frequency: 2200, Q: 0.4 });
    tone.connect(master).connect(ctx.destination);
    // The arpeggio's echo: three sixteenths later, fading.
    const echo = new DelayNode(ctx, { delayTime: EIGHTH * 1.5 });
    const feedback = new GainNode(ctx, { gain: 0.35 });
    echo.connect(feedback).connect(echo);
    echo.connect(tone);

    let step = 0;
    let next = ctx.currentTime + 0.1;
    // Schedule a little ahead of the audio clock (timers are jittery; the audio clock isn't).
    const schedule = () => {
      while (next < ctx.currentTime + 0.3) {
        const chord = CHORDS[Math.floor(step / STEPS_PER_CHORD) % CHORDS.length];
        if (step % STEPS_PER_CHORD === 0) {
          const length = EIGHTH * STEPS_PER_CHORD;
          note(ctx, tone, chord[0], next, length, "sine", 0.14, 0.05);
          for (const midi of chord.slice(1)) {
            note(ctx, tone, midi, next, length, "triangle", 0.035, 1.2, -6);
            note(ctx, tone, midi, next, length, "triangle", 0.035, 1.2, 6);
          }
        }
        const arp = chord[ARPEGGIO[step % ARPEGGIO.length]] + 12;
        note(ctx, tone, arp, next, EIGHTH * 1.5, "sine", 0.06, 0.01);
        note(ctx, echo, arp, next, EIGHTH * 1.5, "sine", 0.03, 0.01);
        step++;
        next += EIGHTH;
      }
    };
    const timer = window.setInterval(schedule, 100);
    schedule();
    return () => {
      window.clearInterval(timer);
      master.gain.setTargetAtTime(0, ctx.currentTime, 0.1);
      window.setTimeout(() => master.disconnect(), 500);
    };
  }, [audio]);

  return null;
}
