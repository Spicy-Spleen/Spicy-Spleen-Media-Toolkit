// Clip Cutter: every FFmpeg / ffprobe argument list the tool uses. Pure; tested in args.test.ts.
// There is no BAT for this tool (it is new), so the tests pin the arguments checked on real Xbox
// clips on 2026-12-03 (docs/18).

import { hvc1Copied } from "../hevcTag";
import type { Marks } from "./marks";
import { WAVE_RATE } from "./marks";

/** Seconds as FFmpeg reads them: up to 3 decimals, no exponent. */
export function sec(t: number): string {
  return (Math.round(Math.max(0, t) * 1000) / 1000).toFixed(3).replace(/\.?0+$/, "") || "0";
}

export interface ClipMeta {
  /** The final name (MP4 title). */
  title: string;
  /** Label + tags (MP4 comment). */
  comment: string;
  /** The original file name, kept in the description. */
  original: string;
}

function metaArgs(m: ClipMeta): string[] {
  return ["-map_metadata", "0", "-metadata", `title=${m.title}`, "-metadata", `comment=${m.comment}`, "-metadata", `description=Cut from ${m.original}`];
}

/** MP4/MOV get the index at the front so editors and browsers open them quickly. */
function containerArgs(ext: string): string[] {
  return ["mp4", "mov", "m4v"].includes(ext.toLowerCase()) ? ["-movflags", "+faststart"] : [];
}

/**
 * Instant: no re-encode. -ss before -i starts at the keyframe at or before IN (FFmpeg does the
 * snapping, the UI shows where); -t ends exactly at OUT. make_zero shifts all streams together,
 * so the sound stays in sync. The first video stream and all sound streams are kept.
 */
export function instantArgs(input: string, m: Marks, meta: ClipMeta, ext: string, video: Parameters<typeof hvc1Copied>[0] = null): string[] {
  return [
    "-ss", sec(m.in),
    "-i", input,
    "-t", sec(m.out - m.in),
    "-map", "0:V:0", "-map", "0:a?",
    "-c", "copy",
    ...hvc1Copied(video, ext),
    "-avoid_negative_ts", "make_zero",
    ...metaArgs(meta),
    ...containerArgs(ext),
  ];
}

/** Exact mode's picture quality: x264 CRF 18 (visually lossless for editing), medium preset. */
export const EXACT_CRF = 18;

/**
 * Sound that is safe to copy into an MP4 as it is. Anything else (PCM from capture cards and OBS, FLAC, Opus,
 * Vorbis, DTS, …) is refused by older FFmpeg builds, and new ones write it but many players and editors can't
 * play it from an MP4 (review #6). Precise converts that sound to AAC.
 */
export const MP4_AUDIO = ["aac", "mp3", "ac3", "eac3", "alac"];

/** A sound track to convert to AAC in Precise's output: its index among the sound tracks, codec and channels. */
export interface AudioConvert {
  index: number;
  codec: string;
  channels: number | null;
}

/** The sound tracks of a clip that must be converted for this container (.mp4 / .m4v; Precise always writes .mp4). */
export function audioToConvert(tracks: { codec: string; channels: number | null }[], ext: string): AudioConvert[] {
  if (!["mp4", "m4v"].includes(ext.toLowerCase())) return [];
  return tracks.flatMap((t, index) => (MP4_AUDIO.includes(t.codec.toLowerCase()) ? [] : [{ index, codec: t.codec, channels: t.channels }]));
}

/**
 * Exact: frame-accurate, the picture is re-encoded (H.264, which every editor opens). Each clip
 * keeps its own resolution and frame timing (passthrough: no frames added or dropped) and its
 * sound as it is (copied). Sound MP4 can't hold (`convert`) becomes AAC, only that track: 192k up to
 * stereo, 384k for surround (review #6). HDR clips are refused by the caller (no tone handling yet).
 */
export function exactArgs(input: string, m: Marks, meta: ClipMeta, ext: string, convert: AudioConvert[] = []): string[] {
  return [
    "-ss", sec(m.in),
    "-i", input,
    "-t", sec(m.out - m.in),
    "-map", "0:V:0", "-map", "0:a?",
    "-c:v", "libx264", "-preset", "medium", "-crf", String(EXACT_CRF), "-pix_fmt", "yuv420p",
    "-fps_mode", "passthrough",
    "-c:a", "copy",
    ...convert.flatMap((c) => [`-c:a:${c.index}`, "aac", `-b:a:${c.index}`, (c.channels ?? 2) > 2 ? "384k" : "192k"]),
    ...metaArgs(meta),
    ...containerArgs(ext),
  ];
}

