// Inspect (supplement "Inspect section", doc 04 section 4): turns a file into a readable report
// with clues about where it came from. Ports analyze_full.py v1.2 (filesystem dates, every
// metadata tag, date clues and their caveats) and adds the supplement's checks: software and
// encoder settings, device tags, structure, and an optional deep scan that runs FFmpeg's analysis
// filters (interlacing, black bars, frozen or black sections, cuts, real animation frame rate,
// loudness, silent channels, the audio "ceiling", bitrate over time, keyframe spacing).
// Everything here is pure: the main process gathers the raw data, this file reads it.

import { channelsOf } from "./audioLayouts";
import { buildFileReport, staleStatistics } from "./fileReport";
import { languageName } from "./languages";
import { basename } from "./output";

// ---------------- raw inputs ----------------

export interface FsDates {
  created: string | null;
  modified: string | null;
  accessed: string | null;
}

/** Found by reading the start of the file. */
export interface HeadScan {
  /** x264/x265 write their version and every setting as text inside the video. */
  encoderSettings: string | null;
  /** MP4/MOV: "faststart" when the index (moov) comes before the media, "end" when after. */
  mp4Layout: "faststart" | "end" | null;
}

export interface Span {
  start: number;
  end: number | null;
}

export interface DeepResult {
  /** Seconds of the file read. */
  analysedSec: number | null;
  /** Frames read, and frames left after dropping near-identical repeats (mpdecimate). */
  frames: number | null;
  keptFrames: number | null;
  /** idet multi-frame detection. */
  idet: { tff: number; bff: number; progressive: number; undetermined: number } | null;
  /** vfrdet: frames whose duration differed from the previous one, and the shortest/longest/average duration (time-base units). */
  vfr: { changed: number; total: number; min: number | null; max: number | null; avg: number | null } | null;
  /** cropdetect over the whole video: the area that ever has picture. */
  crop: { w: number; h: number; x: number; y: number } | null;
  black: Span[];
  frozen: Span[];
  /** Times of scene cuts. */
  cuts: number[];
  silence: Span[];
  loudness: { integrated: number | null; range: number | null; truePeak: number | null } | null;
  volume: { mean: number | null; max: number | null } | null;
  /** Per channel, in the track's order. */
  channels: { name: string; rms: number | null; peak: number | null }[];
  /** Highest frequency the sound really reaches (from the spectrum picture), Hz. */
  ceilingHz: number | null;
  sampleRate: number | null;
  /** Video bitrate per second (kb/s) and keyframe spacing, from the packet list. */
  bitrate: number[];
  keyframes: { count: number; avgGap: number | null; maxGap: number | null } | null;
  /**
   * Frame lengths measured from the packet list (more reliable than vfrdet, which counts MKV's
   * millisecond rounding as changes). Missing in reports saved before 2026-11-22.
   */
  timing?: { frames: number; offBeat: number; typicalMs: number; averageMs: number; tickMs: number; rounding?: boolean; shortestMs: number; longestMs: number } | null;
  /** Stream index → measured average bits per second, from the packet list. */
  streamRates?: Record<number, number>;
  /** Saved spectrum picture (Reports folder). */
  spectrumPng: string | null;
}

export type Level = "good" | "info" | "note" | "warn";

export interface Finding {
  level: Level;
  /** "Picture", "Sound", "Origin", "Dates", "Structure", "Privacy". */
  topic: string;
  text: string;
  /** Why we think so / how sure. */
  detail?: string;
}

export interface Suggestion {
  recipeId: string;
  label: string;
  reason: string;
}

export interface InspectReport {
  version: 1;
  generated: string;
  file: { name: string; path: string; sizeBytes: number; dates: FsDates };
  /** ffprobe -show_format -show_streams -show_chapters, as parsed JSON. */
  probe: any;
  head: HeadScan;
  dateClues: { location: string; key: string; value: string }[];
  deep: DeepResult | null;
  findings: Finding[];
  suggestions: Suggestion[];
}

// ---------------- helpers ----------------

const num = (v: unknown): number | null => {
  const n = typeof v === "number" ? v : typeof v === "string" && v !== "N/A" && v !== "" ? Number(v) : NaN;
  return Number.isFinite(n) ? n : null;
};
const fraction = (r: unknown): number | null => {
  if (typeof r !== "string") return null;
  const [a, b] = r.split("/").map(Number);
  return a > 0 && b > 0 ? a / b : null;
};
const tagsOf = (o: any): Record<string, string> => (o?.tags ?? {}) as Record<string, string>;
const tagCI = (tags: Record<string, string>, ...keys: string[]): string | null => {
  for (const k of Object.keys(tags)) if (keys.includes(k.toLowerCase())) return String(tags[k]);
  return null;
};
export const clock = (sec: number): string => {
  const s = Math.max(0, Math.round(sec));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  return `${h ? `${h}:` : ""}${String(m).padStart(h ? 2 : 1, "0")}:${String(s % 60).padStart(2, "0")}`;
};
const db = (v: number | null) => (v === null ? "—" : `${v.toFixed(1)} dB`);

// ---------------- from analyze_full.py ----------------

const DATE_KEYS = new Set([
  "creation_time", "creationtime", "creationdate", "date", "encoded_date", "date_recorded", "recorded_date", "recording_time",
  "com.apple.quicktime.creationdate",
]);

/** analyze_full.py find_possible_dates: every tag that looks like a date or time. */
export function dateClues(probe: any): { location: string; key: string; value: string }[] {
  const out: { location: string; key: string; value: string }[] = [];
  const scan = (tags: Record<string, string>, location: string) => {
    for (const [key, value] of Object.entries(tags)) {
      const k = key.trim().toLowerCase();
      if (DATE_KEYS.has(k) || k.includes("date") || k.includes("time")) out.push({ location, key, value: String(value) });
    }
  };
  scan(tagsOf(probe?.format), "format/container");
  for (const s of probe?.streams ?? []) scan(tagsOf(s), `stream ${s.index} (${s.codec_type})`);
  return out;
}

// ---------------- reading the start of the file ----------------

/** The x264/x265 settings text in the first megabytes of the file, if any. */
export function findEncoderSettings(head: Uint8Array): string | null {
  const text = latin1(head);
  const at = text.search(/x26[45] (- core \d+|\(build \d+\))/);
  if (at < 0) return null;
  const end = text.indexOf("\u0000", at);
  return text.slice(at, end < 0 ? Math.min(text.length, at + 4000) : Math.min(end, at + 4000)).trim();
}

function latin1(b: Uint8Array): string {
  let s = "";
  for (let i = 0; i < b.length; i += 65536) s += String.fromCharCode(...b.subarray(i, i + 65536));
  return s;
}

/** MP4/MOV top-level boxes: is the index (moov) before the media (mdat)? `read` gives bytes at an offset. */
export function mp4Layout(fileSize: number, read: (offset: number, length: number) => Uint8Array): "faststart" | "end" | null {
  let off = 0;
  for (let i = 0; i < 64 && off + 8 <= fileSize; i++) {
    const h = read(off, 16);
    if (h.length < 8) return null;
    let size = ((h[0] << 24) >>> 0) + (h[1] << 16) + (h[2] << 8) + h[3];
    const type = String.fromCharCode(h[4], h[5], h[6], h[7]);
    if (i === 0 && type !== "ftyp") return null; // not MP4/MOV
    if (type === "moov") return "faststart";
    if (type === "mdat") return "end";
    if (size === 1 && h.length >= 16) size = Number(new DataView(h.buffer, h.byteOffset).getBigUint64(8));
    if (size < 8) return null;
    off += size;
  }
  return null;
}

