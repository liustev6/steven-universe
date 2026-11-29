import type { Metadata } from "next";

/** The 3D website, under /3d: full-screen scenes, none of the 2D site's chrome. */
export const metadata: Metadata = {
  title: "3D | Hongyuan (Steven) Liu", // each floor's page sets its own
};

export default function ThreeDLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return <div className="min-h-screen bg-background text-white">{children}</div>;
}
