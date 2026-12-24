// Clip Cutter R2a (docs/17 "Round 2", "Notes for R2"; docs/18 step 1): Export for AI. Pure: sheet timing,
// the per-game kill-feed box, frame geometry and the FFmpeg arguments for one frame, the sheet layout
// (drawn on a canvas by the main process), manifest.json and README.md.

import { withoutFolders } from "../inspect";
import { sec } from "./args";
import { actionOutside, type Marks } from "./marks";
import type { ClipEntry, ClipStatus, CutFile, CutState } from "./project";
import { insideCut, type Moment } from "./moments";
import { SONG_ANSWER_FIELDS, songManifest, songReadme, type ProjectSong } from "./song";

/** 2 since R4 A (the song block and song_in_sec / payoff_on_sec); answers in version 1 still import. */
export const AI_SCHEMA_VERSION = 2;
/**
 * Pass-1 sheet (owner 2026-12-04, after the Grok test): frames spread over the whole kept part, IN to OUT, two
 * close to ACTION (ACTION -0.5 / +0.5 s) and a little context outside it. Picked by time (docs/18: works for
 * 30/60 fps and VFR alike). 6 frames (3 x 2); a longer kept part gets more rows (SHEET_ROWS_BY_LENGTH).
 */
export const ACTION_PAIR = [-0.5, 0.5];
/** Kept length (s) up to which a sheet has 2 rows, then 3; longer ones get 4. */
export const SHEET_ROWS_BY_LENGTH: [number, number] = [12, 24];
/** How far outside IN / OUT a context frame looks, seconds. */
export const CONTEXT_SEC = 2;
/** The middle part kept for the AI frames when the game has a kill-feed box (owner's centre crop idea). */
export const CENTRE_CROP = 0.8;
/** Tile widths: Standard ~960 px sheets, Detailed ~1,500 px (docs/17: what AIs take without shrinking). */
export const SHEET_TILE: Record<SheetSize, number> = { standard: 320, detailed: 500 };
export type SheetSize = "standard" | "detailed";
/** The kill-feed inset at 0.8x its real size (at 1080p) on a Detailed sheet (docs/18 step 1). */
export const INSET_SCALE = 0.8;
/** Clips per PDF (chat apps limit attachments; docs/17). */
export const PDF_BATCH = 20;

/** A box over the full frame, in fractions of its width and height (so any resolution works). */
export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}
/** Predecessor's instant kill feed, top-left (docs/18 step 1: x 20-240, y 128-338 at 1920 x 1080). */
export const DEFAULT_KILL_FEED_BOX: Box = { x: 20 / 1920, y: 128 / 1080, w: 220 / 1920, h: 210 / 1080 };
const MIN_BOX = 0.03;

const r4 = (v: number) => Math.round(v * 10000) / 10000;

/** Keeps a box inside the frame and at least a little bigger than nothing. */
export function clampBox(b: Box): Box {
  const w = Math.min(1, Math.max(MIN_BOX, b.w));
  const h = Math.min(1, Math.max(MIN_BOX, b.h));
  return { x: r4(Math.min(1 - w, Math.max(0, b.x))), y: r4(Math.min(1 - h, Math.max(0, b.y))), w: r4(w), h: r4(h) };
}

/** Boxes are saved once per game, by game name (case and spaces at the ends don't matter). */
export const gameKey = (game: string) => game.trim().toLowerCase();
export function boxFor(boxes: Record<string, Box>, game: string): Box | null {
  const b = boxes[gameKey(game)];
  return b ? clampBox(b) : null;
}
export function withBox(boxes: Record<string, Box>, game: string, box: Box | null): Record<string, Box> {
  const next = { ...boxes };
  if (box) next[gameKey(game)] = clampBox(box);
  else delete next[gameKey(game)];
  return next;
}
export function readBoxes(v: unknown): Record<string, Box> {
  const out: Record<string, Box> = {};
  if (!v || typeof v !== "object") return out;
  for (const [k, b] of Object.entries(v as Record<string, Partial<Box>>)) {
    if (b && [b.x, b.y, b.w, b.h].every((n) => typeof n === "number" && Number.isFinite(n))) out[gameKey(k)] = clampBox(b as Box);
  }
  return out;
}

// ---------- which moments ----------

export interface SheetFrame {
  /** Seconds in the clip. */
  t: number;
  /** Seconds from ACTION, to 0.1 s (null: the clip has no ACTION). */
  offset: number | null;
  /** Outside IN-OUT: shown for context, not part of the kept clip. */
  context: boolean;
  /** The frame at IN, at OUT, or one of the two close to ACTION. */
  mark: "in" | "out" | "action" | null;
  /** One of the two frames of a moment (R4 B1): its word and the distance from it (−0.5 / +0.5 s). */
  moment?: { word: string; offset: number };
}

/** 6, 9 or 12 frames: an extra row for a longer kept part. */
export function sheetFrameCount(m: Marks): number {
  const kept = m.out - m.in;
  return kept <= SHEET_ROWS_BY_LENGTH[0] ? 6 : kept <= SHEET_ROWS_BY_LENGTH[1] ? 9 : 12;
}

const r2 = (v: number) => Math.round(v * 100) / 100;

/**
 * Which moments a sheet shows, in time order: the two close to ACTION, IN, OUT, a context frame after OUT (and
 * before IN on bigger sheets), then the biggest gaps inside IN-OUT are filled, so no part of the kept clip is
 * left out. Frames closer than 0.4 s to one already chosen are skipped.
 */
