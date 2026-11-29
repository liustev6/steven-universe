import type { Preview } from "@storybook/nextjs-vite";
import "../app/globals.css";

const preview: Preview = {
  parameters: {
    nextjs: { appDirectory: true },
    backgrounds: { options: { dark: { name: "Dark", value: "#000000" } } },
  },
  initialGlobals: { backgrounds: { value: "dark" } },
};

export default preview;
