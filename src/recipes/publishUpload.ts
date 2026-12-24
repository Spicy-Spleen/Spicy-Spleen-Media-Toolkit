// Publish → Upload-ready: one tool with a target per site (polish list 2026-11-22).
//
// - Elgato Marketplace moved out (owner, 2026-11-23): it is now a starter tool in My Tools with
//   the BAT's exact encode (src/shared/starterTools.ts).
// - YouTube: YouTube Help "Recommended upload encoding settings"
//   (support.google.com/youtube/answer/1722171, read 2026-11-22): MP4 with the index at the front
//   (fast start) and no edit lists; H.264 High profile, progressive, 2 consecutive B-frames,
//   closed GOP of half the frame rate, CABAC, variable bitrate, 4:2:0; same frame rate as
//   recorded (interlaced video deinterlaced: 1080i60 → 1080p30); AAC-LC 48 kHz, stereo 384 kb/s,
//   mono 128 kb/s, 5.1 512 kb/s ("Stereo + 5.1"). Bitrates from YouTube's SDR table (standard /
//   high frame rate); where YouTube gives a range, the top of it. Never above the source's own
//   bitrate (owner, 2026-11-22: never make a file bigger; YouTube re-encodes everything anyway).
// - General ("Plays anywhere" on screen, the default since docs/26 C): H.264 High CRF 18 + AAC 192k stereo in MP4,
//   fast start: plays on nearly anything. Saved settings from before keep YouTube (src/main/migrate.ts).
// Audio is never above the source track's bitrate either; Advanced "Allow a higher bitrate than your file"
// turns every cap off (stage 4).

import { channelsOf, FLOAT_MIX, isSurround, stereoDownmixFilter } from "../shared/audioLayouts";
import { videoMap, writtenFps, type ProbeInfo } from "../shared/probe";
import { aboveSourceOption, audioRate, capsOn, infoNotice } from "./sourceCaps";
import type { JobSpec, Notice, OptionValues, Recipe } from "./types";
import { shortSideFilter } from "../shared/fitPicture";
import { clock, planSizeFit, pLabel, SIZE_TRIES } from "./sizeFit";
import { limitText, SIZE_LIMITS } from "../shared/sizeLimits";

/** Where the two-pass log goes: the queue swaps in a file in its own temp folder. */
export const PASSLOG = "{passlog}";

export const UPLOAD_ACCEPTS = ["mp4", "mov", "mkv", "avi", "m4v", "webm", "wmv", "mpg", "mpeg", "ts", "mts", "m2ts", "flv", "3gp", "vob", "mxf"];



/**
 * YouTube's recommended SDR video bitrates in Mb/s: [standard 24-30 fps, high frame rate 48-60 fps].
 * Rows by the picture's short side, so vertical 1080×1920 counts as 1080p.
 */
export const YOUTUBE_BITRATES: [minShortSide: number, label: string, standard: number, high: number][] = [
  [4320, "8K", 160, 240],
  [2160, "2160p (4K)", 45, 68],
  [1440, "1440p", 16, 24],
  [1080, "1080p", 8, 12],
  [720, "720p", 5, 7.5],
  [480, "480p", 2.5, 4],
  [0, "360p", 1, 1.5],
];

export function youtubeBitrate(width: number | null, height: number | null, fps: number | null): { label: string; mbps: number; highFrameRate: boolean } {
  const short = width && height ? Math.min(width, height) : 1080;
  const row = YOUTUBE_BITRATES.find((r) => short >= r[0]) ?? YOUTUBE_BITRATES[YOUTUBE_BITRATES.length - 1];
  const highFrameRate = (fps ?? 30) > 31;
  return { label: row[1], mbps: highFrameRate ? row[3] : row[2], highFrameRate };
}

/**
 * The source's video bitrate (bits/s), as low as the evidence allows: the stream's own number or
 * BPS tag (which can be stale and too high in re-muxed MKVs), the container's total minus the
 * audio, and the file size over its length minus the audio. Null when nothing is known.
 */
export function sourceVideoBps(probe: ProbeInfo | null): number | null {
  if (!probe?.video) return null;
  const audio = probe.audio.reduce((t, a) => t + (a.bitRate ?? 0), 0);
  const guesses = [probe.video.bitRate ?? null];
  if (probe.bitRate) guesses.push(probe.bitRate - audio);
  if (probe.sizeBytes && probe.durationSec) guesses.push((probe.sizeBytes * 8) / probe.durationSec - audio);
  const ok = guesses.filter((g): g is number => g !== null && Number.isFinite(g) && g > 0);
  return ok.length ? Math.min(...ok) : null;
}