/** What the x264/x265 text says, in a few words: version, rate control, preset-ish settings. */
export function summarizeEncoderSettings(s: string): string {
  const name = /^(x26[45])/.exec(s)?.[1] ?? "encoder";
  const version = /core (\d+)/.exec(s)?.[1] ?? /\(build (\d+)\)/.exec(s)?.[1];
  const opt = (k: string) => new RegExp(`(?:^|\\s)${k}=([^\\s/]+)`).exec(s)?.[1] ?? null;
  const rc = opt("rc");
  const crf = opt("crf");
  const bitrate = opt("bitrate");
  const parts = [`${name}${version ? ` ${name === "x264" ? "core" : "build"} ${version}` : ""}`];
  if (crf && (rc === "crf" || rc === null)) parts.push(`CRF ${Number(crf)}`);
  else if (rc) parts.push(`rate control ${rc}${bitrate ? ` ${bitrate} kb/s` : ""}`);
  const tune = /tune=(\w+)/.exec(s)?.[1];
  if (tune) parts.push(`tune ${tune}`);
  return parts.join(", ");
}

// ---------------- software versions ----------------

/** libavformat versions of FFmpeg releases (earliest version → release). */
const LAVF: [number, number, string, string][] = [
  [58, 12, "4.0", "April 2018"],
  [58, 20, "4.1", "November 2018"],
  [58, 29, "4.2", "August 2019"],
  [58, 45, "4.3", "June 2020"],
  [58, 76, "4.4", "April 2021"],
  [59, 16, "5.0", "January 2022"],
  [59, 27, "5.1", "July 2022"],
  [60, 3, "6.0", "February 2023"],
  [60, 16, "6.1", "November 2023"],
  [61, 1, "7.0", "April 2024"],
  [61, 7, "7.1", "September 2024"],
  [62, 3, "8.0", "August 2025"],
];

/** "Lavf60.16.100" → FFmpeg 6.1 (November 2023): the file can't be older than that. */
export function lavfRelease(tag: string): { ffmpeg: string; released: string } | null {
  const m = /Lavf(\d+)\.(\d+)/.exec(tag);
  if (!m) return null;
  const [maj, min] = [Number(m[1]), Number(m[2])];
  let best: (typeof LAVF)[number] | null = null;
  for (const r of LAVF) if (maj > r[0] || (maj === r[0] && min >= r[1])) best = r;
  return best ? { ffmpeg: best[2], released: best[3] } : null;
}

// ---------------- the deep scan ----------------

/**
 * One FFmpeg run that reads the whole file once: the video goes to the analysis filters (all
 * pass frames through, or end in nullsink), the first audio track to the level meters. Output to
 * null: nothing is written. (The spectrum is a separate run: an image output only starts at the
 * end, and FFmpeg reports no progress until every output has started.)
 */
export function deepScanArgs(input: string, hasVideo: boolean, hasAudio: boolean): string[] {
  const graph: string[] = [];
  const maps: string[] = [];
  if (hasVideo) {
    graph.push(
      "[0:v:0]split=4[v1][v2][v3][v4]",
      "[v1]idet,blackdetect=d=0.5:pix_th=0.10,freezedetect=n=0.003:d=2,vfrdet,nullsink",
      "[v2]select='gt(scene,0.4)',showinfo,nullsink",
      // cropdetect remembers the largest picture area seen; every 30th frame is plenty.
      "[v3]select='not(mod(n,30))',cropdetect=round=2,nullsink",
      // Near-identical repeats are dropped: what is left is the real animation frame count.
      "[v4]mpdecimate[vk]",
    );
    maps.push("-map", "[vk]");
  }
  if (hasAudio) {
    graph.push("[0:a:0]silencedetect=noise=-50dB:d=1,astats=measure_overall=none:measure_perchannel=RMS_level+Peak_level,volumedetect,ebur128=peak=true:framelog=verbose[ak]");
    maps.push("-map", "[ak]");
  }
  return ["-i", input, "-filter_complex", graph.join(";"), ...maps, "-f", "null", "-"];
}

/** The spectrum picture of the first audio track: a PNG to show and raw gray pixels to measure. */
export function spectrumArgs(input: string, png: string, gray: string): string[] {
  return [
    "-i", input,
    // 80 dB range: encoders leave faint noise above their cut-off that a 120 dB picture still shows.
    "-filter_complex", `[0:a:0]showspectrumpic=s=${SPECTRUM.w}x${SPECTRUM.h}:legend=0:drange=80,split[s1][s2]`,
    "-map", "[s1]", "-frames:v", "1", "-update", "1", png,
    "-map", "[s2]", "-frames:v", "1", "-f", "rawvideo", "-pix_fmt", "gray", gray,
  ];
}

export const SPECTRUM = { w: 1024, h: 512 };

const after = (line: string, key: string): number | null => {
  const m = new RegExp(`${key}\\s*:?\\s*(-?[\\d.]+|-inf|inf)`).exec(line);
  if (!m) return null;
  return m[1] === "-inf" ? -Infinity : num(m[1]);
};

/** Reads the analysis filters' messages from FFmpeg's log. */
export function parseDeepLog(log: string, channelLayout: string | null, channelCount: number | null): Omit<DeepResult, "analysedSec" | "frames" | "keptFrames" | "ceilingHz" | "sampleRate" | "bitrate" | "keyframes" | "spectrumPng"> {
  const lines = log.split(/\r?\n/);
  const r: ReturnType<typeof parseDeepLog> = { idet: null, vfr: null, crop: null, black: [], frozen: [], cuts: [], silence: [], loudness: null, volume: null, channels: [] };
  let freezeStart: number | null = null;
  let channel: { name: string; rms: number | null; peak: number | null } | null = null;
  const names = channelsOf(channelLayout, channelCount ?? 0) ?? [];
  let summary = false;
  for (const line of lines) {
    let m: RegExpExecArray | null;
    if ((m = /Multi frame detection: TFF:\s*(\d+) BFF:\s*(\d+) Progressive:\s*(\d+) Undetermined:\s*(\d+)/.exec(line))) {
      r.idet = { tff: +m[1], bff: +m[2], progressive: +m[3], undetermined: +m[4] };
    } else if ((m = /VFR:[\d.]+ \((\d+)\/(\d+)\)(?: min: (\d+) max: (\d+) avg: (\d+))?/.exec(line))) {
      // "(159/80)" is changed / unchanged frame durations.
      r.vfr = { changed: +m[1], total: +m[1] + +m[2], min: m[3] ? +m[3] : null, max: m[4] ? +m[4] : null, avg: m[5] ? +m[5] : null };
    } else if ((m = /Parsed_cropdetect.* crop=(\d+):(\d+):(\d+):(\d+)/.exec(line))) {
      r.crop = { w: +m[1], h: +m[2], x: +m[3], y: +m[4] };
    } else if ((m = /black_start:([\d.]+) black_end:([\d.]+)/.exec(line))) {
      r.black.push({ start: +m[1], end: +m[2] });
    } else if ((m = /freezedetect\.freeze_start: ([\d.]+)/.exec(line))) {
      freezeStart = +m[1];
    } else if ((m = /freezedetect\.freeze_end: ([\d.]+)/.exec(line))) {
      r.frozen.push({ start: freezeStart ?? 0, end: +m[1] });
      freezeStart = null;
    } else if (/Parsed_showinfo/.test(line) && (m = /pts_time:([\d.]+)/.exec(line))) {
      r.cuts.push(+m[1]);
    } else if ((m = /silence_start: (-?[\d.]+)/.exec(line))) {
      r.silence.push({ start: Math.max(0, +m[1]), end: null });
    } else if ((m = /silence_end: ([\d.]+)/.exec(line))) {
      const open = r.silence[r.silence.length - 1];
      if (open && open.end === null) open.end = +m[1];
    } else if ((m = /Parsed_astats.*Channel: (\d+)/.exec(line))) {
      channel = { name: names[+m[1] - 1] ?? `Channel ${m[1]}`, rms: null, peak: null };
      r.channels.push(channel);
    } else if (channel && /Parsed_astats.*Peak level dB:/.test(line)) {
      channel.peak = after(line, "Peak level dB");
    } else if (channel && /Parsed_astats.*RMS level dB:/.test(line)) {
      channel.rms = after(line, "RMS level dB");
    } else if (/mean_volume:/.test(line)) {
      r.volume = { mean: after(line, "mean_volume"), max: r.volume?.max ?? null };
    } else if (/max_volume:/.test(line)) {
      r.volume = { mean: r.volume?.mean ?? null, max: after(line, "max_volume") };
    } else if (/Parsed_ebur128.*Summary:/.test(line)) {
      summary = true;
      r.loudness = { integrated: null, range: null, truePeak: null };
    } else if (summary && r.loudness) {
      if (/^\s+I:/.test(line)) r.loudness.integrated = after(line, "I");
      else if (/^\s+LRA:/.test(line)) r.loudness.range = after(line, "LRA");
      else if (/^\s+Peak:/.test(line)) r.loudness.truePeak = after(line, "Peak");
    }
  }
  if (freezeStart !== null) r.frozen.push({ start: freezeStart, end: null });
  return r;
}

