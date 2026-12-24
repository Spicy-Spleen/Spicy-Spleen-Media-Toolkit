// Inspect on real files with known problems, made here with FFmpeg: the deep scan must find each.
// Environment: SPS_TEST_DIR (a new subfolder is made), SPS_FFMPEG_BIN.

import { spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import { deepInspect, quickInspect, reportBase, saveReport } from "../src/main/inspect";
import type { InspectReport } from "../src/shared/inspect";

const BIN = process.env.SPS_FFMPEG_BIN ?? "";
const BASE = process.env.SPS_TEST_DIR ?? "";
const tools = { ffmpegPath: path.join(BIN, "ffmpeg.exe"), ffprobePath: path.join(BIN, "ffprobe.exe") };
const dir = path.join(BASE, `Inspect check ${new Date().toISOString().replace(/[:.]/g, "-")}`);
const report: string[] = [];

const ff = (args: string[]) => {
  const r = spawnSync(tools.ffmpegPath, ["-v", "error", "-n", ...args], { encoding: "utf8" });
  if (r.status !== 0) throw new Error(`${args.join(" ")}\n${r.stderr}`);
};

async function inspect(file: string): Promise<InspectReport> {
  const { report: quick, probeJson } = await quickInspect(tools, file);
  const base = reportBase(path.join(dir, "Reports"), file);
  fs.mkdirSync(path.dirname(base), { recursive: true });
  const deep = await deepInspect(tools, quick, `${base}_Spectrum.png`, () => {}).done;
  saveReport(base, deep!, probeJson);
  report.push(`${path.basename(file)}:\n  ${deep!.findings.map((f) => `[${f.level}] ${f.topic}: ${f.text}`).join("\n  ")}`);
  return deep!;
}
const texts = (r: InspectReport) => r.findings.map((f) => f.text);

let interlaced = "";
let anime = "";
let blackFrozen = "";
let bluray = "";

beforeAll(() => {
  if (!BIN || !BASE) throw new Error("Set SPS_TEST_DIR and SPS_FFMPEG_BIN.");
  fs.mkdirSync(dir, { recursive: true });

  // 1. Interlaced TV-style picture with letterbox bars, 5.1 sound whose LFE is silent.
  interlaced = path.join(dir, "interlaced letterbox 5.1.mkv");
  ff([
    "-f", "lavfi", "-i", "testsrc2=s=720x360:r=60:d=8",
    "-f", "lavfi", "-i", "aevalsrc=exprs='0.3*sin(440*2*PI*t)|0.3*sin(550*2*PI*t)|0.3*sin(660*2*PI*t)|0|0.2*sin(330*2*PI*t)|0.2*sin(220*2*PI*t)':s=48000:d=8:channel_layout=5.1",
    "-filter_complex", "[0:v]pad=720:480:0:60:black,tinterlace=mode=interleave_top,setfield=tff[v]",
    "-map", "[v]", "-map", "1:a", "-c:v", "libx264", "-flags", "+ilme+ildct", "-crf", "18", "-c:a", "ac3", "-b:a", "384k", interlaced,
  ]);

  // 2. Animation "on twos" (12 drawings a second at 24 fps), sound cut at 15 kHz like an old MP3,
  //    a phone's make and GPS tags, a 2019 date, arranged for streaming.
  anime = path.join(dir, "anime on twos.mp4");
  ff([
    "-f", "lavfi", "-i", "testsrc2=s=640x360:r=12:d=10",
    "-f", "lavfi", "-i", "anoisesrc=color=pink:d=10:sample_rate=48000:amplitude=0.3",
    "-vf", "fps=24", "-af", "aresample=32000,aresample=48000", // a hard 16 kHz ceiling, as lossy encoders cut
    "-c:v", "libx264", "-crf", "20", "-c:a", "aac", "-b:a", "256k",
    "-metadata", "creation_time=2019-05-01T10:00:00Z", "-metadata", "location=+40.6892-074.0445/",
    "-metadata", "com.apple.quicktime.make=Apple", "-metadata", "com.apple.quicktime.model=iPhone 11",
    "-movflags", "+faststart+use_metadata_tags", anime,
  ]);

  // 3. Black start, a scene cut, a frozen picture.
  blackFrozen = path.join(dir, "black and frozen.mp4");
  ff([
    "-f", "lavfi", "-i", "color=c=black:s=640x360:r=25:d=2",
    "-f", "lavfi", "-i", "testsrc2=s=640x360:r=25:d=4",
    "-f", "lavfi", "-i", "smptebars=s=640x360:r=25:d=4",
    "-f", "lavfi", "-i", "sine=f=500:d=10",
    "-filter_complex", "[0:v][1:v][2:v]concat=n=3:v=1:a=0[v]",
    "-map", "[v]", "-map", "3:a", "-c:v", "libx264", "-crf", "20", "-c:a", "aac", blackFrozen,
  ]);

  // 4. Owner's case (polish list 2026-11-22): a steady 23.976 fps Blu-ray-style MKV (times in whole
  //    milliseconds, so frames alternate 41/42 ms; B-frames), 5.1 Opus at 192 kb/s, statistics tags
  //    left over from an earlier mux (6025 kb/s, 1.1 GB), a black fade at the start of chapter 2.
  bluray = path.join(dir, "bluray 23.976 stale tags.mkv");
  const chapters = path.join(dir, "chapters.txt");
  fs.writeFileSync(chapters, ";FFMETADATA1\n[CHAPTER]\nTIMEBASE=1/1000\nSTART=0\nEND=6000\ntitle=Part A\n[CHAPTER]\nTIMEBASE=1/1000\nSTART=6000\nEND=14000\ntitle=Part B\n");
  ff([
    "-f", "lavfi", "-i", "testsrc2=s=1280x720:r=24000/1001:d=5.5",
    "-f", "lavfi", "-i", "color=c=black:s=1280x720:r=24000/1001:d=1.5",
    "-f", "lavfi", "-i", "smptebars=s=1280x720:r=24000/1001:d=7",
    "-f", "lavfi", "-i", "anoisesrc=color=pink:d=14:sample_rate=48000:amplitude=0.3",
    "-f", "ffmetadata", "-i", chapters,
    "-filter_complex", "[0:v][1:v][2:v]concat=n=3:v=1:a=0[v];[3:a]pan=5.1|c0=c0|c1=c0|c2=c0|c3=0.1*c0|c4=c0|c5=c0[a]",
    "-map", "[v]", "-map", "[a]", "-map_chapters", "4",
    "-c:v", "libx264", "-preset", "fast", "-bf", "3", "-crf", "20", "-c:a", "libopus", "-b:a", "192k",
    "-metadata:s:v:0", "BPS-eng=6025000", "-metadata:s:v:0", "NUMBER_OF_BYTES-eng=1181116006",
    bluray,
  ]);
});

describe("Inspect deep scan on files with known problems", () => {
  it("interlaced, letterboxed, silent LFE", async () => {
    const r = await inspect(interlaced);
    expect(texts(r)).toContain("Interlaced (top field first)");
    expect(texts(r)).toContain("Black bars top and bottom: the picture is 720×360 inside 720×480");
    expect(texts(r)).toContain("Silent channel: LFE");
    expect(r.deep!.loudness?.integrated).toBeLessThan(-5);
  }, 120000);

  it("animation on twos, old-MP3 sound, phone tags, GPS, 2019 date, fast start, x264 settings", async () => {
    const r = await inspect(anime);
    const t = texts(r);
    expect(t.some((x) => /^Only about 12 new pictures per second \(animated "on twos"\)$/.test(x))).toBe(true);
    expect(t.some((x) => /^The sound stops at about 1[56]\.\d kHz$/.test(x))).toBe(true);
    expect(t).not.toContain("Interlaced (top field first)");
    expect(t).toContain("Contains a GPS location");
    expect(t.some((x) => x.startsWith("Recorded on a device: Apple iPhone 11"))).toBe(true);
    expect(t).toContain("Embedded creation date: 2019-05-01 10:00:00 UTC");
    expect(t).toContain('Arranged for streaming ("fast start")');
    expect(t.some((x) => /^Encoded with x264 core \d+, CRF 20$/.test(x))).toBe(true);
    expect(r.deep!.bitrate.length).toBe(10);
    expect(r.deep!.keyframes!.count).toBeGreaterThan(0);
    expect(fs.existsSync(r.deep!.spectrumPng!)).toBe(true);
  }, 120000);

  it("black start, cuts, frozen picture", async () => {
    const r = await inspect(blackFrozen);
    expect(r.deep!.black[0].start).toBe(0);
    expect(r.deep!.black[0].end).toBeCloseTo(2, 0);
    expect(r.deep!.frozen.some((s) => s.start > 5.5 && s.start < 6.5)).toBe(true);
    expect(r.deep!.cuts.length).toBeGreaterThanOrEqual(2);
    expect(r.deep!.ceilingHz).toBeNull(); // a pure tone: nothing in 1-8 kHz to judge by
  }, 120000);

  it("23.976 fps MKV: steady (not VFR), measured bitrate over stale tags, black at a chapter, Opus per-channel note", async () => {
    const r = await inspect(bluray);
    const t = texts(r);
    expect(t.some((x) => x.startsWith("Variable frame rate") || x.startsWith("The frame rate may change"))).toBe(false);
    expect(t).toContain("Steady frame rate (23.976 fps)");
    expect(r.deep!.timing!.rounding).toBe(true);
    expect(t).toContain("Statistics tags describe an earlier version of this file (probably the source before re-encoding)");
    const text = fs.readFileSync(reportBase(path.join(dir, "Reports"), bluray).replace(/_2$/, "") + ".txt", "utf8");
    expect(text).toMatch(/Bitrate\s+\d+ kb\/s measured \(tags say 6025 kb\/s, from an earlier version of the file\)/);
    expect(t.some((x) => /black section.*at a chapter start|black section.*chapter starts/.test(x))).toBe(true);
    const ceiling = r.findings.find((f) => f.text.startsWith("The sound stops"));
    if (ceiling) expect(ceiling.detail).toMatch(/kb\/s for 6 channels/);
    report.push(`  (ceiling: ${ceiling ? ceiling.text + " / " + ceiling.detail : "none: full treble"})`);
  }, 120000);

  it("report files are written, never over an existing one", () => {
    const files = fs.readdirSync(path.join(dir, "Reports"));
    expect(files).toContain("anime on twos_Full_Report.txt");
    expect(files).toContain("anime on twos_Full_Report.json");
    expect(files).toContain("anime on twos_Full_Report_Spectrum.png");
    expect(reportBase(path.join(dir, "Reports"), anime)).toMatch(/anime on twos_Full_Report_2$/);
    fs.writeFileSync(path.join(dir, "inspect report.txt"), report.join("\n\n") + "\n", "utf8");
    console.log(report.join("\n\n") + `\nFiles: ${dir}`);
  });
});
