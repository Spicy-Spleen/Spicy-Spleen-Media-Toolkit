// Clip Cutter: marks (IN / ACTION / OUT), keyframe snapping for Instant cuts, the sound wave
// and the loudest moment. Pure functions; the main process feeds them ffprobe/FFmpeg output.

export interface Marks {
  /** Start of the kept part, seconds from the start of the clip. */
  in: number;
  /** The moment that matters (red). Always between IN and OUT (docs/20 item 16). null = none. */
  action: number | null;
  /** End of the kept part. */
  out: number;
}

/**
 * The one keyframe-gap threshold (owner, polish pass 1, 2026-12-05; tune it here). A keyframe at most this far
 * before IN: in Fast, IN snaps to it on release (all Xbox clips, keyframes ~1 s apart). Further back (OBS
 * recordings can have 3 s or more): IN stays where the owner put it, the timeline shows where the lossless cut
 * really starts, and the info line explains (with "Press E" unless the clip is HDR).
 */
export const FAR_KEYFRAME_SEC = 2;
/** "A" proposes IN/OUT this far around ACTION (owner's prompt 2026-12-03: 8 s before, 4 s after). */
export const PROPOSE_BEFORE_SEC = 8;
export const PROPOSE_AFTER_SEC = 4;
/** The shortest kept part. */
export const MIN_KEEP_SEC = 0.2;

const round3 = (t: number) => Math.round(t * 1000) / 1000;

/** Whole clip, ACTION at the guessed moment (SoundAnalysis.action; or none). */
export function defaultMarks(durationSec: number, action: number | null): Marks {
  return { in: 0, action: action === null ? null : round3(action), out: round3(durationSec) };
}

/** Keeps IN before OUT, both inside the clip, at least MIN_KEEP_SEC apart, and ACTION between them (docs/20 item 16). */
export function clampMarks(m: Marks, durationSec: number): Marks {
  const d = Math.max(MIN_KEEP_SEC, durationSec);
  let i = Math.min(Math.max(0, m.in), d - MIN_KEEP_SEC);
  let o = Math.min(Math.max(0, m.out), d);
  if (o - i < MIN_KEEP_SEC) {
    if (i + MIN_KEEP_SEC <= d) o = i + MIN_KEEP_SEC;
    else i = o - MIN_KEEP_SEC;
  }
  i = round3(i);
  o = round3(o);
  const a = m.action === null ? null : Math.min(Math.max(i, round3(m.action)), o);
  return { in: i, action: a, out: o };
}

/** ACTION is outside IN–OUT (an old save, from before ACTION was kept inside): moved to the nearest edge when the clip opens. */
export function actionOutside(m: Marks): boolean {
  return m.action !== null && (m.action < m.in - 0.0005 || m.action > m.out + 0.0005);
}

/** Sets IN at t; OUT moves along if it would end up before IN. */
export function setIn(m: Marks, t: number, durationSec: number): Marks {
  const out = t >= m.out - MIN_KEEP_SEC ? durationSec : m.out;
  return clampMarks({ ...m, in: t, out }, durationSec);
}

/** Sets OUT at t; IN moves back to 0 if it would end up after OUT. */
export function setOut(m: Marks, t: number, durationSec: number): Marks {
  const inn = t <= m.in + MIN_KEEP_SEC ? 0 : m.in;
  return clampMarks({ ...m, in: inn, out: t }, durationSec);
}

export type MarkName = "in" | "out" | "action";

/** How far a drag has pushed the other marks so far (null at the start of a drag). */
export type Pushed = { mark: number; action: number | null } | null;

/**
 * Dragging a mark on the timeline (owner 2026-12-04, "push and stay"). `start`: the marks when the drag began;
 * `pushed`: the furthest the other marks were pushed so far in this drag (null at the start).
 * IN dragged right past OUT pushes OUT ahead of it (MIN_KEEP_SEC apart); dragged back, OUT stays where it was
 * pushed. The same for OUT dragged left (IN is pushed, and stays). ACTION always stays between IN and OUT
 * (docs/20 item 16): dragged, it stops at IN and at OUT; IN or OUT dragged past it pushes it along, and it stays
 * where it was pushed. Returns the marks to show and the new `pushed` to keep in the drag state.
 */
