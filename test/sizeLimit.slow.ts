// Prepare for Upload → Discord (free) 20 MB, through the real queue (docs/25 step 3): a short, a long, a vertical and a
// very noisy (hard to compress) video. Each must end under 20,000,000 bytes, as H.264 + stereo AAC MP4, at the size the
// row promised, and leave no two-pass log behind.
// Run: npx vitest run --config vitest.slow.config.mts test/sizeLimit.slow.ts   (FFmpeg: SPICY_FFMPEG_DIR or the dev copy)
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { publishUpload } from "../src/recipes/publishUpload";
import { JobQueue } from "../src/main/queue";
import { resolveOptions } from "../src/recipes/options";
import { DEFAULT_OUTPUT } from "../src/shared/output";
import type { QueueState } from "../src/shared/queue";
import { FFMPEG, FFPROBE, ffmpeg, haveFfmpeg, probe } from "../src/test/realFfmpeg";

let dir = "";
const p = (n: string) => path.join(dir, n);
const passLogs = () => fs.readdirSync(os.tmpdir()).filter((n) => n.startsWith("SpicySpleen-2pass-"));
const report: string[] = [];

async function fit(file: string) {
  let state: QueueState | null = null;
  const q = new JobQueue(
    () => ({ ok: true, ffmpegPath: FFMPEG!, ffprobePath: FFPROBE!, source: "path", version: "x", ffprobeVersion: "x", gpl: true }) as never,
    () => new Set(["cpu"] as never[]),
    (s) => (state = s),
  );
  const info = probe(file).info;
  const options = { target: "size", sizeLimit: "discord" };
  const planned = publishUpload.build({ path: file }, resolveOptions(publishUpload, options as never), info)[0];
  const started = Date.now();
  q.start({ recipeId: "publish-upload", options, output: DEFAULT_OUTPUT, files: [{ fileId: "f", path: file, probe: info }] });
  const job = () => (state ?? q.snapshot()).jobs[0];
  while (["waiting", "running"].includes(job().status)) await new Promise((r) => setTimeout(r, 200));
  const size = job().outputSize ?? 0;
  report.push(`${path.basename(file)}: ${planned.notices?.map((n) => n.text).join(" | ")} → ${job().status}, ${size} bytes, ${job().note}, ${Math.round((Date.now() - started) / 1000)} s`);
  return { job: job(), planned };
}

describe.skipIf(!haveFfmpeg)("Discord 20 MB, real encodes", () => {
  const before = passLogs();
  beforeAll(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "ss-20mb-"));
    const make = (name: string, s: string, d: number, noise: number) =>
      ffmpeg(["-f", "lavfi", "-i", `testsrc2=s=${s}:r=30:d=${d},noise=alls=${noise}:allf=t`, "-f", "lavfi", "-i", `sine=d=${d}`, "-ac", "2", "-c:v", "libx264", "-preset", "ultrafast", "-crf", "14", "-c:a", "aac", "-b:a", "192k", p(name)]);
    make("short.mp4", "1920x1080", 20, 10);
    make("long.mp4", "1280x720", 150, 15);
    make("vertical.mp4", "1080x1920", 60, 10);
    make("noisy.mp4", "1280x720", 30, 60);
  });
  afterAll(() => {
    // The sizes, for the record (vitest hides console output of passing tests).
    fs.writeFileSync(path.join(os.tmpdir(), "SpicySpleen 20MB report.txt"), report.join("\n") + "\n");
    fs.rmSync(dir, { recursive: true, force: true });
  });

  const cases: [string, string, [number, number]][] = [
    ["short.mp4", "Stays 1080p to fit 20 MB", [1920, 1080]],
    ["long.mp4", "720p → 540p to fit 20 MB", [960, 540]],
    ["vertical.mp4", "1080p → 720p to fit 20 MB", [720, 1280]],
    ["noisy.mp4", "Stays 720p to fit 20 MB", [1280, 720]],
  ];
  for (const [name, promise, [w, h]] of cases) {
    it(`${name}: ${promise}, ends under 20,000,000 bytes`, async () => {
      expect(probe(p(name)).info.sizeBytes!).toBeGreaterThan(20_000_000);
      const { job, planned } = await fit(p(name));
      expect(planned.notices?.map((n) => n.text)).toContain(promise);
      expect(job.status).toBe("done");
      expect(fs.statSync(job.outputPath).size).toBeLessThanOrEqual(20_000_000);
      // ...and not far below it (a retry that overcorrects wastes the quality the limit allows).
      expect(fs.statSync(job.outputPath).size).toBeGreaterThan(12_000_000);
      const streams = probe(job.outputPath).raw.streams;
      expect(streams.map((s: any) => [s.codec_type, s.codec_name])).toEqual([["video", "h264"], ["audio", "aac"]]);
      expect([streams[0].width, streams[0].height, streams[1].channels]).toEqual([w, h, 2]);
      expect(passLogs()).toEqual(before);
    });
  }
});
