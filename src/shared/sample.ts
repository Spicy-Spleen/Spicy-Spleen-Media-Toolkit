// Sample & Compare engine (docs/11_Sample_and_Compare.md), stage 1 (Shrink). Pure: no disk, no
// FFmpeg. The main process runs the commands and feeds the results in here.
//
//  - spots: where the 10-second sample is taken (35%; a second spot near 65% only when it can't
//    overlap the first; files of 10 s or less are sampled whole);
//  - the black / nearly-still check: reads blackdetect + freezedetect output, moves to the next spot;
//  - the estimate: the "shrink ratio" (sample video ÷ the same stretch of your file's video, from the
//    packet lists) applied to your file's whole video, plus sound at the job's real bitrate, plus 1%
//    for the file's container;
//  - samples A and B: which letter a new sample gets, "Sample another spot", the chips' labels.

import { ticked } from "../recipes/options";
import type { FileOptions, OptionValue, OptionValues, Recipe, RecipeOption } from "../recipes/types";
import type { RowChange } from "./commandRows";
import type { ProbeInfo } from "./probe";
import { ENCODER_LABEL } from "../recipes/compressHevc";
import { formatBytes } from "./bytes";
import { kbps } from "./commandRows";
import { samePath } from "./output";
import { fullArgs } from "./queue";

// ---------------- spots ----------------

/** Length of a sample, in seconds. */
export const SAMPLE_SECONDS = 10;
/** Where the first spot is taken, as a fraction of the file. */
export const FIRST_AT = 0.35;
/** Where "Sample another spot" goes, as a fraction of the file (moved later if it would overlap). */
export const SECOND_AT = 0.65;
/** The black/still check moves this far each time... */
export const MOVE_STEP = 0.1;
/** ...and gives up after this many spots. */
export const MAX_TRIES = 5;

export interface Spot {
  /** Seconds into your file. */
  start: number;
  /** Seconds sampled (10, or the whole file when it is shorter). */
  len: number;
  /** The sample is the whole file: its size is exact, not an estimate. */
  whole: boolean;
}

const ms = (s: number) => Math.round(s * 1000) / 1000;

/**
 * The 10-second spot at a fraction of the file, moved back so all 10 s fit. Files of 10 s or less
 * are sampled whole. An unknown length samples the first 10 s (no estimate is possible then).
 */
export function spotAt(durationSec: number | null, fraction: number): Spot {
  if (!durationSec || durationSec <= 0) return { start: 0, len: SAMPLE_SECONDS, whole: false };
  if (durationSec <= SAMPLE_SECONDS) return { start: 0, len: ms(durationSec), whole: true };
  return { start: ms(Math.max(0, Math.min(durationSec * fraction, durationSec - SAMPLE_SECONDS))), len: SAMPLE_SECONDS, whole: false };
}

export const firstSpot = (durationSec: number | null): Spot => spotAt(durationSec, FIRST_AT);

export function overlaps(a: Spot, b: Spot): boolean {
  return a.start < b.start + b.len - 1e-6 && b.start < a.start + a.len - 1e-6;
}

/**
 * A spot near `fraction` that overlaps none of `taken` (moved to just after the one it would
 * overlap, if it still fits), or null when there is no room.
 */
function freeSpotAt(durationSec: number, fraction: number, taken: Spot[]): Spot | null {
  const s = spotAt(durationSec, fraction);
  for (let i = 0; i <= taken.length; i++) {
    const hit = taken.find((t) => overlaps(s, t));
    if (!hit) return s;
    s.start = ms(hit.start + hit.len);
    if (s.start + s.len > durationSec + 1e-6) return null;
  }
  return taken.some((t) => overlaps(s, t)) ? null : s;
}

/** Reason shown when "Sample another spot" can't be offered. */
export const TOO_SHORT_FOR_SECOND = "This file is too short for a second spot.";

/**
 * "Sample another spot": about 65% of the way in, never overlapping the spots already sampled.
 * Null for files too short for that (about 30 s), for whole-file samples and unknown lengths.
 */
export function secondSpot(durationSec: number | null, taken: Spot[]): Spot | null {
  if (!durationSec || durationSec <= SAMPLE_SECONDS || taken.some((t) => t.whole)) return null;
  return freeSpotAt(durationSec, SECOND_AT, taken);
}

/**
 * The spots the black/still check tries, in order: the wanted one, then 10% further each time
 * (staying inside the file and off the spots already sampled), at most MAX_TRIES, no repeats.
 */
export function spotCandidates(durationSec: number | null, fraction: number, taken: Spot[] = []): Spot[] {
  const first = taken.length ? secondSpot(durationSec, taken) : spotAt(durationSec, fraction);
  if (!first) return [];
  if (!durationSec || first.whole) return [first];
  const out: Spot[] = [first];
  for (let i = 1; out.length < MAX_TRIES && fraction + i * MOVE_STEP <= 1 + 1e-9; i++) {
    const s = freeSpotAt(durationSec, fraction + i * MOVE_STEP, taken);
    if (s && !out.some((o) => Math.abs(o.start - s.start) < 0.001)) out.push(s);
  }
  return out;
}

// ---------------- the sample command ----------------

/**
 * The sample's FFmpeg arguments: the job's exact arguments (as the queue runs them, with the same
 * global options) plus only `-ss <start>` before the -i and `-t <len>` before the output. A
 * whole-file sample adds neither.
 */
