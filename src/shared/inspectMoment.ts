// Inspect: see the moment (docs/27 #10, owner 2026-12-23). After a deep scan one line runs across the bitrate graph and
// the sound spectrum; dragging it shows the time and the video's picture at that moment. Both graphs share one time
// axis, the file's own length, so the line is at the same real time on both, also when the sound is shorter than the
// video (or starts later). This file holds that arithmetic, kept pure for the tests.

/** A span on the file's time axis, in seconds from the start of the file. */
export interface Span {
  start: number;
  end: number;
}

export interface MomentTimeline {
  /** The whole axis: the file's length (the longest of its streams). */
  total: number;
  /** Where the sound spectrum sits on the axis (the first sound track); null without sound. */
  audio: Span | null;
  /** The bitrate graph's buckets: second i of the packet list covers this span of the axis. */
  bucket: (i: number) => Span;
}

const n = (v: unknown): number | null => {
  const x = Number(v);
  return v !== undefined && v !== null && v !== "" && Number.isFinite(x) ? x : null;
};

/** "00:01:23.456000000" (MKV's DURATION tag) → 83.456. */
const tagDuration = (v: unknown): number | null => {
  const m = /^(\d+):(\d{2}):(\d{2}(?:\.\d+)?)$/.exec(String(v ?? ""));
  return m ? +m[1] * 3600 + +m[2] * 60 + +m[3] : null;
};

interface RawStream {
  codec_type?: string;
  start_time?: string;
  duration?: string;
  tags?: Record<string, string>;
  disposition?: { attached_pic?: number };
}

/** The time axis from ffprobe's JSON (format + streams). */
export function momentTimeline(probeJson: string | { format?: { duration?: string; start_time?: string }; streams?: RawStream[] }): MomentTimeline {
  const raw = typeof probeJson === "string" ? (JSON.parse(probeJson) as { format?: { duration?: string; start_time?: string }; streams?: RawStream[] }) : probeJson;
  const t0 = n(raw.format?.start_time) ?? 0;
  const streams = raw.streams ?? [];
  const lengthOf = (s: RawStream) => n(s.duration) ?? tagDuration(s.tags?.DURATION ?? s.tags?.duration);
  const spanOf = (s: RawStream | undefined): Span | null => {
    if (!s) return null;
    const start = Math.max(0, (n(s.start_time) ?? t0) - t0);
    const len = lengthOf(s);
    return len !== null && len > 0 ? { start, end: start + len } : null;
  };
  const video = spanOf(streams.find((s) => s.codec_type === "video" && !s.disposition?.attached_pic));
  const audioStream = streams.find((s) => s.codec_type === "audio");
  let audio = spanOf(audioStream);
  const total = Math.max(n(raw.format?.duration) ?? 0, video?.end ?? 0, audio?.end ?? 0, 0.001);
  // Sound without its own length (some containers): assume it runs from its start to the end of the file.
  if (audioStream && !audio) audio = { start: Math.max(0, (n(audioStream.start_time) ?? t0) - t0), end: total };
  return {
    total,
    audio,
    // packetStats counts packets by floor(pts_time), and pts_time includes the file's start time.
    bucket: (i) => ({ start: Math.min(total, Math.max(0, i - t0)), end: Math.min(total, Math.max(0, i + 1 - t0)) }),
  };
}

/** A position across a graph (0..1, e.g. from the mouse) → seconds on the axis. */
export const timeAt = (fraction: number, total: number) => Math.min(1, Math.max(0, fraction)) * total;
/** Seconds on the axis → a position across a graph (0..1). */
export const fractionAt = (t: number, total: number) => (total > 0 ? Math.min(1, Math.max(0, t / total)) : 0);

/** The bitrate graph as a step outline (each second flat across its own span), in a W×H box. */
export function bitrateSteps(values: number[], tl: MomentTimeline, W: number, H: number): { line: string; area: string; max: number } {
  const max = Math.max(1, ...values);
  const y = (v: number) => H - (v / max) * (H - 8);
  const pts: string[] = [];
  values.forEach((v, i) => {
    const b = tl.bucket(i);
    if (b.end <= b.start) return;
    const x0 = (fractionAt(b.start, tl.total) * W).toFixed(1);
    const x1 = (fractionAt(b.end, tl.total) * W).toFixed(1);
    pts.push(`${x0},${y(v).toFixed(1)}`, `${x1},${y(v).toFixed(1)}`);
  });
  if (!pts.length) return { line: "", area: "", max };
  const line = `M${pts.join("L")}`;
  const first = pts[0].split(",")[0];
  const last = pts[pts.length - 1].split(",")[0];
  return { line, area: `${line}L${last},${H}L${first},${H}Z`, max };
}

/** "1:23.4" (or "1:02:03.4"): the time beside the line, to a tenth of a second. */
export function momentClock(t: number): string {
  const tenths = Math.round(Math.max(0, t) * 10);
  const s = Math.floor(tenths / 10);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = String(s % 60).padStart(2, "0");
  return `${h ? `${h}:${String(m).padStart(2, "0")}` : m}:${sec}.${tenths % 10}`;
}

/**
 * Can the window's own video player show this file? Only file types the player reads (as in Clip Cutter, plus WebM)
 * and picture codecs Chromium decodes. Anything else gets a still from FFmpeg when the line is released. HEVC is
 * tried in the player (it depends on the PC); when it fails, the player reports an error and stills take over.
 */
export const PLAYER_EXTS = ["mp4", "m4v", "mov", "mkv", "webm"];
const PLAYER_CODECS = ["h264", "hevc", "vp8", "vp9", "av1"];
export function playsInApp(path: string, videoCodec: string | null | undefined, pixFmt?: string | null): boolean {
  const ext = path.toLowerCase().split(".").pop() ?? "";
  // 10-bit H.264 (High 10) doesn't decode in Chromium.
  if (videoCodec === "h264" && pixFmt && /10le|12le/.test(pixFmt)) return false;
  return PLAYER_EXTS.includes(ext) && !!videoCodec && PLAYER_CODECS.includes(videoCodec);
}

/** FFmpeg arguments for a still at `t` seconds: one JPEG, 360 px high, to stdout. */
export function stillArgs(file: string, t: number): string[] {
  return ["-hide_banner", "-loglevel", "error", "-ss", t.toFixed(3), "-i", file, "-map", "0:V:0", "-frames:v", "1", "-vf", "scale=-2:360", "-c:v", "mjpeg", "-q:v", "3", "-f", "image2pipe", "pipe:1"];
}
