import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { DEFAULT_OUTPUT } from "../shared/output";
import { parseProbe } from "../shared/probe";
import type { QueueState } from "../shared/queue";

// C2: runFfmpeg throws on the spot (e.g. a command line over Windows' length limit).
vi.mock("./engine/runner", () => ({
  runFfmpeg: () => {
    throw new Error("spawn ENAMETOOLONG");
  },
}));

import { JobQueue } from "./queue";

const ff = { ok: true as const, ffmpegPath: "ffmpeg.exe", ffprobePath: "ffprobe.exe", source: "path" as const, version: "x", ffprobeVersion: "x", gpl: true };

describe("a job whose FFmpeg can't start", () => {
  it("is marked failed, the queue moves on to the next file, and nothing stays 'running'", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "spicy-c2-"));
    try {
      const probe = parseProbe({ format: { duration: "10" }, streams: [{ codec_type: "video", codec_name: "h264", width: 640, height: 360 }] });
      const files = ["a.mkv", "b.mkv"].map((n, i) => {
        fs.writeFileSync(path.join(dir, n), "x");
        return { fileId: String(i), path: path.join(dir, n), probe };
      });
      let state: QueueState | null = null;
      const q = new JobQueue(() => ff, () => new Set(["cpu"] as never[]), (s) => (state = s));
      q.start({ recipeId: "compress-hevc", options: {}, output: DEFAULT_OUTPUT, files });
      await vi.waitFor(() => expect(state!.jobs.every((j) => j.status === "failed")).toBe(true), { timeout: 3000 });
      expect(state!.jobs[0].message).toContain("could not be started");
      expect(q.isRunning()).toBe(false);
      expect(fs.readdirSync(dir).filter((n) => n.includes(".partial"))).toEqual([]);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
