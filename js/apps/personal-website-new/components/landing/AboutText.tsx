"use client";

import Image from "next/image";
import type { Ref } from "react";
import { STAGE } from "./particle-sphere/stage";

/** The text's window fades out at its top and bottom edges (px), so text moving through it slides softly out of sight. */
const EDGE = 24;
const FADE_EDGES = `linear-gradient(to bottom, transparent, black ${EDGE}px, black calc(100% - ${EDGE}px), transparent)`;

/**
 * The About section: a few paragraphs about me, signed (my signature, white on clear, under the
 * text). It's always laid out, so the sphere's dots can be aimed at its words and signature; it
 * shows as they land (its opacity set each frame from the transition, see aboutTextAmount), and
 * `shown` makes it readable and clickable. It sits in a window between the tab bar and the bottom
 * margin; taller than that (a short screen), it starts at the top and the page moves the rest into
 * view as you scroll through About (see ParticleSphere), the window's edges fading it softly; then,
 * in About's hold, the whole window zooms out (sphereConfig.about.zoomTo).
 */
export default function AboutText({
  shown,
  ref,
  windowRef,
}: {
  shown: boolean;
  /** The text itself. */
  ref: Ref<HTMLDivElement>;
  /** The window it shows through (it scrolls inside; the window zooms). */
  windowRef: Ref<HTMLDivElement>;
}) {
  return (
    <section
      aria-label="About"
      aria-hidden={!shown}
      className={`pointer-events-none ${STAGE} flex flex-col px-6 pb-10 pt-16 lg:pt-20`}
    >
      <div
        ref={windowRef}
        className="flex min-h-0 flex-1 origin-center flex-col overflow-hidden"
        style={{ maskImage: FADE_EDGES, WebkitMaskImage: FADE_EDGES }}
      >
        <div
          ref={ref}
          className={`mx-auto my-auto w-full max-w-[46rem] py-6 font-sans text-[15px] leading-relaxed text-white/80 lg:text-[17px] ${shown ? "pointer-events-auto" : ""}`}
          style={{ opacity: 0 }}
        >
          <p>
            Greetings! I&rsquo;m Steven, or Hongyuan. Welcome to Steven&rsquo;s
            Universe, my little corner of the internet where I get to share some
            cool stuff with all y&rsquo;all. But hold on. Let me introduce
            myself first.
          </p>
          <p className="mt-4">
            I studied computer science at the University of Toronto and
            co-founded Campus Eats. In a parallel universe, there&rsquo;s
            probably a version of me who went straight to grad school full-time
            at one of my dream schools. In this universe, I ended up in Seattle
            as a Product Engineer at Summation, an AI startup, while trying to
            keep up with a part-time master&rsquo;s in AI at Penn. Turns out
            grad school still finds a way to eat your weekends.
          </p>
          <p className="mt-4">
            I&rsquo;m a 2000s kid, so I got a taste of everything from Nokia
            phones and the early internet to smartphones, writing code by hand,
            and now building with AI. I love how often new tech makes me stop
            and go, &ldquo;Wait, we can do that now?&rdquo; That&rsquo;s a big
            reason I&rsquo;ve stuck with startups.
          </p>
          <p className="mt-4">
            I used to introduce myself with a list of skills: machine learning,
            full-stack AI Product development, and UI/UX design. These days,
            I&rsquo;d call myself an imagination crafter who builds things with
            my AI friends. And heading into 2027, I think imagination is the
            most valuable thing I bring to the work.
          </p>
          <Image
            src="/landing/signature.png"
            alt="Steven Liu, Dec 1 2026"
            width={960}
            height={360}
            priority
            className="mt-6 h-auto w-56 lg:w-72"
          />
        </div>
      </div>
    </section>
  );
}
