// docs/10 round on real files (owner, 2026-11-25):
//  - Shrink keeps HDR: an HDR10 file comes out 10-bit HEVC Main 10 with its HDR tags (CPU and NVENC);
//  - Publish YouTube "Stereo + 5.1" mixes a standard 7.1 file down to 5.1 without clipping.
// Environment: SPS_TEST_DIR (a new subfolder is made), SPS_FFMPEG_BIN, SPS_HDR_FILE (an HDR10
// clip), SPS_71_FILE (a 7.1 clip). Use copies; the sources are only read.

import { spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import { compressHevc } from "../src/recipes/compressHevc";
import { resolveOptions } from "../src/recipes/options";
import { publishUpload } from "../src/recipes/publishUpload";
import type { OptionValues, Recipe } from "../src/recipes/types";
import { parseProbe } from "../src/shared/probe";

const BIN = process.env.SPS_FFMPEG_BIN ?? "";
const BASE = process.env.SPS_TEST_DIR ?? "";
const HDR = process.env.SPS_HDR_FILE ?? "";
const S71 = process.env.SPS_71_FILE ?? "";
const ffmpeg = path.join(BIN, "ffmpeg.exe");
const ffprobe = path.join(BIN, "ffprobe.exe");
const dir = path.join(BASE, `Notes10 check ${new Date().toISOString().replace(/[:.]/g, "-")}`);
const report: string[] = [];

const run = (exe: string, args: string[]) => {
  const r = spawnSync(exe, args, { encoding: "utf8", maxBuffer: 256 * 1024 * 1024 });
  if (r.status !== 0) throw new Error(`${args.join(" ")}\n${r.stderr}`);
  return { out: r.stdout, err: r.stderr };
};
const probeJson = (f: string, extra: string[] = []) =>
  JSON.parse(run(ffprobe, ["-v", "error", "-show_format", "-show_streams", ...extra, "-of", "json", f]).out);

function encode(recipe: Recipe, src: string, o: OptionValues, name: string, ext: string) {
  const [job] = recipe.build({ path: src }, resolveOptions(recipe, o), parseProbe(probeJson(src)));
  const out = path.join(dir, `${name}.${ext}`);
  run(ffmpeg, ["-hide_banner", "-v", "error", "-n", ...job.args, out]);
  report.push(`${name}: ${job.args.join(" ")}`);
  return { out, job };
}

beforeAll(() => {
  if (!BIN || !BASE || !HDR || !S71) throw new Error("Set SPS_TEST_DIR, SPS_FFMPEG_BIN, SPS_HDR_FILE and SPS_71_FILE.");
  fs.mkdirSync(dir, { recursive: true });
});

describe("Shrink: HDR in, 10-bit out", () => {
  for (const encoder of ["cpu", "nvenc"]) {
    it(`${encoder}: HEVC Main 10, 10-bit, BT.2020 + PQ, mastering display and light level kept`, () => {
      const { out } = encode(compressHevc, HDR, { encoder }, `Shrink HDR ${encoder}`, "mp4");
      const info = probeJson(out, ["-show_frames", "-read_intervals", "%+#1", "-select_streams", "v:0"]);
      const v = info.streams.find((s: { codec_type: string }) => s.codec_type === "video");
      const side = (info.frames?.[0]?.side_data_list ?? []).map((d: { side_data_type: string }) => d.side_data_type);
      report.push(`  -> ${v.codec_name} ${v.profile} ${v.pix_fmt} ${v.color_primaries}/${v.color_transfer}/${v.color_space}; frame side data: ${side.join(", ") || "none"}`);
      expect([v.codec_name, v.profile, v.pix_fmt, v.color_primaries, v.color_transfer]).toEqual(["hevc", "Main 10", "yuv420p10le", "bt2020", "smpte2084"]);
      expect(side).toEqual(expect.arrayContaining(["Mastering display metadata", "Content light level metadata"]));
    });
  }
});

describe("Publish YouTube Stereo + 5.1 from 7.1", () => {
  it("track 1 stereo, track 2 5.1 (side + back into the surrounds), every channel has sound, nothing clips", () => {
    const { out, job } = encode(publishUpload, S71, { target: "youtube", youtubeAudio: "stereo51" }, "Publish 7.1 to 5.1", "mp4");
    expect(job.notices).toContainEqual({ level: "info", text: "This file has 7.1 sound, so it's mixed down to 5.1 for YouTube." });
    const audio = probeJson(out).streams.filter((s: { codec_type: string }) => s.codec_type === "audio");
    expect(audio.map((a: { channels: number; channel_layout: string }) => [a.channels, a.channel_layout])).toEqual([[2, "stereo"], [6, "5.1"]]);
    // Per-channel peak and RMS of the 5.1 track, decoded.
    const stats = run(ffmpeg, ["-hide_banner", "-v", "info", "-i", out, "-map", "0:a:1", "-af", "astats=measure_overall=none:measure_perchannel=Peak_level+RMS_level", "-f", "null", "-"]).err;
    const peaks = [...stats.matchAll(/Peak level dB: (-?[\d.inf]+)/g)].map((m) => Number(m[1]));
    const rms = [...stats.matchAll(/RMS level dB: (-?[\d.inf]+)/g)].map((m) => Number(m[1]));
    report.push(`  -> 5.1 track per channel (FL FR FC LFE BL BR): peak ${peaks.join(" / ")} dB, RMS ${rms.join(" / ")} dB`);
    expect(peaks).toHaveLength(6);
    for (const p of peaks) expect(p).toBeLessThan(0);
    for (const r of rms) expect(r).toBeGreaterThan(-60);
  });
});

describe("report", () => {
  it("writes what ran", () => {
    fs.writeFileSync(path.join(dir, "report.txt"), report.join("\n") + "\n");
  });
});
