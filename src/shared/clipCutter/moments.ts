// Clip Cutter R4 step B1 (docs/24 B items 9-13, owner 2026-12-05): moments. Extra moments in a clip besides ACTION
// (a second kill, a stun, an orbital hit), each with a short word. Marked with K or "+ Moment", anywhere in the
// recording (also outside IN-OUT), up to 8 per clip. They don't change the cut; the AI gets a picture pair of each.
// Pure.

export interface Moment {
  /** Seconds in the original recording, 3 decimals. */
  t: number;
  /** A short word ("orbital", "stun"); empty is fine. */
  word: string;
}

export const MAX_MOMENTS = 8;
export const MOMENT_WORD_MAX = 24;

const r3 = (v: number) => Math.round(v * 1000) / 1000;
const clean = (w: string) => w.replace(/\s+/g, " ").trim().slice(0, MOMENT_WORD_MAX);
const sorted = (list: Moment[]) => [...list].sort((a, b) => a.t - b.t);
const clamp = (t: number, durationSec: number) => r3(Math.min(Math.max(0, t), Math.max(0, durationSec)));

/** A new moment at `t` (kept inside the recording). Unchanged when the clip already has MAX_MOMENTS. */
export function addMoment(list: Moment[], t: number, word: string, durationSec: number): Moment[] {
  if (list.length >= MAX_MOMENTS) return list;
  return sorted([...list, { t: clamp(t, durationSec), word: clean(word) }]);
}

/** Moment `i` moved to `t` (the list stays in time order). */
export function moveMoment(list: Moment[], i: number, t: number, durationSec: number): Moment[] {
  if (!list[i]) return list;
  return sorted(list.map((m, k) => (k === i ? { ...m, t: clamp(t, durationSec) } : m)));
}

export function removeMoment(list: Moment[], i: number): Moment[] {
  return list.filter((_, k) => k !== i);
}

/** Inside the kept part (IN to OUT)? */
export const insideCut = (m: Moment, marks: { in: number; out: number }) => m.t >= marks.in - 0.005 && m.t <= marks.out + 0.005;

/** "orbital 0:33.80", or "moment 0:33.80" without a word. */
export function momentText(m: Moment, clock: (t: number) => string): string {
  return `${m.word || "moment"} ${clock(m.t)}`;
}

/** Moments read back from the project file (anything broken left out; at most MAX_MOMENTS, in time order). */
export function readMoments(v: unknown): Moment[] {
  const out: Moment[] = [];
  for (const x of Array.isArray(v) ? v : []) {
    const m = x as Partial<Moment> | null;
    if (m && typeof m.t === "number" && Number.isFinite(m.t) && m.t >= 0) out.push({ t: r3(m.t), word: typeof m.word === "string" ? clean(m.word) : "" });
  }
  return sorted(out).slice(0, MAX_MOMENTS);
}

/**
 * Owner 2026-12-05: moments are AI-only, so the AI items on the screen ("+ Moment", the ★ lane and chips, the
 * AI Preview switch) start hidden on every app start. They show once AI Assist was opened in this run, or when the
 * open folder already has a moment or an imported AI plan (any clip with an AI suggestion). Until then K does nothing.
 */
export function aiItemsShown(clips: readonly { moments: readonly Moment[]; suggestion?: unknown }[], assistOpened: boolean): boolean {
  return assistOpened || clips.some((c) => c.moments.length > 0 || (c.suggestion !== undefined && c.suggestion !== null));
}