export function sheetTimes(m: Marks, durationSec: number, moments: Moment[] = []): SheetFrame[] {
  const last = Math.max(0, durationSec - 0.05);
  const at = (t: number) => r2(Math.min(last, Math.max(0, t)));
  const n = sheetFrameCount(m);
  const pts: { t: number; mark: SheetFrame["mark"] }[] = [];
  const add = (t: number, mark: SheetFrame["mark"]) => {
    const c = at(t);
    if (pts.length < n && pts.every((p) => Math.abs(p.t - c) >= 0.4)) pts.push({ t: c, mark });
  };
  if (m.action !== null) for (const o of ACTION_PAIR) add(m.action + o, "action");
  add(m.in, "in");
  add(m.out, "out");
  if (m.out < last - 0.3) add(m.out + Math.min(CONTEXT_SEC, last - m.out), null);
  if (n >= 9 && m.in > 0.3) add(m.in - Math.min(CONTEXT_SEC, m.in), null);
  // The frames left go to the gaps inside IN-OUT, each time to the gap whose pieces are still the longest,
  // then are spread evenly in their gap: the biggest gap on the sheet is as small as it can be.
  const inside = [...new Set([at(m.in), at(m.out), ...pts.map((p) => p.t).filter((t) => t > m.in && t < m.out)])].sort((a, b) => a - b);
  const gaps = inside.slice(1).map((t, i) => ({ from: inside[i], len: t - inside[i], extra: 0 }));
  for (let left = n - pts.length; left > 0 && gaps.length; left--) {
    const g = gaps.reduce((a, b) => (b.len / (b.extra + 1) > a.len / (a.extra + 1) ? b : a));
    if (g.len / (g.extra + 1) < 0.8) break;
    g.extra++;
  }
  for (const g of gaps) for (let k = 1; k <= g.extra; k++) pts.push({ t: at(g.from + (g.len * k) / (g.extra + 1)), mark: null });
  // Moments (R4 B1): a frame pair each (−0.5 / +0.5 s), on top of the frames above, anywhere in the recording. A
  // frame within MOMENT_MERGE_SEC of one already chosen takes the moment's label instead of a second, same picture.
  const mo: { t: number; mark: SheetFrame["mark"]; moment?: SheetFrame["moment"] }[] = pts;
  for (const x of moments) {
    for (const o of MOMENT_PAIR) {
      const c = at(x.t + o);
      const near = mo.find((p) => Math.abs(p.t - c) < MOMENT_MERGE_SEC);
      if (near) near.moment ??= { word: x.word, offset: o };
      else mo.push({ t: c, mark: null, moment: { word: x.word, offset: o } });
    }
  }
  // IN and OUT frames belong to the kept part even when rounding puts them a hair outside it.
  const slack = 0.006;
  return mo
    .sort((a, b) => a.t - b.t)
    .map((p) => ({
      t: p.t,
      offset: m.action === null ? null : Math.round((p.t - m.action) * 10) / 10,
      context: p.mark !== "in" && p.mark !== "out" && (p.t < m.in - slack || p.t > m.out + slack),
      mark: p.mark,
      ...(p.moment ? { moment: p.moment } : {}),
    }));
}
/** A moment's two frames, seconds from it (like ACTION's pair). */
export const MOMENT_PAIR = [-0.5, 0.5];
/** A moment frame this close to a frame already on the sheet labels that frame instead. */
export const MOMENT_MERGE_SEC = 0.2;

// ---------- one frame from FFmpeg ----------

export interface FrameGeometry {
  tileW: number;
  tileH: number;
  /** 0 when there's no inset. */
  insetW: number;
  insetH: number;
  /** The centre crop is used only together with a kill-feed box (owner: otherwise uncropped). */
  crop: boolean;
  /** The kill-feed box in source pixels. */
  box: { x: number; y: number; w: number; h: number } | null;
}

const even = (v: number) => Math.max(2, Math.round(v / 2) * 2);

export function frameGeometry(srcW: number | null, srcH: number | null, size: SheetSize, box: Box | null): FrameGeometry {
  const w = srcW && srcW > 0 ? srcW : 1920;
  const h = srcH && srcH > 0 ? srcH : 1080;
  const tileW = SHEET_TILE[size];
  const tileH = even((tileW * h) / w);
  if (!box) return { tileW, tileH, insetW: 0, insetH: 0, crop: false, box: null };
  const b = clampBox(box);
  const px = { x: Math.round(b.x * w), y: Math.round(b.y * h), w: even(b.w * w), h: even(b.h * h) };
  px.w = Math.min(px.w, w - px.x - ((w - px.x) % 2));
  px.h = Math.min(px.h, h - px.y - ((h - px.y) % 2));
  // As big as on a 1080p frame at 0.8x (Detailed), smaller on Standard; never over half the tile.
  let k = (1080 / h) * INSET_SCALE * (tileW / SHEET_TILE.detailed);
  k = Math.min(k, (tileW * 0.5) / px.w, (tileH * 0.6) / px.h);
  return { tileW, tileH, insetW: even(px.w * k), insetH: even(px.h * k), crop: true, box: px };
}

/**
 * FFmpeg arguments for one sheet frame as a JPEG on stdout: the tile, and (with a box) the kill-feed inset
 * cut from the full frame before scaling, stacked under it (left-aligned, padded to the tile's width).
 * -ss before -i is frame-accurate when decoding (it picks the frame at that time, whatever the fps).
 */
export function frameArgs(input: string, t: number, g: FrameGeometry): string[] {
  const c = Math.round(((1 - CENTRE_CROP) / 2) * 1000) / 1000;
  const filter = !g.box
    ? `[0:V:0]scale=${g.tileW}:${g.tileH},setsar=1[out]`
    : `[0:V:0]split[a][b];` +
      `[a]crop=iw*${CENTRE_CROP}:ih*${CENTRE_CROP}:iw*${c}:ih*${c},scale=${g.tileW}:${g.tileH},setsar=1[m];` +
      `[b]crop=${g.box.w}:${g.box.h}:${g.box.x}:${g.box.y},scale=${g.insetW}:${g.insetH},setsar=1,pad=${g.tileW}:${g.insetH}:0:0:black[i];` +
      `[m][i]vstack[out]`;
  return ["-hide_banner", "-v", "error", "-ss", sec(t), "-i", input, "-frames:v", "1", "-filter_complex", filter, "-map", "[out]", "-q:v", "3", "-f", "image2pipe", "-c:v", "mjpeg", "pipe:1"];
}

// ---------- the sheet ----------

/** 0:36.88 */
export function clockText(t: number): string {
  const s = Math.max(0, t);
  const m = Math.floor(s / 60);
  return `${m}:${(s - m * 60).toFixed(2).padStart(5, "0")}`;
}

export function offsetText(f: SheetFrame): string {
  // A moment frame (R4 B1): "★ orbital −0.5 s", and "outside cut" (short, so it fits the strip under the picture) when it's outside IN-OUT.
  if (f.moment && f.mark === null) {
    const o = f.moment.offset;
    return `★ ${f.moment.word || "moment"} ${o > 0 ? "+" : "−"}${Math.abs(o)} s${f.context ? " · outside cut" : ""}`;
  }
  const a = f.offset === null ? "" : `ACTION ${f.offset > 0 ? "+" : f.offset < 0 ? "−" : "±"}${Math.abs(f.offset)} s`;
  const lead = f.context ? "context" : f.mark === "in" ? "IN" : f.mark === "out" ? "OUT" : "";
  return [lead, a].filter(Boolean).join(" · ");
}

export interface SheetSpec {
  geom: FrameGeometry;
  /** "CLIP_003 · Predecessor · 2026-11-29 23:33:22" */
  title: string;
  /** "ACTION 0:36.88 (loudest moment, not checked) · kept 0:28.88 → 0:40.88 · Keep" */
  note: string;
  frames: SheetFrame[];
  /** For the bar under the header: the marks and the clip's length. */
  marks: Marks;
  durationSec: number;
  /** When a clip's frames are split over two sheets: the other sheet's frames (dim ticks on the bar). */
  otherFrames?: SheetFrame[];
  /** The clip's moments (R4 B1): yellow marks on the bar. */
  moments?: Moment[];
}

