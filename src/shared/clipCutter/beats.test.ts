import { describe, expect, it } from "vitest";
import { analyzeBeats, BEAT_RATE, beatAnalysisArgs } from "./beats";

// Made-up songs, so the right answer is known exactly. A "kick" is a low thump (60 Hz, ~0.1 s) with a short click
// at the start like a real kick drum's beater, a "clap" a burst
// of noise (most of it high), a "hat" a quiet short tick. Noise uses a fixed seed so every run is the same.
function rng(seed: number) {
  let s = seed >>> 0;
  return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32) * 2 - 1;
}
function song(sec: number, parts: { t: number; kind: "kick" | "clap" | "hat"; gain?: number }[], seed = 1): Float32Array {
  const out = new Float32Array(Math.round(sec * BEAT_RATE));
  const noise = rng(seed);
  for (const p of parts) {
    const start = Math.round(p.t * BEAT_RATE);
    const len = Math.round((p.kind === "kick" ? 0.12 : p.kind === "clap" ? 0.08 : 0.03) * BEAT_RATE);
    const g = p.gain ?? 1;
    let prev = 0;
    for (let i = 0; i < len && start + i < out.length; i++) {
      const env = Math.exp((-6 * i) / len);
      let v: number;
      if (p.kind === "kick") v = 0.8 * Math.sin((2 * Math.PI * 60 * i) / BEAT_RATE) + (i < 100 ? 0.3 * noise() : 0); // thump + beater click
      else {
        const n = noise();
        v = n - prev; // a simple high-pass: mostly treble, like a clap or hat
        prev = n;
        v *= p.kind === "clap" ? 0.5 : 0.08;
      }
      out[start + i] += g * env * v;
    }
  }
  return out;
}
const near = (list: number[], t: number, tol: number) => list.some((x) => Math.abs(x - t) <= tol);
const every = (from: number, step: number, to: number) => {
  const v: number[] = [];
  for (let t = from; t < to - 1e-9; t += step) v.push(Math.round(t * 1000) / 1000);
  return v;
};

describe("FFmpeg arguments", () => {
  it("first sound track, mono, 22,050 Hz raw floats on stdout; no shell, no output file", () => {
    expect(beatAnalysisArgs("C:\\Music\\a song.mp3")).toEqual(["-hide_banner", "-v", "error", "-nostdin", "-i", "C:\\Music\\a song.mp3", "-map", "0:a:0", "-vn", "-ac", "1", "-ar", "22050", "-f", "f32le", "pipe:1"]);
  });
});

describe("beats", () => {
  it("a steady 120 BPM kick + hat: 120 BPM, a beat on every kick", () => {
    const kicks = every(0.5, 0.5, 29.6);
    const s = song(30, [...kicks.map((t) => ({ t, kind: "kick" as const })), ...kicks.map((t) => ({ t: t + 0.25, kind: "hat" as const }))]);
    const r = analyzeBeats(s);
    expect(r.durationSec).toBe(30);
    expect(r.bpm).toBeGreaterThanOrEqual(119);
    expect(r.bpm).toBeLessThanOrEqual(121);
    const found = kicks.filter((k) => near(r.beats, k, 0.03));
    expect(found.length).toBeGreaterThanOrEqual(kicks.length - 2); // the very first / last may be dropped
    expect(r.beats.length).toBeLessThanOrEqual(kicks.length + 1); // not read at double speed
  });

  it("85 BPM (the NEFFEX tempo) is read as 85, not doubled to 170", () => {
    const step = 60 / 85;
    const kicks = every(0.4, step, 39);
    const r = analyzeBeats(song(40, kicks.map((t) => ({ t, kind: "kick" as const }))));
    expect(Math.abs(r.bpm - 85)).toBeLessThan(1);
    expect(kicks.filter((k) => near(r.beats, k, 0.03)).length).toBeGreaterThanOrEqual(kicks.length - 2);
  });

  it("silence: no beats, no hits; under a second of sound: empty, no error", () => {
    expect(analyzeBeats(new Float32Array(BEAT_RATE * 10))).toMatchObject({ durationSec: 10, beats: [], hits: [] });
    expect(analyzeBeats(new Float32Array(100))).toMatchObject({ bpm: 0, beats: [], hits: [] });
  });
});

describe("strong hits", () => {
  it("each hit has a strength 1-10: the bigger clap scores higher", () => {
    const beats = every(0.5, 60 / 85, 29.5);
    const claps = beats.filter((_, i) => i % 2 === 1);
    const big = claps[10];
    const r = analyzeBeats(song(30, [...beats.map((t) => ({ t, kind: "kick" as const, gain: 0.5 })), ...claps.map((t) => ({ t, kind: "clap" as const, gain: t === big ? 3 : 1 }))]));
    const atBig = r.hits.find((h) => Math.abs(h.t - big) < 0.03)!;
    expect(atBig.strength).toBe(10);
    const others = r.hits.filter((h) => h !== atBig).map((h) => h.strength).sort((a, b) => a - b);
    expect(others[Math.floor(others.length / 2)]).toBeLessThanOrEqual(7); // an ordinary clap: clearly lower
    expect(r.hits.every((h) => Number.isInteger(h.strength) && h.strength >= 1 && h.strength <= 10)).toBe(true);
  });

  it("a break with a clap on every other beat over soft kicks: the claps are the hits, at the claps' times", () => {
    const step = 60 / 85;
    const beats = every(0.5, step, 29.5);
    const claps = beats.filter((_, i) => i % 2 === 1);
    const s = song(30, [...beats.map((t) => ({ t, kind: "kick" as const, gain: 0.5 })), ...claps.map((t) => ({ t, kind: "clap" as const }))]);
    const r = analyzeBeats(s);
    const inner = claps.slice(1, -1);
    expect(inner.filter((c) => near(r.hits.map((h) => h.t), c, 0.03)).length).toBe(inner.length);
    // No hits on the beats without a clap.
    const plain = beats.filter((_, i) => i % 2 === 0).slice(1, -1);
    expect(plain.filter((b) => near(r.hits.map((h) => h.t), b, 0.05))).toEqual([]);
  });

  it("an even groove (every beat the same) has no hits, except one big clap that stands out", () => {
    const beats = every(0.5, 0.5, 29.6);
    const parts = [...beats.map((t) => ({ t, kind: "kick" as const })), ...beats.map((t) => ({ t, kind: "hat" as const }))];
    expect(analyzeBeats(song(30, parts)).hits).toEqual([]);
    const r = analyzeBeats(song(30, [...parts, { t: 15.25, kind: "clap", gain: 2 }]));
    expect(r.hits).toHaveLength(1);
    expect(Math.abs(r.hits[0].t - 15.25)).toBeLessThanOrEqual(0.03);
  });

  it("times have 2 decimals and come in order", () => {
    const beats = every(0.5, 60 / 85, 19);
    const r = analyzeBeats(song(20, [...beats.map((t) => ({ t, kind: "kick" as const })), ...beats.filter((_, i) => i % 2).map((t) => ({ t, kind: "clap" as const }))]));
    for (const list of [r.beats, r.hits.map((h) => h.t)]) {
      expect(list.every((t) => Math.round(t * 100) / 100 === t)).toBe(true);
      expect([...list].sort((a, b) => a - b)).toEqual(list);
    }
  });
});
