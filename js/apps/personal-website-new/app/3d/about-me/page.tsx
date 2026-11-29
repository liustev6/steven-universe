import type { Metadata } from "next";
import LobbyExperience from "@/components/3d/building/LobbyExperience";

export const metadata: Metadata = { title: "About Me | Hongyuan (Steven) Liu" };

/** /3d/about-me: floor 2 of the 3D building, a home theatre about me. Reached by the lift too. */
export default function ThreeDAboutMe() {
  return <LobbyExperience floorId="about-me" />;
}