export function sampleArgs(jobArgs: string[], spot: Spot, outputPath: string): string[] {
  const i = jobArgs.indexOf("-i");
  if (i < 0) throw new Error("The command has no -i.");
  const seek = spot.whole ? [] : ["-ss", String(spot.start)];
  const len = spot.whole ? [] : ["-t", String(spot.len)];
  return fullArgs([...jobArgs.slice(0, i), ...seek, ...jobArgs.slice(i), ...len], outputPath);
}

// ---------------- frames for Compare (1c) ----------------

/**
 * HDR (PQ/HLG) to the screen: the chain planned for Publish in docs/05, ending in 8-bit. Both
 * sides go through it when they are HDR, so the comparison is fair (docs/11 section 6).
 */
export const TONEMAP_CHAIN = "zscale=t=linear:npl=100,format=gbrpf32le,zscale=p=bt709,tonemap=tonemap=hable:desat=0,zscale=t=bt709:m=bt709:r=tv,format=yuv420p";

/** The label over the pictures when a side is HDR (docs/11 section 6). */
export const HDR_LABEL = "HDR shown tone-mapped for this screen (both sides the same)";
/** The note when your file's frame rate varies (docs/11 section 6). */
export const VFR_NOTE = "The original's frame rate varies: pictures are matched by time, so they can be one frame apart.";

/** Pictures wider than this are scaled down (both sides the same): a 4K PNG is too heavy to show. */
export const FRAME_MAX_WIDTH = 1920;
/** The label over the pictures when that applies (owner, 2026-11-26). */
export const WIDTH_LABEL = "Shown at 1920 px wide for speed, both sides the same";

export interface SpotChoice {
  index: number;
  spot: Spot;
  /** Every sample on screen has this spot. */
  ok: boolean;
  reason: string | null;
}

/**
 * The spot switch (owner, 2026-11-26): the spots Compare can show. A spot can be chosen when every
 * sample on screen has it (your file has every spot). Spot 1 is always there.
 */
export function spotChoices(samples: { letter: Letter; spots: Spot[] }[], onScreen: FrameSide[]): SpotChoice[] {
  const shown = samples.filter((s) => onScreen.includes(s.letter));
  const most = Math.max(0, ...samples.map((s) => s.spots.length));
  const out: SpotChoice[] = [];
  for (let i = 0; i < most; i++) {
    const ref = samples.find((s) => s.letter === "A" && s.spots[i]) ?? samples.find((s) => s.spots[i]);
    if (!ref) continue;
    const missing = (shown.length ? shown : samples).filter((s) => !s.spots[i]);
    out.push({ index: i, spot: ref.spots[i], ok: missing.length === 0, reason: missing.length ? `Sample ${missing.map((s) => s.letter).join(" and ")} has no spot ${i + 1}.` : null });
  }
  return out;
}

/**
 * One still picture at `atSec` of a file, as PNG on stdout: fast seek before -i (FFmpeg then decodes
 * to the exact time, so variable frame rates are matched by time), HDR through TONEMAP_CHAIN, every
 * side ending in the same 8-bit RGB so both are drawn the same way.
 */
export function frameArgs(file: string, atSec: number, tonemap: boolean): string[] {
  const vf = [...(tonemap ? [TONEMAP_CHAIN] : []), `scale='min(${FRAME_MAX_WIDTH},iw)':-2:flags=lanczos`, "format=rgb24"].join(",");
  return ["-hide_banner", "-nostats", "-v", "error", "-ss", String(ms(atSec)), "-i", file, "-map", "0:v:0", "-frames:v", "1", "-vf", vf, "-f", "image2pipe", "-c:v", "png", "pipe:1"];
}

/** The timeline's steps (half a second, docs/11): 0, 0.5, … up to just before the end of the spot. */
export const TIMELINE_STEP = 0.5;
export function lastPosition(len: number): number {
  return Math.max(0, Math.floor((len - 0.05) / TIMELINE_STEP) * TIMELINE_STEP);
}
/** Where Compare opens: 40% into the spot (0:04 of 10 s), past the sample's first picture. */
export function openingPosition(len: number): number {
  return Math.min(lastPosition(len), Math.round((len * 0.4) / TIMELINE_STEP) * TIMELINE_STEP);
}

/**
 * Where a file's video starts inside the file, in seconds after the file's own start (0 for most
 * files). A sample made with "Keep original" sound (the audio is copied) starts its copied audio at
 * the keyframe before the spot, while the re-encoded video starts exactly at the spot: on Bebop the
 * sample's video begins 2.778 s into the sample file (found 2026-11-26, the owner's "zoom" bug).
 */
export interface VideoOffsets {
  /** Your file's video start. */
  file: number;
  /** The sample file's video start. */
  sample: number;
}

/**
 * The same moment in your file and in a sample: your file at the spot's start + position; the
 * sample at the position, moved by where its video starts in the sample file. A whole-file sample is
 * made without a seek, so it keeps your file's own start: only the difference counts.
 */
export function frameTimes(spot: Spot, pos: number, offsets: VideoOffsets = { file: 0, sample: 0 }): { fileAt: number; sampleAt: number } {
  const shift = offsets.sample - (spot.whole ? offsets.file : 0);
  return { fileAt: ms(spot.start + pos), sampleAt: ms(Math.max(0, pos + shift)) };
}

/** ffprobe: the first video's start and transfer, and the file's start (JSON). */
export function videoInfoArgs(file: string): string[] {
  return ["-v", "error", "-select_streams", "v:0", "-show_entries", "stream=start_time,color_transfer:format=start_time", "-of", "json", file];
}