/**
 * The longest side a sheet may have: AIs shrink bigger images (Claude: about 1,568 px), which would make the
 * kill-feed inset unreadable. A clip whose sheet would be bigger gets two (or more) sheets instead, never shrunk.
 */
export const MAX_SHEET_SIDE = 1568;

export interface SheetPage {
  /** "CLIP_001.jpg", or "CLIP_001a.jpg" / "CLIP_001b.jpg" when split. */
  file: string;
  spec: SheetSpec;
  /** Index of this sheet's first frame in the clip's frames. */
  from: number;
}

/** One sheet if it fits MAX_SHEET_SIDE; otherwise as few sheets as fit, whole rows, frames in time order. */
export function sheetPages(spec: SheetSpec, id: string): SheetPage[] {
  const rows = Math.max(1, Math.ceil(spec.frames.length / 3));
  for (let n = 1; n <= rows; n++) {
    const per = 3 * Math.ceil(rows / n);
    const parts: SheetFrame[][] = [];
    for (let i = 0; i < spec.frames.length; i += per) parts.push(spec.frames.slice(i, i + per));
    if (parts.length === 0) parts.push([]);
    const pages = parts.map((frames, k) => {
      const letter = String.fromCharCode(97 + k);
      const one = parts.length === 1;
      return {
        file: `${id}${one ? "" : letter}.jpg`,
        from: k * per,
        spec: one
          ? spec
          : {
              ...spec,
              title: `${spec.title} · sheet ${letter} of ${parts.length}`,
              frames,
              otherFrames: spec.frames.filter((f) => !frames.includes(f)),
            },
      };
    });
    if (n === rows || pages.every((p) => { const l = sheetLayout(p.spec); return Math.max(l.width, l.height) <= MAX_SHEET_SIDE; })) return pages;
  }
  return [];
}

export type SheetOp =
  | { kind: "rect"; x: number; y: number; w: number; h: number; color: string }
  | { kind: "text"; x: number; y: number; text: string; size: number; color: string; bold: boolean; maxW: number; align?: "left" | "center" | "right" }
  /** Draws part of frame image `index` (the FFmpeg output: tile on top, inset under it). */
  | { kind: "image"; index: number; sx: number; sy: number; sw: number; sh: number; x: number; y: number; w: number; h: number };

export const SHEET_COLORS = { bg: "#0b1220", strip: "#101a2e", text: "#ffffff", action: "#ff7a2b", context: "#9aa7bd", dim: "rgba(0,0,0,0.45)", insetEdge: "#2ec5ff", bar: "#22324f", kept: "#2ec5ff", tick: "#ffffff", other: "#4d5d7a", moment: "#ffd23f" };

/**
 * Where everything goes on a sheet: header, a thin IN → ACTION → OUT bar (the whole clip, the kept part, a tick per
 * frame, ACTION marked), then 3 tiles per row with a time strip under each frame, never on it (docs/18).
 */
export function sheetLayout(spec: SheetSpec): { width: number; height: number; ops: SheetOp[] } {
  const { geom: g } = spec;
  const s = g.tileW / SHEET_TILE.detailed;
  const gap = Math.round(4 * s);
  const titleH = Math.round(66 * s);
  const barH = Math.round(54 * s);
  const headH = titleH + barH;
  const stripH = Math.max(g.insetH + 2 * gap, Math.round(78 * s));
  const width = 3 * g.tileW + 4 * gap;
  const rows = Math.ceil(spec.frames.length / 3);
  const height = headH + rows * (g.tileH + stripH) + (rows + 1) * gap;
  const C = SHEET_COLORS;
  const ops: SheetOp[] = [{ kind: "rect", x: 0, y: 0, w: width, h: height, color: C.bg }];
  ops.push({ kind: "text", x: Math.round(12 * s), y: Math.round(28 * s), text: spec.title, size: Math.round(24 * s), color: C.text, bold: true, maxW: width - Math.round(24 * s) });
  ops.push({ kind: "text", x: Math.round(12 * s), y: Math.round(54 * s), text: spec.note, size: Math.round(17 * s), color: C.action, bold: false, maxW: width - Math.round(24 * s) });
  ops.push(...timeBar(spec, Math.round(12 * s), titleH, width - Math.round(24 * s), s));
  spec.frames.forEach((f, i) => {
    const x = gap + (i % 3) * (g.tileW + gap);
    const y = headH + gap + Math.floor(i / 3) * (g.tileH + stripH + gap);
    ops.push({ kind: "image", index: i, sx: 0, sy: 0, sw: g.tileW, sh: g.tileH, x, y, w: g.tileW, h: g.tileH });
    // Moment frames are never darkened, even outside IN-OUT: the owner marked them on purpose.
    const isMoment = !!f.moment && f.mark === null;
    if (f.context && !isMoment) ops.push({ kind: "rect", x, y, w: g.tileW, h: g.tileH, color: C.dim });
    ops.push({ kind: "rect", x, y: y + g.tileH, w: g.tileW, h: stripH, color: C.strip });
    ops.push({ kind: "text", x: x + Math.round(12 * s), y: y + g.tileH + Math.round(32 * s), text: clockText(f.t), size: Math.round(26 * s), color: C.text, bold: true, maxW: g.tileW - g.insetW - Math.round(20 * s) });
    const off = offsetText(f);
    if (off) ops.push({ kind: "text", x: x + Math.round(12 * s), y: y + g.tileH + Math.round(60 * s), text: off, size: Math.round(19 * s), color: isMoment ? C.moment : f.context ? C.context : C.action, bold: true, maxW: g.tileW - g.insetW - Math.round(20 * s) });
    if (g.insetW) {
      const ix = x + g.tileW - g.insetW - gap;
      const iy = y + g.tileH + Math.round((stripH - g.insetH) / 2);
      ops.push({ kind: "rect", x: ix - 1, y: iy - 1, w: g.insetW + 2, h: g.insetH + 2, color: C.insetEdge });
      ops.push({ kind: "image", index: i, sx: 0, sy: g.tileH, sw: g.insetW, sh: g.insetH, x: ix, y: iy, w: g.insetW, h: g.insetH });
    }
  });
  return { width, height, ops };
}

