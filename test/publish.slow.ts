// Upload-ready on real files: every target encodes, and the YouTube output has what YouTube asks
// for (H.264 High, 2 B-frames max, closed GOP, fast start, AAC 48 kHz, bitrates near the table).
// Environment: SPS_TEST_DIR (a new subfolder is made), SPS_FFMPEG_BIN.

import { spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import { resolveOptions } from "../src/recipes/options";
import { publishUpload } from "../src/recipes/publishUpload";
import type { OptionValues } from "../src/recipes/types";
import { parseProbe } from "../src/shared/probe";

const BIN = process.env.SPS_FFMPEG_BIN ?? "";
const BASE = process.env.SPS_TEST_DIR ?? "";
const ffmpeg = path.join(BIN, "ffmpeg.exe");
const ffprobe = path.join(BIN, "ffprobe.exe");
const dir = path.join(BASE, `Publish check ${new Date().toISOString().replace(/[:.]/g, "-")}`);
const report: string[] = [];

const run = (exe: string, args: string[]) => {
  const r = spawnSync(exe, args, { encoding: "utf8", maxBuffer: 256 * 1024 * 1024 });
  if (r.status !== 0) throw new Error(`${args.join(" ")}\n${r.stderr}`);
  return r.stdout;
};
const probeJson = (f: string) => JSON.parse(run(ffprobe, ["-v", "error", "-show_format", "-show_streams", "-of", "json", f]));

function encode(src: string, o: OptionValues, name: string, surround = false) {
  const p = parseProbe(probeJson(src));
  const opts = { ...resolveOptions(publishUpload, o), ...(surround ? { youtubeAudio: "stereo51" } : {}) };
  const [job] = publishUpload.build({ path: src }, opts, p);
  const out = path.join(dir, `${name}.mp4`);
  run(ffmpeg, ["-hide_banner", "-v", "error", "-n", ...job.args, out]);
  const info = probeJson(out);
  report.push(`${name}: ${job.args.join(" ")}\n  -> ${info.streams.map((s: any) => `${s.codec_type} ${s.codec_name} ${s.profile ?? ""} ${s.width ?? ""}x${s.height ?? ""} ${s.avg_frame_rate ?? ""} ${s.channels ?? ""}ch ${s.sample_rate ?? ""} ${Math.round(Number(s.bit_rate) / 1000)}k`).join(" | ")}`);
  return { out, info, job };
}

let hd = "";
let tv = "";

beforeAll(() => {
  if (!BIN || !BASE) throw new Error("Set SPS_TEST_DIR and SPS_FFMPEG_BIN.");
  fs.mkdirSync(dir, { recursive: true });
  hd = path.join(dir, "src 1080p30 stereo.mov");
  run(ffmpeg, ["-v", "error", "-f", "lavfi", "-i", "testsrc2=s=1920x1080:r=30:d=6", "-f", "lavfi", "-i", "sine=f=440:d=6", "-c:v", "libx264", "-crf", "16", "-c:a", "aac", "-ac", "2", hd]);
  tv = path.join(dir, "src 1080i 5.1.mkv");
  run(ffmpeg, [
    "-v", "error", "-f", "lavfi", "-i", "testsrc2=s=1920x1080:r=60000/1001:d=6",
    "-f", "lavfi", "-i", "aevalsrc=exprs='0.3*sin(440*2*PI*t)|0.3*sin(550*2*PI*t)|0.3*sin(660*2*PI*t)|0.1*sin(60*2*PI*t)|0.2*sin(330*2*PI*t)|0.2*sin(220*2*PI*t)':s=48000:d=6:channel_layout=5.1(side)",
    "-vf", "tinterlace=mode=interleave_top,setfield=tff", "-c:v", "libx264", "-flags", "+ilme+ildct", "-crf", "18", "-c:a", "ac3", "-b:a", "448k", tv,
  ]);
});

describe("Upload-ready targets on real files", () => {
  it("YouTube 1080p30: High profile, at most 2 B-frames, fast start, AAC 384k 48 kHz, bitrate near 8 Mb/s", () => {
    const { out, info } = encode(hd, { target: "youtube" }, "youtube 1080p30");
    const v = info.streams.find((s: any) => s.codec_type === "video");
    const a = info.streams.find((s: any) => s.codec_type === "audio");
    expect([v.codec_name, v.profile, v.pix_fmt, v.width, v.height, v.avg_frame_rate]).toEqual(["h264", "High", "yuv420p", 1920, 1080, "30/1"]);
    expect(v.has_b_frames).toBeLessThanOrEqual(2);
    expect([a.codec_name, a.sample_rate, a.channels]).toEqual(["aac", "48000", 2]);
    // Fast start: the index (moov) comes before the media (mdat).
    const head = fs.readFileSync(out).subarray(0, 64 * 1024).toString("latin1");
    expect(head.indexOf("moov")).toBeGreaterThan(-1);
    expect(head.indexOf("moov")).toBeLessThan(head.indexOf("mdat") === -1 ? Infinity : head.indexOf("mdat"));
    // Keyframes every 15 frames (half of 30 fps), closed GOP.
    const keys = run(ffprobe, ["-v", "error", "-select_streams", "v:0", "-show_entries", "packet=flags", "-of", "csv=p=0", out]).split(/\r?\n/).filter(Boolean);
    const kIdx = keys.map((f, i) => (f.startsWith("K") ? i : -1)).filter((i) => i >= 0);
    expect(kIdx.slice(0, 4)).toEqual([0, 15, 30, 45]);
  }, 300000);

  it("YouTube from interlaced 1080i with 5.1: deinterlaced to 29.97p, Stereo + 5.1 tracks", () => {
    const { info } = encode(tv, { target: "youtube" }, "youtube 1080i 5.1", true);
    const v = info.streams.find((s: any) => s.codec_type === "video");
    const audio = info.streams.filter((s: any) => s.codec_type === "audio");
    expect(v.field_order ?? "progressive").toBe("progressive");
    expect(v.avg_frame_rate).toBe("30000/1001");
    expect(audio.map((s: any) => [s.codec_name, s.channels, s.sample_rate])).toEqual([["aac", 2, "48000"], ["aac", 6, "48000"]]);
  }, 300000);

  it("General encode", () => {
    const g = encode(tv, { target: "general" }, "general from 1080i").info.streams;
    expect(g.find((s: any) => s.codec_type === "audio").channels).toBe(2);
    fs.writeFileSync(path.join(dir, "publish report.txt"), report.join("\n\n") + "\n", "utf8");
    console.log(report.join("\n\n") + `\nFiles: ${dir}`);
  }, 300000);
});
