'use client';

import type { ReactNode, Ref } from "react";

/** A highlighted phrase, as the old site set them (bold italic). */
const Em = ({ children }: { children: ReactNode }) => <b className="font-semibold italic text-white">{children}</b>;

/**
 * The About section's text (for now, the old 2D site's "Who am I"). It's always laid out, so the
 * sphere's dots can be aimed at its words; it shows as they land (its opacity set each frame from
 * the transition, see aboutTextAmount), and `shown` makes it readable and clickable.
 */
export default function AboutText({ shown, ref }: { shown: boolean; ref: Ref<HTMLDivElement> }) {
  return (
    <section
      aria-label="About"
      aria-hidden={!shown}
      className="pointer-events-none fixed inset-0 flex items-center justify-center px-6"
    >
      <div
        ref={ref}
        className={`max-w-2xl font-sans text-[15px] leading-relaxed text-white/75 sm:text-lg ${shown ? "pointer-events-auto" : ""}`}
        style={{ opacity: 0 }}
      >
        <h2 className="mb-5 text-2xl font-bold tracking-wide text-white sm:text-3xl">WHO AM I</h2>
        <p>
          I&apos;m Hongyuan (Steven) Liu. I currently work full-time as a <Em>Software Engineer in AI at Summation</Em>, while
          pursuing a part-time <Em>Master of Engineering in Artificial Intelligence</Em> at the <Em>University of Pennsylvania</Em>. I
          graduated from the <Em>University of Toronto</Em> in June 2025 with a <Em>BSc in Computer Science</Em> (GPA 3.9/4.0).
          Previously, I worked as a <Em>Full-Stack Developer at Johnson Controls</Em> and served as the <Em>Founder of Campus Eats</Em>,
          where I led real-world software projects from concept to deployment.
        </p>
        <p className="mt-4">
          I am expertise in <Em>Machine Learning, Full-Stack AI Software Development, and UI/UX Design.</Em> Besides, I am actively
          contributing to a diverse range of 10+ projects, software business startups, over 1000+ contribution on github.
        </p>
      </div>
    </section>
  );
}
