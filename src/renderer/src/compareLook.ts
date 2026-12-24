// Compare's zoom and panning: ONE state for every picture on screen (side by side, Flip and Wipe all
// use it), so the two sides can never disagree. Every opening of Compare starts from INITIAL_LOOK
// (the panel is mounted fresh each time; owner's bug report 2026-11-26).

export type Zoom = 1 | 2 | 4;

export interface Look {
  zoom: Zoom;
  /** Which part is shown when zoomed in: 0 = left/top edge, 1 = right/bottom edge, 0.5 = centre. */
  pan: { x: number; y: number };
}

export const INITIAL_LOOK: Look = Object.freeze({ zoom: 1, pan: Object.freeze({ x: 0.5, y: 0.5 }) }) as Look;

const clamp = (v: number) => (Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : 0.5);

/** A new zoom keeps the place looked at; back to 1x there is nothing to pan, so it re-centres. */
export function zoomTo(look: Look, zoom: Zoom): Look {
  return zoom === 1 ? { zoom: 1, pan: { x: 0.5, y: 0.5 } } : { zoom, pan: look.pan };
}

/** Panning (dragging a picture or clicking the small map); ignored at 1x. */
export function panTo(look: Look, pan: { x: number; y: number }): Look {
  return look.zoom === 1 ? look : { zoom: look.zoom, pan: { x: clamp(pan.x), y: clamp(pan.y) } };
}

/** Where a picture sits in its box (the same for every side): size and offset in pixels. */
export function placement(look: Look, w: number, h: number): { width: number; height: number; left: number; top: number } {
  const width = w * look.zoom;
  const height = h * look.zoom;
  return { width, height, left: 0 - look.pan.x * (width - w), top: 0 - look.pan.y * (height - h) };
}
