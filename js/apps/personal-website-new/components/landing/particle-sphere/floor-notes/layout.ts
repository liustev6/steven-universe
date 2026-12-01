/**
 * What's written on the floor, and where: positions in metres on the floor (x to the right, z
 * toward the viewer, the sphere's centre above 0, 0), sizes in metres. Text sits on its baseline at
 * (x, z); icons are centred there. One layout per screen shape (the camera's final pose shows a
 * wide strip on a wide screen, less on a squarer one, a narrow one in portrait), worded for the
 * visitor's input.
 */

/** Phosphor icons (bold weight; MIT), as SVG path data on a 256 × 256 grid. */
const HAND_TAP =
  "M228,156v36c0,13.85-1.63,26.52-4.58,35.68a12,12,0,1,1-22.84-7.36c2.14-6.65,3.42-17.24,3.42-28.32V156a8,8,0,0,0-16,0v4a12,12,0,0,1-24,0V140a8,8,0,0,0-16,0v12a12,12,0,0,1-24,0V84a8,8,0,0,0-16,0V192a12,12,0,0,1-22.18,6.34l-18.68-30-.21-.34A8,8,0,0,0,53,175.92L78.27,217.8a12,12,0,0,1-20.56,12.39l-25.31-42-.12-.2A32,32,0,0,1,84,150.83V84a32,32,0,0,1,64,0v25a32,32,0,0,1,36.78,17A32,32,0,0,1,228,156ZM56,96A12,12,0,0,0,68,84a48,48,0,0,1,96,0,12,12,0,0,0,24,0A72,72,0,0,0,44,84,12,12,0,0,0,56,96Z";
const CURSOR_CLICK =
  "M224.15,179.17l-46.82-46.82,37.92-13.51c.26-.09.51-.19.76-.3a20,20,0,0,0-1.76-37.27L54.16,29A20,20,0,0,0,29,54.16L81.27,214.24A20,20,0,0,0,118.54,216c.11-.25.21-.5.3-.76l13.51-37.92,46.83,46.82a20,20,0,0,0,28.28,0l16.69-16.68A20,20,0,0,0,224.15,179.17Zm-30.83,25.17-48.48-48.48A20,20,0,0,0,130.7,150a20.47,20.47,0,0,0-3.73.35A20,20,0,0,0,112.35,162c-.11.25-.2.5-.3.76L100.4,195.5,54.29,54.29,195.5,100.4l-32.71,11.65c-.25.09-.51.19-.76.3a20,20,0,0,0-6.16,32.48h0l48.48,48.48ZM84,16V12a12,12,0,0,1,24,0v4a12,12,0,0,1-24,0ZM12,108a12,12,0,0,1,0-24h4a12,12,0,0,1,0,24ZM120.62,24.21l4-12a12,12,0,0,1,22.77,7.58l-4,12a12,12,0,0,1-22.77-7.58Zm-81.23,104a12,12,0,0,1-7.59,15.17l-12,4a12,12,0,1,1-7.59-22.76l12-4A12,12,0,0,1,39.39,128.21Z";

export type Point = readonly [x: number, z: number];
export type Note =
  | { kind: "text"; text: string; at: Point; size: number; align: "left" | "center"; /** degrees, clockwise as seen from the viewer */ rotate?: number; bold?: boolean }
  | { kind: "icon"; path: string; at: Point; size: number }
  /** A hand-drawn stroke from → via → to (a smooth curve), with an arrowhead at `to`. */
  | { kind: "arrow"; from: Point; via: Point; to: Point; width: number };

export type Shape = "landscape" | "compact" | "square" | "portrait";

/**
 * The screen's shape. The landscape layout needs ±1.75 m of floor, which screens narrower than
 * 1.6:1 don't show: from 1.3:1 (iPads, 1024 × 768, 1366 × 900) they get the compact layout,
 * within ±1.2 m; squarer ones the same pulled closer still, within ±1.05 m.
 */
export function screenShape(width: number, height: number): Shape {
  const aspect = width / height;
  return aspect < 1 ? "portrait" : aspect < 1.3 ? "square" : aspect < 1.6 ? "compact" : "landscape";
}
export type Input = "mouse" | "touch";

