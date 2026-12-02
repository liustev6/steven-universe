import { Chakra_Petch, JetBrains_Mono } from "next/font/google";

/**
 * The building's screen fonts (the welcome board, the lift's control screen), loaded once and
 * shared by the DOM versions (Storybook) and the canvas painters, which draw with their
 * `style.fontFamily`.
 */

/** The fonts' CSS families (next/font's `style.fontFamily`), as the painters take them. */
export type ScreenFonts = { sans: string; mono: string };

/** Angular, the sci-fi console voice: everything but the small mono labels. */
export const sans = Chakra_Petch({ subsets: ["latin"], weight: ["300", "400", "500", "600", "700"] });
export const mono = JetBrains_Mono({ subsets: ["latin"], weight: ["400", "500"] });