/** Video arguments shared by YouTube and General: H.264 High, 4:2:0, deinterlaced when needed. */
function videoFilter(probe: ProbeInfo | null, short: number | null = null): string {
  // bwdif in send_frame mode gives one picture per frame: 1080i60 (60 fields) → 1080p30, as YouTube asks.
  return [probe?.video?.interlaced ? "bwdif=mode=send_frame" : null, short ? shortSideFilter(short) : null, "format=yuv420p"].filter(Boolean).join(",");
}

/** Stereo (or mono) AAC for the first audio track; surround gets the app's approved stereo mix. */
function stereoAudio(probe: ProbeInfo | null, stereoRate: string, monoRate: string, spec = ""): { args: string[]; mono: boolean } {
  const a = probe?.audio[0];
  // -ar and -ac have no ":a" of their own: "-ar:0" would mean stream 0 (the video), so the audio form is spelled out.
  const aud = spec ? `:a${spec}` : "";
  if (a && a.channels === 1) return { args: [`-c:a${spec}`, "aac", `-b:a${spec}`, monoRate, `-ar${aud}`, "48000", `-ac${aud}`, "1"], mono: true };
  const names = a ? channelsOf(a.channelLayout, a.channels) : null;
  if (a && isSurround(a.channels) && names) {
    return { args: [`-filter:a${spec}`, `${FLOAT_MIX},${stereoDownmixFilter(names)}`, `-c:a${spec}`, "aac", `-b:a${spec}`, stereoRate, `-ar${aud}`, "48000"], mono: false };
  }
  return { args: [`-c:a${spec}`, "aac", `-b:a${spec}`, stereoRate, `-ar${aud}`, "48000", `-ac${aud}`, "2"], mono: false };
}

/**
 * "Stereo + 5.1" from a 7.1 file (owner, 2026-11-25): YouTube takes 5.1, so each 5.1 surround gets
 * its side and back channels in equal halves (pan "<" normalises the gains to 1: it can't clip);
 * front, centre and LFE pass through. Only standard 7.1 (with side and back channels).
 */
export const SEVEN_ONE_TO_FIVE_ONE = "pan=5.1|FL=FL|FR=FR|FC=FC|LFE=LFE|BL<BL+SL|BR<BR+SR";
const is71 = (a: ProbeInfo["audio"][number] | null) => {
  const names = a && a.channels === 8 ? channelsOf(a.channelLayout, a.channels) : null;
  return !!names && ["FL", "FR", "FC", "LFE", "BL", "BR", "SL", "SR"].every((c) => names.includes(c));
};

/** HDR is not tone-mapped (checked 2026-11-25): the copy is 8-bit and keeps HDR colour tags. */
const HDR_WARNING = "HDR video: this makes a standard (SDR) copy, and colors may look washed out. To keep HDR, upload the original file instead.";

