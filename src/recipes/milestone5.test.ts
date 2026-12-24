// Milestone 5 recipes against their BATs (copies in test/fixtures/bat).

import * as fs from "node:fs";
import * as path from "node:path";
import { describe, expect, it } from "vitest";
import { batFfmpegArgs, IN, IN2 } from "../../test/batArgs";
import { DEFAULT_OUTPUT, plannedOutput } from "../shared/output";
import { parseProbe, type FrameProject, type ProbeInfo } from "../shared/probe";
import { frameSlice, frameStitch, iconPreviews, imageToJpeg, spriteSlice } from "./frames";
import { resolveOptions } from "./options";
import { alphaProres, BUILDUPS, chainedBuildup, darkFilter, darkSources, stingerAddAudio, stingerSound, transparentWebm } from "./transparent";
import type { OptionValues, Recipe } from "./types";

const build = (r: Recipe, o: OptionValues = {}, probe: ProbeInfo | null = null, path = IN, second?: string) =>
  r.build({ path, second }, resolveOptions(r, o), probe);
const out = (r: Recipe, input: string, job: { output: Parameters<typeof plannedOutput>[1] }) =>
  plannedOutput(input, job.output, { ...DEFAULT_OUTPUT, pattern: r.defaultPattern ?? DEFAULT_OUTPUT.pattern });
const probe = (video: Record<string, unknown>, audio = 0, extra: Record<string, unknown> = {}) =>
  parseProbe({
    streams: [{ codec_type: "video", width: 1920, height: 1080, ...video }, ...Array.from({ length: audio }, () => ({ codec_type: "audio", codec_name: "aac", channels: 2 }))],
    format: { duration: "3.008", ...extra },
  });
const vp9Alpha = probe({ codec_name: "vp9", pix_fmt: "yuv420p", tags: { alpha_mode: "1" } });
const prores = probe({ codec_name: "prores", pix_fmt: "yuva444p12le" }, 1);
const h264 = probe({ codec_name: "h264", pix_fmt: "yuv420p" }, 1);
/** Strip the BATs' own global switches (the app adds its own). */
const noGlobals = (a: string[]) => a.filter((x, i) => !["-hide_banner", "-n", "-stats"].includes(x) && !(x === "-loglevel" || a[i - 1] === "-loglevel"));

describe("probe: transparency", () => {
  it("alpha from the pixel format, or VP9's alpha_mode tag", () => {
    expect(prores.video!.alpha).toBe(true);
    expect(vp9Alpha.video!.alpha).toBe(true);
    expect(h264.video!.alpha).toBe(false);
    expect(probe({ codec_name: "png", pix_fmt: "rgba" }).video!.alpha).toBe(true);
  });
});

describe("Transparent WebM", () => {
  const bat = () =>
    batFfmpegArgs("Transparent_WebM_Converter.bat").args.map((a) => a.replace("!CRF!", "22").replace("!AUDIO_VOLUME!", "0.50"));

  it("= Transparent_WebM_Converter.bat (CRF 22, half volume); Transparent_<name>.webm", () => {
    const [job] = build(transparentWebm, {}, prores);
    expect(job.args).toEqual(bat());
    expect(out(transparentWebm, "D:\\obs\\Wipe.mov", job)).toBe("D:\\obs\\Transparent_Wipe.webm");
    expect(job.warnings ?? []).toEqual([]);
    expect(job.notices ?? []).toEqual([]);
  });

  it("a VP9 source is decoded with libvpx so its transparency survives (the BAT lost it)", () => {
    expect(build(transparentWebm, {}, vp9Alpha)[0].args).toEqual(["-c:v", "libvpx-vp9", ...bat()]);
    expect(build(transparentWebm, {}, probe({ codec_name: "vp8" }))[0].args.slice(0, 2)).toEqual(["-c:v", "libvpx"]);
  });

  it("quality presets, full volume, no sound; warns when the source has no transparency", () => {
    const crf = (o: OptionValues) => {
      const a = build(transparentWebm, o, prores)[0].args;
      return a[a.indexOf("-crf") + 1];
    };
    expect([crf({ quality: "short" }), crf({ quality: "long" }), crf({ quality: "custom", crf: 18 })]).toEqual(["16", "30", "18"]);
    expect(build(transparentWebm, { audio: "full" }, prores)[0].args).not.toContain("-af");
    const silent = build(transparentWebm, { audio: "none" }, prores)[0].args;
    expect(silent.slice(-1)).toEqual(["-an"]);
    expect(silent).not.toContain("libopus");
    expect(build(transparentWebm, {}, h264)[0].notices?.[0]).toEqual({
      level: "warning",
      text: "This video has no transparency, so the WebM will have a solid background.",
      detail: "Start from a video exported with transparency (ProRes 4444, PNG frames or a transparent WebM).",
    });
  });
});

