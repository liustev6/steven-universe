'use client';

import { useSyncExternalStore, type CSSProperties, type ReactNode } from "react";
import { FiArrowRight, FiArrowUpRight, FiStar } from "react-icons/fi";
import { mono, sans } from "@/app/_shared/fonts";
import { BOARD, CLASSIC_HREF, EMAIL_TEXT, GITHUB_REPO, HEADLINE, readClock, TILES, type Clock } from "./welcomeBoard";

/**
 * The screen is drawn at this size; scale it as a whole to show it larger or smaller. It matches
 * the lobby's wall screen (see BOARD).
 */
export const LOBBY_SCREEN_SIZE = BOARD;

// The live clock, as a store that changes once a second. Checked four times a second so the
// second turns over close to when it really does. On the server there's no time yet (null).
const subscribeToClock = (onTick: () => void) => {
  const id = setInterval(onTick, 250);
  return () => clearInterval(id);
};
const currentSecond = () => Math.floor(Date.now() / 1000);
const noTimeYet = () => null;

function useNow(fixed: Date | undefined) {
  const second = useSyncExternalStore(subscribeToClock, currentSecond, noTimeYet);
  if (fixed) return fixed;
  return second === null ? null : new Date(second * 1000);
}

/**
 * Frosted glass, iOS style: a pale tint that's stronger at the top, blurring whatever is behind
 * it, with a bright rim along the top edge where the light catches it.
 */
const glass = (tint: string, topAlpha: number, bottomAlpha: number, rim: string, glow = ""): CSSProperties => ({
  background: `linear-gradient(to bottom, rgba(${tint},${topAlpha}), rgba(${tint},${bottomAlpha}))`,
  border: `1px solid ${rim}`,
  boxShadow: `inset 0 1px 0 rgba(255,255,255,0.16), inset 0 -1px 0 rgba(255,255,255,0.04), 0 18px 40px rgba(0,0,0,0.3)${glow}`,
  backdropFilter: "blur(24px) saturate(120%)",
  WebkitBackdropFilter: "blur(24px) saturate(120%)",
});

const PRIMARY = glass("45,145,195", 0.45, 0.4, "rgba(120,200,240,0.4)", ", 0 0 28px rgba(111,211,255,0.18)");
const SECONDARY = glass("165,185,200", 0.18, 0.1, "rgba(255,255,255,0.13)");

/** A faint grid that fades out toward the edges: the "instrument panel" behind the glass. */
const GRID: CSSProperties = {
  backgroundImage:
    "linear-gradient(rgba(255,255,255,0.035) 1px, transparent 1px), linear-gradient(90deg, rgba(255,255,255,0.035) 1px, transparent 1px)",
  backgroundSize: "40px 40px",
  maskImage: "radial-gradient(ellipse 70% 80% at 50% 50%, black 30%, transparent 85%)",
  WebkitMaskImage: "radial-gradient(ellipse 70% 80% at 50% 50%, black 30%, transparent 85%)",
};

/** The header and footer rules: hairlines across the screen that fade out just before its edges. */
const RULE: CSSProperties = {
  height: 1,
  background:
    "linear-gradient(90deg, transparent, rgba(125,190,225,0.38) 3%, rgba(125,190,225,0.38) 97%, transparent)",
};

export type LobbyWelcomeScreenProps = {
  /** Shows this moment instead of the live time (for stories and screenshots). */
  time?: Date;
  /** Opens the guide to moving around, clicking and using the lift. */
  onGuide?: () => void;
  /** Where "Return to 2D site" goes. */
  classicHref?: string;
  /** Where "View on GitHub" goes (opens in a new tab). */
  githubHref?: string;
};

/**
 * The lobby's welcome screen: a greeting with three ways on (the guide, back to the classic site,
 * or the code on GitHub) beside a 24-hour dial on the visitor's local time. Drawn at a fixed size (LOBBY_SCREEN_SIZE),
 * like a real display.
 *
 * This is the design, in the DOM, for Storybook. The lobby shows the same board drawn onto its
 * wall screen by welcomeBoardPainter: a change here needs the same change there.
 */
