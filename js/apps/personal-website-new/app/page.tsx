import ParticleSphere from "@/app/2.5d/_components/particle-sphere/ParticleSphere";

/**
 * /: the landing page. STEV.LIU over a thin line of light, then a choice: the 2.5D site (the
 * particle sphere, which forms here and moves the address to /2.5d/home) or the 3D site (/3d/home).
 */
export default function LandingPage() {
  return (
    <main className="relative w-full">
      <ParticleSphere start="landing" />
    </main>
  );
}
