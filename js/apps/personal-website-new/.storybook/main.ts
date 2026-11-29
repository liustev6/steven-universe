import type { StorybookConfig } from "@storybook/nextjs-vite";

/** Stories live in stories/, mirroring the component folders. Run with `npm run storybook`. */
const config: StorybookConfig = {
  framework: "@storybook/nextjs-vite",
  stories: ["../stories/**/*.stories.@(ts|tsx|mdx)"],
  staticDirs: ["../public"],
};

export default config;