export function LobbyWelcomeScreen({ time, onGuide, classicHref = CLASSIC_HREF, githubHref = GITHUB_REPO }: LobbyWelcomeScreenProps) {
  const now = useNow(time);
  const clock = now ? readClock(now) : null;

  return (
    <section
      aria-label="Welcome"
      className={`${sans.className} relative shrink-0 overflow-hidden text-glass-ink`}
      style={{
        width: LOBBY_SCREEN_SIZE.width,
        height: LOBBY_SCREEN_SIZE.height,
        background: "radial-gradient(ellipse 85% 95% at 35% 28%, #0f2533 0%, #0b1c28 45%, #060f16 100%)",
      }}
    >
      <div aria-hidden className="absolute inset-0" style={GRID} />
      <div aria-hidden className="absolute inset-x-[28px] top-[44px]" style={RULE} />
      <div aria-hidden className="absolute inset-x-[28px] bottom-[44px]" style={RULE} />
      {/* A soft light behind the dial. */}
      <div
        aria-hidden
        className="absolute left-[915px] top-[90px] h-[360px] w-[360px] rounded-full"
        style={{ background: "radial-gradient(circle, rgba(111,211,255,0.16), transparent 68%)" }}
      />

      <div className="absolute left-[58px] top-[88px]">
        <h1 className="leading-none">
          <span className="block text-[39px] font-light tracking-[-0.02em] text-glass-soft">{HEADLINE.kicker}</span>
          <span className="-ml-[2px] mt-[19px] block text-[87px] font-bold tracking-[-0.025em] text-glass-ink">
            {HEADLINE.title}
          </span>
        </h1>
        <p className="mt-[17px] text-[17px] leading-none tracking-[0.01em] text-glass-muted">{HEADLINE.subtitle}</p>
        <nav aria-label="Ways on" className="mt-[40px] flex gap-[16px]">
          {TILES.map((tile) => {
            const style = tile.primary ? PRIMARY : SECONDARY;
            if (tile.id === "guide")
              return (
                <GlassTile key={tile.id} index={tile.index} style={style} bright={tile.primary} onClick={onGuide} icon={<FiArrowRight size={24} strokeWidth={1.8} />}>
                  {tile.label}
                </GlassTile>
              );
            if (tile.id === "classic")
              return (
                <GlassTile key={tile.id} index={tile.index} style={style} bright={tile.primary} href={classicHref} icon={<FiArrowUpRight size={26} strokeWidth={1.6} />}>
                  {tile.label}
                </GlassTile>
              );
            return (
              <GlassTile key={tile.id} index={tile.index} style={style} bright={tile.primary} href={githubHref} newTab icon={<FiStar size={22} strokeWidth={1.6} />}>
                {tile.label}
              </GlassTile>
            );
          })}
        </nav>
      </div>

      <div className="absolute left-[905px] top-[80px]">
        <Dial clock={clock} />
      </div>

      {/* The footer, left: the email, as plain text (no link, and "AT" for the @, as on the 2D site). */}
      <p
        className={`${mono.className} absolute bottom-[16px] left-[58px] text-[13px] leading-none tracking-[0.12em] text-glass-muted`}
      >
        {EMAIL_TEXT}
      </p>

      {/* The footer, right: the date. (-mr cancels the tracking after the last letter.) */}
      <time
        dateTime={now?.toISOString()}
        className={`${mono.className} absolute bottom-[16px] right-[58px] -mr-[0.28em] text-[13px] uppercase leading-none tracking-[0.28em] text-glass-muted`}
      >
        {clock?.date ?? " "}
      </time>
    </section>
  );
}

// ---- the 24-hour dial ------------------------------------------------------------------------------
// Drawn in a 300×300 box. 00 is at the top and the day runs clockwise: the lit arc is how much of
// it has gone. Inside it, 60 ticks light up one a second through the minute.
const C = 150;
const RING = 140;
const LABEL = 113;
const SECOND = 96;
const ACCENT = "var(--color-glass-accent)";
const GLOW = "drop-shadow(0 0 4px rgba(111,211,255,0.85))";

/** The point at `deg` degrees clockwise from the top, `r` from the centre. */
function at(deg: number, r: number) {
  const a = ((deg - 90) * Math.PI) / 180;
  return { x: C + r * Math.cos(a), y: C + r * Math.sin(a) };
}