/** Reads videoInfoArgs' answer: the video's start after the file's start (never below 0) and its transfer. */
export function readVideoInfo(json: string): { offset: number; transfer: string } {
  try {
    const j = JSON.parse(json) as { streams?: { start_time?: string; color_transfer?: string }[]; format?: { start_time?: string } };
    const v = Number(j.streams?.[0]?.start_time);
    const f = Number(j.format?.start_time ?? 0);
    const offset = Number.isFinite(v) && Number.isFinite(f) ? Math.max(0, ms(v - f)) : 0;
    return { offset, transfer: j.streams?.[0]?.color_transfer ?? "" };
  } catch {
    return { offset: 0, transfer: "" };
  }
}

/**
 * The frame cache's key: never the letter. A picture of your file is your file + the moment; a
 * sample's is the sample's own identity (its run number, the file made for that spot, the spot and
 * its settings) + the moment, so a new B, a sample made after × Remove or a third sample replacing B
 * never shows an old sample's picture.
 */
export function frameKey(source: string, sample: { run: number; file: string; spot: Spot; options: OptionValues } | null, atSec: number): string {
  if (!sample) return `file|${source.toLowerCase()}|${atSec}`;
  return `sample|${sample.run}|${sample.file.toLowerCase()}|${sample.spot.start}+${sample.spot.len}|${JSON.stringify(sample.options)}|${atSec}`;
}

/**
 * ffprobe's `stream=color_transfer` (csv) says PQ or HLG. It prints the first video's transfer, often
 * with a trailing comma (an empty side-data field): "smpte2084,".
 */
export function isHdrTransfer(csv: string): boolean {
  return ["smpte2084", "arib-std-b67"].includes(csv.trim().split(/[,\r\n]/)[0].trim());
}

/** Declared variable frame rate: the stated and average frame rates differ by more than 2% (as Inspect). */
export function declaredVfr(probe: ProbeInfo | null): boolean {
  const rate = (v: string | null | undefined) => {
    const [a, b] = (v ?? "").split("/").map(Number);
    return a > 0 && b > 0 ? a / b : null;
  };
  const rf = rate(probe?.video?.rFrameRate);
  const af = rate(probe?.video?.avgFrameRate);
  return !!rf && !!af && Math.abs(rf - af) / rf > 0.02;
}

// ---------------- black / nearly still ----------------

/** FFmpeg arguments for the check: decode the spot of your file only (no output file). */
export function stillCheckArgs(inputPath: string, spot: Spot): string[] {
  return [
    "-hide_banner", "-nostats",
    "-ss", String(spot.start), "-t", String(spot.len), "-i", inputPath,
    "-map", "0:v:0", "-vf", "blackdetect=d=0.5:pix_th=0.10,freezedetect=n=-60dB:d=1",
    "-an", "-sn", "-dn", "-f", "null", "-",
  ];
}

export interface StillCheck {
  /** Seconds of the spot that are black. */
  blackSec: number;
  /** Seconds that are frozen (no change). */
  frozenSec: number;
  /** Seconds that are black or frozen (counted once). */
  stillSec: number;
  /** More than half of the spot is black or frozen: which word to use, else null (the spot is fine). */
  mostly: "black" | "still" | null;
}

type Span = [number, number];

function unionLength(spans: Span[]): number {
  const s = spans.filter(([a, b]) => b > a).sort((x, y) => x[0] - y[0]);
  let total = 0;
  let cur: Span | null = null;
  for (const sp of s) {
    if (!cur || sp[0] > cur[1]) {
      if (cur) total += cur[1] - cur[0];
      cur = [sp[0], sp[1]];
    } else cur[1] = Math.max(cur[1], sp[1]);
  }
  if (cur) total += cur[1] - cur[0];
  return total;
}

/**
 * Reads blackdetect and freezedetect lines from the check's log. Times are relative to the spot;
 * if FFmpeg printed times in your file's timeline instead, they are moved back by the spot's start.
 * A freeze still going at the end of the spot counts to its end.
 */
export function readStillLog(log: string, spot: Spot): StillCheck {
  const len = spot.len;
  const black: Span[] = [];
  for (const m of log.matchAll(/black_start:\s*(-?[\d.]+)\s+black_end:\s*(-?[\d.]+)/g)) black.push([Number(m[1]), Number(m[2])]);
  const frozen: Span[] = [];
  let open: number | null = null;
  for (const m of log.matchAll(/freezedetect\.freeze_(start|end):\s*(-?[\d.]+)/g)) {
    const t = Number(m[2]);
    if (m[1] === "start") open = t;
    else if (open !== null) {
      frozen.push([open, t]);
      open = null;
    }
  }
  const all = [...black, ...frozen].flat();
  const shift = all.length && Math.max(...all) > len + 1 && spot.start > 0 ? spot.start : 0;
  if (open !== null) frozen.push([open, len + shift]);
  const clamp = (sp: Span[]): Span[] => sp.map(([a, b]) => [Math.max(0, a - shift), Math.min(len, b - shift)] as Span);
  const blackSec = unionLength(clamp(black));
  const frozenSec = unionLength(clamp(frozen));
  const stillSec = unionLength([...clamp(black), ...clamp(frozen)]);
  const mostly = stillSec > len / 2 ? (blackSec >= frozenSec ? "black" : "still") : null;
  return { blackSec, frozenSec, stillSec, mostly };
}