/**
 * The highest frequency the sound reaches, from the spectrum picture (gray, top row = highest
 * frequency). A row counts as "sound" when it is at least a quarter as bright as the typical
 * 1-8 kHz row. Lossy files cut the top off: about 16 kHz is typical of 128 kb/s MP3.
 */
export function spectrumCeiling(gray: Uint8Array, w: number, h: number, sampleRate: number): number | null {
  if (gray.length < w * h || !sampleRate) return null;
  const rows: number[] = [];
  for (let y = 0; y < h; y++) {
    let s = 0;
    for (let x = 0; x < w; x++) s += gray[y * w + x];
    rows.push(s / w);
  }
  const nyquist = sampleRate / 2;
  const freq = (y: number) => ((h - 1 - y) / (h - 1)) * nyquist;
  const band = rows.filter((_, y) => freq(y) >= 1000 && freq(y) <= 8000).sort((a, b) => a - b);
  const typical = band[Math.floor(band.length / 2)] ?? 0;
  if (typical < 5) return null; // too quiet to judge
  for (let y = 0; y < h; y++) if (rows[y] >= typical * 0.25) return Math.round(freq(y));
  return null;
}

/** Video packets (ffprobe csv: pts_time,size,flags) → kb/s per second and keyframe spacing. */
/** ffprobe arguments for the packet list read by packetStats (every stream, in file order). */
export function packetArgs(input: string): string[] {
  return ["-v", "error", "-show_entries", "packet=stream_index,pts_time,size,flags", "-of", "csv=p=0", input];
}

/**
 * Reads the packet list (`stream_index,pts_time,size,flags` per line): the video's bitrate per
 * second, keyframe spacing and frame timing, and every stream's measured average bitrate.
 * `tickSec` is the video's time base (1/1000 in MKV): frame lengths that differ by no more than
 * one tick are container rounding, not a variable frame rate.
 */
export function packetStats(
  csv: string,
  o: { videoIndex: number | null; tickSec?: number | null; durationSec?: number | null } = { videoIndex: null },
): Pick<DeepResult, "bitrate" | "keyframes" | "timing" | "streamRates"> {
  const perSec: number[] = [];
  const keys: number[] = [];
  const times: number[] = [];
  const bytesBy = new Map<number, { bytes: number; first: number; last: number }>();
  for (const line of csv.split(/\r?\n/)) {
    const parts = line.split(",");
    // Older callers (and tests) may give only pts_time,size,flags for the video.
    const [idx, t, size, flags] = parts.length >= 4 ? [num(parts[0]), parts[1], parts[2], parts[3]] : [o.videoIndex, parts[0], parts[1], parts[2]];
    const time = num(t);
    const bytes = num(size);
    if (bytes === null || idx === null) continue;
    const b = bytesBy.get(idx) ?? { bytes: 0, first: Infinity, last: -Infinity };
    b.bytes += bytes;
    if (time !== null) {
      b.first = Math.min(b.first, time);
      b.last = Math.max(b.last, time);
    }
    bytesBy.set(idx, b);
    if (idx !== o.videoIndex || time === null) continue;
    times.push(time);
    const s = Math.floor(time);
    if (s >= 0 && s < 360000) perSec[s] = (perSec[s] ?? 0) + bytes;
    if (flags?.startsWith("K")) keys.push(time);
  }
  const bitrate = Array.from(perSec, (b) => Math.round(((b ?? 0) * 8) / 1000));
  keys.sort((a, b) => a - b);
  const gaps = keys.slice(1).map((k, i) => k - keys[i]);

  const streamRates: Record<number, number> = {};
  for (const [idx, b] of bytesBy) {
    const span = o.durationSec && o.durationSec > 0 ? o.durationSec : b.last - b.first;
    if (span > 0.5) streamRates[idx] = Math.round((b.bytes * 8) / span);
  }

  return {
    bitrate,
    keyframes: keys.length ? { count: keys.length, avgGap: gaps.length ? gaps.reduce((a, b) => a + b, 0) / gaps.length : null, maxGap: gaps.length ? Math.max(...gaps) : null } : null,
    timing: frameTiming(times, o.tickSec ?? null),
    streamRates,
  };
}

/**
 * Frame lengths from presentation times (any order; B-frames arrive out of order). The typical
 * length is the median; a frame is "off the beat" when its length differs from it by more than
 * one container tick plus a little (MKV's whole milliseconds make 23.976 fps alternate 41/42 ms).
 */
export function frameTiming(times: number[], tickSec: number | null): DeepResult["timing"] {
  if (times.length < 20) return null;
  const t = [...times].sort((a, b) => a - b);
  const lens: number[] = [];
  for (let i = 1; i < t.length; i++) if (t[i] > t[i - 1]) lens.push(t[i] - t[i - 1]);
  if (lens.length < 10) return null;
  const sorted = [...lens].sort((a, b) => a - b);
  const typical = sorted[Math.floor(sorted.length / 2)];
  const tick = tickSec && tickSec > 0 && tickSec < 0.1 ? tickSec : 0.001;
  const tolerance = tick * 1.5 + 0.0002;
  let offBeat = 0;
  let onBeatSum = 0;
  let onMin = Infinity;
  let onMax = -Infinity;
  for (const l of lens) {
    if (Math.abs(l - typical) > tolerance) offBeat++;
    else {
      onBeatSum += l;
      onMin = Math.min(onMin, l);
      onMax = Math.max(onMax, l);
    }
  }
  return { frames: lens.length, offBeat, typicalMs: typical * 1000, averageMs: (onBeatSum / Math.max(1, lens.length - offBeat)) * 1000, tickMs: tick * 1000, rounding: onMax - onMin > 0.00005, shortestMs: sorted[0] * 1000, longestMs: sorted[sorted.length - 1] * 1000 };
}

// ---------------- findings ----------------

const CAMERA_KEYS = ["com.apple.quicktime.make", "com.apple.quicktime.model", "com.android.manufacturer", "com.android.model", "make", "model"];
const GPS_KEYS = ["location", "location-eng", "com.apple.quicktime.location.iso6709", "com.android.capture.location"];

