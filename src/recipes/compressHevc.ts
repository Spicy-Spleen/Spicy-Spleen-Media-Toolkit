// Shrink a video: re-encode to HEVC. Replaces CPU_Cartoon/Video, NVENC_Cartoon/Video,
// Radeon_Cartoon/Video, Intel_Cartoon/video and CPU_Cartoon_Audio1-4_only.
//
// Owner's decision (2026-11-21): each BAT is the reference for its encoder's VIDEO settings
// (codec, quality, preset, tuning) and tests prove those are reproduced exactly. Audio and
// subtitle handling is the same on every encoder (as the CPU BATs do by default), instead of
// copying each BAT's differences.

import { channelsOf, clearerVoicesPan, CLIP_GUARD, codecName, FLOAT_MIX, isSurround, MP4_SAFE_AUDIO, opusPlan, stereoDownmixFilter } from "../shared/audioLayouts";
import { hasNvencBFrames } from "./pcLimits";
import { hvc1Encoded } from "../shared/hevcTag";
import { languageName } from "../shared/languages";
import { videoMap, type AudioTrack, type ProbeInfo, type SubtitleTrack } from "../shared/probe";
import { aboveSourceOption, aboveSourceWarning, audioRate, highestBps, infoNotice } from "./sourceCaps";
import { ENCODER_IDS, type EncoderId, type FileOptions, type JobSpec, type Notice, type OptionValues, type Recipe } from "./types";

type Content = "cartoon" | "video";
type Look = "smaller" | "balanced" | "higher";

/**
 * Quality numbers. CPU and NVIDIA: the same step looks about the same (docs/35, measured in docs/quality; live action on
 * games). CPU "smaller" is the BATs' value; NVIDIA's own BATs had 45 and 32, which looked worse than the CPU's. AMD and
 * Intel are not measured: the BATs' value, then the CPU's steps of 4.
 * cpu = CRF, nvenc = CQ, amf = QP for I-frames (P and B are +2 and +4, as in the BATs), qsv = global_quality.
 */
export const QUALITY: Record<EncoderId, Record<Content, Record<Look, number>>> = {
  cpu: { cartoon: { smaller: 34, balanced: 30, higher: 26 }, video: { smaller: 28, balanced: 24, higher: 20 } },
  nvenc: { cartoon: { smaller: 37, balanced: 33, higher: 29 }, video: { smaller: 29, balanced: 25, higher: 21 } },
  amf: { cartoon: { smaller: 34, balanced: 30, higher: 26 }, video: { smaller: 26, balanced: 22, higher: 18 } },
  qsv: { cartoon: { smaller: 34, balanced: 30, higher: 26 }, video: { smaller: 28, balanced: 24, higher: 20 } },
};

const QUALITY_NAME: Record<EncoderId, string> = { cpu: "CRF", nvenc: "CQ", amf: "QP", qsv: "global quality" };

/** Output name prefixes, as the BATs write them (Intel's BATs use upper-case INTEL_). */
const PREFIX: Record<EncoderId, string> = { cpu: "CPU", nvenc: "NVENC", amf: "Radeon", qsv: "INTEL" };

export const ENCODER_LABEL: Record<EncoderId, string> = { cpu: "CPU", nvenc: "NVIDIA", amf: "AMD Radeon", qsv: "Intel" };

const X265_PARAMS_VBV = "aq-mode=3:vbv-bufsize=30000:vbv-maxrate=30000:qcomp=0.7";
const X265_PARAMS_NO_VBV = "aq-mode=3:qcomp=0.7";

export const SHRINK_ACCEPTS = [
  "mp4", "ogm", "mkv", "avi", "mov", "flv", "webm", "m4v", "wmv", "mpg", "mpeg",
  "ogv", "3gp", "ts", "mts", "m2ts", "divx", "vob", "f4v", "rmvb", "asf",
];

const ENGLISH = new Set(["eng", "en", "english"]);
const isEnglish = (lang: string | null) => lang !== null && ENGLISH.has(lang.toLowerCase());

function encoderOf(o: OptionValues): EncoderId {
  return (ENCODER_IDS.includes(o.encoder as EncoderId) ? o.encoder : "cpu") as EncoderId;
}
function contentOf(o: OptionValues): Content {
  return o.content === "video" ? "video" : "cartoon";
}

/**
 * Advanced "Stereo size" (owner, 2026-11-25). Recommended = the BATs' rates (128k animation, 192k
 * live action); Smallest and Higher are one step either side.
 */
export const STEREO_SIZES: Record<Content, Record<"small" | "recommended" | "higher", string>> = {
  cartoon: { small: "96k", recommended: "128k", higher: "192k" },
  video: { small: "128k", recommended: "192k", higher: "256k" },
};

/** The stereo bitrate chosen (before the cap at the file's own). */
export function stereoRateOf(o: OptionValues): string {
  const sizes = STEREO_SIZES[contentOf(o)];
  return sizes[o.stereoBitrate as keyof typeof sizes] ?? sizes.recommended;
}

const kbpsText = (rate: string) => `${parseInt(rate, 10)} kb/s`;

/** The recommended step and starting choice, on every encoder (owner, docs/34 C3, docs/35): Smallest for animation, Balanced for live action. */
export const recommendedLook = (o: OptionValues): Look => (contentOf(o) === "video" ? "balanced" : "smaller");

/** What to do when the new file came out bigger than the original (docs/35 #4): the next smaller step, if there is one. */
export function smallerTip(o: OptionValues): string {
  switch (o.quality) {
    case "higher":
      return "Choose Balanced for a smaller file.";
    case "balanced":
      return "Choose Smallest for a smaller file.";
    case "custom":
      return "Choose a higher quality number for a smaller file.";
    default:
      return encoderOf(o) === "cpu" ? "Smallest is already the smallest step, so keep your original." : "Smallest on the CPU may come out smaller; if not, keep your original.";
  }
}

