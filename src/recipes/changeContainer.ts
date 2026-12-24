// Utilities: change container (MP4 / MKV / MOV) without re-encoding the video.
// Replaces Remux_MKV_to_MP4.bat: target MP4 with no subtitles (or an unscanned file) gives the
// BAT's arguments exactly.
// Improvements (owner, 2026-11-21):
// - text subtitles become MP4/MOV text (the BAT's -c copy fails on ASS/SRT); picture subtitles
//   are left out with a note. MKV keeps every subtitle as it is, plus the fonts styled (ASS)
//   subtitles need.
// - audio MP4/MOV cannot hold (DTS, TrueHD, Vorbis, PCM...) is converted to AAC, keeping its
//   channels (5.1 stays 5.1 at the default surround bitrate); the video is never re-encoded.

import { codecName, isSurround, MP4_SAFE_AUDIO } from "../shared/audioLayouts";
import { hvc1Copied } from "../shared/hevcTag";
import { videoMap, type ProbeInfo } from "../shared/probe";
import { aboveSourceOption, audioRate, infoNotice } from "./sourceCaps";
import type { Notice, OptionValues, Recipe } from "./types";

/** Copied as they are into MP4/MOV, but some players struggle; a notice only. */
const MP4_OK_BUT_LIMITED = new Set(["opus", "flac"]);
const SURROUND_AAC = "256k"; // the default "Surround size"
const STEREO_AAC = "192k";

const ACCEPTS = ["mkv", "mp4", "m4v", "mov", "webm", "avi", "ts", "m2ts", "mts", "flv", "wmv", "mpg", "mpeg", "vob", "ogv", "3gp"];

const orList = (xs: string[]) => [...new Set(xs)].join(" or ");

/** MOV copies PCM as it is, but FFmpeg's MOV writer rejects Opus and FLAC (O3). */
const isMov = (type: string) => type === "MOV";
const keptAsIs = (codec: string, type: string) =>
  MP4_SAFE_AUDIO.has(codec) || (isMov(type) ? codec.startsWith("pcm_") : MP4_OK_BUT_LIMITED.has(codec));

/** Video codecs FFmpeg's writer refuses to copy into each target (checked with FFmpeg itself). */
const VIDEO_NAME: Record<string, string> = {
  wmv1: "WMV", wmv2: "WMV", wmv3: "WMV", vc1: "WMV", msmpeg4v1: "MS-MPEG4", msmpeg4v2: "MS-MPEG4", msmpeg4v3: "MS-MPEG4",
  flv1: "FLV", theora: "Theora", vp8: "VP8", vp9: "VP9", huffyuv: "HuffYUV", cinepak: "Cinepak", rawvideo: "uncompressed", prores: "ProRes", svq1: "Sorenson",
};
const NOT_IN_MP4 = new Set(["wmv1", "wmv2", "wmv3", "vc1", "msmpeg4v1", "msmpeg4v2", "msmpeg4v3", "flv1", "theora", "vp8", "huffyuv", "cinepak", "rawvideo", "prores", "svq1"]);
const NOT_IN_MOV = new Set(["vp8", "vp9"]);

function audioFixes(probe: ProbeInfo | null, o: OptionValues, type: string): { args: string[]; notices: string[]; capped: string[] } {
  const args: string[] = [];
  const notices: string[] = [];
  const capped: string[] = [];
  const converted: string[] = [];
  const toAlac: string[] = [];
  (probe?.audio ?? []).forEach((a, j) => {
    if (keptAsIs(a.codec, type)) return;
    if (isMov(type) && a.codec === "flac") {
      args.push(`-c:a:${j}`, "alac"); // lossless stays lossless
      toAlac.push("FLAC");
      return;
    }
    // Never above the source track's own bitrate (stage 4; Allow a higher bitrate than your file turns it off).
    const r = audioRate(isSurround(a.channels) ? SURROUND_AAC : STEREO_AAC, a.bitRate, o, `Audio track ${j + 1}`);
    if (r.note) capped.push(r.note);
    args.push(`-c:a:${j}`, "aac", `-b:a:${j}`, r.rate);
    converted.push(codecName(a.codec));
  });
  if (converted.length) notices.push(`${type} doesn't support ${orList(converted)} audio, so it's converted to AAC. The video is unchanged.`);
  if (toAlac.length) notices.push(`${type} doesn't support FLAC audio, so it's converted to ALAC (still lossless). The video is unchanged.`);
  const limited = isMov(type) ? [] : (probe?.audio ?? []).filter((a) => MP4_OK_BUT_LIMITED.has(a.codec)).map((a) => codecName(a.codec));
  if (limited.length) notices.push(`${[...new Set(limited)].join(" and ")} audio kept: some TVs and older devices may not play it.`);
  return { args, notices, capped };
}

