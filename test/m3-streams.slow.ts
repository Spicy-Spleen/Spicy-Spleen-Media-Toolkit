// Milestone 3 "done when": each tool produces the same streams (checked with ffprobe) as its
// BAT on the same input. For every tool, the BAT's own FFmpeg command (read from the BAT text)
// and the app's command run on the same short test files, and the output streams are compared.
//
// Environment:
//   SPS_TEST_DIR      folder for the test files (a new timestamped subfolder is made)
//   SPS_FFMPEG_BIN    folder holding ffmpeg.exe and ffprobe.exe
//   SPS_SURROUND_MKV  a real MKV with 5.1 audio, text subtitles, attachments and chapters (a copy)

import { execFileSync, spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import { audioExtract, audioNormalize, audioRepair, audioReplace } from "../src/recipes/audioTools";
import { resolveOptions } from "../src/recipes/options";
import { changeContainer as remuxMkvMp4 } from "../src/recipes/changeContainer";
import { subtitlesExtract } from "../src/recipes/subtitlesExtract";
import type { OptionValues, Recipe } from "../src/recipes/types";
import { customRecipe } from "../src/shared/customTools";
import { parseProbe } from "../src/shared/probe";
import { STARTER_TOOLS } from "../src/shared/starterTools";
import { batFfmpegArgs, IN, IN2 } from "./batArgs";

const BIN = process.env.SPS_FFMPEG_BIN ?? "";
const BASE = process.env.SPS_TEST_DIR ?? "";
const SURROUND = process.env.SPS_SURROUND_MKV ?? "";
const FFMPEG = path.join(BIN, "ffmpeg.exe");
const FFPROBE = path.join(BIN, "ffprobe.exe");
const dir = path.join(BASE, `M3 streams check ${new Date().toISOString().replace(/[:.]/g, "-")}`);
const report: string[] = [];

const ff = (args: string[]) => spawnSync(FFMPEG, ["-v", "error", "-n", ...args], { encoding: "utf8" });
const probeJson = (f: string) => JSON.parse(execFileSync(FFPROBE, ["-v", "error", "-show_format", "-show_streams", "-show_chapters", "-of", "json", f], { encoding: "utf8", maxBuffer: 64 << 20 }));

/** What "the same streams" means: type, codec, size, frame rate, pixel format, channels, sample rate. */
function streams(f: string): string[] {
  if (fs.statSync(f).size === 0) return ["empty file"];
  return (probeJson(f).streams as any[]).map((s) =>
    [s.codec_type, s.codec_name, s.width && `${s.width}x${s.height}`, s.codec_type === "video" && s.avg_frame_rate, s.pix_fmt, s.channels && `${s.channels}ch`, s.channel_layout, s.sample_rate]
      .filter(Boolean)
      .join(" "),
  );
}

const files: Record<string, string> = {};

beforeAll(() => {
  if (!BIN || !BASE || !SURROUND) throw new Error("Set SPS_TEST_DIR, SPS_FFMPEG_BIN and SPS_SURROUND_MKV.");
  fs.mkdirSync(dir, { recursive: true });
  const at = (n: string) => path.join(dir, n);
  // 20 seconds of the real surround file, every stream copied (5.1 audio, ASS subtitles, fonts, chapters).
  files.surround = at("surround 20s.mkv");
  ff(["-ss", "720", "-t", "20", "-i", SURROUND, "-map", "0", "-c", "copy", files.surround]);
  // A plain stereo MP4 and the same as MKV without subtitles.
  files.stereoMp4 = at("stereo clip.mp4");
  ff(["-f", "lavfi", "-i", "testsrc2=s=1280x720:r=24:d=8", "-f", "lavfi", "-i", "sine=f=440:d=8", "-c:v", "libx264", "-preset", "veryfast", "-c:a", "aac", "-ac", "2", files.stereoMp4]);
  files.plainMkv = at("plain clip.mkv");
  ff(["-i", files.stereoMp4, "-c", "copy", files.plainMkv]);
  files.mp3 = at("song.mp3");
  ff(["-f", "lavfi", "-i", "sine=f=330:d=8,volume=0.2", "-c:a", "libmp3lame", "-b:a", "192k", files.mp3]);
  files.replacement = at("replacement.m4a");
  ff(["-f", "lavfi", "-i", "sine=f=660:d=8", "-c:a", "aac", "-b:a", "160k", "-ac", "2", files.replacement]);
});

/** Runs the BAT's command and the app's command on the same input and compares the streams. */
function compare(label: string, batFile: string, recipe: Recipe, opts: OptionValues, input: string, ext: string, extra: { second?: string; fill?: Record<string, string>; jobIndex?: number } = {}) {
  const b = batFfmpegArgs(batFile);
  const batArgs = b.args.map((a) => Object.entries(extra.fill ?? {}).reduce((x, [k, v]) => x.replace(k, v), a === IN ? input : a === IN2 ? extra.second! : a));
  const probe = parseProbe(probeJson(input));
  const spec = recipe.build({ path: input, second: extra.second }, resolveOptions(recipe, opts), probe)[extra.jobIndex ?? 0];
  const stem = `${label.replace(/[^\w ]+/g, "")}`;
  const batOut = path.join(dir, `${stem} - BAT.${ext}`);
  const appOut = path.join(dir, `${stem} - app.${ext}`);
  const batRun = ff([...batArgs, batOut]);
  const appRun = ff([...spec.args, appOut]);
  const batStreams = batRun.status === 0 ? streams(batOut) : [`BAT FAILED: ${String(batRun.stderr).trim().split(/\r?\n/).pop()}`];
  const appStreams = appRun.status === 0 ? streams(appOut) : [`APP FAILED: ${String(appRun.stderr).trim().split(/\r?\n/).pop()}`];
  report.push(`${label}\n  BAT: ${batStreams.join(" | ")}\n  app: ${appStreams.join(" | ")}`);
  return { batStreams, appStreams, appOk: appRun.status === 0, batOk: batRun.status === 0 };
}

describe("Milestone 3: same streams as the BATs", () => {
  it("Elgato Marketplace starter tool in My Tools (stereo clip and 5.1 file)", () => {
    const elgato = customRecipe(STARTER_TOOLS.find((t) => t.starter === "elgato-marketplace")!);
    for (const [name, input] of [["Marketplace stereo", files.stereoMp4], ["Marketplace surround", files.surround]]) {
      const r = compare(name, "SPS_Elgato_Marketplace_Video_Converter.bat", elgato, {}, input, "mp4");
      expect(r.appStreams).toEqual(r.batStreams);
    }
  });

  it("Remux: same streams on a file without subtitles; on ASS subtitles the BAT fails and the app works", () => {
    const plain = compare("Remux plain", "Remux_MKV_to_MP4.bat", remuxMkvMp4, {}, files.plainMkv, "mp4");
    expect(plain.appStreams).toEqual(plain.batStreams);
    const ass = compare("Remux with ASS subtitles", "Remux_MKV_to_MP4.bat", remuxMkvMp4, {}, files.surround, "mp4");
    expect(ass.appOk).toBe(true);
    report.push(`  -> BAT ${ass.batOk ? "worked" : "failed"} on ASS subtitles; the app converted them to mov_text.`);
  });

  it("Extract M4A tracks 1 and 2, MP3", () => {
    const m1 = compare("Extract M4A track 1", "Audio_Extract_1(M4A).bat", audioExtract, { keepChapters: true }, files.surround, "m4a");
    expect(m1.appStreams).toEqual(m1.batStreams);
    const m2 = compare("Extract M4A track 2", "Audio_Extract_2(M4A).bat", audioExtract, { track: 2, keepChapters: true }, files.surround, "m4a");
    expect(m2.appStreams).toEqual(m2.batStreams);
    for (const bat of ["Audio_Extractor_MP3.bat", "Extract_All_To_MP3.bat"]) {
      const s = compare(`MP3 stereo ${bat}`, bat, audioExtract, { format: "mp3" }, files.stereoMp4, "mp3");
      expect(s.appStreams).toEqual(s.batStreams);
      const m = compare(`MP3 surround ${bat}`, bat, audioExtract, { format: "mp3" }, files.surround, "mp3");
      expect(m.appStreams).toEqual(m.batStreams);
    }
  });

  it("Normalise MP3 (one pass, as the BAT)", () => {
    const r = compare("Normalise MP3", "MP3_Loudness_Normalizer.bat", audioNormalize, { accurate: false }, files.mp3, "mp3");
    expect(r.appStreams).toEqual(r.batStreams);
  });

  it("Repair to stereo (stereo and 5.1 tracks)", () => {
    const s = compare("Repair stereo", "Repair_Downmix_To_Stereo.bat", audioRepair, {}, files.stereoMp4, "m4a", { fill: { "%TRACK%": "0" } });
    expect(s.appStreams).toEqual(s.batStreams);
    const m = compare("Repair surround", "Repair_Downmix_To_Stereo.bat", audioRepair, { keepChapters: true }, files.surround, "m4a", { fill: { "%TRACK%": "0" } });
    expect(m.appStreams).toEqual(m.batStreams);
  });

  it("Replace audio", () => {
    const r = compare("Replace audio", "Replace_Audio_In_MP4.bat", audioReplace, {}, files.stereoMp4, "mp4", { second: files.replacement });
    expect(r.appStreams).toEqual(r.batStreams);
  });

  it("Subtitles to SRT (each text track)", () => {
    // Subtitle lines are spread over the whole episode, so use the full file (only text is read).
    const probe = parseProbe(probeJson(SURROUND));
    probe.subtitles.filter((s) => !s.imageBased).forEach((s, j) => {
      const r = compare(`Subtitles track ${s.index}`, "Subtitle_Extract_(SRT).bat", subtitlesExtract, {}, SURROUND, "srt", {
        fill: { "0:s:0": `0:s:${s.index}` },
        jobIndex: j,
      });
      expect(r.appStreams).toEqual(r.batStreams);
    });
  });

  it("writes the report", () => {
    fs.writeFileSync(path.join(dir, "streams report.txt"), report.join("\n\n") + "\n", "utf8");
    console.log(report.join("\n\n"));
    console.log(`\nFiles: ${dir}`);
  });
});