/** The next smaller step on the same card or CPU, for "Try again with …" (docs/36 #8); undefined when there is none. */
export function nextSmallerStep(o: OptionValues): JobSpec["tryAgain"] {
  const steps: [Look, string][] = [["higher", "Highest"], ["balanced", "Balanced"], ["smaller", "Smallest"]];
  const table = QUALITY[encoderOf(o)][contentOf(o)];
  const now = o.quality === "custom" ? Number(o.quality_number) : table[o.quality as Look];
  const next = steps.find(([look]) => table[look] > now); // a higher number = a smaller file
  return next && { label: next[1], set: { quality: next[0] } };
}

function qualityFor(o: OptionValues): number {
  const table = QUALITY[encoderOf(o)][contentOf(o)];
  const look = String(o.quality) as Look;
  return table[look] ?? table.smaller;
}

// ---------- video: copied from each encoder's BAT ----------

/**
 * HDR in, 10-bit out (owner, 2026-11-25): an HDR file (PQ/HDR10 or HLG) is encoded as 10-bit HEVC
 * (Main 10) so its colour tags (BT.2020, PQ, mastering display, MaxCLL), which FFmpeg copies
 * anyway, describe a picture that can hold them without banding. SDR files keep the BATs' 8-bit.
 * CPU x265 takes yuv420p10le (and picks Main 10 itself); the GPU encoders take p010le.
 */
export function pixFmtFor(enc: EncoderId, hdr: boolean): string {
  if (!hdr) return "yuv420p";
  return enc === "cpu" ? "yuv420p10le" : "p010le";
}

function videoArgs(o: OptionValues, q: number, hdr = false): string[] {
  const cartoon = contentOf(o) === "cartoon";
  switch (encoderOf(o)) {
    case "cpu": // CPU_Cartoon.bat / CPU_Video.bat
      return [
        "-c:v", "libx265",
        "-preset", String(o.preset ?? "slow"),
        "-crf", String(q),
        ...(cartoon ? ["-tune", "animation"] : []),
        "-x265-params", o.vbvCap === false ? X265_PARAMS_NO_VBV : X265_PARAMS_VBV,
      ];
    case "nvenc": // NVENC_Cartoon.bat / NVENC_Video.bat, plus the CPU's 30 Mb/s limit: without one NVIDIA stops at about 16 (docs/35)
      return [
        "-c:v", "hevc_nvenc", "-preset", "slow", "-rc", "vbr", "-cq", String(q), "-maxrate", "30M", "-bufsize", "30M",
        "-profile:v", hdr ? "main10" : "main", ...(hasNvencBFrames() ? ["-bf", "4"] : []), "-tune", "hq", "-spatial-aq", "1", "-aq-strength", cartoon ? "6" : "3",
      ];
    case "amf": // Radeon_Cartoon.bat / Radeon_Video.bat
      return [
        "-c:v", "hevc_amf", "-quality", cartoon ? "speed" : "balanced", "-rc", "cqp",
        "-qp_i", String(Math.min(q, 51)), "-qp_p", String(Math.min(q + 2, 51)), "-qp_b", String(Math.min(q + 4, 51)), // 51 is the highest QP FFmpeg accepts
        ...(hdr ? ["-profile:v", "main10"] : []),
      ];
    case "qsv": // Intel_Cartoon.bat / Intel_video.bat (untested on Intel hardware)
      return ["-c:v", "hevc_qsv", "-preset", "slow", "-global_quality", String(q), "-look_ahead", "1", ...(hdr ? ["-profile:v", "main10"] : [])];
  }
}

/** What the hardware test encodes with (docs/34 C2): Shrink's own video settings, so "Ready" means Shrink works. */
export const encoderTestArgs = (enc: EncoderId): string[] => {
  const o: OptionValues = { content: "cartoon", quality: "smaller", encoder: enc };
  return [...videoArgs(o, qualityFor(o)), "-pix_fmt", pixFmtFor(enc, false)];
};

// ---------- audio: the same on every encoder ----------
// Two separate questions: WHICH tracks (option "audio") and in WHAT FORMAT (option "audioFormat").

interface Part {
  args: string[];
  warnings: string[];
  needs: boolean;
  notices?: Notice[];
}

interface AudioSelection {
  /** The -map arguments, in the BATs' form where possible. */
  map: string[];
  /** The source tracks in output order; null when the file was not scanned. */
  tracks: AudioTrack[] | null;
  warnings: string[];
  needs: boolean;
  /** Why these tracks, shown on the row (only when the app chose by a rule). */
  reason?: string;
}

/** The language a track counts as: its tag, or the "label untagged audio as" language. */
function trackLanguage(t: AudioTrack, o: OptionValues): string | null {
  return t.language ?? (o.labelUntagged === true ? String(o.labelLanguage ?? "eng") : null);
}

