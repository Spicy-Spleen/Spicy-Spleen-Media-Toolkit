// Audio section: extract, normalise, repair to stereo, replace.
// Replaces Audio_Extract_1/2(M4A).bat, Audio_Extractor_MP3.bat, Extract_All_To_MP3.bat,
// MP3_Loudness_Normalizer.bat, Repair_Downmix_To_Stereo.bat and Replace_Audio_In_MP4.bat.
// For stereo (or unscanned) tracks the arguments are each BAT's; differences are commented.

import { hvc1Copied } from "../shared/hevcTag";
import { channelsOf, FLOAT_MIX, isSurround, stereoDownmixFilter } from "../shared/audioLayouts";
import { videoMap, type ProbeInfo } from "../shared/probe";
import { SHRINK_ACCEPTS } from "./compressHevc";
import { aboveSourceOption, audioRate, infoNotice } from "./sourceCaps";
import { lostDataNotice } from "./dataTracks";
import type { FileOptions, JobSpec, NumberOption, OptionValues, Recipe, ToggleOption } from "./types";

/**
 * Audio-only files: the source's chapters (which the BATs copied, as a data stream) are left out
 * by default (owner, 2026-11-21); Advanced "Keep chapters" puts them back.
 */
const keepChaptersOption: ToggleOption = {
  id: "keepChapters",
  type: "toggle",
  label: "Keep chapters",
  advanced: true,
  default: false,
  help: "Copies the video's chapter marks into the audio file. Off by default: most audio players ignore them.",
};
const chapterArgs = (o: OptionValues) => (o.keepChapters === true ? [] : ["-map_chapters", "-1"]);

const trackOption: NumberOption = {
  id: "track",
  type: "number",
  label: "Audio track",
  min: 1,
  max: 32,
  step: 1,
  default: 1,
  help: "Which audio track to use (1 = first). Files without that track ask you to choose.",
};

interface TrackPick {
  index: number;
  /** The chosen track's bitrate (bits/s), when the scan knows it. */
  bitRate?: number | null;
  surroundNames: string[] | null;
  warnings: string[];
  needs: boolean;
  choice?: { tracks: number[]; reason: string };
  /** The user picked "No audio" for this file: there is nothing to make, so the file is skipped with this reason. */
  skip?: string;
}

/** The audio track for this file: its own choice, else the Track setting; asks when missing. */
function pickTrack(o: OptionValues, probe: ProbeInfo | null, file: FileOptions | undefined, verb = "extract"): TrackPick {
  const own = file?.audioTracks?.[0];
  if (file?.audioTracks && file.audioTracks.length === 0) {
    return { index: 0, surroundNames: null, warnings: [], needs: false, skip: `"No audio" is picked for this file, so there is no sound to ${verb}. Choose a track for it, or take it off the list.` };
  }
  const index = own ?? Math.max(0, Number(o.track ?? 1) - 1);
  const tracks = probe?.audio ?? [];
  if (probe && tracks.length === 0) return { index, surroundNames: null, warnings: [`This file has no audio to ${verb}.`], needs: true };
  if (probe && index >= tracks.length) return { index, surroundNames: null, warnings: [`This file has no audio track ${index + 1}: pick from its tracks below.`], needs: true };
  const t = tracks[index];
  const surroundNames = t && isSurround(t.channels) ? channelsOf(t.channelLayout, t.channels) : null;
  const choice = probe && tracks.length > 1 ? { tracks: [index], reason: own !== undefined ? "Chosen for this file" : `Track ${index + 1} (the Audio track setting)` } : undefined;
  return { index, bitRate: t?.bitRate ?? null, surroundNames, warnings: [], needs: false, choice };
}

/** The approved stereo downmix (LFE -6 dB, clip-safe) for a surround track, as in Shrink. */
const stereoFilter = (names: string[]) => `${FLOAT_MIX},${stereoDownmixFilter(names)}`;

function needsOnly(p: TrackPick): JobSpec[] {
  // Nothing can be built until the user picks a track; the row shows the menu.
  return [{ args: [], output: { prefix: "", ext: "m4a" }, warnings: p.warnings, needs: ["audio"] }];
}

// ---------------- Extract ----------------