/** The bar under the header: whole clip, kept part (blue), a white tick per frame, ACTION (orange) with its time. */
function timeBar(spec: SheetSpec, x0: number, top: number, w: number, s: number): SheetOp[] {
  const C = SHEET_COLORS;
  const d = Math.max(0.1, spec.durationSec);
  const m = spec.marks;
  const x = (t: number) => Math.round(x0 + (Math.min(d, Math.max(0, t)) / d) * w);
  const y = top + Math.round(22 * s);
  const h = Math.max(4, Math.round(8 * s));
  const size = Math.round(15 * s);
  const ops: SheetOp[] = [
    { kind: "rect", x: x0, y, w, h, color: C.bar },
    { kind: "rect", x: x(m.in), y, w: Math.max(2, x(m.out) - x(m.in)), h, color: C.kept },
  ];
  // The other sheet's frames (split clips): short dim ticks, so you see where this sheet's part sits.
  for (const f of spec.otherFrames ?? []) ops.push({ kind: "rect", x: x(f.t) - 1, y: y - Math.round(2 * s), w: 2, h: h + Math.round(4 * s), color: C.other });
  for (const f of spec.frames) ops.push({ kind: "rect", x: x(f.t) - 1, y: y - Math.round(4 * s), w: 2, h: h + Math.round(8 * s), color: f.context ? C.context : C.tick });
  for (const mo of spec.moments ?? []) ops.push({ kind: "rect", x: x(mo.t) - Math.round(2 * s), y: y - Math.round(6 * s), w: Math.max(3, Math.round(4 * s)), h: h + Math.round(12 * s), color: C.moment });
  // The clip's length, top right; ACTION's label stays inside the bar (owner 2026-12-22: near the right edge it was cut
  // off and ran into the length), and the length is left out when the two would overlap.
  const lenText = clockText(d);
  const lenSize = Math.round(13 * s);
  const lenLeft = x0 + w - textWidth(lenText, lenSize, false);
  let showLength = true;
  if (m.action !== null) {
    ops.push({ kind: "rect", x: x(m.action) - Math.round(2 * s), y: y - Math.round(8 * s), w: Math.max(3, Math.round(4 * s)), h: h + Math.round(16 * s), color: C.action });
    const label = `ACTION ${clockText(m.action)}`;
    const lw = textWidth(label, size, true);
    const ax = x(m.action);
    const place = ax + lw / 2 > x0 + w ? { x: x0 + w, align: "right" as const, left: x0 + w - lw, right: x0 + w } : ax - lw / 2 < x0 ? { x: x0, align: "left" as const, left: x0, right: x0 + lw } : { x: ax, align: "center" as const, left: ax - lw / 2, right: ax + lw / 2 };
    ops.push({ kind: "text", x: place.x, y: y - Math.round(10 * s), text: label, size, color: C.action, bold: true, maxW: Math.round(200 * s), align: place.align });
    if (place.right > lenLeft - Math.round(8 * s)) showLength = false;
  }
  const below = y + h + Math.round(19 * s);
  ops.push({ kind: "text", x: x(m.in), y: below, text: `IN ${clockText(m.in)}`, size, color: C.kept, bold: true, maxW: Math.round(160 * s), align: x(m.in) > x0 + w * 0.85 ? "right" : "left" });
  ops.push({ kind: "text", x: x(m.out), y: below, text: `OUT ${clockText(m.out)}`, size, color: C.kept, bold: true, maxW: Math.round(160 * s), align: x(m.out) < x0 + w * 0.15 ? "left" : "right" });
  if (showLength) ops.push({ kind: "text", x: x0 + w, y: y - Math.round(10 * s), text: lenText, size: lenSize, color: C.context, bold: false, maxW: Math.round(100 * s), align: "right" });
  return ops;
}

/** A generous guess of a sheet text's width (Segoe UI; the layout is pure, so it can't measure). */
export function textWidth(text: string, size: number, bold: boolean): number {
  return Math.ceil(text.length * size * (bold ? 0.64 : 0.56));
}

// ---------- clip IDs ----------

export const clipIdText = (n: number) => `CLIP_${String(n).padStart(3, "0")}`;

/** Stable IDs: a clip keeps its number in every export of this project; new clips get the next ones. */
export function assignClipIds(clips: ClipEntry[], files: string[], next: number): { ids: Record<string, number>; next: number } {
  const ids: Record<string, number> = {};
  let n = Math.max(1, next, ...clips.map((c) => (c.clipId ?? 0) + 1));
  for (const f of files) {
    const e = clips.find((c) => c.file === f);
    if (!e) continue;
    ids[f] = e.clipId ?? n++;
  }
  return { ids, next: n };
}

/** Was ACTION put there by a person? (Old saves: it differs from both the current and the R1 guess.) */
export function actionChecked(e: ClipEntry, guess: number | null, loudest: number | null): boolean {
  const a = e.marks?.action ?? null;
  if (a === null) return false;
  // An old ACTION outside IN–OUT is moved to the edge, which nobody checked (docs/20 item 16).
  if (e.marks && actionOutside(e.marks)) return false;
  if (e.actionSet) return true;
  const near = (v: number | null) => v !== null && Math.abs(v - a) < 0.01;
  return !near(guess) && !near(loudest);
}

// ---------- manifest.json and README.md ----------

/** A finished cut as the export sees it: copied into the package or not (and why not). */
export interface ExportCut {
  state: CutState;
  /** The cut on the person's computer: used by the app only, never written into the package. */
  file: string | null;
  /** "clips/CLIP_001 ….mp4" when it was copied in and checked; null otherwise. */
  includedAs: string | null;
  /** Why it isn't in the package (null when it is, or when copying wasn't asked for). */
  notIncluded: string | null;
  /** Where the cut starts in the original recording and how long it is, seconds (current cuts only). */
  start: number | null;
  duration: number | null;
  /** The start/length were worked out at export (cuts made before they were recorded), not recorded at Process. */
  estimated: boolean;
}

export interface ExportClip {
  id: string;
  file: string;
  path: string;
  size: number;
  /** ms since 1970 */
  modified: number;
  game: string;
  /** Local time "2026-11-29 23:33:22" */
  recorded: string;
  fromXbox: boolean;
  status: ClipStatus;
  label: string;
  tags: string[];
  note: string;
  marks: Marks;
  actionChecked: boolean;
  durationSec: number;
  fps: number | null;
  width: number | null;
  height: number | null;
  codec: string | null;
  hdr: boolean;
  audio: boolean;
  /** Loudest first. */
  loudMoments: number[];
  /** The owner's moments (R4 B1). */
  moments?: Moment[];
  cut: ExportCut;
  /** "sheets/CLIP_001.jpg", or two when split ("…a.jpg", "…b.jpg"); empty when the clip couldn't be read. */
  sheets: string[];
  /** Every frame, with the sheet it is on. */
  frames: (SheetFrame & { sheet: string })[];
  pdf: string | null;
  /** Why there's no sheet (the clip couldn't be read). */
  problem: string | null;
}

