import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import { fn } from "storybook/test";
import { LOBBY_SCREEN_SIZE, LobbyWelcomeScreen } from "@/app/3d/_components/building/floor/lobby/LobbyWelcomeScreen";

/** Shrinks the screen to fit the canvas width (never enlarges it past its drawn size). */
function FitToWidth({ children }: { children: ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(1);
  useLayoutEffect(() => {
    const observer = new ResizeObserver(([entry]) =>
      setScale(Math.min(1, entry.contentRect.width / LOBBY_SCREEN_SIZE.width)),
    );
    observer.observe(box.current!);
    return () => observer.disconnect();
  }, []);
  const { width, height } = LOBBY_SCREEN_SIZE;
  return (
    <div ref={box} className="w-full">
      <div style={{ width: width * scale, height: height * scale }}>
        <div style={{ width, height, transform: `scale(${scale})`, transformOrigin: "top left" }}>{children}</div>
      </div>
    </div>
  );
}

const meta = {
  title: "3D/Lobby/Welcome screen",
  component: LobbyWelcomeScreen,
  parameters: { layout: "padded" },
  decorators: [
    (Story) => (
      <FitToWidth>
        <Story />
      </FitToWidth>
    ),
  ],
  args: { classicHref: "/", onGuide: fn() },
  argTypes: { time: { control: false } }, // a Date: set per story
} satisfies Meta<typeof LobbyWelcomeScreen>;

export default meta;
type Story = StoryObj<typeof meta>;

/** The clock shows the viewer's own local time, 24-hour. */
export const Live: Story = {};

/**
 * The moment in the design: 06:10:42 UTC on 29 November 2026, which a computer on Pacific time
 * (Vancouver, UTC-07 now BC stays on daylight time) shows as Sat 28 Nov, 23:10. The fixed moments
 * show in the viewer's time zone, so elsewhere the clock reads differently.
 */
export const Design: Story = {
  args: { time: new Date("2026-11-29T06:10:42Z") },
};

/** 07:05:15 Pacific time: a short arc, just past the 06 mark. */
export const Morning: Story = {
  args: { time: new Date("2026-11-28T14:05:15Z") },
};

/**
 * The static texture on the lobby's wall screen in Blender (image "Welcome board v3"): the design
 * moment, full-bleed. Rendered at 4096 px wide with a headless browser:
 * `--window-size=1390,540 --force-device-scale-factor=2.94676` → 4096×1591.
 */
export const WallTexture: Story = {
  args: { time: new Date("2026-11-29T06:10:42Z") },
  parameters: { layout: "fullscreen" },
};