export const audioExtract: Recipe = {
  id: "audio-extract",
  section: "audio",
  name: "Extract audio",
  shortName: "Extract",
  tagline: "Saves a video's sound as an audio file.",
  summary: "Save the sound of a video as an audio file: M4A (AAC) or MP3.",
  help:
    "M4A keeps the track's channels (5.1 stays 5.1) as AAC 192k, 48 kHz: Audio_<name>.m4a. MP3 is stereo, 192k, " +
    "48 kHz: <name>.mp3 next to the video. Surround tracks are mixed to stereo for MP3 the same way as Shrink.",
  accepts: SHRINK_ACCEPTS,
  inputMode: "batch",
  options: [
    {
      id: "format",
      type: "choice",
      label: "File type",
      display: "segmented",
      choices: [
        ["m4a", "M4A (AAC)", "Keeps channels"],
        ["mp3", "MP3", "Plays almost anywhere"],
      ],
      default: "m4a",
    },
    trackOption,
    keepChaptersOption,
    aboveSourceOption,
  ],
  build(input, o, probe) {
    const t = pickTrack(o, probe, input.fileOptions);
    if (t.skip) return [{ args: [], output: { prefix: o.format === "mp3" ? "" : "Audio", ext: o.format === "mp3" ? "mp3" : "m4a" }, nothing: t.skip }];
    if (t.needs) return needsOnly(t);
    const map = ["-map", `0:a:${t.index}?`];
    // 192k, but never above the track's own bitrate (stage 4).
    const r = audioRate("192k", t.bitRate, o);
    const warnings = t.warnings;
    const notices = infoNotice(r.note);
    if (o.format === "mp3") {
      // Audio_Extractor_MP3.bat / Extract_All_To_MP3.bat: -vn -c:a libmp3lame -b:a 192k -ar 48000 -> <name>.mp3.
      // Difference: the BATs have no -map, so FFmpeg picks the track with the most channels;
      // the app uses the chosen track (first by default).
      const surround = t.surroundNames ? ["-filter:a:0", stereoFilter(t.surroundNames), "-ac", "2"] : [];
      return [
        {
          args: ["-i", input.path, "-vn", ...map, "-c:a", "libmp3lame", "-b:a", r.rate, "-ar", "48000", ...surround, ...chapterArgs(o)],
          output: { prefix: "", ext: "mp3" },
          progress: { by: "time" },
          warnings,
          notices,
          choices: t.choice ? { audio: t.choice } : undefined,
        },
      ];
    }
    // Audio_Extract_1(M4A).bat (track 1) / Audio_Extract_2(M4A).bat (track 2), exactly.
    return [
      {
        args: ["-i", input.path, "-vn", ...map, "-c:a", "aac", "-b:a", r.rate, "-ar", "48000", ...chapterArgs(o)],
        output: { prefix: "Audio", ext: "m4a" },
        progress: { by: "time" },
        warnings,
        notices,
        choices: t.choice ? { audio: t.choice } : undefined,
      },
    ];
  },
};

// ---------------- Normalise ----------------

const LOUDNORM = "loudnorm=I=-16:TP=-1:LRA=11";
const MEASURED = "__MEASURED__";

export const audioNormalize: Recipe = {
  id: "audio-normalize",
  section: "audio",
  name: "Even out MP3 loudness",
  shortName: "Normalize MP3",
  tagline: "Makes MP3s play at the same loudness.",
  summary: "Make MP3s play at the same loudness, so you don't have to touch the volume between them. Results go into a Normalized folder.",
  help:
    "Brings every file to the same loudness (-16 LUFS, a common level for podcasts and music; peaks kept under -1 dB) with FFmpeg's " +
    "loudnorm. Accurate measures each file first and then applies one even correction, which sounds more natural; off adjusts as it goes.",
  accepts: ["mp3"],
  inputMode: "batch",
  defaultPattern: "{name}.{ext}",
  options: [
    {
      id: "accurate",
      type: "toggle",
      label: "Accurate (two passes)",
      default: true,
      help: "On (default): measure each file first, then apply one even correction. Off: one faster pass that adjusts as it goes, which can make quiet and loud parts more alike. Accurate takes about twice as long.",
    },
    aboveSourceOption,
  ],
  build(input, o, probe) {
    // 192k, but never above the MP3's own bitrate (stage 4).
    const r = audioRate("192k", probe?.audio[0]?.bitRate, o);
    const filter = o.accurate !== false ? `${LOUDNORM}:linear=true:${MEASURED}` : `${LOUDNORM}:linear=true`;
    return [
      {
        // MP3_Loudness_Normalizer.bat: -af loudnorm=... -ar 48000 -b:a 192k -> Normalized\<name>.mp3.
        args: ["-i", input.path, "-af", filter, "-ar", "48000", "-b:a", r.rate],
        output: { prefix: "", ext: "mp3", subfolder: "Normalized" },
        progress: { by: "time" },
        notices: infoNotice(r.note),
        measure:
          o.accurate !== false
            ? { args: ["-i", input.path, "-af", `${LOUDNORM}:print_format=json`, "-f", "null", "-"], placeholder: MEASURED }
            : undefined,
      },
    ];
  },
};

// ---------------- Repair / downmix to stereo ----------------

