// Transparent / OBS section: transparent WebM, ProRes 4444 with alpha, and stinger sound.
// Replaces Transparent_WebM_Converter.bat, Alpha_Video_DragDrop (1).bat,
// Combine_Transparent_Stinger_With_Audio.bat and the three Make_*Stinger* BATs.

import type { ProbeInfo } from "../shared/probe";
import { stem } from "../shared/output";
import { aboveSourceFor, aboveSourceOption, audioRate, fpsAboveSource, fpsNote, infoNotice } from "./sourceCaps";
import type { JobSpec, Notice, Recipe } from "./types";

/** Transparent_WebM_Converter.bat's file types (Alpha_Video_DragDrop takes the same). */
export const ALPHA_ACCEPTS = [
  "mov", "mp4", "mkv", "avi", "m4v", "mxf", "mpg", "mpeg", "mts", "m2ts", "ts", "flv", "wmv", "ogv", "3gp", "divx", "vob", "f4v",
  "rmvb", "asf", "webm",
];

/**
 * VP8 and VP9 keep their transparency in a side channel that FFmpeg's own decoder ignores: the
 * libvpx decoder must be named before -i or the alpha is lost (spec pitfall). Alpha_Video_DragDrop
 * did this; Transparent_WebM_Converter did not, so the app adds it there too.
 */
export function alphaDecoder(probe: ProbeInfo | null): string[] {
  const codec = probe?.video?.codec;
  return codec === "vp9" ? ["-c:v", "libvpx-vp9"] : codec === "vp8" ? ["-c:v", "libvpx"] : [];
}

const noAlphaWarning = (probe: ProbeInfo | null, what: string): Notice[] =>
  probe?.video && probe.video.alpha === false
    ? [
        {
          level: "warning",
          text: `This video has no transparency, so the ${what} will have a solid background.`,
          detail: "Start from a video exported with transparency (ProRes 4444, PNG frames or a transparent WebM).",
        },
      ]
    : [];

// ---------------- Transparent WebM ----------------

const CRF: Record<string, number> = { short: 16, general: 22, long: 30 };

export const transparentWebm: Recipe = {
  id: "transparent-webm",
  section: "transparent",
  name: "Transparent WebM (VP9)",
  shortName: "Transparent WebM",
  tagline: "Turns a see-through video into a WebM for OBS. It doesn't remove a background.",
  summary: "Make a WebM with a see-through background for OBS: stingers, overlays, alerts.",
  help:
    "VP9 video that keeps the transparency (quality-based: CRF, -b:v 0; careful encoding, cpu-used 1). The first audio track " +
    "becomes Opus 192k at half volume, full volume, or no audio. Output Transparent_<name>.webm.",
  accepts: ALPHA_ACCEPTS,
  inputMode: "batch",
  options: [
    {
      id: "quality",
      type: "choice",
      label: "Quality",
      display: "list",
      choices: [
        ["short", "Short stinger (best)", "CRF 16: a few seconds, so size hardly matters"],
        ["general", "General", "CRF 22: overlays and alerts"],
        ["long", "Long loop (smaller)", "CRF 30: minutes-long backgrounds"],
        ["custom", "Custom number"],
      ],
      default: "general",
      recommended: "general",
    },
    {
      id: "crf",
      type: "number",
      label: "Quality number (CRF)",
      min: 4,
      max: 63,
      step: 1,
      default: 22,
      showIf: (o) => o.quality === "custom",
      help: "Lower = better and bigger. 15-18 short stingers, 20-24 general, 28-32 long.",
    },
    {
      id: "audio",
      type: "choice",
      label: "Sound",
      display: "list",
      choices: [
        ["half", "Half volume", "Stinger sounds are often too loud next to your mic"],
        ["full", "Full volume"],
        ["none", "No sound"],
      ],
      default: "half",
    },
    aboveSourceOption,
  ],
  build(input, o, probe) {
    const crf = o.quality === "custom" ? Number(o.crf ?? 22) : (CRF[String(o.quality)] ?? 22);
    // Opus 192k, but never above the source track's own bitrate (stage 4).
    const r = o.audio === "none" ? { rate: "192k", note: null } : audioRate("192k", probe?.audio[0]?.bitRate, o);
    const audio =
      o.audio === "none"
        ? ["-an"]
        : ["-map", "0:a:0?", "-c:a", "libopus", "-b:a", r.rate, ...(o.audio === "full" ? [] : ["-af", "volume=0.50"])];
    return [
      {
        // Transparent_WebM_Converter.bat, plus the libvpx decoder for VP8/VP9 sources.
        args: [
          ...alphaDecoder(probe),
          "-i", input.path,
          "-map", "0:v:0",
          "-c:v", "libvpx-vp9",
          "-pix_fmt", "yuva420p",
          "-crf", String(crf),
          "-b:v", "0",
          "-deadline", "good",
          "-cpu-used", "1",
          "-auto-alt-ref", "0",
          ...audio,
        ],
        output: { prefix: "Transparent", ext: "webm" },
        notices: [...noAlphaWarning(probe, "WebM"), ...infoNotice(r.note)],
      },
    ];
  },
};