function selectAudio(o: OptionValues, probe: ProbeInfo | null, file: FileOptions | undefined): AudioSelection {
  const all = probe?.audio ?? [];
  const pick = (idx: number[]): AudioSelection => ({
    map: idx.flatMap((i) => ["-map", `0:a:${i}?`]),
    tracks: probe ? idx.map((i) => all[i]).filter(Boolean) : null,
    warnings: [],
    needs: false,
  });

  // A choice made for this file alone wins.
  if (file?.audioTracks) return { ...pick(file.audioTracks), reason: "Chosen for this file" };

  switch (o.audio) {
    case "all":
      return { map: ["-map", "0:a?"], tracks: probe ? all : null, warnings: [], needs: false };

    case "english": {
      if (!probe || all.length === 0) return { map: ["-map", "0:a:0?"], tracks: probe ? [] : null, warnings: [], needs: false };
      const eng = all.find((t) => isEnglish(trackLanguage(t, o)));
      if (eng) return { ...pick([eng.index]), reason: `English audio (track ${eng.index + 1}${eng.title ? ` “${eng.title}”` : ""})` };
      // Its only track has no language: that one is used, silently (S11, owner 2026-11-25).
      if (all.length === 1 && all[0].language === null) return pick([0]);
      return { map: [], tracks: [], warnings: ["No English audio: pick a track below."], needs: true };
    }

    case "pick": {
      const picked = Array.isArray(o.audioPick) ? o.audioPick : [];
      if (picked.length === 0) return { map: [], tracks: [], warnings: ["No audio tracks picked: tick at least one."], needs: true };
      const missing = probe ? picked.filter((i) => i >= all.length) : [];
      if (missing.length) {
        return { map: [], tracks: [], warnings: [`This file has no audio track${missing.length > 1 ? "s" : ""} ${missing.map((i) => i + 1).join(", ")}: pick from its tracks below.`], needs: true };
      }
      return pick(picked);
    }

    default: // "first", as the CPU BATs do
      return { map: ["-map", "0:a:0?"], tracks: probe ? all.slice(0, 1) : null, warnings: [], needs: false };
  }
}

/** Codecs among the chosen tracks that MP4 cannot hold when copied unchanged. */
function codecsNeedingMkv(o: OptionValues, sel: AudioSelection): string[] {
  if (o.audioFormat !== "copy" || !sel.tracks) return [];
  return [...new Set(sel.tracks.map((t) => t.codec).filter((c) => !MP4_SAFE_AUDIO.has(c)))];
}

const TIMING_REPAIR = "aresample=async=1:first_pts=0";

function encodeAudio(o: OptionValues, sel: AudioSelection, mkv: boolean): Part {
  if (sel.map.length === 0) return { args: [], warnings: [], needs: false };
  const chosenStereo = stereoRateOf(o);
  const timing = o.timingRepair === true;
  const warnings: string[] = [];
  // Never above the source's own bitrate (stage 4). One -b:a covers every track, so it is capped
  // only when all of them are below it; per-track rates are capped track by track. The cap is an
  // info note; with "Allow a higher bitrate than your file" on, a stereo rate above the file's own is a
  // warning with "Use <the file's rate>" (owner, 2026-11-25).
  const notes = new Set<string>();
  const above = new Map<string, Notice>();
  const capped = (r: { rate: string; note: string | null }) => {
    if (r.note) notes.add(r.note);
    return r.rate;
  };
  const stereoRate = (sourceBps: number | null | undefined) => {
    const w = aboveSourceWarning(chosenStereo, sourceBps, o);
    if (w) above.set(w.text, w);
    return capped(audioRate(chosenStereo, sourceBps, o));
  };
  const stereoAll = () => stereoRate(highestBps(sel.tracks));
  let encode: string[];
  // Per-track formats need the file scan; without it, standard stereo is used.
  const format = sel.tracks ? String(o.audioFormat ?? "stereo") : "stereo";

  const anySurround = (sel.tracks ?? []).some((t) => isSurround(t.channels));
  // In a list that mixes surround and stereo files, say on the stereo ones what they get instead.
  if (sel.tracks?.length && !anySurround) {
    if (format === "dialogue") notes.add("This file is stereo, so Clearer voices can't be used. It stays standard stereo.");
    if (format === "surround") notes.add("This file has no surround audio, so it stays stereo.");
  }

  if (format === "copy") {
    encode = ["-c:a", "copy"];
    if (timing) warnings.push("Audio timing repair skipped: Keep original copies the audio unchanged, and the repair needs to re-process it.");
  } else if (format === "dialogue" || format === "surround" || (format === "stereo" && anySurround)) {
    encode = format === "surround" ? [] : ["-c:a", "aac", "-b:a", stereoAll(), "-ac", "2", "-ar", "48000"];
    sel.tracks!.forEach((t, j) => {
      const filters: string[] = [];
      if (format === "dialogue" || format === "stereo") {
        if (isSurround(t.channels)) {
          const names = channelsOf(t.channelLayout, t.channels);
          // Mix in floating point: integer sources (FLAC, PCM, many DTS/TrueHD decodes) would
          // otherwise be chopped flat where the speakers add up past full scale, before the
          // limiter can act (found by test/audio-check.js on a 24-bit FLAC source).
          if (names) filters.push(FLOAT_MIX, format === "dialogue" ? `${clearerVoicesPan(names)},${CLIP_GUARD}` : stereoDownmixFilter(names));
          else {
            // Unknown speaker layout: FFmpeg's own downmix, still clip-safe.
            filters.push(FLOAT_MIX, "aformat=channel_layouts=stereo", CLIP_GUARD);
            notes.add(`Track ${t.index + 1}: FFmpeg couldn't identify the speaker layout, so it used its standard stereo mix.`);
          }
        }
      } else if (isSurround(t.channels)) {
        // Opus in MKV (smaller at the same quality); AAC in MP4, and for layouts Opus refuses.
        // Never above the source track's own bitrate (unless Allow a higher bitrate than your file).
        const opus = mkv ? opusPlan(t.channelLayout, t.channels) : null;
        if (opus?.filter) filters.push(opus.filter);
        const rate = capped(audioRate(String(o.surroundBitrate ?? "256k"), t.bitRate, o, "Surround audio"));
        encode.push(`-c:a:${j}`, opus ? "libopus" : "aac", `-b:a:${j}`, rate, `-ar:a:${j}`, "48000");
      } else {
        encode.push(`-c:a:${j}`, "aac", `-b:a:${j}`, stereoRate(t.bitRate), `-ac:a:${j}`, "2", `-ar:a:${j}`, "48000");
      }
      if (timing) filters.push(TIMING_REPAIR);
      if (filters.length) encode.push(`-filter:a:${j}`, filters.join(","));
    });
  } else {
    // Standard stereo with no surround tracks (or an unscanned file): exactly the BATs' arguments.
    encode = ["-c:a", "aac", "-b:a", stereoAll(), "-ac", "2", "-ar", "48000"];
    if (timing) encode.push("-af", TIMING_REPAIR);
  }
  const notices: Notice[] = [...[...notes].flatMap(infoNotice), ...above.values()];

  // Fill in missing language tags only; a real tag is never overwritten.
  const labels: string[] = [];
  if (o.labelUntagged === true && sel.tracks) {
    sel.tracks.forEach((t, j) => {
      if (t.language === null) labels.push(`-metadata:s:a:${j}`, `language=${String(o.labelLanguage ?? "eng")}`);
    });
  }
  return { args: [...sel.map, ...encode, ...labels], warnings, needs: false, notices };
}

