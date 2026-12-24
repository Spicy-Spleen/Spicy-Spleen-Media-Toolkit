// Beat analysis prototype (docs/24 G) on a real song, with real FFmpeg.
// Environment: SPS_FFMPEG_BIN (folder holding ffmpeg.exe), SPS_SONG (a COPY of
// "NEFFEX - It's Only Worth It if You Work for It.mp3", the song of docs/21; it is only read).
// Checks the strong hits of the instrumental break against the times measured for the montage in docs/21
// ("every 2 beats, 1.41 s": 69.88 … 86.82), and the beats against docs/21's beat list.

import * as fs from "node:fs";
import * as path from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import { measureBeats, measureInWorker } from "../src/main/beats";
import type { BeatAnalysis } from "../src/shared/clipCutter/beats";

const BIN = process.env.SPS_FFMPEG_BIN ?? "";
const SONG = process.env.SPS_SONG ?? "";
const BREAK_HITS = [69.88, 71.29, 72.7, 74.12, 75.52, 76.94, 78.35, 79.76, 81.17, 82.59, 83.99, 85.41, 86.82];

// The worker is a built file (dist, after npm run build): beside the source there is only its .ts.
const inWorker = (buf: Buffer) => measureInWorker(buf, path.join(__dirname, "..", "dist", "electron", "main", "songWorker.js"));

let r: BeatAnalysis;
beforeAll(async () => {
  if (!BIN || !SONG) throw new Error("Set SPS_FFMPEG_BIN and SPS_SONG.");
  r = await measureBeats(path.join(BIN, "ffmpeg.exe"), SONG, undefined, inWorker);
});

const nearest = (list: number[], t: number) => list.reduce((a, b) => (Math.abs(b - t) < Math.abs(a - t) ? b : a), -1e9);

describe("NEFFEX: It's Only Worth It if You Work for It (docs/21)", () => {
  it("length 3:03.5, about 85 BPM (one beat ≈ 0.707 s; docs/21's beat list averages 84.8)", () => {
    expect(Math.abs(r.durationSec - 183.5)).toBeLessThan(0.2);
    expect(r.bpm).toBeGreaterThan(84);
    expect(r.bpm).toBeLessThan(86.5);
  });

  it("the break's strong hits come out at docs/21's times (within 0.06 s)", () => {
    const off = BREAK_HITS.map((t) => Math.round((nearest(r.hits.map((h) => h.t), t) - t) * 100) / 100);
    expect(off.every((d) => Math.abs(d) <= 0.06), `offsets ${off.join(" ")}`).toBe(true);
  });

  it("beats agree with docs/21's beat list: at least 85% within 0.1 s", () => {
    const doc = fs.readFileSync(path.join(__dirname, "fixtures", "song-beats.md"), "utf8").match(/Beat times \(s\): ([^\n]+)/)![1].split(", ").map(Number);
    const close = doc.filter((t) => Math.abs(nearest(r.beats, t) - t) <= 0.1).length;
    expect(close / doc.length).toBeGreaterThanOrEqual(0.85);
  });

  it("not every beat is a hit (hits stand out)", () => {
    expect(r.hits.length).toBeGreaterThan(13);
    expect(r.hits.length).toBeLessThan(r.beats.length / 2);
  });
});

describe("R4 A: the song as the app measures it (beats + loudness per bar)", () => {
  it("loudness: one value per 4 beats, 0-1, the loudest bar is 1, quiet intro lower than the drop after 0:22", async () => {
    const { measureSong } = await import("../src/main/beats");
    const m = await measureSong(path.join(BIN, "ffmpeg.exe"), SONG, undefined, inWorker);
    expect(m.beats.beats).toEqual(r.beats);
    const bars = m.loudness;
    expect(Math.abs(bars.length - Math.ceil(r.beats.length / 4))).toBeLessThanOrEqual(1);
    expect(Math.max(...bars.map((b) => b.v))).toBe(1);
    expect(bars.every((b) => b.v >= 0 && b.v <= 1)).toBe(true);
    const at = (t: number) => bars.filter((b) => b.t <= t).pop()!.v;
    console.log(`${bars.length} bars; 0:05 ${at(5)} · 0:30 ${at(30)} · 1:15 ${at(75)} · 2:30 ${at(150)}`);
    expect(at(5)).toBeLessThan(at(30));
  });
});