export function dragWithPush(start: Marks, which: MarkName, t: number, pushed: Pushed, durationSec: number): { marks: Marks; pushed: Pushed } {
  const d = Math.max(MIN_KEEP_SEC, durationSec);
  const s = clampMarks(start, d);
  if (which === "action") return { marks: clampMarks({ ...s, action: t }, d), pushed: null };
  if (which === "in") {
    const i = Math.min(Math.max(0, t), d - MIN_KEEP_SEC);
    const out = Math.min(d, Math.max(s.out, pushed?.mark ?? s.out, i + MIN_KEEP_SEC));
    const action = s.action === null ? null : Math.min(out, Math.max(s.action, pushed?.action ?? s.action, i));
    return { marks: clampMarks({ in: i, out, action }, d), pushed: { mark: out, action } };
  }
  const o = Math.min(Math.max(MIN_KEEP_SEC, t), d);
  const inn = Math.max(0, Math.min(s.in, pushed?.mark ?? s.in, o - MIN_KEEP_SEC));
  const action = s.action === null ? null : Math.max(inn, Math.min(s.action, pushed?.action ?? s.action, o));
  return { marks: clampMarks({ in: inn, out: o, action }, d), pushed: { mark: inn, action } };
}

/** "A": IN/OUT around ACTION (8 s before, 4 s after by default), kept inside the clip. */
export function proposeAround(m: Marks, durationSec: number, before = PROPOSE_BEFORE_SEC, after = PROPOSE_AFTER_SEC): Marks {
  if (m.action === null) return m;
  return clampMarks({ ...m, in: m.action - before, out: m.action + after }, durationSec);
}

/** Keyframe times (seconds, ascending) from ffprobe "-show_entries packet=pts_time,flags -of csv=p=0". */
export function parseKeyframes(csv: string): number[] {
  const times = new Set<number>();
  for (const line of csv.split(/\r?\n/)) {
    const [pts, flags] = line.trim().split(",");
    if (!flags || !flags.includes("K")) continue;
    const t = Number(pts);
    if (Number.isFinite(t)) times.add(round3(t));
  }
  return [...times].sort((a, b) => a - b);
}

/**
 * Where an Instant (stream copy) cut really starts: the last keyframe at or before IN. FFmpeg
 * does this itself with -ss before -i and -c copy (checked on real Xbox clips, docs/18), so the
 * result gets a little extra at the start and never misses the moment.
 */
export function keyframeAtOrBefore(keyframes: number[], t: number): number {
  // Before the first keyframe (or with none known) there is nothing to snap to: the file's start.
  if (!keyframes.length || t + 0.0005 < keyframes[0]) return 0;
  let best = keyframes[0];
  for (const k of keyframes) {
    if (k <= t + 0.0005) best = k;
    else break;
  }
  return best;
}

/**
 * Instant mode (owner's experiment, 2026-12-03): IN moves back to the real start, the keyframe at
 * or before it, so the handle sits where the cut really begins. OUT never snaps. Exact: not used.
 * Only when that keyframe is at most FAR_KEYFRAME_SEC back (polish pass 1): further, IN stays put, never
 * jumping to the start of a clip with far-apart keyframes.
 */
export function snapInToKeyframe(m: Marks, keyframes: number[] | null): Marks {
  if (!keyframes?.length || m.in <= 0) return m;
  const k = keyframeAtOrBefore(keyframes, m.in);
  if (m.in - k > FAR_KEYFRAME_SEC + 1e-6) return m;
  return { ...m, in: round3(k) };
}

export interface InstantCut {
  /** Where the kept part really starts. */
  start: number;
  end: number;
  /** How much earlier than IN it starts. */
  earlyBy: number;
  /** earlyBy is over FAR_KEYFRAME_SEC: show the badge, suggest Exact. */
  far: boolean;
}

export function instantCut(keyframes: number[], m: Marks): InstantCut {
  const start = m.in <= 0 ? 0 : keyframeAtOrBefore(keyframes, m.in);
  const earlyBy = round3(Math.max(0, m.in - start));
  return { start: round3(start), end: m.out, earlyBy, far: earlyBy > FAR_KEYFRAME_SEC };
}

