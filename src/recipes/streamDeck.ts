// Stream Deck section: screensaver, key tiles, single button, stencil.
// Replaces SPS_15K_Looper_480x272.bat, SPS_XL_Looper_1024x600_FIXED.bat, SPS_15K_Slicer_960x544.bat,
// SPS_XL_Slicer_1542x738_PROV.bat (now an older layout; docs/27 #6 added Elgato's official XL layout), sps_slicer_15x_144px.bat, sps_slicer_32xl_144px.bat,
// SPS_WebP_Button_LoopForever.bat, SPS_WebP_Button_PlayOnce.bat, SPS_15K_Stencil_960x544.bat.bat,
// SPS_XL_Stencil_1542x738_PROV.bat and SPS_XL_32Key_Template_Maker_FFmpeg_1488x720.bat.
// All geometry comes from deckProfiles.ts.

import { stem } from "../shared/output";
import { DECK_PROFILES, deckProfile, gapRects, keyRects, SCREENSAVERS, type DeckProfile } from "./deckProfiles";
import { SHRINK_ACCEPTS } from "./compressHevc";
import type { ProbeInfo } from "../shared/probe";
import { aboveSourceFor, fpsAboveSource, fpsNote, infoNotice } from "./sourceCaps";
import type { JobSpec, Notice, OptionValues, Recipe } from "./types";

const DECK_ACCEPTS = [...SHRINK_ACCEPTS, "gif", "webp", "apng", "png"];
/** Elgato's advice: animated keys under 1 MB. */
const KEY_LIMIT = 1024 * 1024;
const keyCheck = { maxBytes: KEY_LIMIT, passText: "Under 1 MB", failText: "Over 1 MB: the Stream Deck may refuse it" };

/**
 * 15 fps, as the BATs make every Stream Deck animation, or the source's own rate when it is slower
 * (stage 4): a 10 fps GIF made into 15 fps only repeats frames and makes the file bigger.
 */
function deckRate(o: OptionValues, probe: ProbeInfo | null): { filter: string; progress: JobSpec["progress"]; notes: string[] } {
  const src = probe?.video?.fps ?? null;
  if (fpsAboveSource(15, src, o)) return { filter: "", progress: undefined, notes: [fpsNote(15, src!)] };
  return { filter: "fps=15,", progress: { by: "frames", fps: 15 }, notes: [] };
}


/**
 * docs/27 #7: Stream Deck screens don't show "Allow a higher frame rate" any more. A saved preset that has it on still
 * works (and still shows it, so it can be turned off).
 */
const HIDDEN_ABOVE_SOURCE = { ...aboveSourceFor("frameRate"), showIf: (o: OptionValues) => o.aboveSource === true };

/** docs/27 #7: a note for videos over a minute (all Stream Deck video tools). */
export const LONG_VIDEO_NOTE = "Long videos make very big files, and the Stream Deck app may cut them short. A short loop works best.";
const longNote = (probe: ProbeInfo | null): Notice[] => ((probe?.durationSec ?? 0) > 60 ? infoNotice(LONG_VIDEO_NOTE) : []);

/** Percent, rounded, at least 1. */
const pct = (f: number) => `${Math.max(1, Math.round(f * 100))}%`;

/** docs/27 #7: what Fit does to this video, in plain words (null when the shapes already match). */
export function fitNote(fit: string, v: { width: number | null; height: number | null } | null | undefined, w: number, h: number): string | null {
  if (!v?.width || !v.height) return null;
  const src = v.width / v.height;
  const dst = w / h;
  if (Math.abs(src / dst - 1) < 0.01) return null;
  const size = `Your ${v.width}×${v.height} video`;
  const wider = src > dst;
  if (fit === "show") {
    const bars = wider ? Math.floor((h - w / src) / 2) : Math.floor((w - h * src) / 2);
    return `${size} fits whole, with black bars ${wider ? "above and below" : "at the left and right"} (about ${bars} px each).`;
  }
  if (fit === "stretch") {
    const f = dst / src;
    const how = wider ? `${pct(1 - f)} narrower than it should` : f >= 1.5 ? `about ${f.toFixed(1)} times as wide as it should` : `${pct(f - 1)} wider than it should`;
    return `${size} is stretched to fill the screen: everything looks ${how}.`;
  }
  return `${size} fills the screen: about ${pct(wider ? 1 - dst / src : 1 - src / dst)} is cut off ${wider ? "at the left and right" : "at the top and bottom"}.`;
}

// ---------------- Screensaver ----------------

