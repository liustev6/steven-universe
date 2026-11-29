import { useEffect, useRef } from "react";
import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import { mono, sans } from "@/components/3d/building/common/fonts";
import { LIFT_SCREEN, LiftScreenPainter, loadLiftScreenFonts, type LiftScreenState } from "@/components/3d/building/common/liftScreenPainter";

const fonts = { sans: sans.style.fontFamily, mono: mono.style.fontFamily };

const FLOORS: LiftScreenState["floors"] = [
  { number: 1, name: "Lobby", built: true },
  { number: 2, name: "About me", built: true },
  { number: 3, name: "My Server", built: false },
  { number: 4, name: "My Projects", built: false },
  { number: 5, name: "Gallery", built: false },
  { number: 6, name: "Fluffy", built: false },
];

/** The lift's control screen, as the car shows it (drawn by the painter), at half size. */
function LiftScreen({ state, animate = false }: { state: LiftScreenState; animate?: boolean }) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    let painter: LiftScreenPainter | null = null;
    let frame = 0;
    let cancelled = false;
    loadLiftScreenFonts(fonts).then(() => {
      if (cancelled || !box.current) return;
      painter = new LiftScreenPainter(fonts);
      painter.canvas.style.width = `${LIFT_SCREEN.width / 2}px`;
      painter.canvas.style.display = "block";
      box.current.append(painter.canvas);
      const draw = (t: number) => {
        painter!.paint(state, t / 1000);
        if (animate) frame = requestAnimationFrame(draw);
      };
      draw(0);
    });
    return () => {
      cancelled = true;
      cancelAnimationFrame(frame);
      painter?.canvas.remove();
    };
  }, [state, animate]);
  return <div ref={box} style={{ width: LIFT_SCREEN.width / 2, height: LIFT_SCREEN.height / 2 }} />;
}

const meta = {
  title: "3D/Lift/Control screen",
  component: LiftScreen,
  parameters: { layout: "fullscreen" },
} satisfies Meta<typeof LiftScreen>;

export default meta;
type Story = StoryObj<typeof meta>;

const base: LiftScreenState = { floors: FLOORS, current: 1, target: null, phase: "idle", ride: 0, loading: 1, doors: "open" };

/** At the lobby, doors open. */
export const Idle: Story = { args: { state: base } };

/** Floor 2 pressed: the doors close first. */
export const Closing: Story = { args: { state: { ...base, target: 2, phase: "closing", doors: "moving" }, animate: true } };

/** Riding up, halfway, the theatre still downloading. */
export const Riding: Story = {
  args: { state: { ...base, target: 2, phase: "riding", ride: 0.5, loading: 0.45, doors: "closed" }, animate: true },
};

/** Arrived at About me. */
export const Arrived: Story = { args: { state: { ...base, current: 2, doors: "open" } } };