/**
 * The audio rate a Sound choice gives the files in the list, for the label: "· 96 kb/s (same as
 * your file)" when every file keeps its own lower rate, "· up to 128 kb/s" when files differ,
 * "· 128 kb/s" otherwise. Keep original has no rate, nor a choice none of the files can use.
 */
export function soundDetail(value: string, o: OptionValues, probes: ProbeInfo[]): string | null {
  if (value === "copy") return null;
  const surround = value === "surround";
  const chosen = surround ? String(o.surroundBitrate ?? "256k") : stereoRateOf(o);
  const rates: string[] = [];
  let lowered = false;
  for (const p of probes) {
    const sel = selectAudio({ ...o, audioFormat: value }, p, undefined);
    const tracks = (sel.tracks ?? []).filter((t) => !surround || isSurround(t.channels));
    if (!tracks.length) continue;
    const r = audioRate(chosen, highestBps(tracks), o);
    if (r.note) lowered = true;
    rates.push(r.rate);
  }
  // Files loaded but none has audio this choice uses (e.g. Surround on stereo files): no rate.
  if (!rates.length) return probes.length ? null : `· ${kbpsText(chosen)}`;
  const unique = [...new Set(rates)];
  if (unique.length > 1) return `· up to ${kbpsText(unique.sort((a, b) => parseInt(b, 10) - parseInt(a, 10))[0])}`;
  return lowered ? `· ${kbpsText(unique[0])} (same as your ${probes.length > 1 ? "files" : "file"})` : `· ${kbpsText(unique[0])}`;
}

// ---------- subtitles: the same on every encoder ----------

/** Subtitles MP4 can hold: text ones converted to mov_text. Picture ones are skipped with a warning. */
/** Subtitle arguments plus the tracks they put in the output, in output order. */
type SubPart = Part & { mapped?: SubtitleTrack[] };

function subsForMp4(chosen: SubtitleTrack[]): SubPart {
  const text = chosen.filter((s) => !s.imageBased);
  const warnings =
    text.length === chosen.length ? [] : [text.length === 0 ? "Picture subtitles, will be skipped" : "Some picture subtitles will be skipped"];
  if (text.length === 0) return { args: [], warnings, needs: false, mapped: [] };
  return { args: [...text.flatMap((s) => ["-map", `0:s:${s.index}`]), "-c:s", "mov_text"], warnings, needs: false, mapped: text };
}

/**
 * "-c:s copy" for MKV, except MP4/MOV text subtitles (mov_text): Matroska can't hold those, so each
 * becomes srt. The number after -c:s: is the track's place among the OUTPUT's subtitles.
 */
export function mkvSubtitleCodecs(mapped: SubtitleTrack[]): string[] {
  return ["-c:s", "copy", ...mapped.flatMap((s, i) => (s.codec === "mov_text" ? [`-c:s:${i}`, "srt"] : []))];
}

function subsForMkv(chosen: SubtitleTrack[]): SubPart {
  if (chosen.length === 0) return { args: [], warnings: [], needs: false, mapped: [] };
  return { args: [...chosen.flatMap((s) => ["-map", `0:s:${s.index}`]), ...mkvSubtitleCodecs(chosen)], warnings: [], needs: false, mapped: chosen };
}

export interface TrackChoiceInfo {
  tracks: number[];
  /** Plain-language reason shown on the row, so the user can see and change it. */
  reason: string;
}

/** A subtitle track has "many" lines when it looks like full dialogue rather than signs. */
const FULL_DIALOGUE_LINES = 100;
const FULL_TITLE = /\b(subtitles?|subs|full|dialogue|dialog)\b/i;

const describeSub = (s: SubtitleTrack) =>
  `track ${s.index + 1}${s.title ? ` “${s.title}”` : ""}${s.lines !== null ? `, ${s.lines} lines` : ""}`;

/**
 * "English only" subtitles. Fan releases often tag subtitles by the audio they go with, so:
 * - kept audio English → prefer an English signs-only track (the dub covers the dialogue);
 * - kept audio another language → prefer FULL subtitles: English-tagged ones, or, failing that,
 *   ones tagged with that audio's language whose title says "Subtitles" or that have many lines
 *   (e.g. "Subtitles [OZC]" tagged jpn, 224 lines = English dialogue for the Japanese audio).
 * Returns one track with the reason, or null when nothing fits (the row then asks).
 */
