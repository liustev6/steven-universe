import type { Metadata } from "next";
import ParticleSphere from "@/app/2.5d/_components/particle-sphere/ParticleSphere";

export const metadata: Metadata = { title: "2.5D | Hongyuan (Steven) Liu" };

/**
 * /2.5d/home: the 2.5D site's home, the particle sphere with how to chat with StevenAI written on
 * the floor. Reached from the landing page's "View in 2.5D" (which plays the transition on /
 * and moves the address here), or opened directly, with the sphere already formed.
 */
export default function TwoAndHalfDHome() {
  return (
    <main className="relative w-full">
      <ParticleSphere start="home" />
    </main>
  );
}