// ---------- sound ----------

/** The sound is read as mono 16-bit at this rate (FFmpeg resamples): enough for a picture and loudness. */
export const WAVE_RATE = 8000;
/** Sound-wave columns per second. */
export const PEAKS_PER_SEC = 50;
/** Loudness is compared over windows this long. */
export const LOUD_WINDOW_SEC = 0.25;

export interface SoundAnalysis {
  /** 0-1 per 1/PEAKS_PER_SEC s: the biggest sample in that slice. */
  peaks: number[];
  /** Centre of the loudest LOUD_WINDOW_SEC window (by RMS), or null when silent / no sound. */
  loudest: number | null;
  /** Up to five loud moments (centres), loudest first, at least 2 s apart. */
  loudMoments: number[];
  /** The first guess for ACTION: loud AND where capture-clip action usually is (see actionPenaltyDb). */
  action: number | null;
}

/**
 * ACTION guess (owner 2026-12-03): "Record that" keeps the time BEFORE the button press, and people
 * press it a few seconds after the moment, so the action is usually 5-25 s before the end. Loudness
 * is compared in dB minus this penalty: none inside that zone, 0.5 dB per second earlier (at most
 * 9 dB, so an early sound still wins when it is much louder), 0.6 dB per second inside the last 5 s.
 * Clips longer than ACTION_ZONE_MAX_CLIP_SEC are not capture clips: plain loudest there.
 */
export const ACTION_ZONE_BEFORE_END: [number, number] = [5, 25];
export const ACTION_ZONE_MAX_CLIP_SEC = 180;
export function actionPenaltyDb(t: number, endSec: number): number {
  if (endSec > ACTION_ZONE_MAX_CLIP_SEC) return 0;
  const before = endSec - t;
  const [near, far] = ACTION_ZONE_BEFORE_END;
  if (before > far) return Math.min(9, 0.5 * (before - far));
  if (before < near) return 0.6 * (near - Math.max(0, before));
  return 0;
}

/** Reads FFmpeg's raw s16le mono output (see waveformArgs). `offsetSec`: where the sound starts in the clip. */
export function analyzeSound(pcm: Int16Array, rate = WAVE_RATE, offsetSec = 0, durationSec?: number): SoundAnalysis {
  const per = Math.max(1, Math.round(rate / PEAKS_PER_SEC));
  const peaks: number[] = [];
  for (let i = 0; i < pcm.length; i += per) {
    let max = 0;
    for (let j = i; j < Math.min(i + per, pcm.length); j++) max = Math.max(max, Math.abs(pcm[j]));
    peaks.push(Math.round((max / 32768) * 1000) / 1000);
  }
  const win = Math.max(1, Math.round(rate * LOUD_WINDOW_SEC));
  const rms: { t: number; v: number }[] = [];
  // Windows overlap by half, so a short burst is never split across two windows.
  for (let i = 0; i + win <= pcm.length; i += Math.max(1, Math.floor(win / 2))) {
    let sum = 0;
    for (let j = i; j < i + win; j++) sum += pcm[j] * pcm[j];
    rms.push({ t: offsetSec + (i + win / 2) / rate, v: Math.sqrt(sum / win) });
  }
  const sorted = [...rms].filter((r) => r.v > 30).sort((a, b) => b.v - a.v); // ~ -60 dB: silence has no loudest moment
  const loudMoments: number[] = [];
  for (const r of sorted) {
    if (loudMoments.length >= 5) break;
    if (loudMoments.every((t) => Math.abs(t - r.t) >= 2)) loudMoments.push(round3(r.t));
  }
  const end = durationSec ?? offsetSec + pcm.length / rate;
  let action: number | null = null;
  let best = -Infinity;
  for (const r of sorted) {
    const score = 20 * Math.log10(r.v / 32768) - actionPenaltyDb(r.t, end);
    if (score > best) {
      best = score;
      action = round3(r.t);
    }
  }
  return { peaks, loudest: loudMoments[0] ?? null, loudMoments, action };
}
