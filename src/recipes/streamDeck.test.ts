// Stream Deck recipes against their BATs (copies in test/fixtures/bat).

import { describe, expect, it } from "vitest";
import { batFfmpegArgs, IN } from "../../test/batArgs";
import { DEFAULT_OUTPUT, outputFileName, plannedOutput } from "../shared/output";
import { parseProbe } from "../shared/probe";
import { DECK_PROFILES, deckProfile, gapRects, keyRects } from "./deckProfiles";
import { resolveOptions } from "./options";
import { deckButton, deckScreensaver, deckSliceKeys, deckStencil, stencilJob } from "./streamDeck";
import type { OptionValues, Recipe } from "./types";

const build = (r: Recipe, o: OptionValues = {}, probe: ReturnType<typeof parseProbe> | null = null, path = IN) =>
  r.build({ path }, resolveOptions(r, o), probe);
const name = (r: Recipe, spec: { output: { prefix: string; ext: string; n?: string } }) =>
  outputFileName(r.defaultPattern ?? DEFAULT_OUTPUT.pattern, { ...spec.output, name: "Intro" });
const video = (w: number, h: number) => parseProbe({ streams: [{ codec_type: "video", codec_name: "h264", width: w, height: h }] });

describe("geometry (deckProfiles.ts)", () => {
  it("15-key calibrated: key X starts 22, 216, 410, 604, 798; Y starts 10, 204, 398 (spec section 9)", () => {
    const keys = keyRects(deckProfile("15-calibrated"));
    expect([...new Set(keys.map((k) => k.x))]).toEqual([22, 216, 410, 604, 798]);
    expect([...new Set(keys.map((k) => k.y))]).toEqual([10, 204, 398]);
    expect(keys).toHaveLength(15);
  });

  it("margins: left 22, right 18, top 10, bottom 2, gaps 50 (spec section 9)", () => {
    const bars = gapRects(deckProfile("15-calibrated"));
    expect(bars.map((b) => (b.h === 544 ? `x${b.x}w${b.w}` : `y${b.y}h${b.h}`))).toEqual([
      "x0w22", "x166w50", "x360w50", "x554w50", "x748w50", "x942w18", "y0h10", "y154h50", "y348h50", "y542h2",
    ]);
  });

  it("XL 1542×738 (now an older layout) continues the 15-key pattern to X 1380 and Y 592; statuses as decided", () => {
    const keys = keyRects(deckProfile("xl-provisional"));
    expect(Math.max(...keys.map((k) => k.x))).toBe(1380);
    expect(Math.max(...keys.map((k) => k.y))).toBe(592);
    expect(DECK_PROFILES.map((p) => [p.id, p.status])).toEqual([
      ["15-calibrated", "official"], ["xl-official", "official"], ["15-legacy", "legacy"], ["xl-provisional", "legacy"], ["xl-legacy", "legacy"],
    ]);
  });

  it("docs/27 #6: Elgato's 15-key drawing (11, 72, 25, 9 across; 5, 72, 25, 1 down, on 480×272) is our calibrated layout at half size", () => {
    const keys = keyRects(deckProfile("15-calibrated"));
    expect([...new Set(keys.map((k) => k.x / 2))]).toEqual([11, 108, 205, 302, 399]);
    expect([...new Set(keys.map((k) => k.y / 2))]).toEqual([5, 102, 199]);
  });

  it("docs/27 #6: XL official = Elgato's 1024×600 drawing at 1.5x: 1536×900, keys 144, columns from 21 every 192, rows from 70.5 every 202.5 (rounded)", () => {
    const p = deckProfile("xl-official");
    expect(p.canvas).toEqual({ w: 1536, h: 900 });
    const keys = keyRects(p);
    expect(keys).toHaveLength(32);
    expect([...new Set(keys.map((k) => k.x))]).toEqual([21, 213, 405, 597, 789, 981, 1173, 1365]);
    expect([...new Set(keys.map((k) => k.y))]).toEqual([71, 273, 476, 678]);
    // Back at screensaver size (÷1.5) each key is Elgato's: 96 wide, 14 + 128 per column, 47 + 135 per row (±0.34 px rounding).
    keys.forEach((k) => {
      expect(Math.abs(k.x / 1.5 - (14 + (k.col - 1) * 128))).toBeLessThan(0.5);
      expect(Math.abs(k.y / 1.5 - (47 + (k.row - 1) * 135))).toBeLessThan(0.5);
      expect(k.size / 1.5).toBe(96);
    });
    // Margins: left 21, right 27 (18 at 1x), top 71, bottom 78 (52 at 1x); the mask's bars cover everything but the keys.
    const bars = gapRects(p);
    const colBars = bars.filter((b) => b.h === 900).map((b) => b.w);
    const rowBars = bars.filter((b) => b.w === 1536).map((b) => b.h);
    expect(colBars).toEqual([21, 48, 48, 48, 48, 48, 48, 48, 27]);
    expect(rowBars).toEqual([71, 58, 59, 58, 78]);
  });
});