/** The words, by the visitor's input: a mouse clicks and scrolls; a finger taps and swipes. */
function wording(input: Input) {
  return input === "mouse"
    ? { hold: "Hold to speaker mode", twice: "Double click to message mode", twiceIcon: CURSOR_CLICK, more: "Scroll down to view more" }
    : { hold: "Hold to speaker mode", twice: "Double tap to message mode", twiceIcon: HAND_TAP, more: "Swipe up to view more" };
}

/** Everything written on the floor, also as plain text (for screen readers). */
export function notesText(input: Input) {
  const w = wording(input);
  return `Chat with StevenAI: ${w.hold.toLowerCase()}, ${w.twice.toLowerCase()}. ${w.more}.`;
}

export function notesLayout(shape: Shape, input: Input): Note[] {
  const w = wording(input);
  if (shape === "landscape") {
    // Left of the sphere's foot: how to talk to it, its arrow curving in to the sphere. Right: more below.
    return [
      { kind: "text", text: "Chat with StevenAI", at: [-1.6, 0.5], size: 0.13, align: "left", rotate: -4 },
      { kind: "arrow", from: [-0.52, 0.45], via: [-0.28, 0.46], to: [-0.3, 0.28], width: 0.016 },
      { kind: "icon", path: HAND_TAP, at: [-1.64, 0.63], size: 0.11 },
      { kind: "text", text: w.hold, at: [-1.54, 0.67], size: 0.09, align: "left", rotate: -3 },
      { kind: "icon", path: w.twiceIcon, at: [-1.66, 0.78], size: 0.11 },
      { kind: "text", text: w.twice, at: [-1.54, 0.82], size: 0.09, align: "left", rotate: -3 },
      { kind: "text", text: w.more, at: [1.2, 0.6], size: 0.09, align: "center", rotate: -3, bold: true },
      { kind: "arrow", from: [1.2, 0.65], via: [1.21, 0.72], to: [1.2, 0.8], width: 0.013 },
    ];
  }
  if (shape === "compact" || shape === "square") {
    // The same two groups, smaller and pulled in toward the sphere; on a squarer screen, closer still.
    const l = shape === "compact" ? -0.15 : 0; // the left group's shift (m)
    const r = shape === "compact" ? 0.15 : 0; // the right group's
    return [
      { kind: "text", text: "Chat with StevenAI", at: [-1.02 + l, 0.56], size: 0.11, align: "left", rotate: -4 },
      { kind: "arrow", from: [-0.12 + l, 0.5], via: [0.06 + l, 0.5], to: [0.02 + l / 2, 0.36], width: 0.013 },
      { kind: "icon", path: HAND_TAP, at: [-1.06 + l, 0.68], size: 0.09 },
      { kind: "text", text: w.hold, at: [-0.98 + l, 0.71], size: 0.075, align: "left", rotate: -3 },
      { kind: "icon", path: w.twiceIcon, at: [-1.07 + l, 0.8], size: 0.09 },
      { kind: "text", text: w.twice, at: [-0.98 + l, 0.835], size: 0.075, align: "left", rotate: -3 },
      { kind: "text", text: w.more, at: [0.62 + r, 0.66], size: 0.075, align: "center", rotate: -3, bold: true },
      { kind: "arrow", from: [0.62 + r, 0.7], via: [0.625 + r, 0.76], to: [0.62 + r, 0.82], width: 0.011 },
    ];
  }
  // Portrait: the same, stacked in the narrow strip in front of the sphere.
  return [
    { kind: "text", text: "Chat with StevenAI", at: [-0.02, 0.6], size: 0.085, align: "center", rotate: -3 },
    { kind: "arrow", from: [0.38, 0.55], via: [0.42, 0.49], to: [0.32, 0.44], width: 0.01 },
    { kind: "icon", path: HAND_TAP, at: [-0.5, 0.7], size: 0.07 },
    { kind: "text", text: w.hold, at: [-0.43, 0.725], size: 0.062, align: "left", rotate: -3 },
    { kind: "icon", path: w.twiceIcon, at: [-0.5, 0.81], size: 0.07 },
    { kind: "text", text: w.twice, at: [-0.43, 0.835], size: 0.062, align: "left", rotate: -3 },
    { kind: "text", text: w.more, at: [-0.06, 0.98], size: 0.062, align: "center", bold: true },
    { kind: "arrow", from: [0.3, 0.915], via: [0.303, 0.953], to: [0.3, 0.99], width: 0.009 },
  ];
}