describe("ProRes 4444", () => {
  it("= Alpha_Video_DragDrop (1).bat at 30 fps; ALPHA_<name>.mov; VP9 gets the libvpx decoder like the BAT", () => {
    const b = noGlobals(batFfmpegArgs("Alpha_Video_DragDrop (1).bat", 2).args).map((a) => (a === "%VF%" ? "fps=30" : a));
    const [job] = build(alphaProres, {}, prores);
    expect(job.args).toEqual(b);
    expect(job.progress).toEqual({ by: "frames", fps: 30 });
    expect(out(alphaProres, "D:\\obs\\Wipe.webm", job)).toBe("D:\\obs\\ALPHA_Wipe.mov");
    expect(build(alphaProres, {}, vp9Alpha)[0].args).toEqual(["-c:v", "libvpx-vp9", ...b]);
    const src = build(alphaProres, { fps: "source" }, prores)[0];
    expect(src.args[src.args.indexOf("-vf") + 1]).toBe("null"); // the BAT's FPS=source
    expect(src.progress).toBeUndefined();
  });
});

describe("Stinger: add a sound", () => {
  it("= Combine_Transparent_Stinger_With_Audio.bat; <name>_FINAL.webm; asks for the sound file", () => {
    const [job] = build(stingerAddAudio, {}, vp9Alpha, IN, IN2);
    const fixed: Record<string, string> = { "Transition_Stinger_2D.webm": IN, "audio.webm": IN2 }; // its hard-coded names
    expect(job.args).toEqual(noGlobals(batFfmpegArgs("Combine_Transparent_Stinger_With_Audio.bat").args).map((a) => fixed[a] ?? a));
    expect(out(stingerAddAudio, "D:\\obs\\Transition_Stinger_2D.webm", job)).toBe("D:\\obs\\Transition_Stinger_2D_FINAL.webm");
    expect(build(stingerAddAudio, {}, vp9Alpha)[0].needs).toEqual(["second file"]);
    expect(build(stingerAddAudio, {}, h264, IN, IN2)[0].nothing).toMatch(/H264, not VP9/);
  });
});

describe("Stinger sound", () => {
  it("Dark impact = Make_Dark_2D_Stinger_Audio.bat; <name>_DARK_IMPACT.webm + a WAV preview", () => {
    const jobs = build(stingerSound, {}, vp9Alpha, "D:\\obs\\Transition_Stinger_2D.webm");
    const b = noGlobals(batFfmpegArgs("Make_Dark_2D_Stinger_Audio.bat").args);
    expect(jobs[0].args).toEqual(b.map((a) => (a === IN ? "D:\\obs\\Transition_Stinger_2D.webm" : a)));
    expect(out(stingerSound, "D:\\obs\\Transition_Stinger_2D.webm", jobs[0])).toBe("D:\\obs\\Transition_Stinger_2D_DARK_IMPACT.webm");
    expect(out(stingerSound, "D:\\obs\\Transition_Stinger_2D.webm", jobs[1])).toBe("D:\\obs\\Transition_Stinger_2D_DARK_IMPACT_PREVIEW.wav");
    expect(jobs[1].args.slice(-10)).toEqual(["-map", "[sfx]", "-c:a", "pcm_s16le", "-ar", "48000", "-ac", "2", "-t", "3.008"]);
    expect(build(stingerSound, { preview: false }, vp9Alpha)).toHaveLength(1);
  });

  it("the build-ups use their BAT's graph exactly, fed by the Dark impact mix in the same run", () => {
    for (const [kind, bat] of [["soft", "Make_2D_Stinger_Soft_Air.bat"], ["air", "Make_2D_Stinger_Air_Buildup.bat"]] as const) {
      const b = noGlobals(batFfmpegArgs(bat).args);
      const batSources = b.flatMap((a, i) => (b[i - 1] === "-i" && a.startsWith("anoisesrc") ? [a] : []));
      expect([...BUILDUPS[kind].sources]).toEqual(batSources);
      expect(BUILDUPS[kind].filter).toBe(b[b.indexOf("-filter_complex") + 1]);
      const [job] = build(stingerSound, { sound: kind }, vp9Alpha, "D:\\obs\\Transition_Stinger_2D_DARK_IMPACT.webm");
      expect(job.args[job.args.indexOf("-filter_complex") + 1]).toBe(chainedBuildup(BUILDUPS[kind].filter, 3.008));
      // Everything after the graph = the BAT's.
      expect(job.args.slice(job.args.indexOf("-filter_complex") + 2)).toEqual(b.slice(b.indexOf("-filter_complex") + 2));
      expect(out(stingerSound, "D:\\obs\\Transition_Stinger_2D_DARK_IMPACT.webm", job)).toBe(`D:\\obs\\Transition_Stinger_2D_${BUILDUPS[kind].suffix}.webm`);
    }
    expect(chainedBuildup(BUILDUPS.soft.filter, 3.008)).toContain("[dark]atrim=start=1.11");
    expect(chainedBuildup(BUILDUPS.soft.filter, 3.008)).toContain("[6:a]highpass=f=270");
  });

  it("length can follow the video: the generator and the final fade move with it", () => {
    expect(darkSources(4.5)[0]).toMatch(/:d=4\.5$/);
    expect(darkFilter(4.5, "sfx")).toContain("afade=t=out:st=4.242:d=0.25");
    const p = probe({ codec_name: "vp9", tags: { alpha_mode: "1" } }, 0, { duration: "4.5" });
    const a = build(stingerSound, { length: "video" }, p)[0].args;
    expect(a[a.indexOf("-t") + 1]).toBe("4.5");
  });
});

