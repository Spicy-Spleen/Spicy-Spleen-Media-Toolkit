// docs/36: animated WebP with an FFmpeg that can't read it, and Change loop count without any FFmpeg.
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { DEFAULT_OUTPUT } from "../shared/output";
import type { JobState } from "../shared/queue";
import type { ProbeInfo } from "../shared/probe";
import { CANT_READ_WEBP } from "../shared/ffmpegVersions";
import { friendlyError } from "../shared/errors";
import { webpLoopCount } from "../recipes/webpTools";
import { webpAnimation, webpProbe } from "../shared/webpAnim";
import { webpLoopOffset } from "./native/webpLoop";
import { probeWebpItself } from "./engine/probe";
import { JobQueue } from "./queue";

const b = (...parts: (string | number[])[]) => Buffer.concat(parts.map((p) => Buffer.from(p as string)));
const anmf = [...Buffer.from("ANMF"), 2, 0, 0, 0, 7, 7];
const body = b("WEBP", "VP8X", [10, 0, 0, 0, 2, 0, 0, 0, 143, 0, 0, 143, 0, 0], "ANIM", [6, 0, 0, 0, 0, 0, 0, 0, 5, 0], anmf);
const animated = b("RIFF", [body.length, 0, 0, 0], body);

const dirs: string[] = [];
afterEach(() => dirs.splice(0).forEach((d) => fs.rmSync(d, { recursive: true, force: true })));
const file = (bytes: Buffer) => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), "spicy-webp-"));
  dirs.push(d);
  fs.writeFileSync(path.join(d, "key.webp"), bytes);
  return path.join(d, "key.webp");
};
const run = (recipeId: string, input: string, probe: ProbeInfo, ffmpeg: boolean) =>
  new Promise<JobState[]>((resolve, reject) => {
    const found = { ok: true as const, ffmpegPath: "C:\\nowhere\\ffmpeg.exe", ffprobePath: "C:\\nowhere\\ffprobe.exe", source: "path" as const, version: "8.1.1", ffprobeVersion: "8.1.1", gpl: true };
    const q = new JobQueue(() => (ffmpeg ? found : null), () => new Set(["cpu" as const]), (s) => s.jobs.length && s.jobs.every((j) => j.status !== "waiting" && j.status !== "running") && resolve(s.jobs));
    const r = q.start({ recipeId, options: {}, output: DEFAULT_OUTPUT, files: [{ fileId: "f", path: input, probe }] });
    if (!r.ok) reject(new Error(r.message));
  });

describe("Change loop count works without FFmpeg", () => {
  it("makes both copies; only the loop count differs, the original stays as it was", async () => {
    const input = file(animated);
    const jobs = await run(webpLoopCount.id, input, probeWebpItself(input), false);
    expect(jobs.map((j) => j.status)).toEqual(["done", "done"]);
    const plays = jobs.map((j) => {
      const out = fs.readFileSync(j.outputPath);
      const at = webpLoopOffset(out);
      const n = out.readUInt16LE(at);
      out.writeUInt16LE(5, at);
      expect(out.equals(animated)).toBe(true);
      return n;
    });
    expect(plays).toEqual([0, 3]);
    expect(fs.readFileSync(input).equals(animated)).toBe(true);
  });

  it("a still WebP says it isn't animated; a damaged one says it looks damaged", () => {
    const still = Buffer.concat([Buffer.from("RIFF"), Buffer.from([14, 0, 0, 0]), Buffer.from("WEBPVP8 "), Buffer.from([2, 0, 0, 0, 1, 1])]);
    expect(webpLoopCount.build({ path: "k.webp" }, {}, probeWebpItself(file(still)))[0].nothing).toMatch(/isn't animated/);
    expect(() => probeWebpItself(file(animated.subarray(0, -3)))).toThrow("looks damaged");
  });

  it("other tools still need FFmpeg", async () => {
    const input = file(animated);
    await expect(run("convert-images", input, probeWebpItself(input), false)).rejects.toThrow("FFmpeg is not set up");
  });
});

describe("Other tools: this FFmpeg can't read animated WebP", () => {
  it("the job says so, before FFmpeg runs, and leaves nothing behind", async () => {
    const input = file(animated);
    for (const id of ["convert-images", "deck-screensaver", "deck-button"]) {
      const [job] = await run(id, input, webpProbe(animated.length, webpAnimation(animated)), true);
      expect([job.status, job.message]).toEqual(["failed", CANT_READ_WEBP]);
      expect(fs.existsSync(job.outputPath)).toBe(false);
    }
  });

  it("a file that really is damaged keeps the old message", () => {
    expect(friendlyError("Invalid data found when processing input", 1)).toBe("This file looks damaged or incomplete, so FFmpeg could not read it.");
  });
});