export function chooseEnglishSubtitles(subs: SubtitleTrack[], audioLang: string | null): TrackChoiceInfo | null {
  const text = subs.filter((s) => !s.imageBased);
  const pool = text.length ? text : subs;
  const byLines = (a: SubtitleTrack, b: SubtitleTrack) => (b.lines ?? 0) - (a.lines ?? 0);
  const engSigns = pool.filter((s) => isEnglish(s.language) && s.signsOnly).sort(byLines);
  const engFull = pool.filter((s) => isEnglish(s.language) && !s.signsOnly).sort(byLines);
  const audioName = languageName(audioLang) ?? "the";

  if (audioLang !== null && isEnglish(audioLang)) {
    if (engSigns[0]) return { tracks: [engSigns[0].index], reason: `Signs only (${describeSub(engSigns[0])}): the English audio covers the dialogue` };
    if (engFull[0]) return { tracks: [engFull[0].index], reason: `English subtitles (${describeSub(engFull[0])})` };
  } else {
    if (engFull[0]) return { tracks: [engFull[0].index], reason: `Full English subtitles for ${audioName} audio (${describeSub(engFull[0])})` };
    const likelyFull = pool
      .filter((s) => !s.signsOnly && s.language !== null && s.language === audioLang)
      .filter((s) => FULL_TITLE.test(s.title ?? "") || (s.lines ?? 0) >= FULL_DIALOGUE_LINES)
      .sort(byLines);
    if (likelyFull[0]) {
      const s = likelyFull[0];
      return {
        tracks: [s.index],
        reason: `Likely full English subtitles for the ${audioName} audio: ${describeSub(s)}, tagged ${languageName(s.language)} like the audio (fan releases often tag subtitles that way)`,
      };
    }
    if (engSigns[0]) return { tracks: [engSigns[0].index], reason: `Only English signs found (${describeSub(engSigns[0])}); no full subtitles` };
  }
  if (pool.length === 1 && pool[0].language === null) {
    return { tracks: [pool[0].index], reason: `Only subtitle track, no language tag (${describeSub(pool[0])})` };
  }
  return null;
}

function subtitlePart(o: OptionValues, probe: ProbeInfo | null, file: FileOptions | undefined, mkv: boolean, audioLang: string | null): SubPart & { choice?: TrackChoiceInfo } {
  const subs = probe?.subtitles ?? [];
  const pick = (idx: number[]) => subs.filter((s) => idx.includes(s.index));

  if (file?.subtitleTracks) return mkv ? subsForMkv(pick(file.subtitleTracks)) : subsForMp4(pick(file.subtitleTracks));

  switch (o.subtitles) {
    case "none":
      return { args: [], warnings: [], needs: false, mapped: [] };

    case "keepall":
      return mkv ? { args: ["-map", "0:s?", ...mkvSubtitleCodecs(subs)], warnings: [], needs: false, mapped: subs } : subsForMp4(subs);

    case "english": {
      if (subs.length === 0) return { args: [], warnings: [], needs: false };
      const choice = chooseEnglishSubtitles(subs, audioLang);
      if (!choice) return { args: [], warnings: ["No English subtitles: pick one below, or None."], needs: true };
      const part = mkv ? subsForMkv(pick(choice.tracks)) : subsForMp4(pick(choice.tracks));
      return { ...part, choice };
    }

    default: {
      // "include": all subtitles, converted for MP4 (the CPU BATs' -map 0:s? -c:s mov_text).
      if (mkv) return { args: ["-map", "0:s?", ...mkvSubtitleCodecs(subs)], warnings: [], needs: false, mapped: subs };
      if (!subs.some((s) => s.imageBased)) return { args: ["-map", "0:s?", "-c:s", "mov_text"], warnings: [], needs: false, mapped: subs };
      return subsForMp4(subs); // the BAT form would fail the whole job on picture subtitles
    }
  }
}

// ---------- stream titles and language tags ----------
// Owner (2026-11-21): never leave inaccurate titles. Every kept audio and video track gets a
// title generated from what was actually written ("English · Stereo AAC"); the container title
// is removed so players show the file name. "Keep original titles" (off) turns this off.

/** Words that describe a format, so a title containing them is about the old encoding. */
const FORMAT_WORDS =
  /(\b\d\.\d\b|stereo|mono|surround|\baac\b|opus|\bac-?3\b|e-?ac-?3|\bdts\b|truehd|atmos|flac|\bpcm\b|\bmp3\b|vorbis|kbps|kb\/s|\b\d+\s?ch\b|channels?|x26[45]|hevc|\bavc\b|h\.?26[45]|10.?bit|8.?bit|\b\d{3,4}p\b|\bbd\b|blu-?ray|web-?dl|webrip|remux|encode|\bass\b|\bssa\b|\bsrt\b|subrip|\bpgs\b|vobsub)/i;

function layoutWords(t: AudioTrack): string {
  if ((t.channels ?? 0) <= 1) return "Mono";
  if (t.channels === 2) return "Stereo";
  const layout = (t.channelLayout ?? "").replace(/\(.*\)/, "") || `${t.channels}ch`;
  return `${layout} Surround`;
}

/** What was written for this audio track, e.g. "Stereo AAC", "5.1 Surround Opus", "Stereo AAC, clearer voices". */
function writtenAudio(o: OptionValues, t: AudioTrack, mkv: boolean): string {
  const format = String(o.audioFormat ?? "stereo");
  if (format === "copy") return `${layoutWords(t)} ${codecName(t.codec)}`;
  if (format === "surround" && isSurround(t.channels)) {
    return `${layoutWords(t)} ${mkv && opusPlan(t.channelLayout, t.channels) ? "Opus" : "AAC"}`;
  }
  return format === "dialogue" && isSurround(t.channels) ? "Stereo AAC, clearer voices" : "Stereo AAC";
}

/**
 * The new title for an output audio track: "English · Stereo AAC". A title that described content
 * rather than format ("Director's commentary") is kept after it.
 */
export function audioTitle(o: OptionValues, t: AudioTrack, mkv: boolean): string {
  const lang = languageName(trackLanguage(t, o));
  const parts = [lang, writtenAudio(o, t, mkv)].filter(Boolean) as string[];
  if (t.title && !FORMAT_WORDS.test(t.title)) parts.push(t.title);
  return parts.join(" · ");
}

