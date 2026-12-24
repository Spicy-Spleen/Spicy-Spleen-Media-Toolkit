import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { describe, expect, it } from "vitest";
import { DEFAULT_OUTPUT } from "../shared/output";
import { parseProbe } from "../shared/probe";
import type { QueueState } from "../shared/queue";
import { JobQueue } from "./queue";

const ff = { ok: true as const, ffmpegPath: "ffmpeg.exe", ffprobePath: "ffprobe.exe", source: "path" as const, version: "x", ffprobeVersion: "x", gpl: true };
const NOWHERE = "Z:\\does-not-exist\\spicy-test";

function queue(encoders: string[]) {
  let state: QueueState | null = null;
  const q = new JobQueue(() => ff, () => new Set(encoders as never[]), (s) => (state = s));
  return { q, state: () => state! };
}

describe("queue safety rules", () => {
  it("refuses a GPU encoder that did not pass the hardware test", () => {
    const { q } = queue(["cpu"]);
    const res = q.start({ recipeId: "compress-hevc", options: { encoder: "nvenc" }, output: DEFAULT_OUTPUT, files: [] });
    expect(res).toMatchObject({ ok: false });
    expect(!res.ok && res.message).toBe("GPU encoding isn't available on this PC. Use CPU instead, or test the GPU again in Settings.");
    expect(!res.ok && res.fix).toEqual({ label: "Use CPU", set: { encoder: "cpu" } });
  });

  it("never runs a file that still needs a track choice", () => {
    const { q, state } = queue(["cpu"]);
    // The only job is refused before it can start, so nothing is encoded here.
    const probe = parseProbe({ streams: [{ codec_type: "video", codec_name: "h264" }, { codec_type: "audio", codec_name: "aac", tags: { language: "jpn" } }] });
    q.start({
      recipeId: "compress-hevc",
      options: { audio: "english" },
      output: DEFAULT_OUTPUT,
      files: [{ fileId: "a", path: `${NOWHERE}\\ep.mkv`, probe }],
    });
    expect(state().jobs[0].status).toBe("failed");
    expect(state().jobs[0].message).toBe("Choose audio for this file first.");
  });

  it("docs/28 #5: ticking another effect makes only the new one; what this row already made is kept, never made twice", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "spicy-queue-"));
    try {
      fs.mkdirSync(path.join(dir, "Voice Effects"));
      fs.writeFileSync(path.join(dir, "Voice Effects", "line_Android.mp3"), "made before");
      const { q, state } = queue(["cpu"]);
      const probe = parseProbe({ format: { duration: "4" }, streams: [{ codec_type: "audio", codec_name: "mp3", channels: 1 }] });
      const start = (effect: string, collision: "skip" | "number") =>
        q.start({ recipeId: "audio-voice-effects", options: { effect }, output: { ...DEFAULT_OUTPUT, pattern: "{name}_{prefix}.{ext}", collision }, files: [{ fileId: "a", path: path.join(dir, "line.mp3"), probe }] });
      start("android", "skip");
      expect(state().jobs.map((j) => [j.label, j.status, j.alreadyDone])).toEqual([["Android", "skipped", true]]);
      // Also with "Add a number": Android is not made again as "line_Android (2).mp3".
      expect(start("android,radio", "number")).toMatchObject({ ok: true, added: 1, skipped: 0 });
      expect(state().jobs.map((j) => [j.label, path.basename(j.outputPath)])).toEqual([["Android", "line_Android.mp3"], ["Radio", "line_Radio.mp3"]]);
      expect(fs.readFileSync(path.join(dir, "Voice Effects", "line_Android.mp3"), "utf8")).toBe("made before");
      q.cancelAll();
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it("docs/29 #1: My own… without {prefix}: three effects get three names, and one ticked later is new, not already done", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "spicy-queue-"));
    try {
      const first = queue(["cpu"]);
      const probe = parseProbe({ format: { duration: "4" }, streams: [{ codec_type: "audio", codec_name: "mp3", channels: 1 }] });
      const start = (q: JobQueue, effect: string) =>
        q.start({ recipeId: "audio-voice-effects", options: { effect }, output: { ...DEFAULT_OUTPUT, pattern: "{name} new.{ext}" }, files: [{ fileId: "a", path: path.join(dir, "line.mp3"), probe }] });
      expect(start(first.q, "android,rogue,radio")).toMatchObject({ ok: true, added: 3, skipped: 0 });
      expect(first.state().jobs.map((j) => path.basename(j.outputPath))).toEqual(["line new_Android.mp3", "line new_Roguesignal.mp3", "line new_Radio.mp3"]);
      first.q.cancelAll();
      fs.mkdirSync(path.join(dir, "Voice Effects"), { recursive: true });
      fs.writeFileSync(path.join(dir, "Voice Effects", "line new_Android.mp3"), "made before");
      // Another day: Android is there already, Machine is new.
      const later = queue(["cpu"]).q;
      expect(start(later, "android,machine")).toMatchObject({ ok: true, added: 1, skipped: 1 });
      later.cancelAll();
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