function youtubeJob(path: string, o: OptionValues, probe: ProbeInfo | null): JobSpec {
  const v = probe?.video ?? null;
  const fps = v?.fps ?? null;
  const gop = Math.max(1, Math.round((fps ?? 30) / 2));
  const rate = youtubeBitrate(v?.width ?? null, v?.height ?? null, fps);
  const a = probe?.audio[0] ?? null;
  const from71 = o.youtubeAudio === "stereo51" && is71(a);
  const withSurround = o.youtubeAudio === "stereo51" && (a?.channels === 6 || from71);

  const args = ["-i", path, "-map", videoMap(probe), "-map", "0:a:0?"];
  if (withSurround) args.push("-map", "0:a:0");
  args.push(
    "-vf", videoFilter(probe),
    "-c:v", "libx264",
    "-preset", "slow",
    "-profile:v", "high",
    "-pix_fmt", "yuv420p",
    "-bf", "2", // 2 consecutive B-frames
    "-g", String(gop), // GOP of half the frame rate
    "-flags", "+cgop", // closed GOP (CABAC is x264's default for High profile)
  );
  // Owner, 2026-11-22: never make a file bigger than the source. YouTube re-encodes everything,
  // so a bitrate above the source's only adds size, not quality.
  const warnings: string[] = [];
  const infos: string[] = [];
  const srcBps = capsOn(o) ? sourceVideoBps(probe) : null;
  const srcK = srcBps ? Math.max(100, Math.floor(srcBps / 1000)) : null;
  if (o.youtubeQuality === "crf18") {
    args.push("-crf", "18");
    if (srcK) args.push("-maxrate", `${srcK}k`, "-bufsize", `${srcK * 2}k`);
  } else if (srcK && srcK < rate.mbps * 1000) {
    args.push("-b:v", `${srcK}k`);
    infos.push(`Video: ${(srcK / 1000).toFixed(1)} Mb/s, the same as your file. Going higher wouldn't look better, only bigger.`);
  } else args.push("-b:v", `${rate.mbps * 1000}k`);
  const aBps = a?.bitRate ?? null;
  const aRate = (chosen: string, what?: string) => {
    const r = audioRate(chosen, aBps, o, what);
    if (r.note && !infos.includes(r.note)) infos.push(r.note);
    return r.rate;
  };
  const mono = a?.channels === 1;
  if (withSurround) {
    // Track 1: stereo 384k (the mix every device can play); track 2: the 5.1 itself at 512k.
    args.push(...stereoAudio(probe, aRate("384k", "Stereo audio"), "128k", ":0").args);
    if (from71) args.push("-filter:a:1", `${FLOAT_MIX},${SEVEN_ONE_TO_FIVE_ONE}`);
    args.push("-c:a:1", "aac", "-b:a:1", aRate("512k", "5.1 audio"), "-ar:a:1", "48000");
    if (from71) infos.push("This file has 7.1 sound, so it's mixed down to 5.1 for YouTube.");
  } else {
    const s = stereoAudio(probe, mono ? "384k" : aRate("384k"), mono ? aRate("128k") : "128k");
    args.push(...s.args);
    if (o.youtubeAudio === "stereo51" && a && a.channels !== 6)
      infos.push(a.channels === 8 ? "This file has 7.1 sound. Only stereo is included." : "This file has no 5.1 sound, so only stereo is included.");
  }
  args.push("-sn", "-dn", "-map_chapters", "-1", "-movflags", "+faststart", "-use_editlist", "0");

  // Interlaced video is deinterlaced, as YouTube asks: silent (P4, owner 2026-11-25).
  if (v?.hdr) warnings.push(HDR_WARNING);
  return {
    args,
    output: { prefix: "", ext: "mp4", subfolder: "YouTube_Ready" },
    warnings: warnings.length ? warnings : undefined,
    notices: infos.length ? infos.flatMap(infoNotice) : undefined,
    verify:
      v?.width && v?.height && fps
        ? {
            video: { codec: "h264", width: v.width, height: v.height, fps: writtenFps(v) ?? fps, pixFmt: "yuv420p" },
            audio: { codec: "aac", sampleRate: 48000, channels: a?.channels === 1 ? 1 : 2 },
            passText: "Matches YouTube's recommended settings",
            failText: "Does not match YouTube's settings",
          }
        : undefined,
  };
}

/** "Picture size" of Plays anywhere (docs/34 C4): the short side to go down to, or null to leave the picture alone. */
function smallerTo(o: OptionValues, probe: ProbeInfo | null): number | null {
  const short = Number(o.pictureSize);
  if (!short) return null;
  const v = probe?.video;
  // Small enough already: the same command as Keep. An unread file: the filter itself never enlarges.
  return v?.width && v.height && Math.min(v.width, v.height) <= short ? null : short;
}

function generalJob(path: string, o: OptionValues, probe: ProbeInfo | null): JobSpec {
  const v = probe?.video ?? null;
  const a = probe?.audio[0] ?? null;
  const audio = audioRate(a?.channels === 1 ? "128k" : "192k", a?.bitRate, o);
  const short = smallerTo(o, probe);
  const job: JobSpec = {
    args: [
      "-i", path, "-map", videoMap(probe), "-map", "0:a:0?",
      "-vf", videoFilter(probe, short),
      "-c:v", "libx264", "-preset", "slow", "-crf", "18", "-profile:v", "high", "-pix_fmt", "yuv420p",
      ...stereoAudio(probe, audio.rate, audio.rate).args,
      "-sn", "-dn", "-movflags", "+faststart",
    ],
    output: { prefix: "", ext: "mp4", subfolder: "Upload_Ready" },
  };
  if (v?.hdr) job.warnings = [HDR_WARNING];
  const notices: Notice[] = [];
  if (v?.width && v.height && o.pictureSize !== "keep") {
    const from = pLabel(v.width, v.height);
    notices.push({ level: "info", text: short ? `${from} → ${short}p` : `Stays ${from}: a picture is never made bigger.` });
  }
  if (audio.note) notices.push(...infoNotice(audio.note));
  if (notices.length) job.notices = notices;
  return job;
}

