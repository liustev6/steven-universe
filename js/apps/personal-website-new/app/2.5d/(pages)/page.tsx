import { redirect } from "next/navigation";

/** /2.5d opens the 2.5D site's home. */
export default function TwoAndHalfDIndex() {
  redirect("/2.5d/home");
}