// ---------------- ProRes 4444 ----------------

export const alphaProres: Recipe = {
  id: "alpha-prores",
  section: "transparent",
  name: "ProRes 4444 with transparency",
  shortName: "ProRes 4444",
  tagline: "Turns a see-through video into a big file for video editors. It doesn't remove a background.",
  summary: "Turn a transparent video (e.g. a WebM) into ProRes 4444 for video editors that need it.",
  help:
    "ProRes 4444 (10-bit, with a 16-bit transparency channel) and uncompressed stereo 48 kHz sound, at 30 fps, 60 fps " +
    "or your file's own frame rate. Output ALPHA_<name>.mov. Big files: this is an editing format.",
  accepts: ALPHA_ACCEPTS,
  inputMode: "batch",
  options: [
    {
      id: "fps",
      type: "choice",
      label: "Frame rate",
      display: "segmented",
      choices: [
        ["30", "30 fps", "Most stingers"],
        ["60", "60 fps"],
        ["source", "Same as your file"],
      ],
      default: "30",
      help: "30 or 60 fps never go above your file's own frame rate (extra frames would only repeat pictures), unless Allow a higher frame rate than your file is on.",
    },
    aboveSourceFor("frameRate"),
  ],
  build(input, o, probe) {
    const chosen = String(o.fps ?? "30");
    // Never above the source's frame rate (stage 4): 60 fps from a 30 fps stinger doubles the size.
    const srcFps = probe?.video?.fps ?? null;
    const slower = chosen !== "source" && fpsAboveSource(Number(chosen), srcFps, o);
    const fps = slower ? "source" : chosen;
    return [
      {
        // Alpha_Video_DragDrop (1).bat.
        args: [
          ...alphaDecoder(probe),
          "-i", input.path,
          "-map", "0:v:0",
          "-vf", fps === "source" ? "null" : `fps=${fps}`,
          "-c:v", "prores_ks",
          "-profile:v", "4444",
          "-vendor", "apl0",
          "-pix_fmt", "yuva444p10le",
          "-alpha_bits", "16",
          "-map", "0:a:0?",
          "-c:a", "pcm_s16le",
          "-ar", "48000",
          "-ac", "2",
          "-map_metadata", "0",
        ],
        output: { prefix: "ALPHA", ext: "mov" },
        progress: fps === "source" ? undefined : { by: "frames", fps: Number(fps) },
        notices: [...noAlphaWarning(probe, "ProRes file"), ...infoNotice(slower ? fpsNote(Number(chosen), srcFps!) : null)],
      },
    ];
  },
};

// ---------------- Stinger: add a sound file ----------------

/** -c:v copy into WebM only works for these. */
const WEBM_VIDEO = new Set(["vp8", "vp9", "av1"]);

function webmVideoProblem(probe: ProbeInfo | null): string | null {
  const c = probe?.video?.codec;
  if (!probe) return null;
  if (!c) return "This file has no video.";
  return WEBM_VIDEO.has(c) ? null : `The video is ${c.toUpperCase()}, not VP9, so it can't be used here. Make a Transparent WebM of it first.`;
}