describe("Screensaver", () => {
  it("15-key = SPS_15K_Looper_480x272.bat; XL = SPS_XL_Looper_1024x600_FIXED.bat (without -y)", () => {
    for (const [device, bat, out] of [
      ["15", "SPS_15K_Looper_480x272.bat", "Intro_15Key_480x272_Screensaver.webp"],
      ["xl", "SPS_XL_Looper_1024x600_FIXED.bat", "Intro_XL_1024x600_Screensaver.webp"],
    ]) {
      const b = batFfmpegArgs(bat);
      expect(b.hadOverwriteFlag).toBe(true);
      const [job] = build(deckScreensaver, { device });
      expect(job.args).toEqual(b.args);
      expect(name(deckScreensaver, job)).toBe(out);
    }
  });
});

describe("Key tiles", () => {
  // The slicer BATs compute each crop at run time (set /a); fill in what they compute.
  const batTile = (bat: string, x: number, y: number) =>
    batFfmpegArgs(bat).args.map((a) => a.replace("!crop_x!", String(x)).replace("!crop_y!", String(y)));

  for (const [profile, bat, count] of [
    ["15-calibrated", "SPS_15K_Slicer_960x544.bat", 15],
    ["xl-provisional", "SPS_XL_Slicer_1542x738_PROV.bat", 32],
    ["15-legacy", "sps_slicer_15x_144px.bat", 15],
  ] as const) {
    it(`${profile}: every tile = ${bat} for that key (master at the profile size)`, () => {
      const p = deckProfile(profile);
      const jobs = build(deckSliceKeys, { profile }, video(p.canvas.w, p.canvas.h));
      expect(jobs).toHaveLength(count);
      keyRects(p).forEach((k, i) => {
        expect(jobs[i].args).toEqual(batTile(bat, k.x, k.y));
        expect(name(deckSliceKeys, jobs[i])).toBe(`r${k.row}_c${k.col}.webp`);
      });
    });
  }

  it("xl-legacy: the old 32-key slicer (its pitch 144+48 is computed with set /a)", () => {
    const p = deckProfile("xl-legacy");
    const jobs = build(deckSliceKeys, { profile: "xl-legacy" }, video(1488, 720));
    const bat = batFfmpegArgs("sps_slicer_32xl_144px.bat").args;
    keyRects(p).forEach((k, i) => {
      expect(jobs[i].args).toEqual(bat.map((a) => a.replace("!crop_x!", String((k.col - 1) * 192)).replace("!crop_y!", String((k.row - 1) * 192))));
    });
  });

  it("each source gets its own tiles folder beside it (the BATs wrote all into one folder next to the script)", () => {
    const [job] = build(deckSliceKeys, {}, video(960, 544), "D:\\deck\\Intro.mp4");
    expect(plannedOutput("D:\\deck\\Intro.mp4", job.output, { ...DEFAULT_OUTPUT, pattern: deckSliceKeys.defaultPattern! })).toBe(
      "D:\\deck\\Intro_15Key_Keys\\r1_c1.webp",
    );
    expect(job.verify?.maxBytes).toBe(1024 * 1024);
  });

  it("a source of another size is scaled to cover the master and centre-cropped first, with a note", () => {
    const [job] = build(deckSliceKeys, {}, video(1920, 1080));
    expect(job.args[job.args.indexOf("-vf") + 1]).toBe("fps=15,scale=960:544:force_original_aspect_ratio=increase:flags=lanczos,crop=960:544,crop=144:144:22:10");
    expect(job.notices).toContainEqual({ level: "info", text: "Your 1920×1080 video is resized and cropped at the edges to fit 960×544." });
  });

  it("an older layout says the official one lines up better; XL official says nothing about guessing", () => {
    expect(build(deckSliceKeys, { profile: "xl-official" }, video(1536, 900))[0].notices).toEqual([]);
    const older = (profile: string) => build(deckSliceKeys, { profile }, video(912, 528))[0].notices?.[0];
    expect(older("15-legacy")).toEqual({
      level: "warning",
      text: "The older layout may not line up on a real Stream Deck. The calibrated layout fits better.",
      fix: { label: "Use calibrated", set: { profile: "15-calibrated" } },
    });
    expect(older("xl-legacy")?.fix).toEqual({ label: "Use Elgato's layout", set: { profile: "xl-official" } });
    expect(older("xl-provisional")?.fix?.set).toEqual({ profile: "xl-official" });
  });

  it("XL official: 32 tiles, folder _XL_Keys, crops at the rounded key positions", () => {
    const jobs = build(deckSliceKeys, { profile: "xl-official" }, video(1536, 900), "D:\\deck\\Intro.mp4");
    expect(jobs).toHaveLength(32);
    expect(jobs[31].args[jobs[31].args.indexOf("-vf") + 1]).toBe("fps=15,crop=144:144:1365:678");
    expect(jobs[0].output.subfolder).toBe("Intro_XL_Keys");
  });
});

