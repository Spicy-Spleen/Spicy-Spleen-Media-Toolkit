// The wizard (spec "Wizard"): a second way into the same recipes. It asks at most four plain
// questions, then opens the normal tool screen with the options filled in and a one-line
// reason for each choice. It adds no encoding logic of its own: it only picks a recipe and
// option values. Pure, so every path can be tested.

import { recommendedLook } from "../recipes/compressHevc";
import type { EncoderId, OptionValues } from "../recipes/types";
import { languageName } from "./languages";
import type { ProbeInfo } from "./probe";

export interface WizardAnswer {
  value: string;
  label: string;
  hint?: string;
  /** A small heading the answer sits under (Start's first question: Video, Pictures and streaming, Files). */
  group?: string;
  /** The answer we really recommend: a small orange "Recommended" tag (docs/27 #3). At most one per question. */
  recommended?: boolean;
}

export interface WizardQuestion {
  id: string;
  text: string;
  /** A line under the question, e.g. the languages found in the files. */
  hint?: string;
  answers: WizardAnswer[];
}

export interface WizardResult {
  recipeId: string;
  /** The sidebar section that holds the tool. */
  section: "shrink" | "publish" | "streamdeck" | "transparent" | "audio" | "utilities";
  options: OptionValues;
  /** One line per choice, shown on the tool screen. */
  reasons: string[];
  /** Short name for a saved preset, e.g. "Anime, smallest". */
  suggestedName: string;
}

/**
 * The answer opens a screen that has no settings to fill in (docs/26 A): Clip Cutter (with the folder of the files
 * dropped on Start), Media Organizer (with those files) or Inspect (with the first one).
 */
export type WizardOpen = "clips" | "kodi" | "inspect";

export type WizardStep = { kind: "question"; question: WizardQuestion } | { kind: "result"; result: WizardResult } | { kind: "open"; screen: WizardOpen };

export interface WizardContext {
  /** GPU encoders that passed the hardware test here. */
  gpus: EncoderId[];
  /** Files dropped on the Start screen, once read (null while reading or unreadable). */
  probes: (ProbeInfo | null)[];
  /** Those files' paths (Change file type looks at their file types). */
  paths?: string[];
}

/** Which GPU "Done fast" uses when several passed: NVIDIA, then AMD, then Intel. */
export function fastGpu(gpus: EncoderId[]): EncoderId | null {
  return (["nvenc", "amf", "qsv"] as EncoderId[]).find((g) => gpus.includes(g)) ?? null;
}

// docs/26 A: eleven answers under three small headings, each with one short line under it.
const VIDEO = "Video";
const PICTURES = "Pictures and streaming";
const FILES = "Files";
const GOAL: WizardQuestion = {
  id: "goal",
  text: "What do you want to do?",
  answers: [
    { group: VIDEO, value: "shrink", label: "Make a video smaller", hint: "Save space, with a small loss of quality" },
    { group: VIDEO, value: "publish", label: "Prepare a video for upload", hint: "Discord, YouTube or anywhere else" },
    { group: VIDEO, value: "clips", label: "Cut the best parts from my clips", hint: "Sort many recordings and keep the good moments" },
    { group: VIDEO, value: "remux", label: "Change file type", hint: "MKV to MP4 and more. No loss of picture quality" },
    { group: VIDEO, value: "audio", label: "Work with a video's sound", hint: "Save, fix, replace or remove it" },
    { group: VIDEO, value: "subtitles", label: "Add or save subtitles", hint: "SRT files into or out of a video" },
    { group: PICTURES, value: "images", label: "Convert images", hint: "JPEG, PNG or WebP. Whole folders too" },
    { group: PICTURES, value: "deck", label: "Make something for a Stream Deck", hint: "Screensavers, buttons and key art" },
    { group: PICTURES, value: "transparent", label: "Make a see-through video for OBS", hint: "Stingers and overlays" },
    { group: FILES, value: "organize", label: "Organize TV episodes", hint: "Clean names for Kodi, Plex and Jellyfin" },
    { group: FILES, value: "unsure", label: "What is this file?", hint: "See what's inside a video or audio file" },
  ],
};

/** Languages found in the files, e.g. "Japanese, English". */
function languages(probes: (ProbeInfo | null)[], kind: "audio" | "subtitles"): string {
  const names = new Set<string>();
  let unknown = false;
  for (const p of probes) {
    for (const t of p?.[kind] ?? []) {
      const n = languageName(t.language);
      if (n) names.add(n);
      else unknown = true;
    }
  }
  return [...names, ...(unknown ? ["no language tag"] : [])].join(", ");
}

/** The tracks question is only worth asking when there is a choice to make. */
export function hasTrackChoice(probes: (ProbeInfo | null)[]): boolean {
  return probes.some((p) => p && (p.audio.length > 1 || p.subtitles.length > 0));
}