/** "HEVC · 1448×1080" */
function videoTitle(v: NonNullable<ProbeInfo["video"]>): string {
  return v.width && v.height ? `HEVC · ${v.width}×${v.height}` : "HEVC";
}

/** Subtitle titles describe content ("Signs [OZC]") and stay, unless they name a format. */
function subtitleTitle(s: SubtitleTrack): string | null {
  if (s.title && !FORMAT_WORDS.test(s.title)) return null; // keep as is
  const lang = languageName(s.language);
  return [lang, s.signsOnly ? "Signs" : "Subtitles"].filter(Boolean).join(" · ");
}

/**
 * Per-stream tags for the output:
 * - language tags written as ISO 639-2 codes when the file used another form ("English" → eng),
 *   since MP4 silently drops anything else (always, also with "Keep original titles");
 * - titles regenerated from what was written, container title removed (unless keepTitles).
 */
function streamMetadata(o: OptionValues, probe: ProbeInfo | null, sel: AudioSelection, subs: SubtitleTrack[] | null, mkv: boolean): string[] {
  if (!probe) return [];
  const out: string[] = [];
  const titles = o.keepTitles !== true;
  const v = probe.video;
  if (titles && probe.title) out.push("-metadata", "title=");
  if (v) {
    if (v.language && v.languageRaw !== v.language) out.push("-metadata:s:v:0", `language=${v.language}`);
    if (titles) out.push("-metadata:s:v:0", `title=${videoTitle(v)}`);
  }
  if (!sel.needs && sel.tracks) {
    sel.tracks.forEach((t, j) => {
      if (t.language && t.languageRaw !== t.language) out.push(`-metadata:s:a:${j}`, `language=${t.language}`);
      if (titles) out.push(`-metadata:s:a:${j}`, `title=${audioTitle(o, t, mkv)}`);
    });
  }
  (subs ?? []).forEach((s, k) => {
    if (s.language && s.languageRaw !== s.language) out.push(`-metadata:s:s:${k}`, `language=${s.language}`);
    const title = titles ? subtitleTitle(s) : null;
    if (title !== null) out.push(`-metadata:s:s:${k}`, `title=${title}`);
  });
  return out;
}

// ---------- the recipe ----------