export const audioRepair: Recipe = {
  id: "audio-repair-stereo",
  section: "audio",
  name: "Repair audio to stereo",
  shortName: "Repair to stereo",
  tagline: "Fixes surround sound that drops out or drifts. Saves a clean stereo audio file.",
  summary: "Fix surround audio that drops out or drifts: a clean stereo AAC with the timing repaired.",
  help:
    "Takes one audio track, mixes it to stereo AAC 128k 48 kHz and repairs its timing " +
    '(aresample=async=1:first_pts=0): RepairedStereo_<name>.m4a. Surround tracks use the same stereo mix as Shrink.',
  accepts: SHRINK_ACCEPTS,
  inputMode: "batch",
  options: [trackOption, keepChaptersOption, aboveSourceOption],
  build(input, o, probe) {
    const t = pickTrack(o, probe, input.fileOptions, "repair");
    if (t.skip) return [{ args: [], output: { prefix: "RepairedStereo", ext: "m4a" }, nothing: t.skip }];
    if (t.needs) return needsOnly(t);
    const r = audioRate("128k", t.bitRate, o); // never above the track's own bitrate (stage 4)
    // Repair_Downmix_To_Stereo.bat exactly (its typed track prompt is the Track setting).
    const repair = "aresample=async=1:first_pts=0";
    const af = t.surroundNames ? `${stereoFilter(t.surroundNames)},${repair}` : repair;
    return [
      {
        args: ["-i", input.path, "-map", `0:a:${t.index}`, "-vn", "-c:a", "aac", "-b:a", r.rate, "-ac", "2", "-ar", "48000", "-af", af, ...chapterArgs(o)],
        output: { prefix: "RepairedStereo", ext: "m4a" },
        progress: { by: "time" },
        warnings: t.warnings,
        notices: infoNotice(r.note),
        choices: t.choice ? { audio: t.choice } : undefined,
      },
    ];
  },
};

// ---------------- Replace ----------------

export const audioReplace: Recipe = {
  id: "audio-replace",
  section: "audio",
  name: "Replace the audio in an MP4",
  shortName: "Replace audio",
  tagline: "Puts another audio file on a finished MP4.",
  summary: "Swap the sound of a finished MP4 for another audio file, without re-encoding anything.",
  help:
    "Keeps the video and subtitles, takes the first track of the audio file you choose for each video, and copies " +
    "both unchanged: ReplacedAudio_<name>.mp4. The audio should be AAC, MP3 or AC3 for MP4 players.",
  accepts: ["mp4", "m4v", "mov"],
  inputMode: "pair",
  second: { label: "Replacement audio", accepts: ["m4a", "aac", "mp3", "ac3", "eac3", "wav", "flac", "opus", "ogg", "mka", "mp4"] },
  options: [],
  build(input, _o, probe) {
    if (!input.second) {
      return [{ args: [], output: { prefix: "ReplacedAudio", ext: "mp4" }, warnings: ["Choose the replacement audio file."], needs: ["second file"] }];
    }
    const ext = input.second.toLowerCase().split(".").pop() ?? "";
    const warnings = ["wav", "flac", "opus", "ogg"].includes(ext) ? [`.${ext} audio may not play from an MP4 on all devices; M4A/AAC is safest`] : [];
    return [
      {
        // Replace_Audio_In_MP4.bat exactly (its typed audio path is the per-file choice).
        args: [
          "-i", input.path,
          "-i", input.second,
          "-map", videoMap(probe),
          "-map", "1:a:0",
          "-map", "0:s?",
          "-map_metadata", "0",
          "-map_chapters", "0",
          "-c:v", "copy",
          "-c:a", "copy",
          "-c:s", "copy",
          ...hvc1Copied(probe?.video, "mp4"),
          "-movflags", "+faststart",
        ],
        output: { prefix: "ReplacedAudio", ext: "mp4" },
        warnings,
      },
    ];
  },
};

// ---------------- Remove sound ----------------

/**
 * Remove sound (docs/25 step 3): the same file without its sound tracks. Nothing is re-encoded; video, subtitles,
 * chapters, fonts and cover art are copied. Data tracks are left out (in MP4 they break FFmpeg's writer), with the
 * same note as Add subtitles; a timecode or the chapters come back by themselves (src/recipes/dataTracks.ts).
 */
export const audioRemove: Recipe = {
  id: "audio-remove",
  section: "audio",
  name: "Remove the sound from a video",
  shortName: "Remove sound",
  tagline: "Makes a copy of a video with no sound.",
  summary: "Make a copy of a video without its sound. Nothing is re-encoded: same picture, same file type, takes seconds.",
  help:
    "Takes out every sound track and copies everything else as it is: video, subtitles, chapters, fonts and cover art. " +
    "The copy is NoSound_<name>, the same file type, beside your file. A file without sound is skipped.",
  accepts: SHRINK_ACCEPTS,
  inputMode: "batch",
  options: [],
  build(input, _o, probe) {
    const ext = input.path.toLowerCase().split(".").pop() ?? "mp4";
    const output = { prefix: "NoSound", ext };
    if (probe && probe.audio.length === 0) return [{ args: [], output, nothing: "This file has no sound, so there is nothing to remove." }];
    const mp4 = ["mp4", "m4v", "mov"].includes(ext);
    const notices = [lostDataNotice(probe)].filter((n): n is NonNullable<typeof n> => n !== null);
    const n = probe?.audio.length ?? 0;
    return [
      {
        args: ["-i", input.path, "-map", "0", "-map", "-0:a", "-map", "-0:d?", "-c", "copy", ...hvc1Copied(probe?.video, ext, true), ...(mp4 ? ["-movflags", "+faststart"] : [])],
        output,
        notices: notices.length ? notices : undefined,
        note: n ? `${n} sound track${n === 1 ? "" : "s"} removed` : undefined,
      },
    ];
  },
};
