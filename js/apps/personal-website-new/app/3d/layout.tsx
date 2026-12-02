import type { Metadata } from "next";
import Building from "@/app/3d/_components/building/Building";

/** The 3D website, under /3d: full-screen scenes, none of the 2D site's chrome. */
export const metadata: Metadata = {
  title: "3D | Hongyuan (Steven) Liu", // each floor's page sets its own
};

/**
 * The building lives here, in the layout, not in the pages: a layout stays mounted while you move
 * between its pages, so going from floor to floor (/3d/home → /3d/about-me) keeps the canvas, the
 * lift and where you are, and the floor changes round you. The pages only name the floor (from
 * their address) and set its title.
 */
export default function ThreeDLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <div className="min-h-screen bg-background text-white">
      <Building />
      {children}
    </div>
  );
}