describe("Frame slice and stitch", () => {
  it("Frame slice = FrameSlicer.bat's two runs as one: frames, then audio.wav; project_info.txt", () => {
    const p = parseProbe({ streams: [{ codec_type: "video", codec_name: "h264", avg_frame_rate: "30000/1001" }, { codec_type: "audio", codec_name: "aac" }] });
    const [job] = build(frameSlice, {}, p, "D:\\edit\\Clip.mp4");
    const frames = noGlobals(batFfmpegArgs("FrameSlicer.bat", 1).args);
    const audio = noGlobals(batFfmpegArgs("FrameSlicer.bat", 2).args).filter((a, i, all) => a !== "-i" && all[i - 1] !== "-i");
    expect(job.args).toEqual(frames.map((a) => (a === IN ? "D:\\edit\\Clip.mp4" : a)));
    expect(job.output.folder).toBe("Frames\\%05d.png");
    expect(job.output.extra).toEqual([{ args: audio, file: "Audio\\audio.wav" }]);
    expect(job.sideFiles).toEqual([{ name: "project_info.txt", content: "SOURCE_NAME=Clip\r\nSOURCE_EXT=.mp4\r\nFPS=30000/1001\r\nHAS_AUDIO=1\r\n" }]);
    expect(out(frameSlice, "D:\\edit\\Clip.mp4", job)).toBe("D:\\edit\\Clip_FrameSlicer_Project");
    const silent = build(frameSlice, {}, parseProbe({ streams: [{ codec_type: "video", r_frame_rate: "30/1" }] }))[0];
    expect(silent.output.extra).toEqual([]);
    expect(silent.sideFiles![0].content).toContain("FPS=30\r\nHAS_AUDIO=0");
  });

  const project = (p: Partial<FrameProject>, w = 1920, h = 1080): ProbeInfo => ({
    ...parseProbe({ streams: [{ codec_type: "video", codec_name: "png", width: w, height: h }] }),
    folder: { project: { sourceName: "Clip", fps: "30", hasAudio: true, audioFile: true, frames: 90, gapAt: null, ...p } },
  });
  const P = "D:\\edit\\Clip_FrameSlicer_Project";
  const batStitch = (nth: number) =>
    noGlobals(batFfmpegArgs("FrameStitcher.bat", nth).args).map((a, i, all) =>
      a.endsWith("Frames\\%%05d.png") ? `${P}\\Frames\\%05d.png` : a.endsWith("Audio\\audio.wav") ? `${P}\\Audio\\audio.wav` : all[i - 1] === "-frames:v" ? "90" : a,
    );

  it("Frame stitch = FrameStitcher.bat with and without audio; <project>\\Output\\<name>_stitched.mp4", () => {
    const [job] = build(frameStitch, {}, project({}), P);
    expect(job.args).toEqual(batStitch(1));
    expect(out(frameStitch, P, job)).toBe(`${P}\\Output\\Clip_stitched.mp4`);
    expect(build(frameStitch, {}, project({ hasAudio: false }), P)[0].args).toEqual(batStitch(0));
    expect(build(frameStitch, {}, project({ audioFile: false }), P)[0].warnings?.[0]).toMatch(/audio.wav is missing/);
  });

  it("refuses a project with a missing frame (the BAT silently dropped everything after it); pads odd sizes", () => {
    expect(build(frameStitch, {}, project({ gapAt: 51, frames: 50 }), P)[0].nothing).toMatch(/^Frame 51 \(00051\.png\) wasn't found/);
    const odd = build(frameStitch, {}, project({}, 1919, 1080), P)[0];
    expect(odd.args[odd.args.indexOf("-vf") + 1]).toBe("pad=ceil(iw/2)*2:ceil(ih/2)*2");
  });
});

describe("Sprite sheet", () => {
  it("= SpriteSheet_Grid_Slicer.bat for each cell (fixed 1024 cells), named <name>_001.png row by row", () => {
    const sheet = parseProbe({ streams: [{ codec_type: "video", codec_name: "png", width: 5120, height: 5120 }] });
    const jobs = build(spriteSlice, { tile: "custom" }, sheet, "D:\\art\\Hero_ship.png");
    const b = batFfmpegArgs("SpriteSheet_Grid_Slicer.bat").args;
    expect(jobs).toHaveLength(25);
    jobs.forEach((j, i) => {
      const x = (i % 5) * 1024;
      const y = Math.floor(i / 5) * 1024;
      expect(j.args).toEqual(b.map((a) => (a === IN ? "D:\\art\\Hero_ship.png" : a.replace("!crop_x!", String(x)).replace("!crop_y!", String(y)))));
    });
    expect(out(spriteSlice, "D:\\art\\Hero_ship.png", jobs[6])).toBe("D:\\art\\Hero_ship_Sprites\\Hero_ship_007.png");
  });

  it("fit the grid divides the image; a grid bigger than the image is refused", () => {
    const sheet = parseProbe({ streams: [{ codec_type: "video", codec_name: "png", width: 1000, height: 600 }] });
    const jobs = build(spriteSlice, { cols: 3, rows: 2 }, sheet);
    expect(jobs.map((j) => j.args[j.args.indexOf("-vf") + 1])).toEqual([
      "crop=333:300:0:0", "crop=333:300:333:0", "crop=333:300:666:0", "crop=333:300:0:300", "crop=333:300:333:300", "crop=333:300:666:300",
    ]);
    expect(jobs[0].notices).toEqual([{ level: "info", text: "This image doesn't divide evenly into 3×2 cells, so a 1-pixel strip along the right edge is left out." }]);
    expect(build(spriteSlice, { tile: "custom" }, sheet)[0].nothing).toMatch(/bigger than the image/);
  });
});

describe("Images to JPEG and icon previews", () => {
  it("= PNG_to_JPEG.bat; JPG_Output\\<name>.jpg; warns that transparency turns black", () => {
    const [job] = build(imageToJpeg, {}, probe({ codec_name: "png", pix_fmt: "rgba" }), "D:\\art\\Logo.png");
    expect(job.args).toEqual(batFfmpegArgs("PNG_to_JPEG.bat").args.map((a) => (a === "%%a" ? IN : a)).map((a) => (a === IN ? "D:\\art\\Logo.png" : a)));
    expect(out(imageToJpeg, "D:\\art\\Logo.png", job)).toBe("D:\\art\\JPG_Output\\Logo.jpg");
    expect(job.warnings?.[0]).toMatch(/black/);
  });

  it("icon previews = SPS_Icon_Preview_Resizer.ps1's arguments; same names and subfolders", () => {
    const ps = fs.readFileSync(path.join(__dirname, "../../test/fixtures/bat/SPS_Icon_Preview_Resizer.ps1"), "utf8");
    const filter = /\$filter = "([^"]+)"/.exec(ps)![1].replace(/\$\{PreviewSize\}/g, "80");
    const psArgs = /\$arguments = @\((.+)\)/.exec(ps)![1].split(",").map((a) => a.trim().replace(/^'|'$/g, ""));
    const p: ProbeInfo = { ...parseProbe({}), folder: { files: ["a.png", "Weapons\\sword.png"] } };
    const jobs = build(iconPreviews, {}, p, "D:\\icons\\Pack");
    expect(jobs[1].args).toEqual(
      noGlobals(psArgs)
        .filter((a) => a !== "-nostdin" && a !== "$destination")
        .map((a) => (a === "$file.FullName" ? "D:\\icons\\Pack\\Weapons\\sword.png" : a === "$filter" ? filter : a)),
    );
    expect(out(iconPreviews, "D:\\icons\\Pack", jobs[0])).toBe("D:\\icons\\Pack_Guide_Previews_80px\\a.png");
    expect(out(iconPreviews, "D:\\icons\\Pack", jobs[1])).toBe("D:\\icons\\Pack_Guide_Previews_80px\\Weapons\\sword.png");
    expect(build(iconPreviews, {}, { ...parseProbe({}), folder: { files: [] } })[0].nothing).toBe("No PNG files were found in this folder.");
  });
});
