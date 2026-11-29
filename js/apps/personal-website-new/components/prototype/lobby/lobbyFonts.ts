import { Chakra_Petch, JetBrains_Mono } from "next/font/google";

/**
 * The lobby screens' fonts, loaded once and shared by the DOM version (Storybook) and the
 * canvas painter (the texture in the 3D lobby), which draws with their `style.fontFamily`.
 */

/** Angular, the sci-fi console voice: everything but the small mono labels. */
export const sans = Chakra_Petch({ subsets: ["latin"], weight: ["300", "400", "500", "600", "700"] });
export const mono = JetBrains_Mono({ subsets: ["latin"], weight: ["400", "500"] });