describe("Button", () => {
  it("Loop forever = SPS_WebP_Button_LoopForever.bat (_Loop.webp); Play once = SPS_WebP_Button_PlayOnce.bat (.webp)", () => {
    const loop = build(deckButton)[0];
    expect(loop.args).toEqual(batFfmpegArgs("SPS_WebP_Button_LoopForever.bat").args);
    expect(name(deckButton, loop)).toBe("Intro_Loop.webp");
    const once = build(deckButton, { loop: "once" })[0];
    expect(once.args).toEqual(batFfmpegArgs("SPS_WebP_Button_PlayOnce.bat").args);
    expect(name(deckButton, once)).toBe("Intro.webp");
  });

  it("warns that a non-square source is stretched, and can crop to square instead", () => {
    expect(build(deckButton, {}, video(1280, 720))[0].warnings?.[0]).toMatch(/stretched/);
    const crop = build(deckButton, { fit: "crop" }, video(1280, 720))[0];
    expect(crop.args[crop.args.indexOf("-vf") + 1]).toBe("fps=15,crop='min(iw,ih)':'min(iw,ih)',scale=144:144:flags=lanczos");
    expect(crop.warnings).toEqual([]);
  });
});

describe("Stencil", () => {
  it("15-key black mask = SPS_15K_Stencil_960x544.bat.bat", () => {
    const job = stencilJob(deckProfile("15-calibrated"), "mask");
    expect(job.args).toEqual(batFfmpegArgs("SPS_15K_Stencil_960x544.bat.bat").args);
    expect(name(deckStencil, job)).toBe("StreamDeck_15Key_Screensaver_Stencil_960x544.png");
  });

  it("XL white stencil = SPS_XL_Stencil_1542x738_PROV.bat (older layout, same file name as before)", () => {
    const job = stencilJob(deckProfile("xl-provisional"), "white");
    expect(job.args).toEqual(batFfmpegArgs("SPS_XL_Stencil_1542x738_PROV.bat").args);
    expect(name(deckStencil, job)).toBe("StreamDeck_XL_32Key_Screensaver_PROVISIONAL_1542x738_WhiteStencil.png");
  });

  it("legacy XL template = SPS_XL_32Key_Template_Maker_FFmpeg_1488x720.bat (its key list is built in a loop)", () => {
    const job = stencilJob(deckProfile("xl-legacy"), "template");
    const loopFilter = [0, 1, 2, 3]
      .flatMap((r) => [0, 1, 2, 3, 4, 5, 6, 7].map((c) => `drawbox=x=${c * 192}:y=${r * 192}:w=144:h=144:color=black:t=fill`))
      .join(",");
    expect(job.args).toEqual(batFfmpegArgs("SPS_XL_32Key_Template_Maker_FFmpeg_1488x720.bat").args.map((a) => a.replace("!FILTER!", loopFilter)));
    expect(name(deckStencil, job)).toBe("SPS_XL_32Key_144px_Template_1488x720.png");
  });

  it("every profile × style works, e.g. a 15-key white stencil", () => {
    const job = stencilJob(deckProfile("15-calibrated"), "white");
    expect(job.args.join(" ")).toContain("drawbox=x=22:y=10:w=144:h=144:color=white@0:t=fill:replace=1");
    expect(name(deckStencil, job)).toBe("StreamDeck_15Key_960x544_WhiteStencil.png");
  });
});