export const changeContainer: Recipe = {
  id: "change-container",
  section: "utilities",
  name: "Same picture, different file type. Takes seconds.",
  shortName: "Change file type",
  tagline: "Same picture, different file type. Takes seconds.",
  summary: "Put video into MP4, MKV or MOV without re-encoding it: same picture, in a file type more devices or editors accept.",
  help:
    "Copies the video unchanged. MP4/MOV: text subtitles become MP4 text, picture subtitles (PGS, DVD) are left out, " +
    "and audio those files cannot hold (DTS, TrueHD, Vorbis) is converted to AAC with the same channels. MKV keeps " +
    "everything as it is. Takes seconds, not minutes.",
  accepts: ACCEPTS,
  inputMode: "batch",
  options: [
    {
      id: "target",
      type: "choice",
      label: "Change to",
      display: "segmented",
      choices: [
        ["mp4", "MP4", "Plays almost anywhere"],
        ["mkv", "MKV", "Keeps everything"],
        ["mov", "MOV", "For editors"],
      ],
      default: "mp4",
    },
    aboveSourceOption,
  ],
  build(input, o, probe) {
    const target = String(o.target ?? "mp4");
    const args = ["-i", input.path, "-map", videoMap(probe), "-map", "0:a?"];
    const warnings: string[] = [];
    const pictureSubs: Notice[] = [];
    const subs = probe?.subtitles ?? [];
    const type = target === "mov" ? "MOV" : "MP4";

    if (target === "mkv") {
      // MKV holds every subtitle and audio format; styled (ASS) subtitles also need their fonts.
      // mov_text (MP4/MOV text) can't go into MKV as it is: those tracks become srt.
      args.push("-map", "0:s?", "-c", "copy", ...subs.flatMap((s, i) => (s.codec === "mov_text" ? [`-c:s:${i}`, "srt"] : [])));
      const fonts = (probe?.attachments ?? []).filter((a) => a.isFont);
      if (subs.some((s) => s.codec === "ass" || s.codec === "ssa")) args.push(...fonts.flatMap((a) => ["-map", `0:t:${a.index}`]));
      return [{ args, output: { prefix: "remux", ext: "mkv" }, warnings }];
    }

    // MP4 / MOV
    const text = subs.filter((s) => !s.imageBased);
    if (subs.length === 0 || !probe) {
      args.push("-map", "0:s?", "-c", "copy");
    } else {
      if (text.length === subs.length) args.push("-map", "0:s?");
      else {
        args.push(...text.flatMap((s) => ["-map", `0:s:${s.index}`]));
        pictureSubs.push({
          level: "warning",
          text: `Picture subtitles (PGS/DVD) aren't supported in ${type}, so they won't be included.`,
          fix: { label: "Use MKV", set: { target: "mkv" } },
        });
      }
      args.push("-c", "copy");
      if (text.length) args.push("-c:s", "mov_text");
    }
    const vc = probe?.video?.codec;
    if (vc && (target === "mov" ? NOT_IN_MOV : NOT_IN_MP4).has(vc)) {
      pictureSubs.push({
        level: "warning",
        text: `${type} can't hold ${VIDEO_NAME[vc] ?? vc.toUpperCase()} video, so this file won't convert. MKV can.`,
        fix: { label: "Use MKV", set: { target: "mkv" } },
      });
    }
    const audio = audioFixes(probe, o, type);
    args.push(...audio.args, ...hvc1Copied(probe?.video, target === "mov" ? "mov" : "mp4"), "-movflags", "+faststart", "-ignore_unknown");
    return [
      {
        args,
        output: { prefix: "remux", ext: target === "mov" ? "mov" : "mp4" },
        warnings,
        notices: [...pictureSubs, ...[...audio.notices, ...audio.capped].flatMap(infoNotice)],
      },
    ];
  },
};