/** "0:07", "8:39", "1:02:05" (whole seconds). */
export function clock(sec: number): string {
  const t = Math.max(0, Math.floor(sec));
  const h = Math.floor(t / 3600);
  const m = Math.floor((t % 3600) / 60);
  const s = String(t % 60).padStart(2, "0");
  return h ? `${h}:${String(m).padStart(2, "0")}:${s}` : `${m}:${s}`;
}

export const ALL_STILL_MESSAGE = "Most of this file is still or black: the estimate may be too small.";

export function movedMessage(from: Spot, to: Spot, word: "black" | "still"): string {
  return `Moved to ${clock(to.start)}: the spot at ${clock(from.start)} was mostly ${word}.`;
}

export type SpotPick = { done: false; next: Spot } | { done: true; spot: Spot; message: string | null };

/**
 * Given the candidates and the checks done so far (in order), either the next spot to check or the
 * spot to use, with the message to show. The first spot that is not mostly black/still wins; when
 * every candidate fails, the first one is used with ALL_STILL_MESSAGE.
 */
export function pickSpot(candidates: Spot[], checks: StillCheck[]): SpotPick {
  if (!candidates.length) throw new Error("no spot to check");
  const ok = checks.findIndex((c) => c.mostly === null);
  if (ok >= 0) return { done: true, spot: candidates[ok], message: ok === 0 ? null : movedMessage(candidates[0], candidates[ok], checks[0].mostly!) };
  if (checks.length < candidates.length) return { done: false, next: candidates[checks.length] };
  return { done: true, spot: candidates[0], message: ALL_STILL_MESSAGE };
}

// ---------------- packets ----------------

export interface Packet {
  /** Seconds (presentation time, else decode time). */
  t: number;
  size: number;
}

/** ffprobe arguments for one stream's packet list (e.g. "v:0", "a:1"). */
export function packetScanArgs(inputPath: string, stream: string): string[] {
  return ["-v", "error", "-select_streams", stream, "-show_entries", "packet=pts_time,dts_time,size", "-of", "csv=p=0", inputPath];
}

/** Reads `pts_time,dts_time,size` lines; packets with no usable time count toward totals only. */
export function parsePackets(csv: string): Packet[] {
  const out: Packet[] = [];
  for (const line of csv.split(/\r?\n/)) {
    const f = line.trim().split(",");
    if (f.length < 2) continue;
    const size = Number(f[f.length - 1]);
    if (!Number.isFinite(size)) continue;
    const t = f.slice(0, -1).map(Number).find((n) => Number.isFinite(n));
    out.push({ t: t ?? Number.NaN, size });
  }
  return out;
}

/** ffprobe arguments for every stream's packets at once (one read of the file). */
export function allPacketsArgs(inputPath: string): string[] {
  return ["-v", "error", "-show_entries", "packet=stream_index,pts_time,dts_time,size", "-of", "csv=p=0", inputPath];
}

/** Reads `stream_index,pts_time,dts_time,size` lines into packets per stream index. */
export function parseStreamPackets(csv: string): Map<number, Packet[]> {
  const out = new Map<number, Packet[]>();
  for (const line of csv.split(/\r?\n/)) {
    const f = line.trim().split(",");
    if (f.length < 3) continue;
    const stream = Number(f[0]);
    const size = Number(f[f.length - 1]);
    if (!Number.isInteger(stream) || !Number.isFinite(size)) continue;
    const t = f.slice(1, -1).map(Number).find((n) => Number.isFinite(n));
    const list = out.get(stream) ?? [];
    list.push({ t: t ?? Number.NaN, size });
    out.set(stream, list);
  }
  return out;
}

export function totalBytes(packets: Packet[]): number {
  return packets.reduce((s, p) => s + p.size, 0);
}

/** Bytes of the packets whose time falls in [from, to). */
/** ffprobe arguments for the file's start time (seconds into its own clock; not zero for .ts, .m2ts, .mts). */
export function startTimeArgs(inputPath: string): string[] {
  return ["-v", "error", "-show_entries", "format=start_time", "-of", "csv=p=0", inputPath];
}

/** Reads that start time; 0 when there is none ("N/A") or it is a hair below zero. */
export function parseStartTime(text: string): number {
  const n = Number(text.trim().split(/\r?\n/)[0]);
  return Number.isFinite(n) && n > 0 ? n : 0;
}

/**
 * Packet times counted from the start of the file, as the sample's -ss is. (FFmpeg's -ss before
 * -i is relative to the file's own start, but ffprobe stamps packets on the file's own clock.)
 */
export function shiftPackets(packets: Packet[], startSec: number): Packet[] {
  return startSec === 0 ? packets : packets.map((p) => ({ t: p.t - startSec, size: p.size }));
}

export function bytesBetween(packets: Packet[], from: number, to: number): number {
  return packets.reduce((s, p) => (p.t >= from && p.t < to ? s + p.size : s), 0);
}

// ---------------- the estimate ----------------

/** "128k" → 128000, "1.5M" → 1500000, "96000" → 96000; null when it isn't a bitrate. */
export function parseBitrate(v: string | undefined): number | null {
  const k = kbps(v);
  if (k === null) return null;
  const n = Math.round(k * 1000);
  return Number.isFinite(n) && n > 0 ? n : null;
}

