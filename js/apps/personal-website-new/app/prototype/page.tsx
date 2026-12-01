import type { Metadata } from "next";
import ParticleSphere from "@/components/prototype/particle-sphere/ParticleSphere";

/** Not for search engines yet: a work-in-progress landing page. */
export const metadata: Metadata = {
  title: "Prototype | Hongyuan (Steven) Liu",
  robots: { index: false, follow: false },
};

/** /prototype: the new landing page in progress — the STEV.LIU title, then the particle sphere. */
export default function PrototypePage() {
  return (
    <main className="relative h-dvh w-full overflow-hidden">
      <ParticleSphere />
    </main>
  );
}
