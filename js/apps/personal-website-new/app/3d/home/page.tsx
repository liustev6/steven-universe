import type { Metadata } from "next";
import LobbyExperience from "@/components/3d/building/LobbyExperience";

export const metadata: Metadata = { title: "3D Lobby | Hongyuan (Steven) Liu" };

/** /3d/home: the 3D website's home page, floor 1 of the building: a walkable lobby with a lift. */
export default function ThreeDHome() {
  return <LobbyExperience floorId="lobby" />;
}