/**
 * Sound in the finished file, in bytes per second, read from the job's own arguments: each kept
 * track (-map 0:a:N? / 0:a?) at its -b:a:N or -b:a; a copied track (-c:a copy) at your file's own
 * size for that track (`copiedBytesPerSec`, from its packets). Null when a rate can't be read
 * (the caller then measures the sample's sound instead). 0 with -an or no audio kept.
 */
export function soundBytesPerSec(
  args: string[],
  sourceTracks: number,
  copiedBytesPerSec: (track: number) => number | null,
): number | null {
  if (args.includes("-an")) return 0;
  const after = (opt: string) => {
    const i = args.lastIndexOf(opt);
    return i >= 0 ? args[i + 1] : undefined;
  };
  const tracks: number[] = [];
  for (let i = 0; i < args.length - 1; i++) {
    if (args[i] !== "-map") continue;
    const m = /^0:a(?::(\d+))?(\?)?$/.exec(args[i + 1]);
    if (!m) continue;
    if (m[1] === undefined) for (let t = 0; t < sourceTracks; t++) tracks.push(t);
    else if (Number(m[1]) < sourceTracks) tracks.push(Number(m[1]));
    else if (!m[2]) return null; // a track the file doesn't have, without "?": FFmpeg would fail anyway
  }
  let bytes = 0;
  for (let j = 0; j < tracks.length; j++) {
    const codec = after(`-c:a:${j}`) ?? after("-c:a") ?? after("-acodec");
    if (codec === "copy") {
      const b = copiedBytesPerSec(tracks[j]);
      if (b === null) return null;
      bytes += b;
    } else {
      const rate = parseBitrate(after(`-b:a:${j}`) ?? after("-b:a"));
      if (rate === null) return null;
      bytes += rate / 8;
    }
  }
  return bytes;
}

/** One sampled spot: what the sample made, and the same stretch of your file. */
export interface SpotMeasure {
  spot: Spot;
  /** Your file's video bytes in this spot (packet list). */
  sourceVideoBytes: number;
  /** Your file's bytes in this spot, all streams (for "These 10 s: … → …"). */
  sourceBytes: number;
  /** The sample's video bytes. */
  sampleVideoBytes: number;
  /** The sample's sound bytes. */
  sampleAudioBytes: number;
  /** The whole sample file. */
  sampleBytes: number;
}

export interface EstimateInput {
  durationSec: number | null;
  /** Your file's size. */
  fileBytes: number;
  /** Your file's whole video (packet list). */
  sourceVideoBytes: number;
  /** Sound at the job's real bitrate (soundBytesPerSec); null = measure it from the samples. */
  soundBytesPerSec: number | null;
  spots: SpotMeasure[];
}

export interface Estimate {
  /** Estimated (or, for a whole-file sample, exact) size of the finished file. */
  bytes: number;
  /** Sample video ÷ your file's video in the same spots. */
  ratio: number;
  spots: number;
  /** The sample is the whole file: `bytes` is its real size. */
  exact: boolean;
}

/** 1% for the file's container (MP4/MKV headers and index). */
export const CONTAINER_OVERHEAD = 1.01;

export function estimate(i: EstimateInput): Estimate | null {
  if (!i.spots.length) return null;
  if (i.spots.some((s) => s.spot.whole)) {
    const s = i.spots.find((x) => x.spot.whole)!;
    return { bytes: s.sampleBytes, ratio: s.sourceVideoBytes > 0 ? s.sampleVideoBytes / s.sourceVideoBytes : 0, spots: 1, exact: true };
  }
  const src = i.spots.reduce((a, s) => a + s.sourceVideoBytes, 0);
  const out = i.spots.reduce((a, s) => a + s.sampleVideoBytes, 0);
  if (!i.durationSec || src <= 0 || i.sourceVideoBytes <= 0) return null;
  const ratio = out / src;
  const len = i.spots.reduce((a, s) => a + s.spot.len, 0);
  const sound = i.soundBytesPerSec ?? i.spots.reduce((a, s) => a + s.sampleAudioBytes, 0) / len;
  return { bytes: (i.sourceVideoBytes * ratio + sound * i.durationSec) * CONTAINER_OVERHEAD, ratio, spots: i.spots.length, exact: false };
}

/** "about 85% smaller", "about 12% bigger", "about the same size". */
export function changeText(bytes: number, fileBytes: number): string {
  if (!(fileBytes > 0)) return "";
  const pct = Math.round((1 - bytes / fileBytes) * 100);
  if (pct > 0) return `about ${pct}% smaller`;
  if (pct < 0) return `about ${-pct}% bigger`;
  return "about the same size";
}

/** The ⓘ next to the estimate (owner, decision 4; "your original" since the Compare polish, 2026-11-26). */
export const ESTIMATE_INFO =
  "Worked out from how much this 10-second part shrank compared with the same part of your original. Busy and calm scenes shrink differently, so the real size can differ.";

/** "81% smaller", "12% bigger", "about the same size" (the captions under the pictures). */
export function percentText(bytes: number, fileBytes: number): string {
  return changeText(bytes, fileBytes).replace(/^about (\d)/, "$1");
}

/**
 * Compare's captions under the pictures (owner's drawing, Compare polish 2026-11-26). The name is
 * "Original" (a deliberate exception to the wording rule: it contrasts with "Sample", docs/11) or
 * "Sample A · CPU Smaller". The numbers belong to what the picture shows: the original's size; a
 * sample's size at the spot on screen and its whole-file estimate (from all its spots).
 */