/** The chosen size limit in MB (a Discord limit, or the user's own number). */
export function chosenLimitMb(o: OptionValues): number {
  if (o.sizeLimit === "custom") {
    const n = Number(o.sizeMb);
    return Number.isFinite(n) && n > 0 ? n : 25;
  }
  return (SIZE_LIMITS.find((l) => l.id === o.sizeLimit) ?? SIZE_LIMITS[0]).mb;
}

/**
 * "Under a size limit" (docs/25 step 3): H.264 MP4, first audio track as stereo AAC, two passes, a bitrate worked
 * out from the length (src/recipes/sizeFit.ts), smaller picture when needed. The queue checks the real size.
 */
function sizeJob(path: string, o: OptionValues, probe: ProbeInfo | null): JobSpec {
  const mb = chosenLimitMb(o);
  const limit = limitText(mb);
  const folder = `Under_${limit.replace(/\s+/g, "")}`;
  const output = { prefix: "", ext: "mp4", subfolder: folder };
  const plan = planSizeFit(probe, mb, capsOn(o) ? sourceVideoBps(probe) : null);
  if ("error" in plan) return { args: [], output, nothing: plan.error };

  const v = probe!.video!;
  const scaled = plan.to.width !== v.width || plan.to.height !== v.height;
  const vf = [probe?.video?.interlaced ? "bwdif=mode=send_frame" : null, scaled ? `scale=${plan.to.width}:${plan.to.height}:flags=lanczos` : null, "format=yuv420p"]
    .filter(Boolean)
    .join(",");
  // -maxrate at the bitrate itself: without it x264 came out at twice the bitrate on a very noisy 1080p clip (37.6 MB
  // for 20 MB); with it, 18.7 MB for an 18.9 MB target. The queue still checks the size and tries lower when over.
  const video = [
    "-c:v", "libx264", "-preset", "slow", "-profile:v", "high", "-pix_fmt", "yuv420p",
    "-b:v", `${plan.videoKbps}k`, "-maxrate", `${plan.videoKbps}k`, "-bufsize", `${plan.videoKbps * 2}k`,
  ];
  const pass1 = ["-i", path, "-map", videoMap(probe), "-vf", vf, ...video, "-pass", "1", "-passlogfile", PASSLOG, "-an", "-sn", "-dn", "-f", "null"];
  const audio = plan.audioKbps ? stereoAudio(probe, `${plan.audioKbps}k`, `${plan.audioKbps}k`).args : [];
  const args = [
    "-i", path, "-map", videoMap(probe), "-map", "0:a:0?", "-vf", vf, ...video, "-pass", "2", "-passlogfile", PASSLOG,
    ...audio, "-sn", "-dn", "-movflags", "+faststart",
  ];

  const notices: Notice[] = [];
  if (plan.fitsAlready) notices.push({ level: "info", text: `Already under ${limit}: you can upload the original as it is.` });
  notices.push({
    level: "info",
    text: scaled ? `${plan.from.label} → ${plan.to.label} to fit ${limit}` : `Stays ${plan.from.label} to fit ${limit}`,
    detail:
      `${plan.to.width}×${plan.to.height}, video about ${(plan.videoKbps / 1000).toFixed(2)} Mb/s` +
      (plan.audioKbps ? `, sound ${plan.audioKbps} kb/s stereo` : "") +
      (plan.cappedBySource ? " (the same as your file: going higher wouldn't look better)" : "") +
      `. Two passes; if the result is over ${limit}, it is made again a little smaller.`,
  });
  if (plan.tooLong) {
    notices.push({
      level: "warning",
      text: `Too long to look good at ${limit}: about ${clock(plan.tooLong.okSec)} or shorter would. Cut it in Clip Cutter first, or go on anyway.`,
    });
  }
  return {
    args,
    output,
    fitSize: { maxBytes: plan.maxBytes, videoKbps: plan.videoKbps, pass1, tries: SIZE_TRIES, limit },
    notices,
    warnings: v.hdr ? [HDR_WARNING] : undefined,
  };
}