function knownSoftware(text: string): string | null {
  const t = text.toLowerCase();
  if (t.includes("google")) return "a Google/YouTube download (YouTube marks its files this way)";
  if (t.includes("handbrake")) return "HandBrake";
  if (t.includes("mkvmerge") || t.includes("libmatroska")) return "MKVToolNix (mkvmerge)";
  if (t.includes("mainconcept") || t.includes("adobe") || t.includes("premiere")) return "Adobe software (Premiere / Media Encoder)";
  if (t.includes("core media")) return "an Apple device or app";
  if (t.includes("davinci") || t.includes("blackmagic")) return "DaVinci Resolve";
  if (t.includes("obs")) return "OBS Studio";
  if (t.includes("lavf") || t.includes("lavc")) return "an FFmpeg-based tool (OBS, Shotcut, yt-dlp, this app and many others)";
  return null;
}

/** Total seconds covered by a set of stretches (overlaps counted once). */
export function stillSeconds(spans: Span[], end: number): number {
  const sorted = spans.map((s) => [s.start, s.end ?? end] as const).sort((a, b) => a[0] - b[0]);
  let total = 0;
  let curS = -1;
  let curE = -1;
  for (const [a, b] of sorted) {
    if (a > curE) {
      if (curE > curS) total += curE - curS;
      curS = a;
      curE = b;
    } else curE = Math.max(curE, b);
  }
  if (curE > curS) total += curE - curS;
  return total;
}

/** Integrated loudness in words. Film and TV mixes sit around -23 to -24 LUFS on purpose: information, not a problem. */
export function loudnessWords(lufs: number): { level: Level; text: string; detail: string } {
  if (lufs > -10) return { level: "note", text: "Very loud", detail: "Louder than almost anything online; YouTube and streaming services will turn it down to about -14 LUFS, and it may sound squashed." };
  if (lufs > -13) return { level: "info", text: "Loud", detail: "A little louder than YouTube and streaming services play (about -14 LUFS); they will turn it down slightly." };
  if (lufs >= -18) return { level: "good", text: "Online video level", detail: "Close to the level YouTube and streaming services play at (about -14 LUFS)." };
  if (lufs >= -28) return { level: "info", text: "TV and film level", detail: "Normal for film and TV mixes, which aim for about -23 LUFS and keep room for loud moments. YouTube plays at about -14 and does not turn quieter videos up, so on YouTube it will sound quieter than most videos." };
  if (lufs >= -35) return { level: "note", text: "Quiet", detail: "Quieter than even film and TV mixes (about -23 LUFS). Viewers will need to turn the volume up." };
  return { level: "note", text: "Very quiet", detail: "Much quieter than film and TV (about -23 LUFS) or online video (about -14). Possibly a recording with the level set too low." };
}

const LOSSLESS_AUDIO = new Set(["flac", "alac", "truehd", "mlp", "wavpack", "tta", "ape"]);

/**
 * Why the treble stops early. A low bitrate per channel makes the encoder itself cut the treble
 * (e.g. 5.1 Opus at 192 kb/s is only 32 kb/s per channel); only when the current bitrate is
 * generous does the cut point to an earlier, smaller lossy copy.
 */
export function ceilingReason(kHz: number, codec: string, channels: number | null, bps: number | null): string {
  const clue = " A clue, not proof: some recordings simply have no high treble.";
  const lossless = LOSSLESS_AUDIO.has(codec) || codec.startsWith("pcm_");
  if (!lossless && bps && channels) {
    const kb = Math.round(bps / 1000);
    const per = kb / channels;
    const at = `${kb} kb/s for ${channels} channel${channels === 1 ? "" : "s"}, about ${Math.round(per)} kb/s each`;
    if (per < 64) return `Encoded at a low bitrate per channel (${at}): at that rate the encoder cuts the treble to save space, so this file's own encoding is the likely cause.${clue}`;
    if (per < 96) return `This file's bitrate is modest (${at}), which can cut the treble on its own; it may also have been a smaller lossy file before.${clue}`;
    return `This file's bitrate is generous (${at}), so the cut is probably from an earlier copy: the sound was once a smaller lossy file (${kHz < 15.5 ? "about 96-128 kb/s MP3, or a voice recording" : kHz < 17 ? "around a 128 kb/s MP3" : "around a 160-192 kb/s lossy file"}).${clue}`;
  }
  const typical = kHz < 15.5 ? "Typical of a low-quality source (about 96-128 kb/s MP3, or a voice recording)" : kHz < 17 ? "Typical of a 128 kb/s MP3 or similar" : "Typical of a 160-192 kb/s lossy file";
  return `${typical}${lossless ? ": the sound is stored losslessly now, so it was probably once a smaller lossy file." : ": the sound was probably once a smaller lossy file, or this file's own bitrate is low (not recorded in the file; run the deep scan to measure it)."}${clue}`;
}