export function captionText(entry: SampleViewEntry | null, spotIndex: number, fileBytes: number): { name: string; numbers: string } {
  if (!entry) return { name: "Original", numbers: fileBytes > 0 ? formatBytes(fileBytes) : "" };
  const name = `Sample ${entry.letter}${entry.label ? ` · ${entry.label}` : ""}`;
  const e = entry.estimate;
  if (e?.exact) return { name, numbers: `This is the whole file: ${formatBytes(e.bytes)} (${percentText(e.bytes, fileBytes)})` };
  const part = entry.perSpot[spotIndex] ?? entry.perSpot[0];
  const these = part ? `This ${Math.round(part.len)} s: ${formatBytes(part.sampleBytes)}` : "";
  if (!e) return { name, numbers: these };
  const from = entry.spots.length > 1 ? `, from ${entry.spots.length} spots` : "";
  return { name, numbers: `${these} · estimated whole file ~${formatBytes(e.bytes)} (${percentText(e.bytes, fileBytes)}${from})` };
}

/** The bottom bar's one line, from the samples on screen (or null: nothing estimated). */
export function compareFootText(entries: SampleViewEntry[]): { text: string; caution: string; info: boolean } | null {
  const withEst = entries.filter((e) => e.estimate);
  if (!withEst.length) return null;
  if (withEst.every((e) => e.estimate!.exact)) return { text: "This sample is the whole file, so its size is exact.", caution: "", info: false };
  const counts = [...new Set(withEst.filter((e) => !e.estimate!.exact).map((e) => e.spots.length))];
  const based = counts.length > 1 ? "10-second parts of your original" : counts[0] === 1 ? "this 10-second part" : `${counts[0] === 2 ? "two" : counts[0]} 10-second parts`;
  return { text: `Just an estimate, based on ${based}.`, caution: "Rough guess: the real size can differ by a third or more.", info: true };
}

export interface EstimateText {
  /** "Estimated full size: ~6.2 MB, about 85% smaller" / "This is the whole file: 3.0 MB". */
  headline: string;
  /** The rough-guess line (empty for a whole-file sample). */
  rough: string;
}

/** The estimate's two lines (owner, decision 1). `canAddSpot`: "Sample another spot" is offered. */
export function estimateText(e: Estimate, fileBytes: number, canAddSpot: boolean): EstimateText {
  if (e.exact) return { headline: `This is the whole file: ${formatBytes(e.bytes)}`, rough: "" };
  const spots = e.spots === 1 ? "1 spot" : `${e.spots} spots`;
  const rough = `Rough guess from ${spots}: the real size can differ by a third or more.${canAddSpot ? " Sample another spot for a second opinion." : ""}`;
  return { headline: `Estimated full size: ~${formatBytes(e.bytes)}, ${changeText(e.bytes, fileBytes)}`, rough };
}

/** "These 10 s: 20.2 MB → 3.0 MB" (all spots together). */
export function spotsText(spots: SpotMeasure[]): string {
  const len = Math.round(spots.reduce((a, s) => a + s.spot.len, 0));
  const src = spots.reduce((a, s) => a + s.sourceBytes, 0);
  const out = spots.reduce((a, s) => a + s.sampleBytes, 0);
  return `${spots.length > 1 ? `These ${spots.length} spots (${len} s)` : `These ${len} s`}: ${formatBytes(src)} → ${formatBytes(out)}`;
}

// ---------------- samples A and B ----------------

export type Letter = "A" | "B";

export interface SampleEntry {
  letter: Letter;
  /** This sample's own run number (never reused while the app runs): its identity, unlike the letter. */
  run: number;
  /** The user's preset it was made from, unchanged (named in the caption), or none. */
  preset?: SamplePreset | null;
  /** The tool's resolved options this sample was made with. */
  options: OptionValues;
  /** Its spots, first one first ("Sample another spot" adds the second). */
  spots: SpotMeasure[];
  /** The sample files, in the same order (deleted when the sample goes). */
  files: string[];
  /** Worked out from all of its spots (set by the runner once measured). */
  estimate?: Estimate | null;
}

export interface SampleSet {
  /** The file all samples come from. */
  filePath: string;
  samples: SampleEntry[];
}


export interface NewSamplePlan {
  letter: Letter;
  /** Where to sample: the reference sample's first spot (so the pictures match), or null = pick one. */
  spot: Spot | null;
  /** Sample files to delete now (a different file starts over; a third sample replaces B). */
  discard: string[];
}

/**
 * Where a new sample goes (owner, decisions 3, 7, 9): a different file starts over with A; then A,
 * then B; with both there, the new one replaces B (A stays the reference). A letter freed by its
 * chip's × is filled first. A second sample is made at the other sample's first spot.
 */
export function planNewSample(set: SampleSet | null, filePath: string): NewSamplePlan {
  if (!set || !samePath(set.filePath, filePath) || set.samples.length === 0) {
    return { letter: "A", spot: null, discard: set ? set.samples.flatMap((s) => s.files) : [] };
  }
  const a = set.samples.find((s) => s.letter === "A");
  const b = set.samples.find((s) => s.letter === "B");
  if (!a) return { letter: "A", spot: b!.spots[0].spot, discard: [] };
  if (!b) return { letter: "B", spot: a.spots[0].spot, discard: [] };
  return { letter: "B", spot: a.spots[0].spot, discard: b.files };
}