/** ffprobe: every video packet's time and flags (K = keyframe). Reads the index only, no decoding. */
export function keyframeProbeArgs(input: string): string[] {
  return ["-v", "error", "-select_streams", "V:0", "-show_entries", "packet=pts_time,flags", "-of", "csv=p=0", input];
}

/** The first sound track as raw mono 16-bit at WAVE_RATE on stdout, for the sound wave and loudness. */
export function waveformArgs(input: string): string[] {
  return ["-hide_banner", "-v", "error", "-nostdin", "-i", input, "-map", "0:a:0", "-vn", "-ac", "1", "-ar", String(WAVE_RATE), "-f", "s16le", "pipe:1"];
}

/**
 * The thumbnail strip: `count` pictures side by side in one JPEG on stdout. Only keyframes are
 * decoded (-skip_frame nokey), so a 1-minute 1080p clip takes about a second. A clip with a single
 * keyframe gives nothing that way: the second try decodes every frame (`keyframesOnly` false).
 */
export function filmstripArgs(input: string, durationSec: number, count = 12, width = 192, keyframesOnly = true): string[] {
  const rate = `${count}/${sec(Math.max(1, durationSec))}`;
  return [
    "-hide_banner", "-v", "error", "-nostdin",
    ...(keyframesOnly ? ["-skip_frame", "nokey"] : []),
    "-i", input,
    "-map", "0:V:0",
    "-vf", `fps=${rate},scale=${width}:-2,tile=${count}x1`,
    "-frames:v", "1",
    "-f", "image2pipe", "-c:v", "mjpeg", "-q:v", "5", "pipe:1",
  ];
}

/**
 * A small preview copy for clips the window's player can't play (e.g. HEVC without the Windows
 * extension). Used only for watching; cuts always use the original.
 */
export function previewCopyArgs(input: string): string[] {
  return [
    "-hide_banner", "-v", "error", "-nostdin",
    "-i", input,
    "-map", "0:V:0", "-map", "0:a:0?",
    "-vf", "scale=-2:540",
    "-c:v", "libx264", "-preset", "veryfast", "-crf", "26", "-pix_fmt", "yuv420p",
    "-c:a", "aac", "-b:a", "128k",
    "-movflags", "+faststart",
  ];
}

/**
 * Save frame (docs/25 step 3): the picture the player shows, full size, from the original clip. `mediaTime` is that
 * frame's own time as the player gives it (requestVideoFrameCallback), counted from the file's start like FFmpeg's
 * -ss; `startTime` is the file's start_time. With -copyts the frames keep their own times, trim keeps every frame up to
 * that one (1 ms more, far less than a frame even at 240 fps) and -update 1 leaves the last of them: the frame shown.
 * Decoding starts 2 s earlier, so a long clip isn't read from the start. Checked on a 60 fps clip, its first and last
 * frame, and a clip whose video starts 0.5 s after its sound.
 */
export function saveFrameArgs(input: string, startTime: number, mediaTime: number): string[] {
  const end = (Math.max(0, startTime) + Math.max(0, mediaTime) + 0.001).toFixed(6);
  return [
    "-hide_banner", "-v", "error", "-nostdin",
    "-ss", sec(mediaTime - 2), "-copyts", "-i", input,
    "-map", "0:V:0", "-vf", `trim=end=${end}`, "-update", "1", "-c:v", "png",
  ];
}

/** Save frame when no frame is at or before the time (a video that starts after its sound): its first frame. */
export function saveFirstFrameArgs(input: string): string[] {
  return ["-hide_banner", "-v", "error", "-nostdin", "-i", input, "-map", "0:V:0", "-frames:v", "1", "-c:v", "png"];
}

/** "Clip 0m12.350s.png": the clip's name and the time (Windows can't have ":" in a name). */
export function frameFileName(clipFile: string, t: number): string {
  const stem = clipFile.replace(/^.*[\\/]/, "").replace(/\.[^.]+$/, "");
  const ms = Math.round(Math.max(0, t) * 1000);
  const m = Math.floor(ms / 60000);
  const s = ((ms % 60000) / 1000).toFixed(3).padStart(6, "0");
  return `${stem} ${m}m${s}s.png`;
}
