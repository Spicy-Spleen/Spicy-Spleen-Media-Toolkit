// Milestone 4 "done when": a 960×544 master produces a screensaver and 15 tiles identical in size
// and position to the calibrated BATs. Each BAT command (read from the BAT text) and the app's
// command run on the same master; the decoded frames of the two outputs are compared (framemd5),
// so any difference in size, position or encoding shows up.
//
// Environment: SPS_TEST_DIR (a new subfolder is made), SPS_FFMPEG_BIN.

import { execFileSync, spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import { deckProfile, keyRects } from "../src/recipes/deckProfiles";
import { resolveOptions } from "../src/recipes/options";
import { deckButton, deckScreensaver, deckSliceKeys, stencilJob } from "../src/recipes/streamDeck";
import { parseProbe } from "../src/shared/probe";
import { batFfmpegArgs, IN } from "./batArgs";

const BIN = process.env.SPS_FFMPEG_BIN ?? "";
const BASE = process.env.SPS_TEST_DIR ?? "";
const FFMPEG = path.join(BIN, "ffmpeg.exe");
const FFPROBE = path.join(BIN, "ffprobe.exe");
const dir = path.join(BASE, `M4 deck check ${new Date().toISOString().replace(/[:.]/g, "-")}`);
const report: string[] = [];
let master = "";

const ff = (args: string[]) => {
  const r = spawnSync(FFMPEG, ["-v", "error", "-n", ...args], { encoding: "utf8" });
  if (r.status !== 0) throw new Error(String(r.stderr));
};
const probe = (f: string) => parseProbe(JSON.parse(execFileSync(FFPROBE, ["-v", "error", "-show_format", "-show_streams", "-of", "json", f], { encoding: "utf8" })));
/** Hashes of every decoded frame: equal lists = same size, position and pixels. */
const frames = (f: string) =>
  execFileSync(FFMPEG, ["-v", "error", "-i", f, "-f", "framemd5", "-"], { encoding: "utf8", maxBuffer: 64 << 20 })
    .split(/\r?\n/)
    .filter((l) => l && !l.startsWith("#"))
    .map((l) => l.split(",").pop()!.trim());
const size = (f: string) => {
  const v = probe(f).video!;
  return `${v.width}x${v.height}`;
};

/**
 * FFmpeg 8.1.1 makes animated WebP but can't read it back (docs/36, docs/38), so its frames can't be compared. Found out by trying,
 * not from the version. The app's file must still be the BAT's file, byte for byte; then the test is skipped, saying why.
 */
const sameFileThenSkip = (ctx: { skip: (note?: string) => void }, pairs: [string, string][]) => {
  const v = probe(pairs[0][0]).video;
  if (v?.width) return;
  for (const [a, b] of pairs) expect(fs.readFileSync(a).equals(fs.readFileSync(b)), path.basename(a)).toBe(true);
  ctx.skip("this FFmpeg can't read animated WebP, so the frames can't be compared (the files are the BAT's, byte for byte)");
};

beforeAll(() => {
  if (!BIN || !BASE) throw new Error("Set SPS_TEST_DIR and SPS_FFMPEG_BIN.");
  fs.mkdirSync(dir, { recursive: true });
  // A 960×544 master where every pixel position looks different (moving test pattern + grid).
  master = path.join(dir, "master 960x544.mp4");
  ff(["-f", "lavfi", "-i", "testsrc2=s=960x544:r=30:d=3,drawgrid=w=97:h=97:t=2:c=white@0.6", "-c:v", "libx264", "-preset", "veryfast", "-crf", "12", "-pix_fmt", "yuv420p", master]);
});

describe("Milestone 4: the calibrated 15-key master", () => {
  it("screensaver: same frames as SPS_15K_Looper_480x272.bat", (ctx) => {
    const b = path.join(dir, "screensaver - BAT.webp");
    const a = path.join(dir, "screensaver - app.webp");
    ff([...batFfmpegArgs("SPS_15K_Looper_480x272.bat").args.map((x) => (x === IN ? master : x)), b]);
    ff([...deckScreensaver.build({ path: master }, resolveOptions(deckScreensaver, { device: "15" }), probe(master))[0].args, a]);
    sameFileThenSkip(ctx, [[a, b]]);
    expect(size(a)).toBe("480x272");
    expect(frames(a)).toEqual(frames(b));
    report.push(`Screensaver 480x272: ${frames(a).length} frames identical to the BAT`);
  });

  it("15 key tiles: each identical to SPS_15K_Slicer_960x544.bat's tile", (ctx) => {
    const p = deckProfile("15-calibrated");
    const jobs = deckSliceKeys.build({ path: master }, resolveOptions(deckSliceKeys, {}), probe(master));
    expect(jobs).toHaveLength(15);
    const batTemplate = batFfmpegArgs("SPS_15K_Slicer_960x544.bat").args;
    const pairs = keyRects(p).map((k, i): [string, string] => {
      const b = path.join(dir, `tile r${k.row}_c${k.col} - BAT.webp`);
      const a = path.join(dir, `tile r${k.row}_c${k.col} - app.webp`);
      ff([...batTemplate.map((x) => (x === IN ? master : x.replace("!crop_x!", String(k.x)).replace("!crop_y!", String(k.y)))), b]);
      ff([...jobs[i].args.map((x) => (x === IN ? master : x)), a]);
      return [a, b];
    });
    sameFileThenSkip(ctx, pairs);
    keyRects(p).forEach((k, i) => {
      const [a, b] = pairs[i];
      expect(size(a)).toBe("144x144");
      expect(frames(a)).toEqual(frames(b));
      report.push(`Tile r${k.row}_c${k.col} at x=${k.x} y=${k.y}: identical (${(fs.statSync(a).size / 1024).toFixed(0)} KB)`);
    });
  });

  it("stencil and button run and match their BATs", (ctx) => {
    const sb = path.join(dir, "stencil - BAT.png");
    const sa = path.join(dir, "stencil - app.png");
    ff([...batFfmpegArgs("SPS_15K_Stencil_960x544.bat.bat").args, sb]);
    ff([...stencilJob(deckProfile("15-calibrated"), "mask").args, sa]);
    expect(frames(sa)).toEqual(frames(sb));
    const bb = path.join(dir, "button - BAT.webp");
    const ba = path.join(dir, "button - app.webp");
    ff([...batFfmpegArgs("SPS_WebP_Button_LoopForever.bat").args.map((x) => (x === IN ? master : x)), bb]);
    ff([...deckButton.build({ path: master }, resolveOptions(deckButton, {}), probe(master))[0].args.map((x) => (x === IN ? master : x)), ba]);
    sameFileThenSkip(ctx, [[ba, bb]]);
    expect(frames(ba)).toEqual(frames(bb));
    report.push("Stencil 960x544 and Loop-forever button: identical to the BATs");
  });

  it("writes the report", () => {
    fs.writeFileSync(path.join(dir, "deck report.txt"), report.join("\n") + "\n", "utf8");
    console.log(report.join("\n") + `\nFiles: ${dir}`);
  });
});