function shrinkStep(a: Record<string, string>, ctx: WizardContext): WizardStep {
  if (!a.content) {
    return {
      kind: "question",
      question: {
        id: "content",
        text: "What kind of video is it?",
        answers: [
          { value: "cartoon", label: "Animation or anime", hint: "Flat colors and clean lines shrink a lot" },
          { value: "video", label: "Live action", hint: "Camera footage, games, screen recordings" },
          { value: "unsure", label: "Not sure", hint: "Uses the safe general-purpose setting" },
        ],
      },
    };
  }
  const content = a.content === "cartoon" ? "cartoon" : "video";
  const gpu = fastGpu(ctx.gpus);
  // The same recommendation as Shrink's own Quality row (docs/34 C3).
  const best = recommendedLook({ content });
  const tip = (look: string) => (look === best ? ", recommended" : "");
  if (!a.look) {
    // "What matters more" (GPU or CPU) and "How should it look" are one question here, so the
    // whole path stays within four questions. "Done fast" takes the recommended step for the content
    // (docs/35); the other steps are one click away on the tool. Quality numbers are shown only in the
    // tool's Advanced options, not in the wizard.
    const answers: WizardAnswer[] = [
      { value: "smaller", label: "Smallest file", hint: "Slow but small", ...(best === "smaller" ? { recommended: true } : {}) },
      { value: "balanced", label: "Balanced", hint: "A little bigger, a little cleaner", ...(best === "balanced" ? { recommended: true } : {}) },
      { value: "higher", label: "Highest quality", hint: "Bigger files, finest detail" },
    ];
    if (gpu) answers.push({ value: "fast", label: "Done fast", hint: "Uses your graphics card: many times quicker, files often bigger" });
    return { kind: "question", question: { id: "look", text: gpu ? "What matters more?" : "How should it look?", answers } };
  }
  if (!a.tracks && hasTrackChoice(ctx.probes)) {
    const audio = languages(ctx.probes, "audio");
    const subs = languages(ctx.probes, "subtitles");
    return {
      kind: "question",
      question: {
        id: "tracks",
        text: "Which audio and subtitle tracks should the output keep?",
        hint: `Your files have audio in ${audio || "no tracks"}${subs ? `, subtitles in ${subs}` : ", no subtitles"}.`,
        answers: [
          { value: "main", label: "The main audio, plus subtitles", hint: "First audio track; subtitles kept where the file type allows" },
          { value: "english", label: "English only", hint: "English audio and English subtitles; asks per file if a file has none" },
          { value: "all", label: "Keep everything", hint: "Every audio track and every subtitle (may save as MKV)" },
          { value: "nosubs", label: "Main audio, no subtitles" },
        ],
      },
    };
  }

  const fast = a.look === "fast" && gpu !== null;
  const look = fast ? best : a.look;
  const encoder: EncoderId = fast ? gpu! : "cpu";
  const tracks = { main: ["first", "include"], english: ["english", "english"], all: ["all", "keepall"], nosubs: ["first", "none"] }[a.tracks ?? "main"] ?? ["first", "include"];
  const reasons = [
    a.content === "cartoon"
      ? "Animation: tuned for flat colors and sharp lines"
      : a.content === "unsure"
        ? "Not sure: uses the safe general-purpose setting (live action)"
        : "Live action: keeps more camera detail",
    fast
      ? `Done fast: uses your graphics card, at ${best === "balanced" ? "Balanced" : "Smallest"}, recommended; files are often bigger than with the CPU`
      : ({
          smaller: `Smallest file: CPU${tip("smaller")}`,
          balanced: `Balanced: CPU, a little bigger and a little cleaner${tip("balanced")}`,
          higher: "Highest quality: CPU, bigger files with the finest detail",
        }[look] ?? `Smallest file: CPU${tip("smaller")}`),
  ];
  if (a.tracks) {
    reasons.push(
      {
        main: "Main audio plus subtitles",
        english: "English audio and subtitles only; files without English will ask",
        all: "Every audio and subtitle track kept",
        nosubs: "Main audio only, no subtitles",
      }[a.tracks] ?? "Main audio plus subtitles",
    );
  }
  const kind = { cartoon: "Animation", video: "Live action", unsure: "Video" }[a.content] ?? "Video";
  const lookName = fast ? "fast" : ({ smaller: "smallest", balanced: "balanced", higher: "highest quality" }[look] ?? "smallest");
  return {
    kind: "result",
    result: {
      recipeId: "compress-hevc",
      section: "shrink",
      options: { content, quality: look, encoder, audio: tracks[0], subtitles: tracks[1] },
      reasons,
      suggestedName: `${kind}, ${lookName}`,
    },
  };
}

