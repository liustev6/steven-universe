import { useEffect, useRef } from "react";
import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import { mono, sans } from "@/components/3d/building/common/fonts";
import { BOARD, type TileId } from "@/components/3d/building/floor/lobby/welcomeBoard";
import { loadBoardFonts, WelcomeBoardPainter } from "@/components/3d/building/floor/lobby/welcomeBoardPainter";

const fonts = { sans: sans.style.fontFamily, mono: mono.style.fontFamily };

/** The board as the lobby's wall screen shows it: drawn by the canvas painter, not the DOM. */
function WelcomeBoardTexture({ time, hovered = null }: { time?: Date; hovered?: TileId | null }) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    let painter: WelcomeBoardPainter | null = null;
    let timer: ReturnType<typeof setInterval> | undefined;
    let cancelled = false;
    loadBoardFonts(fonts).then(() => {
      if (cancelled || !box.current) return;
      painter = new WelcomeBoardPainter(fonts, 2);
      painter.canvas.style.width = `${BOARD.width}px`;
      painter.canvas.style.display = "block";
      box.current.append(painter.canvas);
      const draw = () => painter!.paint({ now: time ?? new Date(), hovered });
      draw();
      if (!time) timer = setInterval(draw, 250);
    });
    return () => {
      cancelled = true;
      clearInterval(timer);
      painter?.canvas.remove();
    };
  }, [time, hovered]);
  return <div ref={box} style={{ width: BOARD.width, height: BOARD.height }} />;
}

const meta = {
  title: "3D/Lobby/Welcome screen (texture)",
  component: WelcomeBoardTexture,
  parameters: { layout: "fullscreen" },
  argTypes: {
    time: { control: false },
    hovered: { control: "inline-radio", options: [null, "guide", "classic", "github"] },
  },
} satisfies Meta<typeof WelcomeBoardTexture>;

export default meta;
type Story = StoryObj<typeof meta>;

/** Live, as on the wall. */
export const Live: Story = {};

/** The same moment as the DOM version's Design story, to compare the two. */
export const Design: Story = {
  args: { time: new Date("2026-11-29T06:10:42Z") },
};

/** Pointing at "Return to 2D site". */
export const Hovered: Story = {
  args: { time: new Date("2026-11-29T06:10:42Z"), hovered: "classic" },
};
