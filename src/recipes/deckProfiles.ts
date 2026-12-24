// Stream Deck geometry: the ONE place these numbers live (spec section 9), so a calibration fix
// is made once. Owner's decisions, 2026-11-21:
// - 15-key: the calibrated 960x544 master is official (key 144, pitch 194, origin 22,10);
//   screensavers are delivered at 480x272.
// - XL screensaver: 1024x600 (SPS_XL_Looper_1024x600_FIXED.bat).
// - Old 912x528 and 1488x720 slicers: "Legacy" options only.
// docs/27 #6 (owner, 2026-12-23): Elgato publishes the key layout ("Unit Pixel Layout" drawings,
// https://docs.elgato.com/streamdeck/hid/stream-deck-xl/). The 15-key drawing (11, 72, 25, 9 across; 5, 72, 25, 1
// down, on 480x272) is exactly our calibrated layout at half size. The XL drawing (1024x600: left 14, keys 96, 32
// between columns; top 47, keys 96, 39 between rows, bottom 52) at 1.5x gives the new official XL master: 1536x900,
// key 144, columns from 21 every 192, rows from 70.5 every 202.5 (each rounded to a whole pixel). The 1542x738 guess
// is now an older layout. Not yet tried on a real XL.

/** "provisional" is no longer used by any layout (kept so old code paths read clearly). */
export type DeckStatus = "official" | "provisional" | "legacy";

/** A master canvas that is cut into key tiles. */
export interface DeckProfile {
  id: string;
  label: string;
  device: "15" | "xl";
  status: DeckStatus;
  canvas: { w: number; h: number };
  cols: number;
  rows: number;
  key: number;
  /** From one key's start to the next: across and down (the XL's rows are further apart than its columns). */
  pitch: { x: number; y: number };
  /** The first key's top-left corner (may be half a pixel: every key position is rounded). */
  origin: { x: number; y: number };
  /** WebP quality for key tiles (the BATs: 85 calibrated 15-key, 80 for the others). */
  tileQuality: number;
  /** Where the numbers come from (the BAT it reproduces; for the code and tests). */
  source: string;
  /** What the layout is, in plain words (shown to people). */
  note: string;
}

export const DECK_PROFILES: DeckProfile[] = [
  {
    id: "15-calibrated",
    label: "15-key (MK.2) · 960×544 calibrated",
    device: "15",
    status: "official",
    canvas: { w: 960, h: 544 },
    cols: 5,
    rows: 3,
    key: 144,
    pitch: { x: 194, y: 194 },
    origin: { x: 22, y: 10 },
    tileQuality: 85,
    source: "SPS_15K_Slicer_960x544.bat (physically calibrated on the owner's device)",
    note: "Calibrated on a real 15-key Stream Deck: use this one.",
  },
  {
    id: "xl-official",
    label: "XL (32-key) · 1536×900 Elgato's official layout",
    device: "xl",
    status: "official",
    canvas: { w: 1536, h: 900 },
    cols: 8,
    rows: 4,
    key: 144,
    pitch: { x: 192, y: 202.5 },
    origin: { x: 21, y: 70.5 },
    tileQuality: 80,
    source: "Elgato's Unit Pixel Layout drawing for the Stream Deck XL (1024x600), at 1.5x (docs/27 #6)",
    note: "Elgato's official layout: exactly 1.5 times the 1024×600 screensaver, so the same video works for both.",
  },
  {
    id: "15-legacy",
    label: "15-key · 912×528 older layout",
    device: "15",
    status: "legacy",
    canvas: { w: 912, h: 528 },
    cols: 5,
    rows: 3,
    key: 144,
    pitch: { x: 192, y: 192 },
    origin: { x: 0, y: 0 },
    tileQuality: 80,
    source: "sps_slicer_15x_144px.bat (superseded by the calibrated profile)",
    note: "An older 15-key layout, kept for masters made before the calibrated one.",
  },
  {
    id: "xl-provisional",
    label: "XL (32-key) · 1542×738 older layout",
    device: "xl",
    status: "legacy",
    canvas: { w: 1542, h: 738 },
    cols: 8,
    rows: 4,
    key: 144,
    pitch: { x: 194, y: 194 },
    origin: { x: 22, y: 10 },
    tileQuality: 80,
    source: "SPS_XL_Slicer_1542x738_PROV.bat (an earlier guess from the 15-key calibration; id kept for saved presets)",
    note: "An older XL layout (an earlier guess), kept for masters made with it.",
  },
  {
    id: "xl-legacy",
    label: "XL (32-key) · 1488×720 older layout",
    device: "xl",
    status: "legacy",
    canvas: { w: 1488, h: 720 },
    cols: 8,
    rows: 4,
    key: 144,
    pitch: { x: 192, y: 192 },
    origin: { x: 0, y: 0 },
    tileQuality: 80,
    source: "sps_slicer_32xl_144px.bat / SPS_XL_32Key_Template_Maker_FFmpeg_1488x720.bat",
    note: "An older XL layout, kept for masters made with it.",
  },
];