export const publishUpload: Recipe = {
  id: "publish-upload",
  section: "publish",
  name: "Prepare for Upload",
  shortName: "Prepare for Upload",
  summary: "Make a video ready to upload: a high-quality MP4 that plays anywhere, one under a size limit (Discord), or one for YouTube.",
  help:
    "Plays anywhere: H.264 CRF 18 + AAC 192k MP4 that plays almost anywhere, at your video's own picture size or made smaller to 1080p or 720p. Under a size limit: H.264 MP4 in two passes that always ends under the limit " +
    "(Discord free 20 MB, Nitro Basic 50 MB, Nitro 1 GB, or your own number; 1 MB = 1,000,000 bytes), the picture made smaller when needed. " +
    "YouTube: YouTube's own recommended upload settings (H.264 High, 2 B-frames, closed GOP of half the frame rate, " +
    "their recommended bitrate for the size but never above your video's own, AAC 384k stereo 48 kHz, fast start). " +
    "YouTube re-encodes everything: if your video is already MP4, upload the original; use this for files YouTube rejects or that are too big. " +
    "Audio is never above your video's own bitrate. Files go to a folder beside your file (Upload_Ready, Under_20MB…, YouTube_Ready). " +
    "The Elgato Marketplace converter is in Command Builder.",
  accepts: UPLOAD_ACCEPTS,
  inputMode: "batch",
  defaultPattern: "{name}.{ext}",
  options: [
    {
      id: "target",
      type: "choice",
      label: "Made for",
      display: "list",
      // docs/26 C: Plays anywhere first and the default, then Under a size limit, then YouTube.
      default: "general",
      choices: [
        ["general", "Plays anywhere", "High-quality H.264 MP4 for websites, phones and TVs. A few older devices may not play it."],
        ["size", "Under a size limit", "For Discord, email and other sites with a limit. Choose one or type your own; the picture is made smaller when it has to be."],
        ["youtube", "YouTube", "YouTube re-encodes everything. If your video is already MP4, upload the original. Use this for files YouTube rejects or that are too big to upload."],
      ],
    },
    {
      id: "pictureSize",
      type: "choice",
      label: "Picture size",
      display: "segmented",
      default: "keep",
      showIf: (o) => o.target === "general",
      choices: [
        ["keep", "Keep", "Same as your video"],
        ["1080", "1080p", "For 4K and 1440p"],
        ["720", "720p", "Smaller file"],
      ],
      help: "Makes a big picture smaller. A smaller one is never made bigger, and the shape stays the same. A vertical video goes by its width: 1080p is 1080×1920.",
    },
    {
      id: "sizeLimit",
      type: "choice",
      label: "Size limit",
      display: "list",
      default: SIZE_LIMITS[0].id,
      showIf: (o) => o.target === "size",
      choices: [...SIZE_LIMITS.map((l): [string, string, string] => [l.id, l.label, limitText(l.mb)]), ["custom", "Your own limit", "In MB"]],
    },
    {
      id: "sizeMb",
      type: "number",
      label: "Limit (MB)",
      min: 1,
      max: 100000,
      step: 1,
      default: 25,
      showIf: (o) => o.target === "size" && o.sizeLimit === "custom",
      help: "1 MB counts as 1,000,000 bytes, so the file fits however the site counts.",
    },
    {
      id: "youtubeQuality",
      type: "choice",
      label: "Bitrate",
      display: "list",
      default: "youtube",
      recommended: "youtube",
      showIf: (o) => o.target === "youtube",
      choices: [
        ["youtube", "YouTube's recommended", "e.g. 8 Mb/s for 1080p, 12 Mb/s at 50-60 fps; never above your video's own bitrate"],
        ["crf18", "Quality-based (CRF 18)", "Size follows the picture, capped at your video's own bitrate"],
      ],
    },
    {
      id: "youtubeAudio",
      type: "choice",
      label: "Sound",
      display: "list",
      default: "stereo",
      showIf: (o) => o.target === "youtube",
      requires: { stereo51: "surroundAudio" },
      choices: [
        ["stereo", "Stereo", "384 kb/s AAC, as YouTube recommends; surround is mixed down"],
        ["stereo51", "Stereo + 5.1", "Two tracks: stereo 384k and the 5.1 at 512k, as YouTube recommends for surround"],
      ],
    },
    aboveSourceOption,
  ],
  build(input, o, probe) {
    if (o.target === "general") return [generalJob(input.path, o, probe)];
    if (o.target === "size") return [sizeJob(input.path, o, probe)];
    return [youtubeJob(input.path, o, probe)];
  },
};
