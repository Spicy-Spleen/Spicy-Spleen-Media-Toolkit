// Slow tests with the real FFmpeg (docs/25 step 2). FFmpeg comes from SPICY_FFMPEG_DIR, or the developer's copy
// (C:\Tools\ffmpeg\bin, test code only: the app itself finds FFmpeg on its own); without it these tests are skipped.
import { spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";
import { parseProbe, type ProbeInfo } from "../shared/probe";

const dir = [process.env.SPICY_FFMPEG_DIR, "C:\\Tools\\ffmpeg\\bin"].find((d) => d && fs.existsSync(path.join(d, "ffmpeg.exe")));
export const FFMPEG = dir ? path.join(dir, "ffmpeg.exe") : null;
export const FFPROBE = dir ? path.join(dir, "ffprobe.exe") : null;
export const haveFfmpeg = FFMPEG !== null;

/** Runs FFmpeg with these arguments (no overwriting); throws with its error text when it fails. */
export function ffmpeg(args: string[]): void {
  const r = spawnSync(FFMPEG!, ["-hide_banner", "-loglevel", "error", "-n", ...args], { encoding: "utf8" });
  if (r.status !== 0) throw new Error(`ffmpeg failed: ${r.stderr}`);
}

/** ffprobe's JSON (streams, format, chapters) and the app's reading of it. */
export function probe(file: string): { raw: any; info: ProbeInfo } {
  const r = spawnSync(FFPROBE!, ["-v", "error", "-show_format", "-show_streams", "-show_chapters", "-of", "json", file], { encoding: "utf8" });
  if (r.status !== 0) throw new Error(`ffprobe failed: ${r.stderr}`);
  const raw = JSON.parse(r.stdout);
  return { raw, info: parseProbe(raw) };
}

/** A job's arguments run into `out` (what the queue does, without .partial and renaming). */
export function runJob(args: string[], out: string): void {
  ffmpeg([...args, out]);
}
