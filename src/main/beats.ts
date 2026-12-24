// Clip Cutter R4 prototype (docs/24 G): runs FFmpeg on a song and measures its beats and strong hits.
// FFmpeg decodes to raw samples on stdout (argument array, no shell); the math is in shared/clipCutter/beats.ts.
// Used by Clip Cutter AI Assist step 1 (R4 A): the song row.

import { spawn } from "node:child_process";
import * as path from "node:path";
import { Worker } from "node:worker_threads";
import { BEAT_RATE, beatAnalysisArgs, type BeatAnalysis } from "../shared/clipCutter/beats";
import { type SongMeasure } from "./songMeasure";

export { samplesOf } from "./songMeasure";

/** Runs a program and gives back everything it wrote to stdout. */
export type RunBuffer = (exe: string, args: string[]) => Promise<Buffer>;

/** 20 minutes of mono float samples at BEAT_RATE is ~106 MB; longer files are refused rather than filling memory. */
export const MAX_SONG_SEC = 20 * 60;

export function runBuffer(exe: string, args: string[], timeout = 120000): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const child = spawn(exe, args, { windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
    const chunks: Buffer[] = [];
    let size = 0;
    let err = "";
    const timer = setTimeout(() => child.kill(), timeout);
    child.stdout.on("data", (c: Buffer) => {
      size += c.length;
      if (size > MAX_SONG_SEC * BEAT_RATE * 4) child.kill();
      else chunks.push(c);
    });
    child.stderr.on("data", (c: Buffer) => (err += c.toString()).length > 8000 && (err = err.slice(-4000)));
    child.on("error", (e) => {
      clearTimeout(timer);
      reject(e);
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      if (size > MAX_SONG_SEC * BEAT_RATE * 4) reject(new Error(`The song is longer than ${MAX_SONG_SEC / 60} minutes.`));
      else if (code === 0) resolve(Buffer.concat(chunks));
      else reject(new Error(err.trim().split(/\r?\n/).pop() || `FFmpeg stopped (code ${code})`));
    });
  });
}

/** Measures decoded samples (the worker by default; tests may pass measureSamples to run it here). */
export type MeasureSamples = (buf: Buffer) => Promise<SongMeasure>;

/**
 * The song worker's file. In the packaged app it sits in app.asar.unpacked (build.asarUnpack), because a worker
 * thread loads its script as a plain file; in development it's beside this file in dist.
 */
export function songWorkerPath(dir: string = __dirname): string {
  const sep = path.sep;
  return path.join(dir, "songWorker.js").replace(`${sep}app.asar${sep}`, `${sep}app.asar.unpacked${sep}`);
}

/** Measures the samples in the song worker (round 2 review #7): the main process never blocks on a long song. */
export function measureInWorker(buf: Buffer, file: string = songWorkerPath()): Promise<SongMeasure> {
  return new Promise((resolve, reject) => {
    // The bytes are handed over, not copied (the buffer is ours alone: FFmpeg's output).
    const data = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.length);
    let worker: Worker;
    try {
      worker = new Worker(file, { workerData: data, transferList: [data as ArrayBuffer] });
    } catch (err) {
      reject(new Error(`the song measuring couldn't start (${(err as Error).message})`));
      return;
    }
    let settled = false;
    const done = (fn: () => void) => {
      if (settled) return;
      settled = true;
      fn();
      void worker.terminate();
    };
    worker.once("message", (m: { ok: true; value: SongMeasure } | { ok: false; message: string }) => done(() => (m.ok ? resolve(m.value) : reject(new Error(m.message)))));
    worker.once("error", (err: Error) => done(() => reject(new Error(`the song measuring stopped unexpectedly (${err.message})`))));
    worker.once("exit", (code) => done(() => reject(new Error(`the song measuring stopped unexpectedly (code ${code})`))));
  });
}

/** Beats and strong hits of the song at `songPath`, measured with the ffmpeg.exe at `ffmpeg`. */
export async function measureBeats(ffmpeg: string, songPath: string, run: RunBuffer = runBuffer, measure: MeasureSamples = measureInWorker): Promise<BeatAnalysis> {
  return (await measureSong(ffmpeg, songPath, run, measure)).beats;
}

/** Beats, strong hits and the loudness per bar (R4 A), from one decode of the song. */
export async function measureSong(ffmpeg: string, songPath: string, run: RunBuffer = runBuffer, measure: MeasureSamples = measureInWorker): Promise<SongMeasure> {
  const buf = await run(ffmpeg, beatAnalysisArgs(songPath));
  if (buf.length < BEAT_RATE * 4) throw new Error("No sound found in the song (or it is shorter than a second).");
  return measure(buf);
}