export const deckScreensaver: Recipe = {
  id: "deck-screensaver",
  section: "streamdeck",
  name: "Full-screen screensaver",
  shortName: "Screensaver",
  tagline: "One video across the whole screen while your Stream Deck is idle.",
  summary: "Turn a video into a looping full-screen Stream Deck screensaver (animated WebP).",
  help:
    "Scales the video to cover the screen and crops the center, at 15 fps, looping continuously, no sound. " +
    "15-key: 480×272 at quality 85. XL: 1024×600 at quality 65. Output: <name>_15Key_480x272_Screensaver.webp.",
  accepts: DECK_ACCEPTS,
  inputMode: "batch",
  defaultPattern: "{name}_{prefix}.{ext}",
  options: [
    {
      id: "device",
      type: "choice",
      label: "Device",
      display: "segmented",
      choices: [
        ["15", "15-key (MK.2)", "480×272"],
        ["xl", "XL (32-key)", "1024×600"],
      ],
      default: "15",
    },
    {
      id: "fps",
      type: "choice",
      label: "Frame rate",
      display: "list",
      choices: [
        ["15", "15 fps"],
        ["30", "30 fps", "Smoother, much bigger file"],
      ],
      default: "15",
      recommended: "15",
      help: "Never above your file's own frame rate: extra frames would only repeat pictures.",
    },
    {
      id: "fit",
      type: "choice",
      label: "Fit",
      display: "list",
      choices: [
        ["fill", "Fill the screen", "Crops the edges"],
        ["show", "Show everything", "Black bars"],
        ["stretch", "Stretch", "Changes the shape"],
      ],
      default: "fill",
      recommended: "fill",
    },
    HIDDEN_ABOVE_SOURCE,
  ],
  build(input, o, probe) {
    const s = SCREENSAVERS[o.device === "xl" ? "xl" : "15"];
    // 15 fps as before; 30 fps never above the file's own rate, whatever "Allow higher" says (docs/27 #7).
    const src = probe?.video?.fps ?? null;
    const thirty = o.fps === "30";
    const rate = thirty
      ? src && src > 0 && 30 > src * 1.05
        ? { filter: "", progress: undefined, notes: [fpsNote(30, src)] }
        : { filter: "fps=30,", progress: { by: "frames" as const, fps: 30 }, notes: [] }
      : deckRate(o, probe);
    const fit = o.fit === "show" ? "show" : o.fit === "stretch" ? "stretch" : "fill";
    const scale =
      fit === "show"
        ? `scale=${s.w}:${s.h}:force_original_aspect_ratio=decrease:flags=lanczos,pad=${s.w}:${s.h}:(ow-iw)/2:(oh-ih)/2:color=black,setsar=1`
        : fit === "stretch"
          ? `scale=${s.w}:${s.h}:flags=lanczos,setsar=1`
          : `scale=${s.w}:${s.h}:force_original_aspect_ratio=increase:flags=lanczos,crop=${s.w}:${s.h}`;
    // The defaults keep today's file name; other choices say so in the name, so they never count as "already done".
    const suffix = `${s.suffix}${thirty ? "_30fps" : ""}${fit === "show" ? "_Bars" : fit === "stretch" ? "_Stretch" : ""}`;
    return [
      {
        // SPS_15K_Looper_480x272.bat / SPS_XL_Looper_1024x600_FIXED.bat, without -y (Fill the screen, 15 fps).
        args: [
          "-i", input.path,
          "-vf", `${rate.filter}${scale}`,
          "-vcodec", "libwebp",
          "-lossless", "0",
          "-quality", String(s.quality),
          "-compression_level", "6",
          "-loop", "0",
          "-an",
        ],
        output: { prefix: suffix, ext: "webp" },
        progress: rate.progress,
        notices: [...infoNotice(fitNote(fit, probe?.video, s.w, s.h)), ...rate.notes.flatMap(infoNotice), ...longNote(probe)],
      },
    ];
  },
};

// ---------------- Key tiles ----------------

const profileChoices = DECK_PROFILES.map(
  (p) => [p.id, p.label, p.status !== "official" ? "Older layout" : p.device === "xl" ? "Elgato's official layout · recommended" : "Calibrated · recommended"] as [string, string, string],
);
/** The recommended layout for a device (an older layout's "Use …" fix goes there). */
const OFFICIAL = { "15": "15-calibrated", xl: "xl-official" } as const;