/** Screensaver outputs per device (what the Stream Deck shows full-screen). */
export const SCREENSAVERS = {
  "15": { w: 480, h: 272, quality: 85, suffix: "15Key_480x272_Screensaver", source: "SPS_15K_Looper_480x272.bat" },
  xl: { w: 1024, h: 600, quality: 65, suffix: "XL_1024x600_Screensaver", source: "SPS_XL_Looper_1024x600_FIXED.bat" },
} as const;

export function deckProfile(id: string): DeckProfile {
  return DECK_PROFILES.find((p) => p.id === id) ?? DECK_PROFILES[0];
}

export interface KeyRect {
  row: number; // 1-based, as the BATs name tiles r<row>_c<col>
  col: number;
  x: number;
  y: number;
  size: number;
}

/** Every key window on the master canvas, row by row (each position rounded to a whole pixel). */
export function keyRects(p: DeckProfile): KeyRect[] {
  const out: KeyRect[] = [];
  for (let r = 1; r <= p.rows; r++) {
    for (let c = 1; c <= p.cols; c++) {
      out.push({ row: r, col: c, x: Math.round(p.origin.x + (c - 1) * p.pitch.x), y: Math.round(p.origin.y + (r - 1) * p.pitch.y), size: p.key });
    }
  }
  return out;
}

/** The bars between and around the keys (for the black stencil), as the 15-key stencil BAT draws them. */
export function gapRects(p: DeckProfile): { x: number; y: number; w: number; h: number }[] {
  const { w, h } = p.canvas;
  const keys = keyRects(p);
  const xs = keys.filter((k) => k.row === 1).map((k) => k.x);
  const ys = keys.filter((k) => k.col === 1).map((k) => k.y);
  const bars: { x: number; y: number; w: number; h: number }[] = [];
  // Columns: left margin, the gaps between keys, right margin.
  bars.push({ x: 0, y: 0, w: xs[0], h });
  for (let c = 1; c < xs.length; c++) bars.push({ x: xs[c - 1] + p.key, y: 0, w: xs[c] - xs[c - 1] - p.key, h });
  const right = xs[xs.length - 1] + p.key;
  bars.push({ x: right, y: 0, w: w - right, h });
  // Rows: top margin, gaps, bottom margin.
  bars.push({ x: 0, y: 0, w, h: ys[0] });
  for (let r = 1; r < ys.length; r++) bars.push({ x: 0, y: ys[r - 1] + p.key, w, h: ys[r] - ys[r - 1] - p.key });
  const bottom = ys[ys.length - 1] + p.key;
  bars.push({ x: 0, y: bottom, w, h: h - bottom });
  return bars.filter((b) => b.w > 0 && b.h > 0);
}
