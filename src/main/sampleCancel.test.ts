import { EventEmitter } from "node:events";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { parseProbe } from "../shared/probe";
import type { SampleSet } from "../shared/sample";

// C5: what a failed or cancelled new sample must leave alone, and Cancel while measuring.
const mocks = vi.hoisted(() => ({ ffmpeg: "fail" as "fail" | "ok", killed: 0 }));

vi.mock("./engine/runner", () => ({
  runFfmpeg: (_exe: string, args: string[]) => {
    if (mocks.ffmpeg === "ok") fs.writeFileSync(args[args.length - 1], "sample");
    return { cancel() {}, done: Promise.resolve({ code: mocks.ffmpeg === "ok" ? 0 : 1, cancelled: false, log: "boom" }) };
  },
}));

// ffprobe that never answers (until it is killed).
vi.mock("node:child_process", () => ({
  spawn: () => {
    const child = Object.assign(new EventEmitter(), {
      stdout: new EventEmitter(),
      stderr: new EventEmitter(),
      kill: () => {
        mocks.killed++;
        child.emit("close", 1);
      },
    });
    return child;
  },
}));

import { SampleRunner } from "./sample";

const ff = { ok: true as const, ffmpegPath: "ffmpeg.exe", ffprobePath: "ffprobe.exe", source: "path" as const, version: "x", ffprobeVersion: "x", gpl: true };
const spot = { start: 10, len: 10, whole: false } as never;
const measure = { spot, sourceVideoBytes: 1, sourceBytes: 1, sampleVideoBytes: 1, sampleAudioBytes: 0, sampleBytes: 6 };

function setup() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "spicy-c5-"));
  const probe = parseProbe({ format: { duration: "100", size: "1000" }, streams: [{ codec_type: "video", codec_name: "h264", width: 640, height: 360 }] });
  const input = path.join(dir, "movie.mkv");
  fs.writeFileSync(input, "x");
  const files = { A: path.join(dir, "A-old.mkv"), B: path.join(dir, "B-old.mkv") };
  Object.values(files).forEach((f) => fs.writeFileSync(f, "old"));
  const runner = new SampleRunner(() => path.join(dir, "samples"), () => ff, () => new Set(["cpu"] as never[]), () => false, () => true, () => {});
  const entry = (letter: "A" | "B", run: number) => ({ letter, run, options: {}, spots: [measure], files: [files[letter]] });
  (runner as unknown as { set: SampleSet }).set = { filePath: input, samples: [entry("A", 1), entry("B", 2)] };
  const req = { recipeId: "compress-hevc", options: {}, file: { fileId: "f1", path: input, probe } } as never;
  return { dir, runner, files, req };
}

describe("a new sample that does not finish", () => {
  it("fails: the samples it was to replace are still there", async () => {
    const { dir, runner, files, req } = setup();
    try {
      mocks.ffmpeg = "fail";
      expect((await runner.start(req)).ok).toBe(true);
      await vi.waitFor(() => expect(runner.isRunning()).toBe(false), { timeout: 3000 });
      expect(fs.existsSync(files.A)).toBe(true);
      expect(fs.existsSync(files.B)).toBe(true);
      expect(runner.view().samples.map((s) => s.letter)).toEqual(["A", "B"]);
      expect(runner.view().error).not.toBeNull();
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it("is cancelled while measuring: stops at once, and the old samples stay", async () => {
    const { dir, runner, files, req } = setup();
    try {
      mocks.ffmpeg = "ok";
      mocks.killed = 0;
      expect((await runner.start(req)).ok).toBe(true);
      await vi.waitFor(() => expect(runner.view().running?.phase).toBe("measure"), { timeout: 3000 });
      runner.cancel();
      await vi.waitFor(() => expect(runner.isRunning()).toBe(false), { timeout: 500 });
      expect(mocks.killed).toBeGreaterThan(0);
      expect(runner.view().error).toBeNull();
      expect(fs.existsSync(files.A)).toBe(true);
      expect(fs.existsSync(files.B)).toBe(true);
      expect(runner.view().samples.map((s) => s.letter)).toEqual(["A", "B"]);
      expect(fs.readdirSync(path.join(dir, "samples"))).toEqual([]); // the half-made one is gone
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
