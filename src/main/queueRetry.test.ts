import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { DEFAULT_OUTPUT } from "../shared/output";
import { parseProbe } from "../shared/probe";
import { summarize, type QueueState } from "../shared/queue";

// C6: FFmpeg always fails here, so jobs end up "failed" and can be retried.
vi.mock("./engine/runner", () => ({
  runFfmpeg: () => ({ cancel() {}, done: Promise.resolve({ code: 1, cancelled: false, log: "boom" }) }),
}));

import { JobQueue } from "./queue";

const ff = { ok: true as const, ffmpegPath: "ffmpeg.exe", ffprobePath: "ffprobe.exe", source: "path" as const, version: "x", ffprobeVersion: "x", gpl: true };

describe("Retry failed", () => {
  it("a retried job from an older batch joins the current batch (progress bar and File x of y)", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "spicy-c6-"));
    try {
      const probe = parseProbe({ format: { duration: "10" }, streams: [{ codec_type: "video", codec_name: "h264", width: 640, height: 360 }] });
      const file = (n: string, i: number) => {
        fs.writeFileSync(path.join(dir, n), "x");
        return { fileId: String(i), path: path.join(dir, n), probe };
      };
      let state: QueueState | null = null;
      const q = new JobQueue(() => ff, () => new Set(["cpu"] as never[]), (s) => (state = s));
      const req = (f: ReturnType<typeof file>) => ({ recipeId: "compress-hevc", options: {}, output: DEFAULT_OUTPUT, files: [f] });

      q.start(req(file("a.mkv", 0)));
      await vi.waitFor(() => expect(state!.jobs.every((j) => j.status === "failed")).toBe(true), { timeout: 3000 });
      q.start(req(file("b.mkv", 1))); // a second press of Start: a new batch
      await vi.waitFor(() => expect(state!.jobs.length === 2 && state!.jobs.every((j) => j.status === "failed")).toBe(true), { timeout: 3000 });
      expect(state!.jobs[0].batch).toBeLessThan(state!.jobs[1].batch);

      q.retryFailed();
      await vi.waitFor(() => expect(state!.jobs.every((j) => j.status === "failed")).toBe(true), { timeout: 3000 });
      expect(new Set(state!.jobs.map((j) => j.batch)).size).toBe(1);
      expect(summarize(state!).total).toBe(2);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it("Retry failed on one tool retries only that tool's files (docs/27 #1)", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "spicy-27-"));
    try {
      const probe = parseProbe({ format: { duration: "10" }, streams: [{ codec_type: "video", codec_name: "h264", width: 640, height: 360 }, { codec_type: "audio", codec_name: "aac", channels: 2 }] });
      const file = (n: string, i: number) => {
        fs.writeFileSync(path.join(dir, n), "x");
        return { fileId: String(i), path: path.join(dir, n), probe };
      };
      let state: QueueState | null = null;
      const q = new JobQueue(() => ff, () => new Set(["cpu"] as never[]), (s) => (state = s));
      q.start({ recipeId: "compress-hevc", options: {}, output: DEFAULT_OUTPUT, files: [file("a.mkv", 0)] });
      await vi.waitFor(() => expect(state!.jobs.every((j) => j.status === "failed")).toBe(true), { timeout: 3000 });
      q.start({ recipeId: "audio-remove", options: {}, output: DEFAULT_OUTPUT, files: [file("b.mkv", 1)] });
      await vi.waitFor(() => expect(state!.jobs.length === 2 && state!.jobs.every((j) => j.status === "failed")).toBe(true), { timeout: 3000 });
      const before = state!.jobs.find((j) => j.recipeId === "compress-hevc")!.batch;
      q.retryFailed(["audio-remove"]);
      await vi.waitFor(() => expect(state!.jobs.every((j) => j.status === "failed")).toBe(true), { timeout: 3000 });
      // Shrink's file was not retried: still in its own old batch.
      expect(state!.jobs.find((j) => j.recipeId === "compress-hevc")!.batch).toBe(before);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
