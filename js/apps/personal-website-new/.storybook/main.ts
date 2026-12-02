import type { StorybookConfig } from "@storybook/nextjs-vite";

/** Stories live next to each site, in app/<site>/_stories/, mirroring its folders. Run with `npm run storybook`. */
const config: StorybookConfig = {
  framework: "@storybook/nextjs-vite",
  stories: ["../app/**/_stories/**/*.stories.@(ts|tsx|mdx)"],
  staticDirs: ["../public"],
};

export default config;
