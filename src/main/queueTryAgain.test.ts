// docs/36 #8: "Try again with Balanced" on a Shrink result that came out bigger than the original.
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { DEFAULT_OUTPUT } from "../shared/output";
import { parseProbe } from "../shared/probe";
import type { QueueState } from "../shared/queue";

// "FFmpeg" writes a file that is bigger than the original.
vi.mock("./engine/runner", () => ({
  runFfmpeg: (_exe: string, args: string[]) => {
    fs.writeFileSync(args[args.length - 1], "bigger than the original: " + args[args.indexOf("-crf") + 1]);
    return { cancel() {}, done: Promise.resolve({ code: 0, cancelled: false, log: "" }) };
  },
}));
import { JobQueue } from "./queue";

const ff = { ok: true as const, ffmpegPath: "ffmpeg.exe", ffprobePath: "ffprobe.exe", source: "path" as const, version: "x", ffprobeVersion: "x", gpl: true };
const probe = parseProbe({ format: { duration: "10" }, streams: [{ codec_type: "video", codec_name: "h264", width: 640, height: 360 }] });

describe("Try again with the next smaller step", () => {
  it("steps down to Smallest, keeps the other settings, touches neither the original nor the earlier results", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "spicy-36-"));
    try {
      const input = path.join(dir, "a.mp4");
      fs.writeFileSync(input, "small");
      let state!: QueueState;
      const q = new JobQueue(() => ff, () => new Set(["cpu" as const]), (s) => (state = s));
      const done = () => vi.waitFor(() => expect(state.jobs.map((j) => j.status)).toEqual(["done"]), { timeout: 3000 });
      const options = { quality: "custom", quality_number: 22, keepChapters: false };
      q.start({ recipeId: "compress-hevc", options, output: DEFAULT_OUTPUT, files: [{ fileId: "f", path: input, probe }] });
      await done();

      const made = [];
      for (const [label, crf] of [["Highest", "26"], ["Balanced", "30"], ["Smallest", "34"]]) {
        made.push([state.jobs[0].outputPath, fs.readFileSync(state.jobs[0].outputPath, "utf8")]);
        expect(state.jobs[0].tryAgain!.label).toBe(label);
        expect(q.tryAgain(state.jobs[0].id)).toMatchObject({ ok: true, added: 1, skipped: 0 });
        await done();
        expect(state.jobs[0].command).toContain(`-crf ${crf} `);
      }
      expect(state.jobs[0].tryAgain).toBeUndefined(); // Smallest is the last step
      expect(q.tryAgain(state.jobs[0].id).ok).toBe(false);
      expect(path.basename(state.jobs[0].outputPath)).toMatch(/ \(4\)\.mp4$/);
      for (const [file, text] of made) expect(fs.readFileSync(file, "utf8")).toBe(text);
      expect(fs.readFileSync(input, "utf8")).toBe("small");
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it("no button on a card that changes the command itself", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "spicy-36-"));
    try {
      fs.writeFileSync(path.join(dir, "a.mp4"), "small");
      let state!: QueueState;
      const q = new JobQueue(() => ff, () => new Set(["cpu" as const]), (s) => (state = s));
      q.start({ recipeId: "compress-hevc", options: { quality: "higher" }, output: DEFAULT_OUTPUT, changes: [{ op: "set", option: "-crf", value: "10" }], files: [{ fileId: "f", path: path.join(dir, "a.mp4"), probe }] });
      await vi.waitFor(() => expect(state.jobs[0].status).toBe("done"), { timeout: 3000 });
      expect(state.jobs[0].ifBigger).toBeTruthy();
      expect(state.jobs[0].tryAgain).toBeUndefined();
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