describe("docs/27 #7: Screensaver frame rate and fit", () => {
  const vf = (o: OptionValues, probe = video(1920, 1080)) => {
    const [j] = build(deckScreensaver, o, probe);
    return j.args[j.args.indexOf("-vf") + 1];
  };
  const fps = (n: number, w = 1920, h = 1080) => parseProbe({ streams: [{ codec_type: "video", codec_name: "h264", width: w, height: h, avg_frame_rate: `${n}/1` }] });
  it("the defaults give exactly today's command and file name", () => {
    expect(vf({})).toBe("fps=15,scale=480:272:force_original_aspect_ratio=increase:flags=lanczos,crop=480:272");
    expect(name(deckScreensaver, build(deckScreensaver, { device: "xl" })[0])).toBe("Intro_XL_1024x600_Screensaver.webp");
  });
  it("Show everything pads with black bars; Stretch scales to the exact size", () => {
    expect(vf({ fit: "show" })).toBe("fps=15,scale=480:272:force_original_aspect_ratio=decrease:flags=lanczos,pad=480:272:(ow-iw)/2:(oh-ih)/2:color=black,setsar=1");
    expect(vf({ fit: "stretch", device: "xl" })).toBe("fps=15,scale=1024:600:flags=lanczos,setsar=1");
    expect(name(deckScreensaver, build(deckScreensaver, { fit: "show", fps: "30" })[0])).toBe("Intro_15Key_480x272_Screensaver_30fps_Bars.webp");
  });
  it("30 fps never goes above the file's own rate, even with Allow higher on", () => {
    expect(vf({ fps: "30" }, fps(60))).toMatch(/^fps=30,/);
    expect(vf({ fps: "30" }, fps(24))).toMatch(/^scale=/);
    expect(vf({ fps: "30", aboveSource: true }, fps(24))).toMatch(/^scale=/);
    expect(build(deckScreensaver, { fps: "30" }, fps(24))[0].notices).toContainEqual({ level: "info", text: "Frame rate: 24 fps, the same as your file. Going higher would only repeat frames." });
  });
  it("the row says what is cropped, barred or stretched", () => {
    const note = (o: OptionValues, p = video(1920, 1080)) => build(deckScreensaver, o, p)[0].notices?.[0]?.text;
    expect(note({}, video(2560, 1080))).toBe("Your 2560×1080 video fills the screen: about 26% is cut off at the left and right.");
    expect(note({})).toBeUndefined(); // 16:9 on 480×272: under 1% difference, no note
    expect(note({}, video(1080, 1920))).toBe("Your 1080×1920 video fills the screen: about 68% is cut off at the top and bottom.");
    expect(note({ fit: "show" }, video(1080, 1920))).toBe("Your 1080×1920 video fits whole, with black bars at the left and right (about 163 px each).");
    expect(note({ fit: "stretch" }, video(1080, 1920))).toBe("Your 1080×1920 video is stretched to fill the screen: everything looks about 3.1 times as wide as it should.");
    expect(note({ fit: "stretch" }, video(2560, 1080))).toBe("Your 2560×1080 video is stretched to fill the screen: everything looks 26% narrower than it should.");
    expect(build(deckScreensaver, {}, video(480, 272))[0].notices).toEqual([]);
  });
  it("a video over a minute gets the long-video note (Screensaver, Split across keys, Button)", () => {
    const long = parseProbe({ format: { duration: "75" }, streams: [{ codec_type: "video", codec_name: "h264", width: 960, height: 544 }] });
    const has = (r: Recipe) => build(r, {}, long)[0].notices?.some((n) => n.text.startsWith("Long videos make very big files"));
    expect(has(deckScreensaver) && has(deckSliceKeys) && has(deckButton)).toBe(true);
  });
  it("Allow a higher frame rate is hidden on Stream Deck screens unless a saved preset has it on", () => {
    for (const r of [deckScreensaver, deckSliceKeys, deckButton]) {
      const opt = r.options.find((o) => o.id === "aboveSource")!;
      expect(opt.showIf?.({})).toBe(false);
      expect(opt.showIf?.({ aboveSource: true })).toBe(true);
    }
  });
});