/** Puts a finished sample in (after planNewSample: same letter, its discarded files already gone). */
export function addSample(set: SampleSet | null, filePath: string, entry: SampleEntry): SampleSet {
  const keep = set && samePath(set.filePath, filePath) ? set.samples.filter((s) => s.letter !== entry.letter) : [];
  return { filePath, samples: [...keep, entry].sort((x, y) => x.letter.localeCompare(y.letter)) };
}

/** A chip's ×: the sample goes (its files are returned for deleting); its letter is free again. */
export function removeSample(set: SampleSet, letter: Letter): { set: SampleSet | null; discard: string[] } {
  const gone = set.samples.find((s) => s.letter === letter);
  const samples = set.samples.filter((s) => s.letter !== letter);
  return { set: samples.length ? { ...set, samples } : null, discard: gone?.files ?? [] };
}

/**
 * "Sample another spot" refines the sample on screen (owner, decision 8): no new letter. Returns the
 * spot to try first (the black/still check may move it), or why it isn't offered.
 */
export function planAnotherSpot(set: SampleSet, letter: Letter, durationSec: number | null): { spot: Spot } | { reason: string } {
  const s = set.samples.find((x) => x.letter === letter);
  if (!s) return { reason: "That sample is gone." };
  if (s.spots.some((x) => x.spot.whole)) return { reason: "This sample is the whole file." };
  if (s.spots.length >= 2) return { reason: "Both spots are sampled." };
  const spot = secondSpot(durationSec, s.spots.map((x) => x.spot));
  return spot ? { spot } : { reason: TOO_SHORT_FOR_SECOND };
}

/** Adds a spot to a sample ("Sample another spot"). */
export function addSpot(set: SampleSet, letter: Letter, measure: SpotMeasure, file: string): SampleSet {
  return {
    ...set,
    samples: set.samples.map((s) => (s.letter === letter ? { ...s, spots: [...s.spots, measure], files: [...s.files, file] } : s)),
  };
}

// ---------------- chip labels ----------------

/** "Smaller", "Balanced"... or, for Custom, the number: "Custom 30". */
function qualityText(recipe: Recipe, o: OptionValues): string | null {
  const q = recipe.options.find((x) => x.id === "quality");
  if (!q || q.type !== "choice") return null;
  if (o.quality === "custom") return `Custom ${String(o.quality_number)}`;
  return q.choices.find(([v]) => v === o.quality)?.[1] ?? String(o.quality);
}

/** A setting's value in words, for the chips ("Live action", "Keep chapters off"). */
function describe(opt: RecipeOption, v: OptionValue | undefined, o: OptionValues): string {
  switch (opt.type) {
    case "choice": {
      const list = opt.choicesFrom?.(o) ?? opt.choices;
      // A chip is short: "MP4 (plays on more devices)" → "MP4".
      return (list.find(([c]) => c === v)?.[1] ?? String(v)).replace(/\s*\([^)]*\)$/, "");
    }
    case "multi":
      return opt.choices.filter(([c]) => ticked(v).includes(c)).map(([, label]) => label).join(", ") || `${opt.label} none`;
    case "toggle":
      return `${opt.label} ${v ? "on" : "off"}`;
    case "number":
      return `${opt.labelFrom?.(o) ?? opt.label} ${String(v)}`;
    case "encoder":
      return ENCODER_LABEL[v as keyof typeof ENCODER_LABEL] ?? String(v);
    case "trackList":
      return `${opt.label} ${Array.isArray(v) && v.length ? v.map((n) => n + 1).join(", ") : "none"}`;
  }
}

/** True when an option means something with these settings (shown, and not a number standing in for a preset). */
function counts(opt: RecipeOption, o: OptionValues): boolean {
  if (opt.showIf && !opt.showIf(o)) return false;
  if (opt.type === "number" && opt.overrides) return o[opt.overrides.option] === opt.overrides.value;
  return true;
}

const same = (a: OptionValue | undefined, b: OptionValue | undefined) => JSON.stringify(a) === JSON.stringify(b);

/** "CPU · Smaller": the sample bar's settings line (and the chips' base, without the dot). */
export function settingsParts(recipe: Recipe, o: OptionValues): string[] {
  return [o.encoder ? ENCODER_LABEL[o.encoder as keyof typeof ENCODER_LABEL] : null, qualityText(recipe, o)].filter((x): x is string => !!x);
}

// ---------------- what the window shows ----------------

/** One sample as the window shows it. */
export interface SampleViewEntry {
  letter: Letter;
  /** The label without the letter: the preset's name, or the settings ("CPU Smaller", "CPU Balanced · Live action"). */
  label: string;
  /** The user's preset it was made from (its name is the label; its colour shows as a dot), or null. */
  preset: SamplePreset | null;
  /** All of this sample's files together. */
  bytes: number;
  spots: Spot[];
  estimate: (EstimateText & { bytes: number; exact: boolean }) | null;
  /** "These 10 s: 20.2 MB → 3.0 MB". */
  spotsText: string;
  /** Each spot: its length, your file's bytes there and this sample's (the caption's "This 10 s: …"). */
  perSpot: { len: number; sourceBytes: number; sampleBytes: number }[];
  /** "Sample another spot": offered, or why not. */
  another: { ok: true } | { ok: false; reason: string };
}

