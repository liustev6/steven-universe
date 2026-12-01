import { redirect } from "next/navigation";

/** /25d opens the 2.5D site's home. */
export default function TwoAndHalfDIndex() {
  redirect("/25d/home");
}
