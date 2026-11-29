import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import Landing from "@/components/landing/Landing";

const meta = {
  title: "Landing/Landing page",
  component: Landing,
  parameters: { layout: "fullscreen" },
} satisfies Meta<typeof Landing>;

export default meta;
type Story = StoryObj<typeof meta>;

/** As a visitor sees it: the name slides in, then the two choices rise in. Remount to replay. */
export const Intro: Story = {};

/** The finished state, without the motion. */
export const Ready: Story = { args: { ready: true } };
