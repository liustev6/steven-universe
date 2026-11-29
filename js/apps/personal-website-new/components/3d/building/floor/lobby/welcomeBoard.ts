/**
 * The welcome board on the lobby's wall screen: what it says, where its tiles are and what they
 * do. Shared by the DOM version (LobbyWelcomeScreen, for Storybook) and the canvas painter that
 * draws it onto the screen in 3D (welcomeBoardPainter).
 */

/**
 * The board's size in CSS pixels. The wall screen (Blender "Wall screen") is 3.29 m of curved
 * surface by 1.28 m, 2.57:1; this matches it, so the drawing lands unstretched.
 */
export const BOARD = { width: 1390, height: 540 };

export const GITHUB_REPO = "https://github.com/liustev6/steven-universe";
export const CLASSIC_HREF = "/2d";
/** Plain text, "AT" for the @, as on the 2D site. */
export const EMAIL_TEXT = "Liuhongyuan2001 AT gmail.com";

export const HEADLINE = { kicker: "Welcome to", title: "Steven Universe", subtitle: "Step inside, look around, and take the lift to explore." };

export type TileId = "guide" | "classic" | "github";
export type Tile = { id: TileId; index: string; label: string; primary: boolean };

export const TILES: readonly Tile[] = [
  { id: "guide", index: "01", label: "Guide to explore", primary: true },
  { id: "classic", index: "02", label: "Return to 2D site", primary: false },
  { id: "github", index: "03", label: "View on GitHub", primary: false },
];

/**
 * Where the tiles are on the board (CSS px), as the DOM lays them out: 148 px squares, 16 px
 * apart, starting at the left margin below the subtitle.
 */
export const TILE_SIZE = 148;
export const TILE_GAP = 16;
export const MARGIN_X = 58;
export const TILES_TOP = 307; // 88 (block top) + 39 + 19 + 87 + 17 + 17 (text) + 40 (gap)
export const tileRect = (i: number) => ({ x: MARGIN_X + i * (TILE_SIZE + TILE_GAP), y: TILES_TOP, w: TILE_SIZE, h: TILE_SIZE });

/** The tile at a point on the screen mesh, from the hit's UV (glTF UVs: v = 0 is the top). */
export function tileAtUv(u: number, v: number): Tile | null {
  const x = u * BOARD.width;
  const y = v * BOARD.height;
  return TILES.find((_, i) => {
    const r = tileRect(i);
    return x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h;
  }) ?? null;
}

/** No time zone given: the visitor's own, as their computer's clock shows it. */
const clockFormat = new Intl.DateTimeFormat("en-GB", {
  hourCycle: "h23",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  weekday: "short",
  day: "2-digit",
  month: "short",
  year: "numeric",
});

export type Clock = { hours: number; minutes: number; seconds: number; time: string; date: string };

/** The visitor's local time, 24-hour, in the pieces the board shows. */
export function readClock(date: Date): Clock {
  const parts = clockFormat.formatToParts(date);
  const part = (type: Intl.DateTimeFormatPartTypes) => parts.find((p) => p.type === type)?.value ?? "";
  return {
    hours: Number(part("hour")),
    minutes: Number(part("minute")),
    seconds: Number(part("second")),
    time: `${part("hour")}:${part("minute")}`,
    date: `${part("weekday")} ${part("day")} ${part("month")} ${part("year")}`,
  };
}