export const compressHevc: Recipe = {
  id: "compress-hevc",
  section: "compress",
  name: "Shrink",
  summary: "Make big videos small. Re-encodes to HEVC (H.265) for much smaller files.",
  help:
    "Pick Animation for cartoons and anime: flat colors and hard lines compress very well, so a high " +
    "quality number (34 on the CPU) still looks clean. Live action needs a lower number (24). A lower number means " +
    "a better picture and a bigger file. CPU usually gives the smallest files; GPU is much faster, with often bigger files.",
  accepts: SHRINK_ACCEPTS,
  inputMode: "batch",
  options: [
    {
      id: "content",
      type: "choice",
      label: "Content",
      display: "segmented",
      choices: [
        ["cartoon", "Animation"],
        ["video", "Live action"],
      ],
      default: "cartoon",
      help: "Animation: cartoons and anime (flat colors, hard lines) compress very well, so they use a higher quality number. Live action: camera footage, which needs a lower number to keep detail.",
    },
    {
      id: "quality",
      type: "choice",
      label: "Quality",
      display: "segmented",
      choices: [
        // docs/26 D: the words changed (Smaller → Smallest, Higher → Highest); the ids and values did not.
        ["smaller", "Smallest", "Smallest file"],
        ["balanced", "Balanced", "Bigger, cleaner"],
        ["higher", "Highest", "Biggest, finest"],
        ["custom", "Custom"],
      ],
      choicesFrom: (o) => [
        ["smaller", "Smallest", recommendedLook(o) === "smaller" ? "Smallest file, recommended" : "Smallest file"],
        ["balanced", "Balanced", recommendedLook(o) === "balanced" ? "Cleaner, recommended" : "Bigger, cleaner"],
        ["higher", "Highest", "Biggest, finest"],
        ["custom", "Custom"],
      ],
      default: "smaller",
      defaultFrom: recommendedLook,
      help:
        "Smallest: the smallest files, recommended for animation. Balanced: recommended for live action, which loses more " +
        "detail when it is made very small. Balanced and Highest give a better picture and bigger files. " +
        "Quality numbers for Smallest / Balanced / Highest: CPU 34/30/26 for animation, 28/24/20 for live action; NVIDIA 37/33/29 " +
        "and 29/25/21, matched to look about the same as the CPU; AMD 34/30/26 and 26/22/18, Intel 34/30/26 and 28/24/20, not measured.",
    },
    {
      id: "encoder",
      type: "encoder",
      label: "Processing",
      default: "cpu",
      help: "CPU usually gives the smallest files but is slower. GPU is much faster, with often bigger files. GPU appears only if the hardware test passed.",
    },
    {
      id: "audio",
      type: "choice",
      label: "Audio tracks",
      choices: [
        ["first", "First track"],
        ["english", "English only"],
        ["all", "Keep all"],
        ["pick", "Pick tracks"],
      ],
      default: "first",
      help: "Audio is converted to stereo AAC (128k animation, 192k live action) on every encoder, never above your file's own audio bitrate.",
    },
    {
      id: "audioPick",
      type: "trackList",
      kind: "audio",
      label: "Tracks",
      default: [],
      showIf: (o) => o.audio === "pick",
      help: "Track numbers found by the file scan. Files missing a picked track ask you to choose.",
    },
    {
      id: "subtitles",
      type: "choice",
      label: "Subtitles",
      choices: [
        ["include", "Include"],
        ["english", "English only"],
        ["keepall", "Keep all as-is"],
        ["none", "None"],
      ],
      default: "include",
      help:
        "Include converts text subtitles for MP4 (picture subtitles are skipped). Keep all as-is copies every " +
        "subtitle unchanged and saves those files as MKV when MP4 cannot hold them.",
    },
    {
      id: "audioFormat",
      type: "choice",
      label: "Sound",
      display: "list",
      choices: [
        ["stereo", "Stereo", "Best for TV speakers and headphones"],
        ["dialogue", "Clearer voices", "If dialogue is hard to hear"],
        ["surround", "Surround, smaller", "For home theater, keeps all speakers"],
        ["copy", "Keep original", "No change, largest"],
      ],
      default: "stereo",
      recommended: "stereo",
      requires: { dialogue: "surroundAudio", surround: "surroundAudio" },
      detail: soundDetail,
      help:
        "Stereo mixes surround down to two channels, including the bass (LFE) channel, without clipping. Clearer voices does the same but keeps the " +
        "center (dialogue) channel louder. Surround keeps every speaker: AAC in MP4, Opus in MKV. " +
        "Keep original copies the audio unchanged.",
    },
    {
      id: "stereoBitrate",
      type: "choice",
      label: "Stereo size",
      advanced: true,
      stacked: true,
      display: "segmented",
      showIf: (o) => o.audioFormat !== "copy",
      // The screen shows the kb/s for the chosen content (choicesFrom); these labels are for the guide.
      choices: [
        ["small", "Smallest", "96 kb/s animation, 128 kb/s live action"],
        ["recommended", "Recommended", "128 kb/s animation, 192 kb/s live action"],
        ["higher", "Higher", "192 kb/s animation, 256 kb/s live action"],
      ],
      choicesFrom: (o) => {
        const s = STEREO_SIZES[contentOf(o)];
        return [
          ["small", kbpsText(s.small), "Smallest"],
          ["recommended", kbpsText(s.recommended), "Recommended"],
          ["higher", kbpsText(s.higher), "Higher"],
        ];
      },
      default: "recommended",
      note: (o) => (o.aboveSource === true ? null : "Never above your file's own audio bitrate: a 96 kb/s track stays at 96."),
      help:
        "Bitrate for stereo audio, including surround mixed down to stereo and Clearer voices. Recommended: 128 kb/s for animation, " +
        "192 kb/s for live action.",
    },
    {
      id: "surroundBitrate",
      type: "choice",
      label: "Surround size",
      advanced: true,
      display: "segmented",
      showIf: (o) => o.audioFormat === "surround",
      choices: [
        ["192k", "192 kb/s", "Smallest"],
        ["256k", "256 kb/s", "Recommended"],
        ["320k", "320 kb/s"],
        ["384k", "384 kb/s"],
      ],
      default: "256k",
      note: (o) =>
        (o.container === "mkv"
          ? "Saved as Opus in MKV."
          : "Saved as AAC in MP4. Choose MKV under File type for Opus, which is smaller at the same quality.") +
        (o.aboveSource === true ? "" : " Never above the source track's own bitrate: a 192 kb/s track stays at 192."),
      help: "Bitrate for each surround track. Stereo tracks in the same files keep the normal stereo bitrate.",
    },
    {
      id: "labelUntagged",
      type: "toggle",
      label: "Language for unlabeled audio",
      advanced: true,
      default: false,
      help: 'Gives audio tracks that have no language set (or "undetermined") the language you choose, so players and "English only" can find them. A track that already has a language is never changed.',
    },
    {
      id: "labelLanguage",
      type: "choice",
      label: "Language",
      advanced: true,
      showIf: (o) => o.labelUntagged === true,
      choices: [
        ["eng", "English"],
        ["jpn", "Japanese"],
        ["spa", "Spanish"],
        ["fre", "French"],
        ["ger", "German"],
        ["ita", "Italian"],
        ["por", "Portuguese"],
        ["kor", "Korean"],
        ["chi", "Chinese"],
        ["rus", "Russian"],
      ],
      default: "eng",
      help: 'With English chosen, "English only" also counts untagged tracks as English.',
    },
    {
      id: "chapters",
      type: "toggle",
      label: "Keep chapters",
      advanced: true,
      default: true,
      note: (o) =>
        o.chapters === false
          ? "Chapter marks (Opening, Part 1...) are left out."
          : "Chapter marks are kept. In MP4 they are stored as a small extra text track, which file reports list as a data stream.",
      help: "Keeps chapter marks so players can skip to Opening, Part 1 and so on.",
    },
    {
      id: "keepTitles",
      type: "toggle",
      label: "Keep original titles",
      advanced: true,
      default: false,
      note: (o) =>
        o.keepTitles === true
          ? "Titles are copied unchanged, even ones that no longer describe the file."
          : "Tracks get new titles from what was written (e.g. English · Stereo AAC); the file's own title is removed so players show the file name.",
      help: "Off: titles always match the new file. On: your file's titles are copied as they are.",
    },
    {
      id: "quality_number",
      type: "number",
      label: "Quality number",
      labelFrom: (o) => `Quality number (${QUALITY_NAME[encoderOf(o)]})`,
      min: 0,
      max: 51,
      step: 1,
      advanced: true,
      defaultFrom: qualityFor,
      overrides: { option: "quality", value: "custom", resetOn: ["encoder", "content"], line: "Lower = better picture, bigger file." },
      help:
        "Lower = better picture, bigger file. Each encoder has its own scale (CPU: CRF, NVIDIA: CQ, AMD: QP, Intel: global quality), " +
        "so the same number looks different on each. Typing a number switches Quality to Custom.",
    },
    {
      id: "preset",
      type: "choice",
      label: "Encoding speed",
      advanced: true,
      showIf: (o) => encoderOf(o) === "cpu",
      choices: [
        ["ultrafast", "Ultrafast"],
        ["superfast", "Superfast"],
        ["veryfast", "Very fast"],
        ["faster", "Faster"],
        ["fast", "Fast"],
        ["medium", "Medium"],
        ["slow", "Slow (default)"],
        ["slower", "Slower"],
        ["veryslow", "Very slow"],
      ],
      default: "slow",
      help: "How hard the CPU works to save space. Slower settings make smaller files at the same quality but take longer. Slow is recommended.",
    },
    {
      id: "vbvCap",
      type: "toggle",
      label: "Limit data spikes (30 Mb/s)",
      advanced: true,
      showIf: (o) => encoderOf(o) === "cpu",
      default: true,
      help: "Keeps short, very busy moments under 30 Mb/s so older TVs, phones and slow network drives play them smoothly (x265's VBV setting). Turn it off only to squeeze out a little more quality in very fast-moving scenes, for playback on a computer.",
    },
    {
      id: "timingRepair",
      type: "toggle",
      label: "Audio timing repair",
      advanced: true,
      default: false,
      help: 'Only for audio that drifts or drops out. It stretches or squeezes the sound to match the video\'s timing (FFmpeg\'s aresample=async=1), which can add tiny glitches to healthy files, so leave it off otherwise.',
    },
    {
      id: "container",
      type: "choice",
      label: "File type",
      advanced: true,
      stacked: true,
      choices: [
        ["mp4", "MP4 (plays on more devices)"],
        ["mkv", "MKV (keeps every subtitle)"],
      ],
      default: "mp4",
      help: "MKV can hold picture subtitles (PGS, DVD) and every subtitle format unchanged.",
    },
    aboveSourceOption,
  ],

  build(input, o, probe): JobSpec[] {
    const enc = encoderOf(o);
    const q = typeof o.quality_number === "number" ? o.quality_number : qualityFor(o);
    const hdr = probe?.video?.hdr === true;

    const sel = selectAudio(o, probe, input.fileOptions);

    // MKV when chosen, when copied audio is a codec MP4 cannot hold, or when "Keep all as-is"
    // meets subtitles MP4 cannot hold.
    let mkv = o.container === "mkv";
    const warnings: string[] = [];
    const infos: string[] = [];
    const audioCodecs = mkv ? [] : codecsNeedingMkv(o, sel);
    if (audioCodecs.length) {
      mkv = true;
      infos.push(`Saved as MKV: MP4 doesn't support the original ${audioCodecs.map(codecName).join(" and ")} audio.`);
    }
    const subsInFile = probe?.subtitles ?? [];
    const keepAllNeedsMkv =
      !mkv && o.subtitles === "keepall" && !input.fileOptions?.subtitleTracks && subsInFile.some((s) => s.codec !== "mov_text");
    if (keepAllNeedsMkv) {
      mkv = true;
      infos.push("Saved as MKV: MP4 doesn't support these subtitles as they are.");
    }

    const audio = sel.needs ? { args: [], warnings: [], needs: true } : encodeAudio(o, sel, mkv);
    const audioLang = sel.tracks?.[0] ? trackLanguage(sel.tracks[0], o) : null;
    const subs = subtitlePart(o, probe, input.fileOptions, mkv, audioLang);
    const needs: ("audio" | "subtitles")[] = [];
    if (audio.needs) needs.push("audio");
    if (subs.needs) needs.push("subtitles");

    // Styled (ASS/SSA) subtitles need their font attachments. In MKV the fonts are copied along
    // (other attachments, e.g. an archive, are not). In MP4 the styling is lost, so suggest MKV.
    const styled = (subs.mapped ?? []).some((s) => s.codec === "ass" || s.codec === "ssa");
    const fonts = (probe?.attachments ?? []).filter((a) => a.isFont);
    const copiesSubs = subs.args.includes("copy");
    const fontArgs = mkv && copiesSubs && styled ? fonts.flatMap((a) => ["-map", `0:t:${a.index}`]) : [];
    // Owner, 2026-11-25: a warning with a fix. In MKV, Include and Keep all as-is both copy the
    // styled subtitles and their fonts, so "Use MKV" only changes the file type.
    const subNotices: Notice[] = [];
    if (!mkv && styled && fonts.length) {
      subNotices.push({
        level: "warning",
        text: "Styled subtitles (ASS with fonts) lose their styling in MP4; MKV keeps it.",
        fix: { label: "Use MKV", set: { container: "mkv" } },
      });
    }

    return [
      {
        args: [
          "-i", input.path,
          "-map", videoMap(probe),
          ...videoArgs(o, q, hdr),
          ...audio.args,
          ...subs.args,
          ...fontArgs,
          ...streamMetadata(o, probe, sel, subs.mapped ?? null, mkv),
          "-map_metadata", "0",
          "-map_chapters", o.chapters === false ? "-1" : "0",
          "-pix_fmt", pixFmtFor(enc, hdr),
          ...(mkv ? [] : [...hvc1Encoded("mp4"), "-movflags", "+faststart"]),
        ],
        output: { prefix: `${PREFIX[enc]}_${contentOf(o) === "cartoon" ? "Cartoon" : "Video"}`, ext: mkv ? "mkv" : "mp4" },
        warnings: [...warnings, ...sel.warnings, ...audio.warnings, ...subs.warnings],
        notices: [...infos.flatMap(infoNotice), ...(audio.notices ?? []), ...subNotices],
        needs,
        ifBigger: smallerTip(o),
        tryAgain: nextSmallerStep(o),
        choices: {
          ...(sel.reason ? { audio: { tracks: (sel.tracks ?? []).map((t) => t.index), reason: sel.reason } } : {}),
          ...(subs.choice ? { subtitles: subs.choice } : {}),
        },
      },
    ];
  },
};
