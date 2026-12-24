// The queue's size-limited job with the real FFmpeg (docs/25 step 3): a forced "over the limit" that retries, one that
// can't fit (no file kept), cancel in pass 1 and in pass 2, and the two-pass log folder removed every time.
// The 20 MB cases (short, long, vertical, noisy) take minutes: test/sizeLimit.slow.ts.
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { publishUpload } from "../recipes/publishUpload";
import type { Recipe } from "../recipes/types";
import { DEFAULT_OUTPUT } from "../shared/output";
import type { QueueState } from "../shared/queue";
import { FFMPEG, FFPROBE, ffmpeg, haveFfmpeg, probe } from "../test/realFfmpeg";
import { JobQueue } from "./queue";

let dir = "";
const p = (...n: string[]) => path.join(dir, ...n);
const passLogFolders = () => fs.readdirSync(os.tmpdir()).filter((n) => n.startsWith("SpicySpleen-2pass-"));
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Prepare for Upload, with the first try's bitrate multiplied (to force "over the limit") and the tries set. */
const forced = (times: number, tries?: number): Recipe => ({
  ...publishUpload,
  build: (input, o, pr) =>
    publishUpload.build(input, o, pr).map((j) => (j.fitSize ? { ...j, fitSize: { ...j.fitSize, videoKbps: j.fitSize.videoKbps * times, tries: tries ?? j.fitSize.tries } } : j)),
});

function run(recipe: Recipe, file: string, mb: number) {
  let state: QueueState | null = null;
  const q = new JobQueue(
    () => ({ ok: true, ffmpegPath: FFMPEG!, ffprobePath: FFPROBE!, source: "path", version: "x", ffprobeVersion: "x", gpl: true }) as never,
    () => new Set(["cpu"] as never[]),
    (s) => (state = s),
    () => recipe,
  );
  const res = q.start({
    recipeId: "publish-upload",
    options: { target: "size", sizeLimit: "custom", sizeMb: mb },
    output: DEFAULT_OUTPUT,
    files: [{ fileId: "f", path: file, probe: probe(file).info }],
  });
  expect(res.ok).toBe(true);
  const job = () => (state ?? q.snapshot()).jobs[0];
  const until = async (ok: () => boolean, ms = 120000) => {
    const end = Date.now() + ms;
    while (!ok()) {
      if (Date.now() > end) throw new Error(`timed out: ${JSON.stringify(job())}`);
      await sleep(40);
    }
  };
  return { q, job, until, finished: () => until(() => !["waiting", "running"].includes(job().status)) };
}

describe.skipIf(!haveFfmpeg)("size limit in the queue, real FFmpeg", { timeout: 180000 }, () => {
  let before: string[] = [];
  beforeAll(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "ss-sizefit-"));
    before = passLogFolders();
    // Noisy (hard to compress), with sound: 10 s at 320×240, and 20 s at 640×480 for cancelling.
    const noisy = (s: string, d: number, out: string) =>
      ffmpeg(["-f", "lavfi", "-i", `testsrc2=s=${s}:d=${d},noise=alls=40:allf=t`, "-f", "lavfi", "-i", `sine=d=${d}`, "-c:v", "libx264", "-crf", "16", "-preset", "ultrafast", "-c:a", "aac", "-ac", "2", out]);
    noisy("320x240", 10, p("small.mp4"));
    noisy("640x480", 20, p("cancel.mp4"));
  });
  afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));

  it("over the limit on the first try: made again lower, ends under the limit, says so", async () => {
    const r = run(forced(3), p("small.mp4"), 1);
    const seen: string[] = [];
    await r.until(() => {
      const m = r.job().message;
      if (m && !seen.includes(m)) seen.push(m);
      return !["waiting", "running"].includes(r.job().status);
    });
    expect(r.job()).toMatchObject({ status: "done" });
    expect(seen.some((m) => m.startsWith("It came out over 1 MB: making it a little smaller (try 2 of 3)"))).toBe(true);
    const out = r.job().outputPath;
    expect(out).toBe(p("Under_1MB", "small.mp4"));
    expect(fs.statSync(out).size).toBeLessThanOrEqual(1_000_000);
    expect(r.job().note).toMatch(/^Under 1 MB: 0\.\d\d MB, counting 1 MB as 1,000,000 bytes \(made [23] times to fit\)$/);
    expect(r.job().message).toBe(r.job().note);
    const s = probe(out).raw.streams;
    expect(s.map((x: any) => [x.codec_type, x.codec_name])).toEqual([["video", "h264"], ["audio", "aac"]]);
    expect(s[1].channels).toBe(2);
    expect(passLogFolders()).toEqual(before);
  });

  it("still over after the last try: failed with a plain message, no file kept", async () => {
    const r = run(forced(6, 1), p("small.mp4"), 2);
    await r.finished();
    expect(r.job().status).toBe("failed");
    expect(r.job().message).toMatch(/^It still came out at \d+\.\d MB, over the 2 MB limit, so no file was kept\. Cut the video shorter in Clip Cutter, or choose a bigger limit\.$/);
    expect(fs.readdirSync(p("Under_2MB"))).toEqual([]);
    expect(passLogFolders()).toEqual(before);
  });

  for (const pass of [1, 2]) {
    it(`Cancel in pass ${pass}: stops, no file kept, the log folder removed; progress ${pass === 1 ? "0–50" : "50–100"} %`, async () => {
      const r = run(publishUpload, p("cancel.mp4"), 1);
      await r.until(() => (r.job().message ?? "").startsWith(`Pass ${pass} of 2`) && (r.job().percent ?? 0) > (pass === 1 ? 2 : 52));
      const pct = r.job().percent ?? 0;
      expect(pct).toBeGreaterThan(pass === 1 ? 0 : 50);
      expect(pct).toBeLessThanOrEqual(pass === 1 ? 50 : 100);
      r.q.cancelJob(r.job().id);
      await r.finished();
      expect(r.job()).toMatchObject({ status: "cancelled", message: "Canceled. No partial file was kept." });
      expect(fs.readdirSync(p("Under_1MB")).filter((n) => n.includes("cancel"))).toEqual([]);
      for (let i = 0; i < 20 && passLogFolders().length !== before.length; i++) await sleep(100);
      expect(passLogFolders()).toEqual(before);
    });
  }
});
