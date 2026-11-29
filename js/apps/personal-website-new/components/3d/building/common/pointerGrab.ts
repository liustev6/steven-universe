/**
 * Something you're dragging in the world (e.g. a chair you're turning). Pressing on it grabs the
 * pointer (interaction.tsx); until you let go, moving the pointer drags it instead of turning the
 * view (PlayerControls.tsx: it routes the movement here).
 */
export const pointerGrab: { drag: ((dxPixels: number) => void) | null } = { drag: null };