/** Plain-language findings, most useful first. Clues, never proof. */
export function buildFindings(r: Omit<InspectReport, "findings" | "suggestions">): Finding[] {
  const f: Finding[] = [];
  const p = r.probe ?? {};
  const fmt = p.format ?? {};
  const streams: any[] = p.streams ?? [];
  const video = streams.find((s) => s.codec_type === "video" && !s.disposition?.attached_pic);
  const audio = streams.filter((s) => s.codec_type === "audio");
  const ftags = tagsOf(fmt);
  const allTags = [ftags, ...streams.map(tagsOf)];
  const duration = num(fmt.duration);

  // ----- picture -----
  if (video) {
    const w = num(video.width);
    const h = num(video.height);
    const fps = fraction(video.avg_frame_rate) ?? fraction(video.r_frame_rate);
    const measuredRates = r.deep?.streamRates ?? {};
    const vbr =
      measuredRates[video.index] ??
      num(video.bit_rate) ??
      (num(fmt.bit_rate) !== null ? num(fmt.bit_rate)! - audio.reduce((a, s) => a + (measuredRates[s.index] ?? num(s.bit_rate) ?? 0), 0) : null);
    const transfer = String(video.color_transfer ?? "");
    if (transfer === "smpte2084" || transfer === "arib-std-b67") {
      f.push({ level: "note", topic: "Picture", text: `HDR video (${transfer === "smpte2084" ? "HDR10 / PQ" : "HLG"})`, detail: "Looks washed out on players that don't support HDR. Shrink keeps the picture data but does not convert HDR to normal (SDR)." });
    }
    if (String(video.pix_fmt ?? "").includes("10")) f.push({ level: "info", topic: "Picture", text: "10-bit color", detail: "Smoother gradients; some old players can't play it." });
    if (w && h && fps && vbr) {
      const bpp = vbr / (w * h * fps);
      const efficient = ["hevc", "av1", "vp9"].includes(String(video.codec_name));
      if (bpp < (efficient ? 0.02 : 0.04)) {
        f.push({ level: "info", topic: "Picture", text: "Already heavily compressed for its size", detail: `${(vbr / 1000).toFixed(0)} kb/s for ${w}×${h} at ${fps.toFixed(2)} fps (${bpp.toFixed(3)} bits per pixel). Shrinking further may not save much.` });
      } else if (bpp > (efficient ? 0.1 : 0.2)) {
        f.push({ level: "note", topic: "Picture", text: "Lots of data for its size: it should shrink well", detail: `${(vbr / 1000).toFixed(0)} kb/s, ${bpp.toFixed(2)} bits per pixel.` });
      }
    }
    if (w && h && (w > 1920 || h > 1080) && !(w <= 1080 && h <= 1920)) f.push({ level: "info", topic: "Picture", text: `Larger than 1080p (${w}×${h})` });
    const rf = fraction(video.r_frame_rate);
    const af = fraction(video.avg_frame_rate);
    // Only a hint until the deep scan has measured the frame lengths (below).
    if (rf && af && Math.abs(rf - af) / rf > 0.02 && !r.deep?.timing && !r.deep?.vfr) {
      f.push({ level: "note", topic: "Picture", text: "The frame rate may change during the video (variable frame rate)", detail: `Declared ${rf.toFixed(3)} fps, average ${af.toFixed(3)} fps. Typical of phones and screen recordings. Run the deep scan to measure it.` });
    }
  }

  // ----- deep scan -----
  const d = r.deep;
  if (d && video) {
    const w = num(video.width) ?? 0;
    const h = num(video.height) ?? 0;
    if (d.idet) {
      // Real interlacing is consistent: most frames look interlaced AND nearly all agree on the
      // field order. Fine patterns in progressive video fool idet with a mix of both orders.
      const inter = d.idet.tff + d.idet.bff;
      const decided = inter + d.idet.progressive;
      const dominant = Math.max(d.idet.tff, d.idet.bff);
      if (decided >= 10 && inter >= decided * 0.5 && dominant >= inter * 0.9) {
        f.push({ level: "warn", topic: "Picture", text: `Interlaced (${d.idet.tff >= d.idet.bff ? "top field first" : "bottom field first"})`, detail: `${inter} of ${decided} decided frames look interlaced, all in the same field order: comb lines on movement unless the player deinterlaces. Typical of TV and DVD sources.` });
      } else if (decided >= 10 && d.idet.progressive >= decided * 0.6) f.push({ level: "good", topic: "Picture", text: "Progressive (not interlaced)" });
    }
    const tm = d.timing;
    if (tm) {
      // Measured from the packet list, allowing for the container's rounding (MKV: whole ms).
      const share = tm.offBeat / tm.frames;
      const measuredFps = 1000 / (tm.averageMs ?? tm.typicalMs);
      // Millisecond times on a short clip leave a tiny error: name the standard rate it is.
      const fpsTypical = [24000 / 1001, 24, 25, 30000 / 1001, 30, 48, 50, 60000 / 1001, 60, 120].find((x) => Math.abs(x - measuredFps) / x < 0.0005) ?? measuredFps;
      if (share > 0.01 && tm.offBeat >= 5) {
        f.push({ level: "note", topic: "Picture", text: "Variable frame rate confirmed", detail: `${tm.offBeat} of ${tm.frames} frames are longer or shorter than the usual ${tm.typicalMs.toFixed(1)} ms (from ${tm.shortestMs.toFixed(1)} to ${tm.longestMs.toFixed(1)} ms). Typical of phones and screen recordings; editors may drift out of sync with the sound.` });
      } else {
        f.push({
          level: "good",
          topic: "Picture",
          text: `Steady frame rate (${fpsTypical.toFixed(3)} fps)`,
          detail: `${tm.frames - tm.offBeat} of ${tm.frames} frames are ${(tm.averageMs ?? tm.typicalMs).toFixed(1)} ms long${tm.rounding ? ` (stored as ${Math.floor(tm.averageMs ?? tm.typicalMs)} or ${Math.ceil(tm.averageMs ?? tm.typicalMs)} ms: the container rounds times to whole ticks, as MKV does with milliseconds; that is container rounding, not a changing frame rate)` : ""}.${tm.offBeat ? ` ${tm.offBeat} odd frame${tm.offBeat === 1 ? "" : "s"} (a join or a dropped frame) ${tm.offBeat === 1 ? "is" : "are"} not enough to matter.` : ""}`,
        });
      }
    } else if (d.vfr && d.vfr.total > 0) {
      // Reports saved before the packet timing existed: vfrdet's counts, with the rounding allowance.
      const share = d.vfr.changed / d.vfr.total;
      const rounding = d.vfr.min !== null && d.vfr.max !== null && d.vfr.max - d.vfr.min <= Math.max(1, (d.vfr.avg ?? 0) * 0.05);
      if (share > 0.01 && !rounding) f.push({ level: "note", topic: "Picture", text: "The frame rate may change during the video", detail: `${d.vfr.changed} of ${d.vfr.total} frames have a different length than the one before. Run the deep scan again for a measurement that allows for container rounding.` });
    }
    if (d.crop && w && h && (d.crop.w < w - 8 || d.crop.h < h - 8)) {
      const bars = d.crop.h < h - 8 && d.crop.w < w - 8 ? "Black bars on all sides" : d.crop.h < h - 8 ? "Black bars top and bottom" : "Black bars left and right";
      f.push({ level: "note", topic: "Picture", text: `${bars}: the picture is ${d.crop.w}×${d.crop.h} inside ${w}×${h}`, detail: `Crop that would remove them: crop=${d.crop.w}:${d.crop.h}:${d.crop.x}:${d.crop.y}` });
    }
    if (d.frames && d.keptFrames && d.frames > 50) {
      const fps = fraction(video.avg_frame_rate) ?? fraction(video.r_frame_rate);
      // Black and frozen stretches are repeats too, but not animation: leave them out of the count.
      const still = fps ? Math.round(stillSeconds([...d.black, ...d.frozen], d.analysedSec ?? duration ?? 0) * fps) : 0;
      const moving = d.frames - still;
      const ratio = moving > 50 ? Math.min(1, (d.keptFrames - Math.min(d.keptFrames, still > 0 ? 2 : 0)) / moving) : 1;
      if (ratio < 0.8 && fps) {
        const real = fps * ratio;
        const twos = ratio > 0.4 && ratio < 0.6 ? " (animated \"on twos\")" : ratio > 0.28 && ratio < 0.4 ? " (animated \"on threes\")" : "";
        f.push({ level: "info", topic: "Picture", text: `Only about ${Math.round(real)} new pictures per second${twos}`, detail: `${Math.round((1 - ratio) * 100)}% of the ${fps.toFixed(2)} fps are repeats of the frame before. Normal for animation and slideshows; it is why animation shrinks so well.` });
      }
    }
    if (d.cuts.length) f.push({ level: "info", topic: "Picture", text: `${d.cuts.length} scene cut${d.cuts.length === 1 ? "" : "s"}`, detail: d.cuts.slice(0, 40).map(clock).join(", ") + (d.cuts.length > 40 ? "…" : "") });
    const blackTotal = d.black.reduce((a, s) => a + ((s.end ?? s.start) - s.start), 0);
    if (d.black.length) {
      // Black stretches at chapter starts are the usual act breaks / ad breaks of TV episodes.
      const chapterStarts: { t: number; title: string | null }[] = (p.chapters ?? []).map((c: any) => ({ t: num(c.start_time) ?? -99, title: tagCI(tagsOf(c), "title") }));
      const atChapter = (s: Span) => chapterStarts.findIndex((c) => c.t >= s.start - 2 && c.t <= (s.end ?? s.start) + 2);
      const marks = d.black.map(atChapter);
      const matched = marks.filter((i) => i >= 0).length;
      f.push({
        level: "info",
        topic: "Picture",
        text: `${d.black.length} black section${d.black.length === 1 ? "" : "s"} (${blackTotal.toFixed(1)} s)${matched ? `, ${matched === d.black.length ? (d.black.length === 1 ? "at a chapter start" : "all at chapter starts") : `${matched} at chapter starts`}` : ""}`,
        detail:
          d.black.map((s, i) => `${clock(s.start)}–${clock(s.end ?? s.start)}${marks[i] >= 0 ? ` (chapter ${marks[i] + 1}${chapterStarts[marks[i]].title ? `: ${chapterStarts[marks[i]].title}` : ""})` : ""}`).join(", ") +
          (matched ? ". Black at chapter starts is normal: fades between parts of a show or film." : ""),
      });
    }
    if (d.frozen.length) f.push({ level: "info", topic: "Picture", text: `${d.frozen.length} frozen section${d.frozen.length === 1 ? "" : "s"} (picture not moving for 2 s or more)`, detail: d.frozen.slice(0, 30).map((s) => `${clock(s.start)}–${s.end === null ? "end" : clock(s.end)}`).join(", ") });
    if (d.keyframes?.maxGap && d.keyframes.maxGap > 10) {
      f.push({ level: "info", topic: "Picture", text: `Keyframes up to ${d.keyframes.maxGap.toFixed(1)} s apart`, detail: "Seeking and lossless cutting can only land on keyframes, so cuts may be off by that much." });
    }
  }

  // ----- sound -----
  if (!audio.length && video) f.push({ level: "info", topic: "Sound", text: "No sound in this file" });
  if (d && audio.length) {
    const L = d.loudness;
    if (L?.integrated !== null && L?.integrated !== undefined) {
      const loud = loudnessWords(L.integrated);
      f.push({
        level: loud.level,
        topic: "Sound",
        text: `${loud.text}: ${L.integrated.toFixed(1)} LUFS`,
        detail: `${loud.detail} Loudness range ${L.range?.toFixed(1) ?? "—"} LU${L.range !== null && L.range > 15 ? " (big difference between quiet and loud parts, as in most films)" : ""}, true peak ${L.truePeak?.toFixed(1) ?? "—"} dBFS.`,
      });
      if (L.truePeak !== null && L.truePeak > -0.1) f.push({ level: "warn", topic: "Sound", text: "The sound touches full scale: it may be clipped (distorted)", detail: `True peak ${L.truePeak.toFixed(1)} dBFS.` });
    }
    const quiet = d.channels.filter((c) => c.rms !== null && c.rms < -70);
    if (d.channels.length > 2 && quiet.length && quiet.length < d.channels.length) {
      f.push({ level: "note", topic: "Sound", text: `Silent channel${quiet.length === 1 ? "" : "s"}: ${quiet.map((c) => c.name).join(", ")}`, detail: "Surround that is really stereo (or has an unused channel). Mixing it to stereo loses nothing." });
    }
    if (d.ceilingHz && d.sampleRate) {
      const k = d.ceilingHz / 1000;
      const nyq = d.sampleRate / 2000;
      if (k < nyq - 1.5 && k < 19.5) {
        const a0 = audio[0];
        const bps = d.streamRates?.[a0.index] ?? num(a0.bit_rate) ?? (staleStatistics(p) ? null : num(tagCI(tagsOf(a0), "bps", "bps-eng")));
        f.push({ level: "note", topic: "Origin", text: `The sound stops at about ${k.toFixed(1)} kHz`, detail: ceilingReason(k, String(a0.codec_name ?? ""), num(a0.channels), bps) });
      } else if (k >= 19.5) f.push({ level: "good", topic: "Sound", text: `Full treble (up to about ${k.toFixed(1)} kHz)` });
    }
    const silentTotal = d.silence.reduce((a, s) => a + ((s.end ?? duration ?? s.start) - s.start), 0);
    if (d.silence.length && silentTotal > 3) f.push({ level: "info", topic: "Sound", text: `${d.silence.length} silent stretch${d.silence.length === 1 ? "" : "es"} (${silentTotal.toFixed(0)} s in total)`, detail: d.silence.slice(0, 30).map((s) => `${clock(s.start)}–${s.end === null ? "end" : clock(s.end)}`).join(", ") });
  }

  // ----- origin -----
  if (r.head.encoderSettings) {
    f.push({ level: "info", topic: "Origin", text: `Encoded with ${summarizeEncoderSettings(r.head.encoderSettings)}`, detail: "x264 and x265 write their settings into the video itself; they survive copying and remuxing." });
  }
  const sw = new Set<string>();
  for (const t of allTags) {
    for (const key of ["encoder", "writing_application", "handler_name", "muxing_app", "software", "com.apple.quicktime.software"]) {
      const v = tagCI(t, key);
      if (v) sw.add(v);
    }
  }
  const lavf = [...sw].map(lavfRelease).find(Boolean);
  const known = [...new Set([...sw].map(knownSoftware).filter(Boolean))] as string[];
  if (known.length) f.push({ level: "info", topic: "Origin", text: `Made or last saved by ${known.join("; ")}`, detail: `Tags: ${[...sw].join(" · ")}` });
  else if (sw.size) f.push({ level: "info", topic: "Origin", text: "Software tags", detail: [...sw].join(" · ") });
  if (lavf) f.push({ level: "info", topic: "Dates", text: `Saved with FFmpeg ${lavf.ffmpeg} or newer, so this copy is from ${lavf.released} or later`, detail: "The version of the FFmpeg library that wrote the file gives the earliest possible date of this copy (not of the original recording)." });
  if (r.head.mp4Layout === "faststart") f.push({ level: "info", topic: "Structure", text: "Arranged for streaming (\"fast start\")", detail: "The index is at the front so playback starts before the download ends. Typical of web exports, HandBrake and YouTube downloads; cameras and OBS usually put it at the end." });
  const make = allTags.map((t) => tagCI(t, ...CAMERA_KEYS)).find(Boolean);
  if (make) {
    const model = allTags.map((t) => tagCI(t, "com.apple.quicktime.model", "com.android.model", "model")).find(Boolean);
    f.push({ level: "info", topic: "Origin", text: `Recorded on a device: ${[make, model].filter((x, i, a) => x && a.indexOf(x) === i).join(" ")}` });
  }
  const gps = allTags.map((t) => tagCI(t, ...GPS_KEYS)).find(Boolean);
  if (gps) f.push({ level: "warn", topic: "Privacy", text: "Contains a GPS location", detail: `${gps}. Anyone you send this file to can see where it was recorded. Remove the metadata before sharing.` });

  // ----- dates (analyze_full.py's caveats) -----
  const created = r.file.dates.created ? Date.parse(r.file.dates.created) : NaN;
  const modified = r.file.dates.modified ? Date.parse(r.file.dates.modified) : NaN;
  if (Number.isFinite(created) && Number.isFinite(modified) && created - modified > 60000) {
    f.push({ level: "info", topic: "Dates", text: "This is a copy: Windows \"Created\" is later than \"Modified\"", detail: "Copying a file to another drive or folder gives it a new Created date but keeps Modified. The Modified date is closer to when the content was made." });
  }
  const embedded = r.dateClues.find((c) => c.key.toLowerCase() === "creation_time" && c.location === "format/container") ?? r.dateClues.find((c) => c.key.toLowerCase() === "creation_time");
  if (embedded) {
    // Some muxers keep two copies joined by ";" (e.g. "2019-05-01T10:00:00.000000Z;2019-05-01T10:00:00Z").
    const t = Date.parse(embedded.value.split(";")[0].trim());
    if (Number.isFinite(t) && new Date(t).getUTCFullYear() < 1990) {
      f.push({ level: "info", topic: "Dates", text: "The embedded creation date is blank (set to the year 1904/1970)", detail: "The software that wrote the file didn't record a date." });
    } else if (Number.isFinite(t)) {
      const days = Number.isFinite(modified) ? Math.abs(modified - t) / 86400000 : 0;
      f.push({
        level: days > 2 ? "note" : "info",
        topic: "Dates",
        text: `Embedded creation date: ${new Date(t).toISOString().replace("T", " ").slice(0, 19)} UTC`,
        detail: days > 2 ? `It is ${Math.round(days)} days away from the file's Modified date: one of them was changed, or the file was re-saved later. Embedded dates can be edited and are not proof.` : "Close to the file's Modified date. Embedded dates can be edited and are not proof.",
      });
    }
  }
  const statsDate = r.dateClues.find((c) => /statistics_writing_date/i.test(c.key));
  const stale = staleStatistics(p);
  if (statsDate) f.push({ level: "info", topic: "Dates", text: `MKV statistics written ${statsDate.value} UTC`, detail: stale ? "mkvmerge records when it wrote its statistics, but these tags belong to an earlier version of the file (see Origin), so the date is when that earlier file was put together." : "mkvmerge records when it wrote the file: the date this MKV was put together." });
  if (stale) {
    const gb = (b: number) => (b >= 1024 ** 3 ? `${(b / 1024 ** 3).toFixed(2)} GB` : `${(b / 1024 ** 2).toFixed(b < 100 * 1024 ** 2 ? 1 : 0)} MB`);
    f.push({
      level: "note",
      topic: "Origin",
      text: "Statistics tags describe an earlier version of this file (probably the source before re-encoding)",
      detail: `The tags say the tracks hold ${gb(stale.taggedBytes)}, but the whole file is ${gb(stale.fileBytes)}. A tool re-encoded or copied the tracks and kept mkvmerge's old numbers. Bitrates in this report are ${r.deep?.streamRates ? "measured from the file" : "from those tags until the deep scan measures them"}.`,
    });
  }

  // ----- structure -----
  const chapters = (p.chapters ?? []).length;
  if (chapters) f.push({ level: "info", topic: "Structure", text: `${chapters} chapter${chapters === 1 ? "" : "s"}` });
  const fonts = streams.filter((s) => s.codec_type === "attachment").length;
  if (fonts) f.push({ level: "info", topic: "Structure", text: `${fonts} attached file${fonts === 1 ? "" : "s"} (usually fonts for styled subtitles)` });
  if (streams.some((s) => s.disposition?.attached_pic)) f.push({ level: "info", topic: "Structure", text: "Has cover art" });
  const subs = streams.filter((s) => s.codec_type === "subtitle");
  if (subs.length) {
    const langs = [...new Set(subs.map((s) => languageName(tagCI(tagsOf(s), "language")) ?? "untagged"))];
    f.push({ level: "info", topic: "Structure", text: `${subs.length} subtitle track${subs.length === 1 ? "" : "s"}: ${langs.join(", ")}` });
  }
  if (audio.length > 1) {
    const langs = audio.map((s) => languageName(tagCI(tagsOf(s), "language")) ?? "untagged");
    f.push({ level: "info", topic: "Structure", text: `${audio.length} audio tracks: ${langs.join(", ")}` });
  }

  const order: Level[] = ["warn", "note", "good", "info"];
  return f.sort((a, b) => order.indexOf(a.level) - order.indexOf(b.level));
}

