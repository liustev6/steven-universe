import { redirect } from "next/navigation";

/** /3d opens the 3D site's home, the lobby. */
export default function ThreeDIndex() {
  redirect("/3d/home");
}
