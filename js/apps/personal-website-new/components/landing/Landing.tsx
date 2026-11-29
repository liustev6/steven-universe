import Link from "next/link";
import { sans as monitorSans } from "@/components/3d/building/common/fonts";
import styles from "./Landing.module.css";

export const VIEW_2D_HREF = "/2d";
export const VIEW_3D_HREF = "/3d/home";

/** A plain rectangle with square corners. */
const button =
  "flex h-12 min-w-52 items-center justify-center border-2 border-black px-6 text-base font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-black";

/**
 * The landing page (/ only): the name slides in, as the old intro did, and then, instead of
 * moving on by itself, it offers the two versions of the site. It belongs to neither: links
 * straight to a 2D or 3D page never show it.
 *
 * A server component: the motion is plain CSS, so it plays before any JavaScript arrives.
 */
export default function Landing({ ready = false }: { ready?: boolean }) {
  return (
    <main
      className={`${ready ? styles.ready : ""} flex min-h-dvh flex-col items-center justify-center overflow-hidden bg-white px-6 font-sans text-black`}
    >
      {/* The colour is set here, not inherited: globals.css makes every h1 white (the 2D site's dark theme). */}
      <h1 className="flex text-6xl font-bold text-black">
        <span className={styles.slideIn}>STEV</span>
        <span className={`${styles.slideIn} ml-2`}>.LIU</span>
      </h1>

      <nav aria-label="Choose a version of the site" className={`${styles.choices} mt-12 flex flex-col gap-3 sm:flex-row sm:gap-4`}>
        <Link href={VIEW_2D_HREF} className={`${button} hover:bg-black hover:text-white`}>
          View in 2D
        </Link>
        {/* In the lobby monitor's font (Chakra Petch): a taste of the 3D site. */}
        <Link href={VIEW_3D_HREF} className={`${button} ${monitorSans.className} bg-black text-white hover:bg-neutral-800`}>
          View in 3D (new)
        </Link>
      </nav>
    </main>
  );
}