export const stingerAddAudio: Recipe = {
  id: "stinger-add-audio",
  section: "transparent",
  name: "Add a sound to a stinger",
  shortName: "Add sound",
  tagline: "Puts your own sound file on a WebM stinger. The picture stays the same.",
  summary: "Put a sound file on a transparent WebM stinger, keeping the picture (and its transparency) untouched.",
  help:
    "The video is copied, not re-encoded. The first track of the sound file becomes Opus 192k; it is padded with " +
    "silence or cut to the video's length. Output <name>_FINAL.webm.",
  accepts: ["webm"],
  inputMode: "pair",
  second: { label: "Sound file", accepts: ["wav", "mp3", "m4a", "aac", "flac", "ogg", "opus", "webm", "mka", "mp4", "mov", "mkv"] },
  defaultPattern: "{name}_{prefix}.{ext}",
  options: [],
  build(input, _o, probe) {
    const output = { prefix: "FINAL", ext: "webm" };
    const problem = webmVideoProblem(probe);
    if (problem) return [{ args: [], output, nothing: problem }];
    if (!input.second) return [{ args: [], output, warnings: ["Choose the sound file."], needs: ["second file"] }];
    return [
      {
        // Combine_Transparent_Stinger_With_Audio.bat (its fixed file names are this row's two files).
        args: [
          "-i", input.path,
          "-i", input.second,
          "-map", "0:v:0",
          "-map", "1:a:0",
          "-c:v", "copy",
          "-c:a", "libopus",
          "-b:a", "192k",
          "-af", "apad",
          "-map_metadata", "0",
          "-map_chapters", "-1",
          "-shortest",
        ],
        output,
        notices: [...noAlphaWarning(probe, "stinger"), ...infoNotice(probe?.audio.length ? "This stinger already has sound. The sound file you add replaces it." : null)],
        progress: { by: "time" },
      },
    ];
  },
};

// ---------------- Stinger: made-up sound (synthesised) ----------------

/** The BATs' fixed length (their stinger video is 3.008 s). */
export const STINGER_SECONDS = 3.008;
const num3 = (n: number) => String(Number(n.toFixed(3)));

/** Make_Dark_2D_Stinger_Audio.bat: the five generated inputs. d is the length (3.008 in the BAT). */
export function darkSources(d: number): string[] {
  return [
    `aevalsrc=exprs='(0.045+0.20*min(t/1.10\\,1))*((0.60*sin(2*PI*(74*t+23*t*t)))+(0.23*sin(2*PI*(148*t+46*t*t)))+(0.12*sin(2*PI*(296*t+92*t*t)))+(0.05*sin(2*PI*(592*t+184*t*t))))*(0.84+0.16*sin(2*PI*13*t))*between(t\\,0\\,1.22)':s=48000:d=${num3(d)}`,
    "anoisesrc=color=pink:amplitude=0.19:sample_rate=48000:duration=1.37",
    "aevalsrc=exprs='(1-exp(-120*t))*exp(-4.0*t)*(0.72*sin(2*PI*(128*t-46*t*t))+0.21*sin(2*PI*(200*t-82*t*t)))*(between(t\\,0\\,0.94))':s=48000:d=1.0",
    "aevalsrc=exprs='0.27*(1-exp(-85*t))*exp(-2.9*t)*sin(2*PI*(77*t-12*t*t))*between(t\\,0\\,1.36)':s=48000:d=1.45",
    "anoisesrc=color=white:amplitude=0.25:sample_rate=48000:duration=0.4",
  ];
}