/** Tools worth trying on this file, with the reason. */
export function buildSuggestions(r: Omit<InspectReport, "suggestions">): Suggestion[] {
  const s: Suggestion[] = [];
  const p = r.probe ?? {};
  const streams: any[] = p.streams ?? [];
  const video = streams.find((x) => x.codec_type === "video" && !x.disposition?.attached_pic);
  const audio = streams.filter((x) => x.codec_type === "audio");
  const fmtName = String(p.format?.format_name ?? "");
  if (video && video.codec_name !== "hevc" && video.codec_name !== "av1") {
    const lots = r.findings.some((f) => f.text.startsWith("Lots of data"));
    s.push({ recipeId: "compress-hevc", label: "Shrink", reason: lots ? "Lots of data for its size: HEVC should make it much smaller" : "Re-encoding to HEVC usually saves 50% or more" });
  }
  if (fmtName.includes("matroska") && video) s.push({ recipeId: "change-container", label: "Change file type", reason: "Play it where MKV isn't supported, without re-encoding" });
  if (streams.some((x) => x.codec_type === "subtitle" && !["hdmv_pgs_subtitle", "dvd_subtitle", "dvb_subtitle"].includes(x.codec_name))) {
    s.push({ recipeId: "subtitles-extract", label: "Subtitles: Save from a video", reason: "Save the text subtitles as separate .srt files" });
  }
  if (audio.some((a) => (num(a.channels) ?? 0) > 2)) s.push({ recipeId: "audio-repair-stereo", label: "Repair to stereo", reason: "Surround sound: a clean stereo mix plays right on TV speakers and headphones" });
  if (audio.length && video) s.push({ recipeId: "audio-extract", label: "Extract audio", reason: "Save just the sound as M4A or MP3" });
  if (video?.codec_name === "vp9" && String(video.tags?.alpha_mode ?? video.tags?.ALPHA_MODE) === "1") s.push({ recipeId: "alpha-prores", label: "ProRes 4444", reason: "Transparent WebM: convert for editors that need ProRes" });
  return s;
}

