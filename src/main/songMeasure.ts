// Clip Cutter song measuring (R4 A): the pure part, from FFmpeg's raw samples to beats, strong hits and the
// loudness per bar. Used inside the song worker (songWorker.ts, so a long song never freezes the app: round 2
// review #7) and directly by the tests. No Electron here: the worker runs it as plain Node.

import { analyzeBeats, BEAT_RATE, barLoudness, type BarLoudness, type BeatAnalysis } from "../shared/clipCutter/beats";

export interface SongMeasure {
  beats: BeatAnalysis;
  loudness: BarLoudness[];
}

/** Raw little-endian 32-bit float bytes as samples (a trailing partial sample is dropped). */
export function samplesOf(buf: Uint8Array): Float32Array {
  const n = Math.floor(buf.length / 4);
  const view = new DataView(buf.buffer, buf.byteOffset, n * 4);
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) out[i] = view.getFloat32(i * 4, true);
  return out;
}

/** Beats, strong hits and loudness per bar of the decoded song. */
export function measureSamples(buf: Uint8Array): SongMeasure {
  const samples = samplesOf(buf);
  const beats = analyzeBeats(samples, BEAT_RATE);
  return { beats, loudness: barLoudness(samples, BEAT_RATE, beats.beats) };
}
