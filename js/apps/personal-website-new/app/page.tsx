import ParticleSphere from "@/components/landing/particle-sphere/ParticleSphere";

/**
 * /: the landing page. STEV.LIU over a thin line of light, then a choice: the 2.5D site (the
 * particle sphere, which forms here and moves the address to /25d/home) or the 3D site (/3d/home).
 */
export default function LandingPage() {
  return (
    <main className="relative h-dvh w-full overflow-hidden">
      <ParticleSphere start="landing" />
    </main>
  );
}