function deckStep(a: Record<string, string>): WizardStep {
  if (!a.device) {
    return {
      kind: "question",
      question: {
        id: "device",
        text: "Which Stream Deck model?",
        answers: [
          { value: "15", label: "15-key (MK.2)", hint: "5 × 3 keys" },
          { value: "xl", label: "32-key XL", hint: "8 × 4 keys" },
        ],
      },
    };
  }
  if (!a.make) {
    return {
      kind: "question",
      question: {
        id: "make",
        text: "What are you making?",
        answers: [
          { value: "screensaver", label: "A full-screen screensaver" },
          { value: "keys", label: "One video split across all the keys" },
          { value: "button", label: "A single animated button" },
          { value: "stencil", label: "A stencil for After Effects", hint: "Shows where the keys and gaps are" },
        ],
      },
    };
  }
  const xl = a.device === "xl";
  const dev = xl ? "XL" : "15-key";
  if (a.make === "button" && !a.loop) {
    return {
      kind: "question",
      question: {
        id: "loop",
        text: "How should it play?",
        answers: [
          { value: "forever", label: "Loop continuously" },
          { value: "once", label: "Play once and stop", hint: "Stays on its last frame" },
        ],
      },
    };
  }
  const profile = xl ? "xl-official" : "15-calibrated";
  const result = (recipeId: string, options: OptionValues, reasons: string[], suggestedName: string): WizardStep => ({
    kind: "result",
    result: { recipeId, section: "streamdeck", options, reasons, suggestedName },
  });
  switch (a.make) {
    case "screensaver":
      return result("deck-screensaver", { device: a.device === "xl" ? "xl" : "15" }, [xl ? "XL screensaver: 1024×600" : "15-key screensaver: 480×272"], `${dev} screensaver`);
    case "keys":
      return result(
        "deck-slice-keys",
        { profile },
        [xl ? "XL layout: make your video 1536×900 (Elgato's official layout); it's cut into 32 tiles that line up with the keys" : "15-key layout: make your video 960×544; it's cut into 15 tiles that line up with the keys"],
        `${dev} key tiles`,
      );
    case "stencil":
      return result(
        "deck-stencil",
        { profile, style: "mask" },
        [xl ? "XL: a black mask with clear keys, 1536×900, to lay over your design" : "15-key: a black mask with clear keys, to lay over your design"],
        `${dev} stencil`,
      );
    default:
      return result(
        "deck-button",
        { loop: a.loop === "once" ? "once" : "forever" },
        [a.loop === "once" ? "Plays once, then stops on its last frame" : "Loops continuously", "144×144, the same on every Stream Deck"],
        a.loop === "once" ? "Button, play once" : "Button, looping",
      );
  }
}

function audioStep(a: Record<string, string>): WizardStep {
  if (!a.need) {
    return {
      kind: "question",
      question: {
        id: "need",
        text: "What do you want to do with the sound?",
        answers: [
          { value: "extract", label: "Save it as an audio file", hint: "MP3 or M4A" },
          { value: "normalize", label: "Make MP3s louder or more even", hint: "Normalizes the volume" },
          { value: "repair", label: "Fix surround sound that drops out or drifts", hint: "Mixes it to clean stereo" },
          { value: "replace", label: "Replace it", hint: "Put another audio file on a finished MP4" },
          { value: "remove", label: "Remove the sound", hint: "Same video, no sound" },
          { value: "voice", label: "Give a voice an effect", hint: "Android, radio, swarm and more" },
        ],
      },
    };
  }
  const map: Record<string, [string, string, string]> = {
    extract: ["audio-extract", "Saves the sound as M4A (change to MP3 on the right if you prefer)", "Extract audio"],
    normalize: ["audio-normalize", "Measures each file, then evens out its loudness", "Even out MP3s"],
    repair: ["audio-repair-stereo", "Mixes the audio to clean stereo AAC", "Repair to stereo"],
    replace: ["audio-replace", "Drop the new audio file on each video's row", "Replace audio"],
    remove: ["audio-remove", "A copy without its sound: nothing re-encoded, same file type", "Remove sound"],
    voice: ["audio-voice-effects", "Android to start with: tick other effects on the right. Works best on a voice alone, without music", "Voice effect"],
  };
  const [recipeId, reason, name] = map[a.need] ?? map.extract;
  return { kind: "result", result: { recipeId, section: "audio", options: {}, reasons: [reason], suggestedName: name } };
}

