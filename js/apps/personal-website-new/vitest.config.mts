import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

/** Unit tests live next to each site, in app/<site>/_tests/, mirroring its folders. Run with `npm test`. */
export default defineConfig({
  resolve: {
    alias: { "@": fileURLToPath(new URL(".", import.meta.url)) },
  },
  test: {
    include: ["app/**/_tests/**/*.test.{ts,tsx}"],
    environment: "node",
  },
});