export const deckSliceKeys: Recipe = {
  id: "deck-slice-keys",
  section: "streamdeck",
  name: "Split a video across the keys",
  shortName: "Split across keys",
  tagline: "One video cut into a small animation for each key.",
  summary: "Cut a master video into one animated WebP per key (r1_c1.webp, r1_c2.webp...), lined up with the gaps between keys.",
  help:
    "Make the master at the profile's size (960×544 for the 15-key). Each key is a 144×144 crop at 15 fps, looping. " +
    "Other sizes are scaled to cover the master and center-cropped first. XL: 1536×900, Elgato's official layout (exactly 1.5 times the XL screensaver).",
  accepts: DECK_ACCEPTS,
  inputMode: "batch",
  defaultPattern: "{n}.{ext}",
  options: [
    {
      id: "profile",
      type: "choice",
      label: "Layout",
      choices: profileChoices,
      default: "15-calibrated",
      help: DECK_PROFILES.map((p) => `${p.label}: ${p.note}`).join("\n"),
    },
    HIDDEN_ABOVE_SOURCE,
  ],
  build(input, o, probe) {
    const p = deckProfile(String(o.profile));
    const rate = deckRate(o, probe);
    const { w, h } = p.canvas;
    const v = probe?.video;
    const notices: Notice[] = [];
    let fit = "";
    if (v && (v.width !== w || v.height !== h)) {
      fit = `scale=${w}:${h}:force_original_aspect_ratio=increase:flags=lanczos,crop=${w}:${h},`;
      notices.push(...infoNotice(`Your ${v.width}×${v.height} video is resized and cropped at the edges to fit ${w}×${h}.`));
    }
    notices.push(...rate.notes.flatMap(infoNotice), ...longNote(probe));
    if (p.status === "legacy") {
      notices.unshift({
        level: "warning",
        text: p.device === "xl" ? "The older layout may not line up on a real Stream Deck. Elgato's official layout fits better." : "The older layout may not line up on a real Stream Deck. The calibrated layout fits better.",
        fix: { label: p.device === "xl" ? "Use Elgato's layout" : "Use calibrated", set: { profile: OFFICIAL[p.device] } },
      });
    }
    const keys = keyRects(p);
    const folder = `${stem(input.path)}_${p.device === "xl" ? "XL" : "15Key"}_Keys${p.id.endsWith("-legacy") ? "_Legacy" : ""}`;
    return keys.map(
      (k): JobSpec => ({
        // The slicer BATs' per-key command, without -y.
        args: [
          "-i", input.path,
          "-vf", `${rate.filter}${fit}crop=${p.key}:${p.key}:${k.x}:${k.y}`,
          "-vcodec", "libwebp",
          "-lossless", "0",
          "-quality", String(p.tileQuality),
          "-loop", "0",
          "-an",
        ],
        output: { prefix: "", ext: "webp", n: `r${k.row}_c${k.col}`, subfolder: folder },
        progress: rate.progress,
        notices,
        note: `${keys.length} key tiles in ${folder}`,
        verify: keyCheck,
      }),
    );
  },
};

// ---------------- Single button ----------------

export const deckButton: Recipe = {
  id: "deck-button",
  section: "streamdeck",
  name: "Single animated button",
  shortName: "Button",
  tagline: "One animated picture for a single key.",
  summary: "Make one animated key image: 144×144 WebP at 15 fps, looping continuously or playing once and stopping.",
  help:
    "Loop continuously: <name>_Loop.webp. Play once and stop: <name>.webp. Stretch to square squeezes the whole video into 144×144; " +
    "Crop to square keeps the shape and cuts the sides instead. Keep animated keys under 1 MB (Elgato's advice).",
  accepts: DECK_ACCEPTS,
  inputMode: "batch",
  defaultPattern: "{name}_{prefix}.{ext}",
  options: [
    {
      id: "loop",
      type: "choice",
      label: "Playback",
      display: "segmented",
      choices: [
        ["forever", "Loop continuously"],
        ["once", "Play once and stop"],
      ],
      default: "forever",
    },
    {
      id: "fit",
      type: "choice",
      label: "Shape",
      display: "segmented",
      choices: [
        ["stretch", "Stretch to square", "Shows everything"],
        ["crop", "Crop to square", "Keeps proportions"],
      ],
      default: "stretch",
    },
    HIDDEN_ABOVE_SOURCE,
  ],
  build(input, o, probe) {
    const v = probe?.video;
    const rate = deckRate(o, probe);
    const warnings = [
      ...(o.fit !== "crop" && v?.width && v.height && v.width !== v.height
        ? [`Your ${v.width}×${v.height} video will be stretched to a square (choose Crop to square to avoid that).`]
        : []),
    ];
    const crop = o.fit === "crop" ? "crop='min(iw,ih)':'min(iw,ih)'," : "";
    const once = o.loop === "once";
    return [
      {
        // SPS_WebP_Button_LoopForever.bat / SPS_WebP_Button_PlayOnce.bat, without -y.
        args: ["-i", input.path, "-vf", `${rate.filter}${crop}scale=144:144:flags=lanczos`, "-c:v", "libwebp", "-lossless", "0", "-quality", "80", "-loop", once ? "1" : "0", "-an"],
        output: { prefix: once ? "" : "Loop", ext: "webp" },
        progress: rate.progress,
        warnings,
        notices: [...rate.notes.flatMap(infoNotice), ...longNote(probe)],
        verify: keyCheck,
      },
    ];
  },
};