function publishStep(a: Record<string, string>): WizardStep {
  if (!a.site) {
    return {
      kind: "question",
      question: {
        id: "site",
        text: "What is the video for?",
        // docs/26 C: the same order and names as the tool's "Made for".
        answers: [
          { value: "general", label: "Plays anywhere", hint: "High-quality H.264 MP4 for websites, phones and TVs. A few older devices may not play it." },
          { value: "size", label: "Under a size limit", hint: "For Discord, email and other sites with a limit. Choose one or type your own; the picture is made smaller when it has to be." },
          { value: "youtube", label: "YouTube", hint: "Only if YouTube rejects your file or it's too big" },
        ],
      },
    };
  }
  const map: Record<string, [string, string]> = {
    youtube: ["YouTube: YouTube's recommended upload settings, same size and frame rate", "YouTube upload"],
    general: ["Plays anywhere: a high-quality H.264 MP4 for websites, phones and TVs", "Plays anywhere"],
    size: ["Under a size limit: an MP4 that always ends under the limit (Discord free, 20 MB, to start)", "Under a size limit"],
  };
  const target = map[a.site] ? a.site : "general";
  return { kind: "result", result: { recipeId: "publish-upload", section: "publish", options: { target }, reasons: [map[target][0]], suggestedName: map[target][1] } };
}

function subtitlesStep(a: Record<string, string>): WizardStep {
  if (!a.subs) {
    return {
      kind: "question",
      question: {
        id: "subs",
        text: "What do you want to do with subtitles?",
        answers: [
          { value: "save", label: "Save them from a video", hint: "SRT files out of a video" },
          { value: "add", label: "Add them to a video", hint: "SRT files into an MKV or MP4" },
        ],
      },
    };
  }
  const add = a.subs === "add";
  return {
    kind: "result",
    result: add
      ? { recipeId: "subtitles-add", section: "utilities", options: {}, reasons: ["Add SRT files to each video's row; nothing else in the video changes"], suggestedName: "Add subtitles" }
      : { recipeId: "subtitles-extract", section: "utilities", options: {}, reasons: ["Saves every text subtitle track as its own .srt file"], suggestedName: "Save subtitles" },
  };
}

/**
 * Change file type (docs/26 A): never assumes the files are MKV. MP4 unless every file dropped on Start is already an
 * MP4, then MKV (MOV stays one click away on the tool).
 */
function remuxStep(ctx: WizardContext): WizardStep {
  const paths = ctx.paths ?? [];
  const allMp4 = paths.length > 0 && paths.every((p) => /\.(mp4|m4v)$/i.test(p));
  return {
    kind: "result",
    result: {
      recipeId: "change-container",
      section: "utilities",
      options: { target: allMp4 ? "mkv" : "mp4" },
      reasons: [
        allMp4
          ? "MKV: your files are already MP4, and MKV keeps every track. MOV is there for video editors"
          : "MP4: plays almost everywhere",
        "The picture is copied, not re-encoded, so it takes seconds and loses nothing",
      ],
      suggestedName: allMp4 ? "Change to MKV" : "Change to MP4",
    },
  };
}

/** The next question, or where the answers lead. `answers` maps question id → answer value. */
export function wizardStep(answers: Record<string, string>, ctx: WizardContext): WizardStep {
  switch (answers.goal) {
    case undefined:
      return { kind: "question", question: GOAL };
    case "shrink":
      return shrinkStep(answers, ctx);
    case "deck":
      return deckStep(answers);
    case "audio":
      return audioStep(answers);
    case "publish":
      return publishStep(answers);
    case "transparent":
      return {
        kind: "result",
        result: {
          recipeId: "transparent-webm",
          section: "transparent",
          options: {},
          reasons: ["Transparent WebM (VP9): what OBS uses for stingers and overlays", "Your video must already be see-through (for example an After Effects export with alpha). This doesn't remove a background"],
          suggestedName: "Transparent WebM",
        },
      };
    case "remux":
      return remuxStep(ctx);
    case "subtitles":
      return subtitlesStep(answers);
    case "images":
      return {
        kind: "result",
        result: {
          recipeId: "convert-images",
          section: "utilities",
          options: {},
          reasons: ["Choose JPEG, PNG or WebP and the size on the tool. Whole folders too"],
          suggestedName: "Convert images",
        },
      };
    case "clips":
      return { kind: "open", screen: "clips" };
    case "organize":
      return { kind: "open", screen: "kodi" };
    default:
      return { kind: "open", screen: "inspect" };
  }
}

/** The questions asked so far, in order (for Back). */
export function askedOrder(answers: Record<string, string>, ctx: WizardContext): string[] {
  const order: string[] = [];
  const partial: Record<string, string> = {};
  for (;;) {
    const step = wizardStep(partial, ctx);
    if (step.kind !== "question" || !(step.question.id in answers)) return order;
    order.push(step.question.id);
    partial[step.question.id] = answers[step.question.id];
  }
}
