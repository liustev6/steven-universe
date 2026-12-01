import type { Metadata } from "next";
import ParticleSphere from "@/components/landing/particle-sphere/ParticleSphere";

export const metadata: Metadata = { title: "2.5D | Hongyuan (Steven) Liu" };

/**
 * /25d/home: the 2.5D site's home, the particle sphere with how to chat with StevenAI written on
 * the floor. Reached from the landing page's "View in 2.5D" (which plays the transition on /
 * and moves the address here), or opened directly, with the sphere already formed.
 */
export default function TwoAndHalfDHome() {
  return (
    <main className="relative h-dvh w-full overflow-hidden">
      <ParticleSphere start="home" />
    </main>
  );
}
