// Milestone 5 "done when": alpha survives a round trip, checked over a colored background.
// A source with three zones (opaque | half see-through | fully see-through) goes
// ProRes 4444 → Transparent WebM → ProRes 4444 with the app's own arguments. After each step the
// alpha of every zone is measured, and a frame is laid over solid blue: the see-through zone must
// show the blue. The other Milestone 5 tools also run for real here.
//
// Environment: SPS_TEST_DIR (a new subfolder is made), SPS_FFMPEG_BIN.

import { execFileSync, spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import { readFrameProject } from "../src/main/files";
import { frameSlice, frameStitch, iconPreviews, imageToJpeg, spriteSlice } from "../src/recipes/frames";
import { resolveOptions } from "../src/recipes/options";
import { alphaProres, stingerAddAudio, stingerSound, transparentWebm } from "../src/recipes/transparent";
import type { JobSpec, OptionValues, Recipe } from "../src/recipes/types";
import { parseProbe, type ProbeInfo } from "../src/shared/probe";

const BIN = process.env.SPS_FFMPEG_BIN ?? "";
const BASE = process.env.SPS_TEST_DIR ?? "";
const FFMPEG = path.join(BIN, "ffmpeg.exe");
const FFPROBE = path.join(BIN, "ffprobe.exe");
const dir = path.join(BASE, `M5 transparent check ${new Date().toISOString().replace(/[:.]/g, "-")}`);
const report: string[] = [];
const BLUE = [32, 96, 255];

const ff = (args: string[]) => {
  const r = spawnSync(FFMPEG, ["-v", "error", "-n", ...args], { encoding: "utf8", maxBuffer: 64 << 20 });
  if (r.status !== 0) throw new Error(`${args.join(" ")}\n${r.stderr}`);
  return r;
};
const probe = (f: string) => parseProbe(JSON.parse(execFileSync(FFPROBE, ["-v", "error", "-show_format", "-show_streams", "-of", "json", f], { encoding: "utf8" })));
const decoder = (f: string) => {
  const c = probe(f).video?.codec;
  return c === "vp9" ? ["-c:v", "libvpx-vp9"] : c === "vp8" ? ["-c:v", "libvpx"] : [];
};

/** Runs one job the way the queue does (folder outputs, extra outputs, side files). */
function run(job: JobSpec, out: string, probeInfo?: ProbeInfo) {
  void probeInfo;
  if (job.output.folder) {
    fs.mkdirSync(out, { recursive: true });
    for (const rel of [job.output.folder, ...(job.output.extra ?? []).map((e) => e.file)]) fs.mkdirSync(path.dirname(path.join(out, rel)), { recursive: true });
    ff([...job.args, path.join(out, job.output.folder), ...(job.output.extra ?? []).flatMap((e) => [...e.args, path.join(out, e.file)])]);
    for (const s of job.sideFiles ?? []) fs.writeFileSync(path.join(out, s.name), s.content);
  } else {
    fs.mkdirSync(path.dirname(out), { recursive: true });
    ff([...job.args, out]);
  }
  return out;
}
const jobsOf = (r: Recipe, file: string, o: OptionValues = {}, second?: string, p?: ProbeInfo) =>
  r.build({ path: file, second }, resolveOptions(r, o), p ?? probe(file));

/** Mean alpha (0-255) of a zone of the first frame, decoded as the app would. */
function alphaOf(f: string, x: number, w: number): number {
  const r = spawnSync(FFMPEG, ["-v", "error", ...decoder(f), "-i", f, "-vf", `alphaextract,crop=${w}:360:${x}:0,scale=1:1:flags=area`, "-frames:v", "1", "-f", "rawvideo", "-pix_fmt", "gray", "-"]);
  if (r.status !== 0) throw new Error(String(r.stderr));
  return r.stdout[0];
}
/** Mean colour of a zone after laying the frame over solid blue. */
function overBlue(f: string, x: number, w: number, png?: string): number[] {
  const graph = `[0:v][1:v]overlay=shortest=1,format=rgb24`;
  const base = ["-f", "lavfi", "-i", `color=c=0x2060ff:s=640x360:r=30`, ...decoder(f), "-i", f, "-filter_complex"];
  if (png) ff([...base, graph, "-frames:v", "1", png]);
  const r = spawnSync(FFMPEG, ["-v", "error", ...base, `${graph},crop=${w}:360:${x}:0,scale=1:1:flags=area`, "-frames:v", "1", "-f", "rawvideo", "-pix_fmt", "rgb24", "-"]);
  if (r.status !== 0) throw new Error(String(r.stderr));
  return [...r.stdout.subarray(0, 3)];
}
const near = (a: number[], b: number[], tol: number) => a.every((v, i) => Math.abs(v - b[i]) <= tol);

let source = "";
beforeAll(() => {
  if (!BIN || !BASE) throw new Error("Set SPS_TEST_DIR and SPS_FFMPEG_BIN.");
  fs.mkdirSync(dir, { recursive: true });
  // Zones: x 0-319 opaque, 320-479 half (alpha 128), 480-639 fully see-through.
  source = path.join(dir, "source zones.mov");
  ff([
    "-f", "lavfi", "-i", "testsrc2=s=640x360:r=30:d=2",
    "-f", "lavfi", "-i", "sine=f=440:d=2:sample_rate=48000",
    "-filter_complex", "[0:v]format=yuva444p,geq=lum='p(X,Y)':cb='p(X,Y)':cr='p(X,Y)':a='if(lt(X,320),255,if(lt(X,480),128,0))'[v]",
    "-map", "[v]", "-map", "1:a", "-c:v", "prores_ks", "-profile:v", "4444", "-pix_fmt", "yuva444p10le", "-c:a", "pcm_s16le", source,
  ]);
});

describe("Milestone 5: transparency round trip", () => {
  const zones = (f: string) => [alphaOf(f, 0, 320), alphaOf(f, 320, 160), alphaOf(f, 480, 160)];
  const check = (f: string, label: string) => {
    const [opaque, half, clear] = zones(f);
    expect(opaque).toBeGreaterThan(245);
    expect(half).toBeGreaterThan(110);
    expect(half).toBeLessThan(145);
    expect(clear).toBeLessThan(10);
    const shownClear = overBlue(f, 480, 160, path.join(dir, `${label} over blue.png`));
    const shownOpaque = overBlue(f, 0, 320);
    expect(near(shownClear, BLUE, 6)).toBe(true);
    expect(near(shownOpaque, BLUE, 30)).toBe(false);
    report.push(`${label}: alpha opaque ${opaque}, half ${half}, clear ${clear}; over blue the clear zone shows rgb(${shownClear.join(",")})`);
  };

  let webm = "";
  it("source (ProRes 4444) has the three zones", () => check(source, "1 source"));

  it("→ Transparent WebM keeps them", () => {
    webm = run(jobsOf(transparentWebm, source)[0], path.join(dir, "Transparent_source zones.webm"));
    expect(probe(webm).video!.alpha).toBe(true);
    check(webm, "2 Transparent WebM");
  });

  it("→ ProRes 4444 again keeps them (the WebM is decoded with libvpx)", () => {
    const [job] = jobsOf(alphaProres, webm);
    expect(job.args.slice(0, 2)).toEqual(["-c:v", "libvpx-vp9"]);
    check(run(job, path.join(dir, "ALPHA_Transparent_source zones.mov")), "3 back to ProRes");
  });

  it("stinger tools keep the picture untouched and add stereo Opus sound", () => {
    const wav = path.join(dir, "whoosh.wav");
    ff(["-f", "lavfi", "-i", "sine=f=220:d=1:sample_rate=48000", wav]);
    const added = run(jobsOf(stingerAddAudio, webm, {}, wav)[0], path.join(dir, "stinger_FINAL.webm"));
    for (const kind of ["dark", "soft", "air"]) {
      const jobs = jobsOf(stingerSound, webm, { sound: kind });
      const f = run(jobs[0], path.join(dir, `stinger_${kind}.webm`));
      const w = run(jobs[1], path.join(dir, `stinger_${kind}_PREVIEW.wav`));
      const p = probe(f);
      expect(p.audio[0].codec).toBe("opus");
      expect(p.audio[0].channels).toBe(2);
      expect(p.durationSec!).toBeGreaterThan(2.9);
      expect(probe(w).durationSec!).toBeCloseTo(3.008, 2);
      expect(alphaOf(f, 480, 160)).toBeLessThan(10);
      // Loudness of the sound, so a silent result can't pass.
      const vol = spawnSync(FFMPEG, ["-hide_banner", "-i", w, "-af", "volumedetect", "-f", "null", "-"], { encoding: "utf8" }).stderr;
      const peak = Number(/max_volume: (-?[\d.]+) dB/.exec(vol)![1]);
      expect(peak).toBeGreaterThan(-12);
      report.push(`Stinger sound ${kind}: Opus stereo ${p.durationSec!.toFixed(3)} s, peak ${peak} dB, picture still see-through`);
    }
    expect(probe(added).audio[0].codec).toBe("opus");
    expect(alphaOf(added, 480, 160)).toBeLessThan(10);
    report.push("Add sound: Opus added, picture still see-through");
  });
});

describe("Milestone 5: frames and images", () => {
  it("Frame slice → Frame stitch gives back every frame and the sound", () => {
    const clip = path.join(dir, "clip.mp4");
    ff(["-f", "lavfi", "-i", "testsrc2=s=320x240:r=30000/1001:d=2", "-f", "lavfi", "-i", "sine=f=330:d=2", "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac", "-shortest", clip]);
    const project = run(jobsOf(frameSlice, clip)[0], path.join(dir, "clip_FrameSlicer_Project"));
    const info = readFrameProject(project);
    expect(info).toMatchObject({ sourceName: "clip", fps: "30000/1001", hasAudio: true, audioFile: true, gapAt: null });
    const p = probe(path.join(project, "Frames", "00001.png"));
    const [job] = jobsOf(frameStitch, project, {}, undefined, { ...p, folder: { project: info } });
    const mp4 = run(job, path.join(project, "Output", "clip_stitched.mp4"));
    const back = probe(mp4);
    const frames = Number(execFileSync(FFPROBE, ["-v", "error", "-count_frames", "-select_streams", "v:0", "-show_entries", "stream=nb_read_frames", "-of", "csv=p=0", mp4], { encoding: "utf8" }).trim());
    expect(frames).toBe(info.frames);
    expect(back.audio).toHaveLength(1);
    report.push(`Frame slice → stitch: ${info.frames} frames at ${info.fps} fps back in, with sound`);
    // A missing frame is refused rather than silently cutting the video short.
    fs.renameSync(path.join(project, "Frames", "00010.png"), path.join(project, "Frames", "moved.png"));
    expect(readFrameProject(project).gapAt).toBe(10);
  });

  it("sprite sheet, JPEG, icon previews", () => {
    const sheet = path.join(dir, "sheet.png");
    ff(["-f", "lavfi", "-i", "testsrc2=s=300x200", "-frames:v", "1", sheet]);
    const sprites = jobsOf(spriteSlice, sheet, { cols: 3, rows: 2 });
    sprites.forEach((j, i) => run(j, path.join(dir, "sheet_Sprites", `sheet_${String(i + 1).padStart(3, "0")}.png`)));
    expect(probe(path.join(dir, "sheet_Sprites", "sheet_006.png")).video).toMatchObject({ width: 100, height: 100 });

    const logo = path.join(dir, "logo.png");
    ff(["-f", "lavfi", "-i", "color=c=red@0.5:s=200x100,format=rgba", "-frames:v", "1", logo]);
    const [jpg] = jobsOf(imageToJpeg, logo);
    expect(jpg.warnings?.[0]).toMatch(/black/);
    expect(probe(run(jpg, path.join(dir, "JPG_Output", "logo.jpg"))).video?.codec).toBe("mjpeg");

    const icons = path.join(dir, "Icons");
    fs.mkdirSync(path.join(icons, "Weapons"), { recursive: true });
    fs.copyFileSync(logo, path.join(icons, "wide.png"));
    ff(["-f", "lavfi", "-i", "color=c=blue:s=50x50", "-frames:v", "1", path.join(icons, "Weapons", "sword.png")]);
    const jobs = jobsOf(iconPreviews, icons, {}, undefined, { ...parseProbe({}), folder: { files: ["Weapons\\sword.png", "wide.png"] } });
    const outs = jobs.map((j) => run(j, path.join(dir, "Icons_Guide_Previews_80px", j.output.subfolder!.split("\\").slice(1).join("\\"), `${j.output.n}.png`)));
    for (const f of outs) expect(probe(f).video).toMatchObject({ width: 80, height: 80, pixFmt: "rgba" });
    // The 200×100 icon is letterboxed: its top rows are see-through.
    const r = spawnSync(FFMPEG, ["-v", "error", "-i", outs[1], "-vf", "alphaextract,crop=80:10:0:0,scale=1:1:flags=area", "-f", "rawvideo", "-pix_fmt", "gray", "-"]);
    expect(r.stdout[0]).toBe(0);
    report.push("Sprite sheet 3×2 → six 100×100 PNGs; JPEG made; icon previews 80×80 with see-through padding, subfolders kept");
  });

  it("writes the report", () => {
    fs.writeFileSync(path.join(dir, "transparent report.txt"), report.join("\n") + "\n", "utf8");
    console.log(report.join("\n") + `\nFiles: ${dir}`);
  });
});