/**
 * Export for AI → "Include clips": none, or the finished cuts copied in as they are. The package never re-encodes
 * anything (owner 2026-12-04: "small copies for upload" tried and removed again).
 */
export type IncludeClips = "none" | "cuts";
export const INCLUDE_CLIPS: IncludeClips[] = ["none", "cuts"];

export interface ExportInfo {
  /** The package folder's name; the answer repeats it so the import knows which export it answers. */
  packageId: string;
  exportedAt: Date;
  folder: string;
  brief: string;
  size: SheetSize;
  /** Games that have a kill-feed box (their sheets are centre-cropped with the feed as an inset). */
  boxGames: string[];
  /** What goes into clips/: nothing, or the finished cuts. */
  include: IncludeClips;
  /** Notes per game (display name → text), written by the person once per game (like the kill-feed box). */
  gameNotes: Record<string, string>;
  pdfs: string[];
  /** Clips the owner hasn't reviewed that aren't sent: listed only, no sheets (docs/24 items 26-28, pass 1). */
  notReviewed: ListedRecording[];
  /** The montage's song (R4 A): only its times go in, never the file or its path. */
  song?: ProjectSong | null;
}

/** One clip the owner hasn't reviewed, not sent: what the manifest lists for it. */
export interface ListedRecording {
  file: string;
  game: string;
  /** Local time, "YYYY-MM-DD HH:MM:SS" (like a clip's `recorded`). */
  recorded: string;
  /** null when the length couldn't be read. */
  durationSec: number | null;
}

/**
 * The trim rule (owner 2026-12-05, replaces docs/24 item 18): longer yes, shorter never. The same words in the
 * manifest and the README.
 */
export const TRIM_RULE =
  "You may make a clip longer (IN earlier, OUT later), never shorter: the app always keeps at least the owner's IN to OUT. If you think a clip should be shorter, keep the owner's marks and say why in shorten_reason; the owner decides.";
/** Why lengthening is always possible: the times are in recordings the owner still has (no paths, owner 2026-12-05). */
export const FULL_RECORDINGS =
  "The clips come from full-length recordings the owner still has, so any clip can be made longer, up to the whole recording (duration_sec).";
/** What the owner's moments are (R4 B1): the same words in the manifest and the README. */
export const MOMENTS_MEANING =
  "moments: other moments the owner marked in a clip besides ACTION (a second kill, a stun, a hit), each with a short word. Each has two sheet frames. A moment can be outside IN-OUT (inside_cut false): the owner wants it considered; lengthen the clip if it belongs in the montage.";
export const KILL_BANNER = "Some games show a kill banner a moment after the kill; if one is cut off at OUT, extend OUT.";

const iso = (ms: number) => new Date(ms).toISOString();
const r3 = (v: number) => Math.round(v * 1000) / 1000;

/** "user" when a person placed ACTION, "loudest_sound" when it's only the loudness guess. */
export const actionSource = (c: ExportClip) => (c.marks.action === null ? null : c.actionChecked ? "user" : "loudest_sound");

const TASK =
  "Suggest which clips to use, in what order, and where to mark them (IN, ACTION, OUT), as JSON in the answer format of README.md. You are not asked to edit video.";
const TIMELINES =
  "All times (in_sec, action_sec, out_sec, loud moments, sheet frames, and your answer) are seconds in the ORIGINAL recording. An included cut starts at cut.cut_start_sec of the original: time in the cut = original time - cut_start_sec.";

export function buildManifest(info: ExportInfo, clips: ExportClip[]): unknown {
  return {
    schema_version: AI_SCHEMA_VERSION,
    package_id: info.packageId,
    app: "Spicy Spleen Media Toolkit · Clip Cutter",
    exported_at: info.exportedAt.toISOString(),
    task: TASK,
    brief: info.brief,
    status_meaning: STATUS_MEANING,
    maybe_clips: clips.filter((c) => c.status === "maybe").map((c) => c.id),
    timelines: TIMELINES,
    owner_notes: NOTES_MANIFEST,
    ask_first: askFirst(!!info.song).replace(/\*\*/g, ""),
    labels_and_tags: "label and tags are the owner's own words too: a short name and keywords for the clip.",
    action_source_meaning: "action_source \"loudest_sound\" means ACTION is only the loudest sound (nobody checked it); \"user\" means the owner placed it.",
    moments_meaning: MOMENTS_MEANING,
    game_notes: info.gameNotes,
    trim_rule: TRIM_RULE,
    full_recordings: FULL_RECORDINGS,
    sheet_layout: {
      frames: `6, 9 or 12 (3 per row): kept part up to ${SHEET_ROWS_BY_LENGTH[0]} s, up to ${SHEET_ROWS_BY_LENGTH[1]} s, longer`,
      placement: `spread over the whole kept part from IN to OUT, two frames at ACTION ${ACTION_PAIR.map(signed).join(" / ")} s, a context frame ${CONTEXT_SEC} s after OUT (and ${CONTEXT_SEC} s before IN on sheets of 9 or more); frames don't cover every second`,
      time_bar: "under the header: the whole clip, the kept part in blue, a tick per frame, ACTION in orange; on a split clip the other sheet's frames are short dim ticks",
      max_side_px: MAX_SHEET_SIDE,
      split: `a sheet is never bigger than ${MAX_SHEET_SIDE} px on its long side (AIs shrink bigger images); a clip that needs more is split over two sheets, CLIP_###a and CLIP_###b, in time order, never shrunk`,
      size: info.size,
      tile_width_px: SHEET_TILE[info.size],
      centre_crop: `middle ${Math.round(CENTRE_CROP * 100)}% of the frame, only for games with a kill-feed box`,
      kill_feed_inset: "for those games: the kill feed cut from the full frame, enlarged, under each frame (right side of the strip)",
      games_with_kill_feed_box: info.boxGames,
      context_frames: "frames outside IN-OUT are darkened and labeled 'context'",
      moment_frames: `two frames per moment the owner marked (${MOMENT_PAIR.map(signed).join(" / ")} s), labeled with a yellow star and its word; never darkened, "outside cut" when outside IN-OUT; yellow marks on the bar`,
    },
    pdfs: info.pdfs,
    pdf_batch_size: PDF_BATCH,
    clips: clips.map((c) => ({
      clip_id: c.id,
      source: { file: c.file, size_bytes: c.size, modified: iso(c.modified) },
      game: c.game,
      recorded_local: c.recorded,
      game_and_time_from: c.fromXbox ? "xbox file name" : "file name and modified time",
      status: c.status,
      label: c.label,
      tags: c.tags,
      note: c.note,
      in_sec: r3(c.marks.in),
      action_sec: c.marks.action === null ? null : r3(c.marks.action),
      action_source: actionSource(c),
      out_sec: r3(c.marks.out),
      kept_sec: r3(c.marks.out - c.marks.in),
      duration_sec: r3(c.durationSec),
      fps: c.fps === null ? null : Math.round(c.fps * 100) / 100,
      resolution: c.width && c.height ? `${c.width}x${c.height}` : null,
      codec: c.codec,
      hdr: c.hdr,
      audio: c.audio,
      loud_moments_sec: c.loudMoments.map(r3),
      moments: (c.moments ?? []).map((mo) => ({ t: r3(mo.t), word: mo.word, inside_cut: insideCut(mo, c.marks) })),
      cut: {
        state: c.cut.state,
        included: c.cut.includedAs !== null,
        included_as: c.cut.includedAs,
        not_included: c.cut.notIncluded,
        cut_start_sec: c.cut.start === null ? null : r3(c.cut.start),
        cut_duration_sec: c.cut.duration === null ? null : r3(c.cut.duration),
        ...(c.cut.estimated ? { cut_times: "worked out at export (this cut was made before its start was recorded)" } : {}),
      },
      sheets: c.sheets,
      sheet_frames: c.frames.map((f) => ({
        time_sec: r3(f.t),
        offset_from_action_sec: f.offset,
        context: f.context,
        mark: f.mark,
        ...(f.moment ? { moment: f.moment.word, offset_from_moment_sec: f.moment.offset } : {}),
        sheet: f.sheet,
      })),
      pdf: c.pdf,
      problem: c.problem === null ? null : withoutFolders(c.problem),
    })),
    not_reviewed: info.notReviewed.map((u) => ({ file: u.file, game: u.game, recorded_local: u.recorded, duration_sec: u.durationSec === null ? null : r3(u.durationSec) })),
    song: info.song ? songManifest(info.song) : null,
  };
}

