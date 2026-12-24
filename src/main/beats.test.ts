import * as fs from "node:fs";
import * as path from "node:path";
import { describe, expect, it } from "vitest";
import { analyzeBeats, BEAT_RATE, barLoudness } from "../shared/clipCutter/beats";
import { measureBeats, measureInWorker, samplesOf, songWorkerPath } from "./beats";
import { measureSamples } from "./songMeasure";

/** Here, without the worker (the worker itself is tested below, from the built app). */
const here = async (b: Buffer) => measureSamples(b);

function clicks(sec: number, every: number): Buffer {
  const s = new Float32Array(Math.round(sec * BEAT_RATE));
  for (let t = 0.5; t < sec - 0.2; t += every) {
    const o = Math.round(t * BEAT_RATE);
    for (let i = 0; i < 2000; i++) s[o + i] = 0.8 * Math.exp(-i / 300) * Math.sin((2 * Math.PI * 60 * i) / BEAT_RATE);
  }
  return Buffer.from(s.buffer);
}

describe("measureBeats (FFmpeg run replaced by a stand-in)", () => {
  it("runs ffmpeg.exe with the argument array and analyses what it writes", async () => {
    const calls: [string, string[]][] = [];
    const r = await measureBeats("D:\\ff\\ffmpeg.exe", "E:\\song.mp3", async (exe, args) => {
      calls.push([exe, args]);
      return clicks(20, 0.5);
    }, here);
    expect(calls).toHaveLength(1);
    expect(calls[0][0]).toBe("D:\\ff\\ffmpeg.exe");
    expect(calls[0][1]).toContain("E:\\song.mp3");
    expect(Math.abs(r.bpm - 120)).toBeLessThan(1.5);
    expect(r.durationSec).toBe(20);
  });

  it("says so when FFmpeg gives no sound, and passes FFmpeg's error on", async () => {
    await expect(measureBeats("ffmpeg.exe", "x.mp4", async () => Buffer.alloc(0), here)).rejects.toThrow("No sound found");
    await expect(measureBeats("ffmpeg.exe", "x.mp4", async () => Promise.reject(new Error("x.mp4: No such file or directory")), here)).rejects.toThrow("No such file");
  });

  it("reads little-endian floats, dropping a trailing partial sample", () => {
    const b = Buffer.alloc(10);
    b.writeFloatLE(0.5, 0);
    b.writeFloatLE(-0.25, 4);
    expect([...samplesOf(b)]).toEqual([0.5, -0.25]);
  });
});

// Round 2 review #7: the song is measured in a worker thread. The worker runs the built JavaScript (as in the app),
// so this needs `npm run build` first; without a build it is skipped and says so.
const built = path.resolve("dist/electron/main/songWorker.js");
if (!fs.existsSync(built)) console.warn("beats.test: dist/electron/main/songWorker.js not built: the worker tests are skipped (run npm run build).");
describe.skipIf(!fs.existsSync(built))("the song worker (round 2 review #7)", () => {
  /** The measuring exactly as it was before the worker (Buffer.readFloatLE, then the same two analyses). */
  const before = (buf: Buffer) => {
    const n = Math.floor(buf.length / 4);
    const samples = new Float32Array(n);
    for (let i = 0; i < n; i++) samples[i] = buf.readFloatLE(i * 4);
    const beats = analyzeBeats(samples, BEAT_RATE);
    return { beats, loudness: barLoudness(samples, BEAT_RATE, beats.beats) };
  };
  it("gives exactly the same beats, strong hits and loudness as before", async () => {
    for (const song of [clicks(20, 0.5), clicks(45, 0.42), Buffer.concat([clicks(12, 0.6), Buffer.alloc(3)])]) {
      const want = before(song);
      expect(await measureInWorker(Buffer.from(song), built)).toEqual(want);
      expect(measureSamples(song)).toEqual(want);
    }
  });
  it("a worker that can't run gives a plain message", async () => {
    await expect(measureInWorker(clicks(5, 0.5), path.resolve("dist/electron/main/no-such-worker.js"))).rejects.toThrow(/song measuring (couldn't start|stopped unexpectedly)/);
  });
  it("in the packaged app the worker is loaded from app.asar.unpacked", () => {
    expect(songWorkerPath("C:\\App\\resources\\app.asar\\dist\\electron\\main")).toBe(path.join("C:\\App\\resources\\app.asar.unpacked\\dist\\electron\\main", "songWorker.js"));
    expect(songWorkerPath("C:\\dev\\dist\\electron\\main")).toBe(path.join("C:\\dev\\dist\\electron\\main", "songWorker.js"));
  });
});