// ---------------- Stencil ----------------

export function stencilJob(p: DeckProfile, style: string): JobSpec {
  const { w, h } = p.canvas;
  if (style === "white") {
    // SPS_XL_Stencil_1542x738_PROV.bat: white sheet, transparent key holes.
    const boxes = keyRects(p).map((k) => `drawbox=x=${k.x}:y=${k.y}:w=${k.size}:h=${k.size}:color=white@0:t=fill:replace=1`);
    return {
      args: ["-f", "lavfi", "-i", `color=c=white@1.0:s=${w}x${h}:d=1,format=rgba`, "-vf", boxes.join(","), "-frames:v", "1", "-c:v", "png"],
      output: { prefix: stencilName(p, "WhiteStencil"), ext: "png" },
      progress: { by: "time" },
    };
  }
  if (style === "template") {
    // SPS_XL_32Key_Template_Maker_FFmpeg_1488x720.bat: white page, black keys, no transparency.
    const boxes = keyRects(p).map((k) => `drawbox=x=${k.x}:y=${k.y}:w=${k.size}:h=${k.size}:color=black:t=fill`);
    return {
      args: ["-f", "lavfi", "-i", `color=c=white:s=${w}x${h}:d=1`, "-vf", `${boxes.join(",")},format=rgb24`, "-frames:v", "1", "-update", "1"],
      output: { prefix: stencilName(p, "Template"), ext: "png" },
      progress: { by: "time" },
    };
  }
  // SPS_15K_Stencil_960x544.bat.bat: transparent sheet, black bars over the gaps (keys stay clear).
  const bars = gapRects(p).map((b) => `drawbox=x=${b.x}:y=${b.y}:w=${b.w}:h=${b.h}:color=black@1:t=fill:replace=1`);
  return {
    args: ["-f", "lavfi", "-i", `color=c=black@0.0:s=${w}x${h}:d=1,format=rgba`, "-vf", bars.join(","), "-frames:v", "1", "-c:v", "png"],
    output: { prefix: stencilName(p, "Stencil"), ext: "png" },
    progress: { by: "time" },
  };
}

/** Names as the BATs write them for their own profile; the same scheme for the others. */
function stencilName(p: DeckProfile, kind: "Stencil" | "WhiteStencil" | "Template"): string {
  const size = `${p.canvas.w}x${p.canvas.h}`;
  if (p.id === "15-calibrated" && kind === "Stencil") return `StreamDeck_15Key_Screensaver_Stencil_${size}`;
  if (p.id === "xl-provisional" && kind === "WhiteStencil") return `StreamDeck_XL_32Key_Screensaver_PROVISIONAL_${size}_WhiteStencil`;
  if (p.id === "xl-legacy" && kind === "Template") return `SPS_XL_32Key_144px_Template_${size}`;
  const dev = p.device === "xl" ? "XL_32Key" : "15Key";
  // The 1542×738 layout keeps the file names it always had.
  const tag = p.id === "xl-provisional" ? "_PROVISIONAL" : p.status === "legacy" ? "_LEGACY" : "";
  return `StreamDeck_${dev}${tag}_${size}_${kind}`;
}

export const deckStencil: Recipe = {
  id: "deck-stencil",
  section: "streamdeck",
  name: "Stencil for After Effects",
  shortName: "Stencil",
  tagline: "Makes a see-through guide picture showing where each key sits, to design your video around.",
  summary: "Make a PNG overlay showing exactly where the keys are, to design a master video in After Effects.",
  help:
    "Black mask: transparent keys, black gaps (put it on top to see what each key shows). White stencil: white " +
    "sheet with transparent key holes, for calibration. Template: white page with black keys (the old template maker).",
  accepts: [],
  inputMode: "none",
  defaultPattern: "{prefix}.{ext}",
  options: [
    { id: "profile", type: "choice", label: "Layout", choices: profileChoices, default: "15-calibrated" },
    {
      id: "style",
      type: "choice",
      label: "Style",
      display: "segmented",
      choices: [
        ["mask", "Black mask", "Clear keys"],
        ["white", "White stencil", "Key holes"],
        ["template", "Template", "Black keys"],
      ],
      default: "mask",
    },
  ],
  build(input, o) {
    void input; // a stencil is made from nothing; the input only says where to save it
    return [stencilJob(deckProfile(String(o.profile)), String(o.style))];
  },
};