/** The answer format the import (R2b) reads. */
export function answerExample(packageId: string, song = false) {
  return {
    schema_version: AI_SCHEMA_VERSION,
    package_id: packageId,
    suggestions: [
      {
        clip_id: "CLIP_001",
        in_sec: 31.5,
        action_sec: 36.9,
        out_sec: 40.0,
        score: 8,
        sequence_position: 1,
        role: "opener",
        label: "tower dive double kill",
        ...(song ? { song_in_sec: 0, payoff_on_sec: 5.4 } : {}),
        reason: "Tower falls right after a clean double kill; strong start.",
      },
      { clip_id: "CLIP_002", in_sec: null, action_sec: null, out_sec: null, score: 3, sequence_position: null, role: "skip", reason: "Same fight as CLIP_001 from further away." },
    ],
  };
}
export const ANSWER_ROLES = ["opener", "build", "peak", "closer", "filler", "skip"];
/** The AI's optional label for a montage clip (docs/20 item 20): longer ones are cut at a word. */
export const AI_LABEL_MAX = 40;

/** What each clip's `status` means (owner 2026-12-04: say clearly which clips are Maybe). */
export const MAYBE_TEXT = "Maybe = the owner isn't sure about this clip. Use it only if it makes the montage better.";
/**
 * The owner's notes are the most important input (docs/22: "the single most valuable input"; owner 2026-12-22): the
 * AI reads the brief and every note first, trusts a note for what happened and why the clip matters, finds the times
 * on the sheets, reads misheard dictation by its meaning (quoting it as it is), then asks everything in one short list.
 */
export const DICTATION_TEXT =
  'The notes may be dictated or typed, so some words may be misheard (example: "alts me" means "ults me": used an ultimate). Work out the meaning from the game and the sheets. When you quote a note, quote it exactly as it is; in your `label` and `reason`, use the corrected words (example: the note says "Michael", the character is Mako, so the label says Mako). A note that stops mid-sentence was cut off: use what is there.';
export const NOTES_MANIFEST =
  "note is the owner's own words about the clip, and the most important input in this package. Read the brief and every note first. Trust a note for what happened and why the clip matters; use the sheets to find the exact times. " +
  DICTATION_TEXT.replace(/`/g, "") +
  " See ask_first for the order of work and questions.";
export const NOTES_RULE = [
  "These are the owner's own words about each clip. They are **the most important input in this package**.",
  "",
  DICTATION_TEXT,
  "",
  "- **Read every note first**, before the sheets and the table.",
  "- **Trust a note for what happened and why the clip matters.**",
  "- **Use the sheets to find the exact times** (IN, ACTION, OUT): the note says what happens, the sheets show when.",
  "- **If a note and the sheets disagree**, put it in your questions (next section).",
];

/**
 * The order of work and the questions, said once, after the notes (owner 2026-12-22): read the brief and every note,
 * look at every sheet, THEN one short list of questions (only what would change the plan), then plan. Batches are
 * only for looking at sheets. With a song its length and mood are known, so those examples are left out.
 */
export function askFirst(song: boolean): string {
  const examples = song
    ? "where the video is going (YouTube, or TikTok/Shorts vertical), order (by time or building to a climax), any clips that must be in"
    : "where the video is going (YouTube, or TikTok/Shorts vertical), how long, music and mood, order (by time or building to a climax), any clips that must be in";
  return `Work in this order: read the brief and every note, look at every sheet, **then** ask the owner everything at once in **one short list**, then plan. Put in the list what the brief and notes don't already answer (for example ${examples}) and any note that disagrees with its sheet. Ask only if the answer would change the plan. Don't stop to ask about each clip. Batches of ${PDF_BATCH} are only for looking at the sheets: ask and plan once, after all of them.`;
}

/** The README section: the rule, then each clip's full note under its clip ID, exactly as typed (nothing shortened). */
export function notesReadme(clips: { id: string; note: string }[]): string[] {
  const withNote = clips.filter((c) => c.note.trim());
  const L = ["## Read first: the owner's notes", ""];
  if (!withNote.length) return [...L, "No clip has a note in this package: work from the sheets, labels and tags.", ""];
  L.push(...NOTES_RULE, "");
  for (const c of withNote) {
    L.push(`### ${c.id}`, "");
    for (const line of c.note.trim().split(/\r?\n/)) L.push(line.trim() ? `> ${line.trimEnd()}` : ">");
    L.push("");
  }
  const without = clips.filter((c) => !c.note.trim()).map((c) => c.id);
  if (without.length) L.push(`No note: ${without.join(", ")}.`, "");
  return L;
}

const STATUS_MEANING = {
  keep: "The owner wants this clip.",
  maybe: "The owner isn't sure about this clip. Use it only if it makes the montage better.",
  unreviewed: "The owner hasn't looked at this clip yet.",
};
const STATUS_WORD: Record<string, string> = { keep: "Keep", maybe: "**Maybe**", unreviewed: "not reviewed" };