// ---------------- the text report ----------------

const LINE = "-".repeat(76);
const RULE = "=".repeat(76);

/**
 * The full text report (as analyze_full.py's TXT, plus the new sections). `paths` false leaves out where the file and
 * the spectrum picture are (docs/30 #11: for "Copy report for AI").
 */
export function reportText(r: InspectReport, probeJson: string, paths = true): string {
  const L: string[] = [RULE, "Spicy Spleen Media Toolkit - Inspect report (from Video Forensics v1.2)", RULE, ""];
  const fmt = r.probe?.format ?? {};
  L.push("SUMMARY", LINE);
  for (const f of r.findings) {
    L.push(`[${f.level.toUpperCase()}] ${f.topic}: ${f.text}`);
    if (f.detail) L.push(`        ${f.detail}`);
  }
  if (!r.deep) L.push("", "(Deep scan not run: picture and sound analysis is missing.)");
  if (r.suggestions.length) {
    L.push("", "SUGGESTED TOOLS", LINE);
    for (const s of r.suggestions) L.push(`${s.label}: ${s.reason}`);
  }
  L.push(
    "",
    "FILE",
    LINE,
    `Name      : ${r.file.name}`,
    ...(paths ? [`Path      : ${r.file.path}`] : []),
    `Size      : ${(r.file.sizeBytes / 1024 ** 2).toFixed(2)} MB (${r.file.sizeBytes.toLocaleString("en-US")} bytes)`,
    "",
    "FILESYSTEM DATES",
    LINE,
    `Created   : ${r.file.dates.created}`,
    `Modified  : ${r.file.dates.modified}`,
    `Accessed  : ${r.file.dates.accessed}`,
    "",
    "IMPORTANT:",
    "The filesystem Created date may be the date this COPY was created on",
    "the current drive. It is not automatically the original recording date.",
    "",
    "POSSIBLE EMBEDDED DATE / TIME CLUES",
    LINE,
  );
  if (r.dateClues.length) for (const c of r.dateClues) L.push(`${c.location} -> ${c.key} : ${c.value}`);
  else L.push("No obvious embedded date/time metadata was found.");
  if (r.head.encoderSettings) L.push("", "ENCODER SETTINGS (written inside the video)", LINE, r.head.encoderSettings);

  if (r.deep) {
    const d = r.deep;
    L.push("", "DEEP SCAN", LINE);
    L.push(`Analyzed   : ${d.analysedSec !== null ? clock(d.analysedSec) : "—"}${d.frames ? `, ${d.frames} frames (${d.keptFrames ?? "?"} after dropping repeats)` : ""}`);
    if (d.idet) L.push(`Interlace  : TFF ${d.idet.tff}, BFF ${d.idet.bff}, progressive ${d.idet.progressive}, undetermined ${d.idet.undetermined}`);
    if (d.vfr) L.push(`VFR        : ${d.vfr.changed} of ${d.vfr.total} frames changed length (vfrdet; counts container rounding too)`);
    if (d.timing) L.push(`Frame time : typical ${d.timing.typicalMs.toFixed(2)} ms, ${d.timing.offBeat} of ${d.timing.frames} off by more than one ${d.timing.tickMs.toFixed(2)} ms tick (shortest ${d.timing.shortestMs.toFixed(1)}, longest ${d.timing.longestMs.toFixed(1)} ms)`);
    if (d.streamRates) for (const [i, b] of Object.entries(d.streamRates)) L.push(`Measured   : stream #${i} ${Math.round(b / 1000)} kb/s average`);
    if (d.crop) L.push(`Picture    : ${d.crop.w}x${d.crop.h} at ${d.crop.x},${d.crop.y} (cropdetect)`);
    if (d.keyframes) L.push(`Keyframes  : ${d.keyframes.count}, every ${d.keyframes.avgGap?.toFixed(2) ?? "—"} s on average, longest gap ${d.keyframes.maxGap?.toFixed(2) ?? "—"} s`);
    if (d.bitrate.length) {
      const max = Math.max(...d.bitrate);
      const avg = d.bitrate.reduce((a, b) => a + b, 0) / d.bitrate.length;
      L.push(`Bitrate    : average ${avg.toFixed(0)} kb/s, highest ${max} kb/s (at ${clock(d.bitrate.indexOf(max))})`);
    }
    if (d.loudness) L.push(`Loudness   : ${d.loudness.integrated ?? "—"} LUFS, range ${d.loudness.range ?? "—"} LU, true peak ${d.loudness.truePeak ?? "—"} dBFS`);
    if (d.volume) L.push(`Level      : mean ${db(d.volume.mean)}, max ${db(d.volume.max)}`);
    for (const c of d.channels) L.push(`Channel    : ${c.name.padEnd(4)} RMS ${db(c.rms)}, peak ${db(c.peak)}`);
    if (d.ceilingHz) L.push(`Ceiling    : about ${(d.ceilingHz / 1000).toFixed(1)} kHz (of ${((d.sampleRate ?? 0) / 2000).toFixed(1)} kHz possible)`);
    if (d.spectrumPng && paths) L.push(`Spectrum   : ${d.spectrumPng}`);
  }

  L.push("", "CONTAINER AND STREAMS", LINE, buildFileReport(probeJson, paths ? r.file.path : r.file.name, r.deep?.streamRates ?? {}).trimEnd());
  L.push("", "ALL FORMAT / CONTAINER METADATA TAGS", LINE);
  const ftags = tagsOf(fmt);
  if (Object.keys(ftags).length) for (const [k, v] of Object.entries(ftags)) L.push(`${k} : ${v}`);
  else L.push("No format-level metadata tags found.");
  L.push("", "STREAM METADATA TAGS", LINE);
  for (const s of r.probe?.streams ?? []) {
    const t = tagsOf(s);
    if (!Object.keys(t).length) continue;
    L.push(`Stream ${s.index} (${s.codec_type}, ${s.codec_name})`);
    for (const [k, v] of Object.entries(t)) L.push(`    ${k} : ${v}`);
  }
  L.push(
    "",
    RULE,
    "HOW TO INTERPRET DATES",
    LINE,
    "1. Embedded metadata can be useful evidence, but is not guaranteed to",
    "   be the original recording date.",
    "2. Windows Created can change when a file is copied to another drive.",
    "3. Modified may preserve an older timestamp and can therefore appear",
    "   earlier than Created.",
    "4. Remuxing or converting MKV/MP4 files can add, remove, or change",
    "   embedded metadata.",
    "5. Compare the ORIGINAL OBS file with later copies whenever possible.",
    RULE,
    `Report generated: ${r.generated}`,
    "End of Report",
    RULE,
  );
  return L.join("\n");
}