export interface SampleView {
  /** A sample being made right now. */
  running: {
    fileId: string;
    fileName: string;
    letter: Letter;
    /** "Sample another spot" for this letter (no new letter). */
    another: boolean;
    /** check = black/still check, encode = the sample itself, measure = reading the result. */
    phase: "check" | "encode" | "measure";
    spot: Spot | null;
    /** "CPU · Smaller". */
    settings: string;
    percent: number | null;
    remainingSec: number | null;
  } | null;
  /** The file the samples come from (its row), or null when there are none. */
  fileId: string | null;
  fileName: string | null;
  samples: SampleViewEntry[];
  /**
   * What Compare shows: the first spot (the one the samples share; decision 13), whether a side is
   * HDR (then HDR_LABEL), and whether your file's frame rate varies (then VFR_NOTE).
   */
  compare: { spot: Spot; hdr: boolean; vfr: boolean; fileBytes: number; width: number | null; height: number | null } | null;
  /** "Moved to 9:12: …" or the all-still warning, for the latest sample. */
  message: string | null;
  /** Why the last sample failed (plain words), and FFmpeg's last lines. */
  error: string | null;
  errorTail: string | null;
}

/** What the window sends to make a sample. */
/** One of the user's own presets (or My Tools cards), by name and card colour. */
export interface SamplePreset {
  name: string;
  /** A colour id from TOOL_COLORS, or null. */
  color: string | null;
}

/**
 * The preset a sample is named after: given only when one of the user's own presets matches the
 * settings AND advanced changes exactly as they are sent (a GPU swapped for CPU, or anything edited
 * after loading it, no longer matches, so the caption describes the real settings). Checked again
 * in the main process; a bad value is dropped.
 */
export function cleanPreset(p: unknown, colors: readonly string[]): SamplePreset | null {
  if (!p || typeof p !== "object") return null;
  const { name, color } = p as { name?: unknown; color?: unknown };
  if (typeof name !== "string" || !name.trim()) return null;
  return { name: name.trim().slice(0, 60), color: typeof color === "string" && colors.includes(color) ? color : null };
}

/** The same advanced changes (a preset's saved ones and the ones in use now), in the same order. */
export function sameChanges(a: readonly unknown[], b: readonly unknown[]): boolean {
  return a.length === b.length && JSON.stringify(a) === JSON.stringify(b);
}

/** The caption and label text for a sample: its preset's name, or what its settings are. */
export function sampleLabel(described: string, preset: SamplePreset | null | undefined): string {
  return preset ? preset.name : described;
}

export interface SampleRequest {
  recipeId: string;
  /** The user's own preset these exact settings come from (see cleanPreset), if any. */
  preset?: SamplePreset | null;
  /** The tool's options as Start would use them (an unavailable GPU already swapped for CPU). */
  options: OptionValues;
  changes?: RowChange[];
  file: { fileId: string; path: string; probe: ProbeInfo | null; fileOptions?: FileOptions };
  /** "Sample another spot" for these samples (no new letter): the ones on screen (decision 12). */
  another?: Letter | Letter[];
}

export type SampleStartResult = { ok: true } | { ok: false; message: string; fix?: { label: string; set: Record<string, string> } };

export const EMPTY_SAMPLE_VIEW: SampleView = { running: null, fileId: null, fileName: null, samples: [], compare: null, message: null, error: null, errorTail: null };

/** Which picture: your file, or a sample by its letter. */
export type FrameSide = "file" | Letter;
/**
 * What the two pictures show after a sample was removed (Compare polish, 2026-11-26): the removed
 * sample's side shows the original, or the other remaining sample when the original is already on
 * the other side. The other side stays. (No samples left: Compare closes; not handled here.)
 */
export function picksAfterRemove(picks: [FrameSide, FrameSide], left: Letter[]): [FrameSide, FrameSide] {
  const gone = (p: FrameSide) => p !== "file" && !left.includes(p);
  const out: [FrameSide, FrameSide] = [...picks];
  for (const i of [0, 1] as const) {
    if (!gone(out[i])) continue;
    const other = out[1 - i];
    out[i] = other !== "file" ? "file" : (left[0] ?? "file");
  }
  return out;
}

export type SampleFrameResult = { ok: true; dataUrl: string; atSec: number; tonemapped: boolean } | { ok: false; message: string };

/**
 * The chips' labels (owner, decision 3): processing and quality ("CPU Smaller"), plus every other
 * setting that differs between the samples ("CPU Smaller · Live action"). When B's settings are
 * the same as A's, B says "same settings".
 */
export function chipLabels(recipe: Recipe, samples: SampleEntry[]): Record<Letter, string> {
  const base = (o: OptionValues) => settingsParts(recipe, o).join(" ");
  const out = {} as Record<Letter, string>;
  const [a, b] = [samples.find((s) => s.letter === "A"), samples.find((s) => s.letter === "B")];
  for (const s of samples) out[s.letter] = base(s.options);
  if (!a || !b) return out;
  const diff = recipe.options.filter(
    (opt) => !["encoder", "quality"].includes(opt.id) && !(opt.type === "number" && opt.overrides?.option === "quality") && (counts(opt, a.options) || counts(opt, b.options)) && !same(a.options[opt.id], b.options[opt.id]),
  );
  const baseSame = base(a.options) === base(b.options);
  if (baseSame && diff.length === 0) {
    out.B = "same settings";
    return out;
  }
  for (const s of [a, b]) {
    const extra = diff.filter((opt) => counts(opt, s.options)).map((opt) => describe(opt, s.options[opt.id], s.options));
    out[s.letter] = [base(s.options), ...extra].filter(Boolean).join(" · ");
  }
  return out;
}