const cell = (s: string) => s.replace(/\|/g, "/").replace(/\r?\n/g, " ").trim();
const signed = (o: number) => (o > 0 ? `+${o}` : `${o}`);

export function buildReadme(info: ExportInfo, clips: ExportClip[]): string {
  const when = `${info.exportedAt.getFullYear()}-${String(info.exportedAt.getMonth() + 1).padStart(2, "0")}-${String(info.exportedAt.getDate()).padStart(2, "0")}`;
  const included = clips.filter((c) => c.cut.includedAs);
  const maybes = clips.filter((c) => c.status === "maybe").map((c) => c.id);
  const L: string[] = [];
  L.push("# Game clips for a montage (Spicy Spleen Clip Cutter)", "");
  L.push(`Package \`${info.packageId}\` · exported ${when} · ${clips.length} clip${clips.length === 1 ? "" : "s"}.`, "");
  L.push("## Your task", "");
  L.push(
    "The owner has picked and trimmed these game clips for a montage. Suggest **which clips to use, in what order,",
    "and where to mark them** (IN, ACTION, OUT), as JSON in the answer format at the end of this file. You don't edit",
    "video: the owner cuts the montage with your suggestions. The images in `sheets/` show what happens in each clip.",
    "",
  );
  // Order (owner 2026-12-22): task, brief, the owner's notes, the questions (said once), then the song and the rest.
  L.push("## The brief", "", info.brief.trim() ? info.brief.trim() : "(No brief given. Suggest a short, punchy montage of the strongest moments.)", "");
  L.push(...notesReadme(clips));
  L.push("## Order of work: questions before the plan", "", askFirst(!!info.song), "");
  if (info.song) L.push(...songReadme(info.song));
  const notes = Object.entries(info.gameNotes).filter(([, t]) => t.trim());
  if (notes.length) {
    L.push("## Game notes", "", "The owner's notes per game:", "");
    for (const [g, t] of notes) L.push(`- **${cell(g)}**: ${cell(t)}`);
    L.push("");
  }
  L.push("## Times", "");
  L.push(
    "- Every time in `manifest.json`, the table below, the sheets **and your answer** is seconds in the **original",
    "  recording**.",
    `- ${FULL_RECORDINGS.replace("(duration_sec)", "(`duration_sec`)")}`,
  );
  if (included.length) {
    L.push(
      "- The cuts in `clips/` start later: each clip's `cut.cut_start_sec` is where its cut starts in the original (it",
      "  can be a little before `in_sec`). **Time in the cut = original time − cut_start_sec.**",
    );
  }
  L.push("");
  L.push("## What the marks mean", "");
  L.push(
    "- **IN → OUT** is the part the owner kept. **ACTION** is the moment that matters.",
    "- ACTION **\"not checked\"** (table) or **\"loudest moment, not checked\"** (sheet header) means it is **only the",
    "  loudest sound**: nobody confirmed it, so look for the real moment yourself. In the manifest: `action_source`",
    "  `\"loudest_sound\"`; `\"user\"` means the owner placed it.",
    "- **Status**: Keep = the owner wants this clip.",
    `  ${MAYBE_TEXT}`,
    `  ${maybes.length ? `**Maybe clips in this package: ${maybes.join(", ")}.**` : "No clip in this package is Maybe."}`,
    ...(clips.some((c) => c.status === "unreviewed") ? ["  Not reviewed = the owner hasn't looked at this clip yet."] : []),
    "- **Labels and tags** are the owner's own words too: a short name and keywords for the clip.",
    "- `loud_moments_sec`: up to five loud moments in the clip, **loudest first**.",
    ...(clips.some((c) => c.moments?.length)
      ? [
          "- **Moments** (★ in yellow on the sheets, `moments` in the manifest): other moments the owner marked besides",
          "  ACTION (a second kill, a stun, a hit), each with a word and two frames (−0.5 / +0.5 s). A moment **outside",
          "  your cut** (`inside_cut: false`) is one the owner wants you to consider: lengthen the clip if it belongs in",
          "  the montage.",
        ]
      : []),
    "",
  );
  L.push("## Rules for your marks", "");
  L.push(
    "- **Longer, never shorter.** You may move IN earlier and OUT later. The app always keeps at least the owner's IN",
    "  to OUT. If you think a clip should be shorter, keep the owner's marks and say why in `shorten_reason`.",
    "- **If something important happens in a context frame, extend IN or OUT to include it.**",
    `- **${KILL_BANNER}**`,
    "",
  );
  L.push("## How to work", "");
  const steps: string[][] = [];
  steps.push([
    "Read the brief and every clip's note first (\"Read first: the owner's notes\" above), then the table below and",
    "`manifest.json` (the full data: marks, tags, labels, notes, loud moments, cuts).",
  ]);
  steps.push([
    "Look at every clip's sheet in `sheets/` (`CLIP_###.jpg`). Its frames are spread over the whole kept part, from",
    `IN to OUT (6 frames; 9 or 12 for longer clips), two of them close to ACTION (${ACTION_PAIR.map(signed).join(" / ")} s), plus a context`,
    "frame outside IN-OUT (darkened, says \"context\"). Under each frame: its time (original) and the distance from",
    "ACTION; the frames at IN and OUT say so. The bar under the header shows the whole clip, the kept part (blue),",
    "where each frame sits (ticks) and ACTION (orange).",
    `Sheets are at most ${MAX_SHEET_SIDE.toLocaleString("en-US")} px on the long side, so details stay readable. A clip with more frames is`,
    "split over two sheets, `CLIP_###a.jpg` (earlier frames) and `CLIP_###b.jpg` (later): look at both. Don't",
    "shrink the sheets.",
  ]);
  if (info.boxGames.length) {
    steps.push([
      `For ${info.boxGames.join(", ")}: frames show the middle ${Math.round(CENTRE_CROP * 100)}% of the screen (the HUD edges are cut), and the`,
      "game's kill feed is shown enlarged under each frame (right side, blue outline): use it as proof of a kill",
      "and of when it happened.",
    ]);
  }
  const ex = included.find((c) => c.cut.start !== null && c.marks.action !== null);
  if (included.length) {
    const t = ex ? r3(Math.max(0, ex.marks.action! - ex.cut.start!)) : null;
    steps.push([
      "If you can run commands and need a closer look, take a frame from the included cut, converting the time first:",
      '`ffmpeg -ss <original time − cut_start_sec> -i "clips/<file>" -frames:v 1 frame.jpg`',
      ...(ex && t !== null
        ? [`Example: ${ex.id}'s ACTION is at ${r3(ex.marks.action!)} s in the original and its cut starts at ${r3(ex.cut.start!)} s, so:`, `\`ffmpeg -ss ${t} -i "${ex.cut.includedAs}" -frames:v 1 frame.jpg\``]
        : []),
      ...(included.length < clips.length ? ["Clips whose cut isn't included (see the table) can only be seen on their sheet."] : []),
      "Use times in the cut only for this; answer in original times.",
    ]);
  } else {
    steps.push(["No video is included: work from the sheets."]);
  }
  steps.push([
    `If there are many clips, look at the sheets in batches of ${PDF_BATCH}${info.pdfs.length ? ` (the PDFs \`${info.pdfs[0]}\`… hold the sheets of ${PDF_BATCH} clips each; the last one may have fewer)` : ""}.`,
    "Batches are only for looking: don't ask or plan after each one.",
  ]);
  steps.push([
    "**Only after you've read every note and looked at every sheet**, ask the owner your questions in one short list",
    "(see \"Order of work\" above), and wait for the answers. If nothing would change the plan, say so and go on.",
  ]);
  steps.push(["Plan the montage, then answer with JSON in exactly the format below (one code block), so the app can import it."]);
  steps.forEach((st, i) => st.forEach((line, j) => L.push(j === 0 ? `${i + 1}. ${line}` : `   ${line}`)));
  L.push("");
  L.push("## The clips", "");
  const withMoments = clips.some((c) => c.moments?.length);
  L.push(
    `| ID | Game | Recorded | Status | Label | Tags | Kept (original) | ACTION |${withMoments ? " Moments |" : ""} Sheet | Cut |`,
    `|---|---|---|---|---|---|---|---|${withMoments ? "---|" : ""}---|---|`,
  );
  for (const c of clips) {
    const moments = (c.moments ?? []).map((mo) => `${cell(mo.word) || "moment"} ${clockText(mo.t)}${insideCut(mo, c.marks) ? "" : " (outside)"}`).join(", ") || "–";
    const action = c.marks.action === null ? "–" : `${clockText(c.marks.action)}${c.actionChecked ? "" : " (not checked)"}`;
    const cut = c.cut.includedAs ? `\`${c.cut.includedAs}\`${c.cut.start !== null ? ` (starts at ${clockText(c.cut.start)})` : ""}` : c.cut.notIncluded ? `not included: ${cell(c.cut.notIncluded)}` : "not included";
    L.push(
      `| ${c.id} | ${cell(c.game)} | ${c.recorded} | ${STATUS_WORD[c.status] ?? c.status} | ${cell(c.label) || "–"} | ${cell(c.tags.join(", ")) || "–"} | ${clockText(c.marks.in)} → ${clockText(c.marks.out)} (${(c.marks.out - c.marks.in).toFixed(1)} s) | ${action} |${withMoments ? ` ${moments} |` : ""} ${c.sheets.length ? c.sheets.join(", ") : (c.problem ? withoutFolders(c.problem) : "–")} | ${cut} |`,
    );
  }
  if (info.notReviewed.length) L.push("", notReviewedReadme(info.notReviewed.length));
  L.push("", "## Answer format", "");
  L.push(
    `- Copy \`package_id\` exactly: \`${info.packageId}\`.`,
    "- **One entry for every clip** in the package. For a clip you wouldn't use, give `role` `\"skip\"`,",
    "  `sequence_position` `null`, and say why in `reason` (marks may be `null`).",
    "- `skip` only means \"not in this montage\"; the clip itself stays.",
    "- `in_sec`, `action_sec`, `out_sec`: your suggested marks, **seconds in the original recording**.",
    "- `shorten_reason` (optional): only if you think the clip should be shorter than the owner's marks. Keep the",
    "  owner's marks in `in_sec`/`out_sec` and say what to drop and why (\"0:31.6-0:33 is walking back to lane, sheet",
    "  CLIP_012\"). The owner sees it as a note.",
    "- `score` 0-10. `sequence_position`: 1 = first in the montage, numbered over the clips you'd use.",
    `- \`role\`: one of ${ANSWER_ROLES.map((r) => `"${r}"`).join(", ")}.`,
    `- \`label\` (optional, for clips in the montage): a short name for the clip, a few words (at most ${AI_LABEL_MAX} characters),`,
    "  from the owner's notes (misheard words corrected) and what the sheets show (\"tower dive double kill\"). Don't ask the owner for it; it's",
    "  used in file names.",
    ...(info.song ? SONG_ANSWER_FIELDS : []),
    "",
    "```json",
    JSON.stringify(answerExample(info.packageId, !!info.song), null, 2),
    "```",
    "",
  );
  return L.join("\n");
}

/** Why a clip's cut can't go into the AI package (null: it can). Only current cuts go in (owner 2026-12-04). */
export function notIncludedReason(state: CutState, hadCut: boolean, file: CutFile | undefined): string | null {
  if (state === "done") return null;
  if (state === "changed") return "Changed since it was cut (out of date): cut it again, then export again.";
  return hadCut && file === "gone" ? "Its cut was deleted or moved." : "Not cut yet.";
}

/** "_AI_Package 2026-12-04 21-05-33" (local time; a new folder every export, never an older one reused). */
export function packageName(d: Date): string {
  const p = (n: number) => String(n).padStart(2, "0");
  return `_AI_Package ${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}-${p(d.getMinutes())}-${p(d.getSeconds())}`;
}

/**
 * R4 step 2 (docs/24 items 26-28), one group since polish pass 1 (owner 2026-12-05): every clip the owner hasn't
 * reviewed that isn't in the package, opened or not, is listed without sheets. With "Also the N clips you haven't
 * reviewed" ticked they all go in with sheets instead, so the list is empty. `clips` should hold only the clips
 * that are in the folder now.
 */
export function notReviewedClips<T extends { file: string; status: ClipStatus }>(clips: T[], included: string[]): T[] {
  const inPackage = new Set(included);
  return clips.filter((c) => c.status === "unreviewed" && !inPackage.has(c.file));
}

/** The README's line about them (worded for an AI that doesn't know the folder). */
export const notReviewedReadme = (n: number) =>
  `${n} more recording${n === 1 ? " wasn't" : "s weren't"} reviewed by the owner: listed in \`manifest.json\` under \`not_reviewed\` (file, game, date, length; no sheets). Ask the owner if you need one.`;

/** The export dialog's checkbox and the line under it (polish pass 1). */
export const notReviewedBox = (n: number) => `Also the ${n} clip${n === 1 ? "" : "s"} you haven't reviewed`;
export const notReviewedLine = (ticked: boolean) => (ticked ? "Sent with sheets, like your picks." : "Left out: the AI only gets their names, dates and lengths (no pictures).");

/** Which clips go into the export: Keep + Maybe, and unreviewed when asked; never Reject. */
export function exportable(status: ClipStatus, includeUnreviewed: boolean): boolean {
  return status === "keep" || status === "maybe" || (includeUnreviewed && status === "unreviewed");
}