/**
 * Takes the folders out of any path in a text, keeping the file's name. For paths other programs wrote into the file
 * (an editing program's tag, an encoder's log setting): they can show the user's Windows name too.
 */
export function withoutFolders(text: string): string {
  // A folder name: never a space at its start or end, so the " / " between x264's settings isn't taken for a path.
  const c = String.raw`[^\\/:*?"<>|\r\n]`;
  const part = `(?!\\s)${c}*(?!\\s)${c}`;
  return text
    .replace(new RegExp(String.raw`(?<![A-Za-z])([A-Za-z]:[\\/]+Users)[\\/]+${part}`, "gi"), "$1")
    .replace(new RegExp(String.raw`(?:(?<![A-Za-z])[A-Za-z]:|\\\\${part})[\\/]+(?:${part}[\\/]+)*`, "g"), "")
    .replace(new RegExp(String.raw`(?<![\w.:/])/(?:Users|home|Volumes)/(?:${part}/)*`, "g"), "");
}

/** What "Copy report for AI" copies: the request, then the report without any folder path (docs/30 #11). */
export function aiReportText(r: InspectReport, probeJson: string): string {
  return aiPreamble(r) + withoutFolders(reportText(r, probeJson, false));
}

const listed = (a: string[]) => (a.length < 2 ? a.join("") : `${a.slice(0, -1).join(", ")} and ${a[a.length - 1]}`);

/**
 * What "Copy report for AI" puts in front of the report: the request, what the report holds and what the AI can still
 * ask for (docs/32 #3). Only names what this file has: no sound spectrum for a video without sound, for example.
 */
export function aiPreamble(r: Pick<InspectReport, "probe" | "deep">): string {
  const streams: any[] = r.probe?.streams ?? [];
  const video = streams.some((s) => s.codec_type === "video" && !s.disposition?.attached_pic);
  const audio = streams.some((s) => s.codec_type === "audio");
  // GIF, WebP and picture files have a "video" track in ffprobe, but nobody calls them videos.
  const picture = /^(gif|apng|webp\w*|image2\w*|\w+_pipe)$/.test(String(r.probe?.format?.format_name ?? ""));
  const kind = video && !picture ? "video" : audio && !video ? "sound" : "media";
  const d = r.deep;
  const graphs = [
    ...((d ? d.bitrate.length > 1 : video) ? ["the bitrate graph"] : []),
    ...((d ? d.spectrumPng : audio) ? ["the sound spectrum"] : []),
    ...(video ? [kind === "video" ? "the video picture at any moment" : "the picture at any moment"] : []),
  ];
  const adds = [
    ...(video ? ["interlacing", "black bars", "the real frame rate", "bitrate over time"] : []),
    ...(audio ? ["loudness", "how high the sound reaches"] : []),
  ];
  return [
    `Below is a technical report about a ${kind} file, made by the Spicy Spleen Media Toolkit (it uses ffprobe and FFmpeg analysis filters). ` +
      "Please explain in plain language what it says about the file: its quality, any problems, and what its metadata suggests about where it came from. " +
      "Treat dates and software tags as clues, not proof.",
    "",
    `In this report: the findings, dates, tracks${d ? ", tags and the deep scan" : " and tags"}.`,
    ...(!d && adds.length ? [`The deep scan was not run. It would add ${listed(adds)}. If you need that, tell me: I can press "Deep scan" in Inspect and copy this report again.`] : []),
    "Left out, but I can get it for you in Inspect:",
    '- the complete ffprobe data ("Copy ffprobe data (JSON)" under Raw details)',
    ...(graphs.length ? [`- ${listed(graphs)} (a screenshot of Look closer${d ? "" : ", after a deep scan"})`] : []),
    "Answer from this report first. Ask for more only if it would change your answer.",
    "",
    "",
  ].join("\n");
}

/**
 * What "Copy ffprobe data (JSON)" copies: ffprobe's own text with only the file's name in format.filename, because it
 * may be pasted into an AI too (docs/32 #3). Changed in the text itself, so everything else stays exactly as it was.
 */
export function probeJsonToCopy(probeJson: string): string {
  const full: unknown = JSON.parse(probeJson).format?.filename;
  if (typeof full !== "string") return probeJson;
  // An attached font has a "filename" too: only the file's own path is changed.
  return probeJson.replace(/("filename"\s*:\s*)("(?:[^"\\]|\\.)*")/g, (all, key: string, value: string) => (JSON.parse(value) === full ? key + JSON.stringify(basename(full)) : all));
}