/** Make_Dark_2D_Stinger_Audio.bat's mix; the final fade ends at the length (2.75 + 0.25 ≈ 3.008 in the BAT). */
export function darkFilter(d: number, out: string): string {
  return (
    "[1:a]highpass=f=52,lowpass=f=2200,afade=t=in:st=0:d=0.10,afade=t=out:st=1.05:d=0.18,volume=1.0[buzz];" +
    "[2:a]highpass=f=400,lowpass=f=3800,afade=t=in:st=0.05:d=0.94,afade=t=out:st=1.08:d=0.27,volume=0.40[swish];" +
    "[3:a]lowpass=f=2800,adelay=1110,volume=0.95[impact];" +
    "[4:a]lowpass=f=440,adelay=1110,volume=0.75[sub];" +
    "[5:a]highpass=f=150,lowpass=f=2400,afade=t=out:st=0:d=0.27,adelay=1110,volume=0.19[hit];" +
    "[buzz][swish][impact][sub][hit]amix=inputs=5:duration=longest:normalize=0,aecho=0.74:0.45:115|245|405:0.27|0.18|0.10," +
    `volume=2.65,alimiter=limit=0.89:attack=4:release=80,afade=t=out:st=${num3(d - 0.258)}:d=0.25,aresample=48000[${out}]`
  );
}

/** The two build-up BATs: their noise inputs and their mix (on [1:a], [2:a], with the Dark impact as [0:a]). */
export const BUILDUPS = {
  soft: {
    suffix: "SOFT_AIR",
    sources: [
      "anoisesrc=color=pink:amplitude=0.15:sample_rate=48000:duration=1.11:seed=3021",
      "anoisesrc=color=white:amplitude=0.12:sample_rate=48000:duration=1.11:seed=9017",
    ],
    filter:
      "[1:a]highpass=f=270,lowpass=f=1700,tremolo=f=2.15:d=0.17,afade=t=in:st=0.06:d=0.92:curve=hsin,afade=t=out:st=1.045:d=0.065,volume=1.35[softair];" +
      "[2:a]highpass=f=1900,lowpass=f=4800,tremolo=f=4.1:d=0.23,afade=t=in:st=0.35:d=0.61:curve=hsin,afade=t=out:st=1.045:d=0.065,volume=0.36[detail];" +
      "[softair][detail]amix=inputs=2:duration=longest:normalize=0,atrim=duration=1.11,asetpts=PTS-STARTPTS,aformat=sample_rates=48000:channel_layouts=stereo[intro];" +
      "[0:a]atrim=start=1.11,asetpts=PTS-STARTPTS,aresample=48000[tail];[intro][tail]concat=n=2:v=0:a=1[sfx]",
  },
  air: {
    suffix: "AIR_BUILD",
    sources: [
      "anoisesrc=color=pink:amplitude=0.20:sample_rate=48000:duration=1.11:seed=3021",
      "anoisesrc=color=white:amplitude=0.16:sample_rate=48000:duration=1.11:seed=9017",
    ],
    filter:
      "[1:a]highpass=f=180,lowpass=f=1400,afade=t=in:st=0.06:d=0.90,afade=t=out:st=1.015:d=0.095,volume=1.85[air];" +
      "[2:a]highpass=f=1250,lowpass=f=3600,afade=t=in:st=0.47:d=0.51,afade=t=out:st=1.015:d=0.095,volume=0.50[hiss];" +
      "[air][hiss]amix=inputs=2:duration=longest:normalize=0,volume=2.15,alimiter=limit=0.76:attack=5:release=50,atrim=duration=1.11,asetpts=PTS-STARTPTS,aformat=sample_rates=48000:channel_layouts=stereo[intro];" +
      "[0:a]atrim=start=1.11,asetpts=PTS-STARTPTS,aresample=48000[tail];[intro][tail]concat=n=2:v=0:a=1[sfx]",
  },
} as const;

/**
 * The build-up BATs ran on the Dark impact file and kept its sound after 1.11 s. The app does
 * both in one run: the Dark impact mix becomes [dark] and stands in for that file's [0:a];
 * the build-up's own noise inputs move to positions 6 and 7.
 */
export function chainedBuildup(filter: string, d: number): string {
  const moved = filter.replace(/\[1:a\]/g, "[6:a]").replace(/\[2:a\]/g, "[7:a]").replace(/\[0:a\]/g, "[dark]");
  return `${darkFilter(d, "dark")};${moved}`;
}