function Dial({ clock }: { clock: Clock | null }) {
  const day = clock ? ((clock.hours * 60 + clock.minutes) / 1440) * 360 : null;
  const start = at(0, RING);
  const end = day === null ? null : at(day, RING);

  return (
    <div className="relative h-[380px] w-[380px]">
      <svg viewBox="0 0 300 300" className="absolute inset-0 h-full w-full" aria-hidden>
        <circle cx={C} cy={C} r={RING} fill="none" stroke="rgba(255,255,255,0.1)" strokeWidth={1} />
        {Array.from({ length: 60 }, (_, s) => {
          const current = clock?.seconds === s;
          const past = clock !== null && s < clock.seconds;
          const a = at(s * 6, SECOND + 4);
          const b = at(s * 6, SECOND - (s % 5 === 0 ? 5 : 3));
          return (
            <line
              key={s}
              x1={a.x}
              y1={a.y}
              x2={b.x}
              y2={b.y}
              stroke={current ? "#ffffff" : past ? "rgba(111,211,255,0.55)" : "rgba(238,248,252,0.1)"}
              strokeWidth={current ? 1.6 : 1}
              strokeLinecap="round"
              style={current ? { filter: GLOW } : undefined}
            />
          );
        })}

        {Array.from({ length: 24 }, (_, h) => {
          const major = h % 6 === 0;
          const a = at(h * 15, RING - 6);
          const b = at(h * 15, RING - (major ? 16 : 10));
          return (
            <line
              key={h}
              x1={a.x}
              y1={a.y}
              x2={b.x}
              y2={b.y}
              stroke={major ? "rgba(238,248,252,0.55)" : "rgba(238,248,252,0.2)"}
              strokeWidth={major ? 1.5 : 1}
              strokeLinecap="round"
            />
          );
        })}

        {[0, 6, 12, 18].map((h) => {
          const p = at(h * 15, LABEL);
          return (
            <text
              key={h}
              x={p.x}
              y={p.y}
              textAnchor="middle"
              dominantBaseline="central"
              className={mono.className}
              fontSize={10}
              letterSpacing="0.08em"
              fill="var(--color-glass-muted)"
            >
              {String(h).padStart(2, "0")}
            </text>
          );
        })}

        {end && day! > 0 && (
          <path
            d={`M ${start.x} ${start.y} A ${RING} ${RING} 0 ${day! > 180 ? 1 : 0} 1 ${end.x} ${end.y}`}
            fill="none"
            stroke={ACCENT}
            strokeWidth={2}
            strokeLinecap="round"
            style={{ filter: GLOW }}
          />
        )}
        {end && <circle cx={end.x} cy={end.y} r={4} fill="#ffffff" style={{ filter: GLOW }} />}
      </svg>

      {/* HH:MM with the seconds small underneath, centred together in the dial. */}
      <div className="absolute inset-0 flex flex-col items-center justify-center">
        <span className="text-[76px] font-light leading-none tracking-[-0.04em] tabular-nums text-glass-ink">
          {clock?.time ?? "--:--"}
        </span>
        <span className={`${mono.className} -mr-[0.2em] mt-[8px] text-[14px] leading-none tracking-[0.2em] text-glass-muted`}>
          {clock ? String(clock.seconds).padStart(2, "0") : "--"}
        </span>
      </div>
    </div>
  );
}

/**
 * A square glass tile, console style: its number top left, its icon top right, its label along the
 * bottom, and brackets on the corners (brighter on the main one). A button, or a link when given
 * `href` (in a new tab with `newTab`). Sinks a little while pressed.
 */
function GlassTile({
  index,
  style,
  icon,
  children,
  bright = false,
  onClick,
  href,
  newTab = false,
}: {
  index: string;
  style: CSSProperties;
  icon: ReactNode;
  children: ReactNode;
  bright?: boolean;
  onClick?: () => void;
  href?: string;
  newTab?: boolean;
}) {
  const className = `group relative flex h-[148px] w-[148px] flex-col justify-between p-[16px] text-left text-glass-ink transition-[transform,filter] duration-200 ease-out hover:brightness-125 active:scale-[0.97]`;
  const content = (
    <>
      <span className="flex items-start justify-between">
        <span className={`${mono.className} text-[11px] leading-none tracking-[0.2em] text-glass-muted`}>{index}</span>
        {icon}
      </span>
      <span className="text-[17px] font-semibold uppercase leading-[1.15] tracking-[0.06em]">{children}</span>
      <Corners bright={bright} />
    </>
  );
  return href ? (
    <a href={href} className={className} style={style} {...(newTab && { target: "_blank", rel: "noreferrer" })}>
      {content}
    </a>
  ) : (
    <button type="button" onClick={onClick} className={className} style={style}>
      {content}
    </button>
  );
}

/** Four L-shaped brackets just outside a tile's corners (out of its layout). */
function Corners({ bright }: { bright: boolean }) {
  const color = bright ? "border-glass-accent" : "border-glass-accent/45 group-hover:border-glass-accent/80";
  const base = `pointer-events-none absolute h-[12px] w-[12px] transition-colors duration-200 ${color}`;
  return (
    <span aria-hidden className="pointer-events-none absolute inset-0">
      <span className={`${base} -left-[4px] -top-[4px] border-l-[1.5px] border-t-[1.5px]`} />
      <span className={`${base} -right-[4px] -top-[4px] border-r-[1.5px] border-t-[1.5px]`} />
      <span className={`${base} -bottom-[4px] -left-[4px] border-b-[1.5px] border-l-[1.5px]`} />
      <span className={`${base} -bottom-[4px] -right-[4px] border-b-[1.5px] border-r-[1.5px]`} />
    </span>
  );
}