export const stingerSound: Recipe = {
  id: "stinger-sound",
  section: "transparent",
  // docs/25 step 1: shown as Add sound → "Built-in sound" (never the word "generated" on screen).
  // docs/27 #8: hidden for 1.0, like the other hidden tools; a saved preset still opens its tab.
  hidden: true,
  name: "Add a built-in sound to a stinger",
  shortName: "Built-in sound",
  summary: "Give a silent transparent stinger a ready-made whoosh-and-impact sound, made by FFmpeg: no sound file needed.",
  help:
    "Three ready-made sounds. Each builds up and ends in the same deep hit just after 1 second: Dark impact (a low buzz), " +
    "Soft air build-up (a gentle whoosh) and Air build-up (a stronger rushing whoosh). Made for stingers about 3 seconds long. " +
    "The picture is copied untouched. Also saves a WAV file to listen to.",
  accepts: ["webm"],
  inputMode: "batch",
  defaultPattern: "{prefix}.{ext}",
  options: [
    {
      id: "sound",
      type: "choice",
      label: "Sound",
      display: "list",
      choices: [
        ["dark", "Dark impact", "A low buzz builds up, then a deep boom that echoes. The most dramatic"],
        ["soft", "Soft air build-up", "A gentle whoosh builds up into the same boom. The calmest"],
        ["air", "Air build-up", "A stronger rushing whoosh into the same boom. More energy"],
      ],
      default: "dark",
      help: "All three end in the same deep hit just after 1 second; they differ in what builds up before it. A WAV file is also saved so you can listen to it (turn that off under More options).",
    },
    {
      id: "length",
      type: "choice",
      label: "Length",
      display: "segmented",
      choices: [
        ["bat", "3.008 s", "The length these sounds were made for"],
        ["video", "The video's length"],
      ],
      default: "bat",
      help: "The hit always lands at 1.11 s. A longer length only lets the echo ring out longer before the fade, so the sound suits stingers whose big moment comes about a second in; for other timings, choose My own sound file.",
    },
    {
      id: "preview",
      type: "toggle",
      label: "Also save a WAV file to listen to",
      default: true,
      advanced: true,
    },
  ],
  build(input, o, probe) {
    const kind = String(o.sound ?? "dark") as "dark" | "soft" | "air";
    const d = o.length === "video" && probe?.durationSec ? Number(probe.durationSec.toFixed(3)) : STINGER_SECONDS;
    const base = stem(input.path).replace(/_DARK_IMPACT$/i, "");
    const suffix = kind === "dark" ? "DARK_IMPACT" : BUILDUPS[kind].suffix;
    const problem = webmVideoProblem(probe);
    if (problem) return [{ args: [], output: { prefix: `${base}_${suffix}`, ext: "webm" }, nothing: problem }];

    const sources = kind === "dark" ? darkSources(d) : [...darkSources(d), ...BUILDUPS[kind].sources];
    const graph = kind === "dark" ? darkFilter(d, "sfx") : chainedBuildup(BUILDUPS[kind].filter, d);
    const inputs = ["-i", input.path, ...sources.flatMap((s) => ["-f", "lavfi", "-i", s]), "-filter_complex", graph];
    const notices = [...noAlphaWarning(probe, "stinger"), ...infoNotice(probe?.audio.length ? "This stinger already has sound. The new sound replaces it." : null)];
    const jobs: JobSpec[] = [
      {
        args: [
          ...inputs,
          "-map", "0:v:0",
          "-map", "[sfx]",
          "-c:v", "copy",
          "-c:a", "libopus",
          "-b:a", "192k",
          "-ar", "48000",
          "-ac", "2",
          "-metadata:s:v:0", "alpha_mode=1",
          "-t", num3(d),
        ],
        output: { prefix: `${base}_${suffix}`, ext: "webm" },
        progress: { by: "time" },
        label: "stinger",
        notices,
      },
    ];
    if (o.preview !== false) {
      // The BATs decoded the finished WebM to a WAV; the app writes the same sound straight
      // from the mix (no Opus step), which is what you hear in OBS minus the compression.
      jobs.push({
        args: [...inputs, "-map", "[sfx]", "-c:a", "pcm_s16le", "-ar", "48000", "-ac", "2", "-t", num3(d)],
        output: { prefix: `${base}_${suffix}_PREVIEW`, ext: "wav" },
        progress: { by: "time" },
        label: "WAV preview",
      });
    }
    return jobs;
  },
};
