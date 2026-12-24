// Starter tools: My Tools entries supplied with the app (owner, 2026-11-23, polish stage 4).
// Each is added once, the first time an app version that has it starts; after that it is the
// user's like any other tool: it can be edited or deleted, and a deleted one never comes back
// (main.ts remembers which starters were added, in settings.json "startersAdded").
// A starter is already confirmed ("Only run commands you understand or trust" is not asked);
// changing its command makes it ask, as for any tool.

import type { CustomTool } from "./customTools";
import type { OptionValues } from "../recipes/types";
import { shortSideFilter } from "./fitPicture";

/**
 * Elgato Marketplace, moved out of Publish: the encode of SPS_Elgato_Marketplace_Video_Converter.bat
 * exactly (without its -y; tested against the BAT). The BAT's ffprobe rules check after encoding
 * is not part of it: My Tools runs one FFmpeg command per file.
 */
export const ELGATO_ARGS = [
  "-i", "{input}",
  "-map", "0:v:0",
  "-map", "0:a:0?",
  "-vf", "scale=1920:1080:force_original_aspect_ratio=decrease,pad=1920:1080:(ow-iw)/2:(oh-ih)/2,fps=30",
  "-c:v", "libx264",
  "-preset", "slow",
  "-crf", "18",
  "-pix_fmt", "yuv420p",
  "-profile:v", "high",
  "-level:v", "4.1",
  "-tag:v", "avc1",
  "-fps_mode", "cfr",
  "-c:a", "aac",
  "-b:a", "192k",
  "-ar", "48000",
  "-ac", "2",
  "-sn",
  "-dn",
  "-map_metadata", "-1",
  "-map_chapters", "-1",
  "-movflags", "+faststart",
  "{output}",
];

/**
 * Make a WebM (VP9), docs/26 E: the first video track as VP9 at constant quality (CRF 30; -b:v 0 is what makes libvpx-vp9
 * use the CRF alone) and the first sound track as stereo Opus 128 kb/s. "0:a:0?" lets a video without sound through;
 * -ac 2 mixes 5.1 (or 7.1) down to stereo. -row-mt 1 only makes it faster. Subtitles and other tracks are left out.
 */
export const WEBM_ARGS = [
  "-i", "{input}",
  "-map", "0:v:0",
  "-map", "0:a:0?",
  "-c:v", "libvpx-vp9",
  "-crf", "30",
  "-b:v", "0",
  "-row-mt", "1",
  "-c:a", "libopus",
  "-b:a", "128k",
  "-ac", "2",
  "{output}",
];

/** Shared by the video examples of docs/34 C5: H.264 that plays nearly anywhere, stereo sound when there is any. */
const TRACKS = ["-map", "0:v:0", "-map", "0:a:0?"];
const H264_AAC = [
  "-c:v", "libx264", "-preset", "slow", "-crf", "18", "-profile:v", "high", "-pix_fmt", "yuv420p",
  "-c:a", "aac", "-b:a", "192k", "-ar", "48000", "-ac", "2",
  "-movflags", "+faststart",
];

/** Fills 1080x1920 and cuts what sticks out, evenly on both sides. */
export const VERTICAL_ARGS = [
  "-i", "{input}", ...TRACKS,
  "-vf", "scale=1080:1920:force_original_aspect_ratio=increase:flags=lanczos,crop=1080:1920,setsar=1",
  ...H264_AAC, "{output}",
];

/** -t before -i: only 5 seconds are read. One palette made from the clip's own colors (palettegen, paletteuse). */
export const GIF_ARGS = [
  "-t", "5", "-i", "{input}", "-map", "0:v:0",
  "-vf", "fps=12,scale='min(480,iw)':-2:flags=lanczos,split[a][b];[a]palettegen[p];[b][p]paletteuse",
  "-loop", "0", "{output}",
];

export const MAKE_1080P_ARGS = ["-i", "{input}", ...TRACKS, "-vf", shortSideFilter(1080), ...H264_AAC, "{output}"];

/** The picture is copied. "0:a:0" without "?": a video without sound is skipped, and its row says why. */
export const LOUDNESS_ARGS = [
  "-i", "{input}", "-map", "0:v:0", "-map", "0:a:0", "-c:v", "copy",
  "-af", "aformat=channel_layouts=stereo,loudnorm=I=-16:TP=-1:LRA=11",
  "-c:a", "aac", "-b:a", "192k", "-ar", "48000",
  "-movflags", "+faststart", "{output}",
];

export const STARTER_TOOLS: CustomTool[] = [
  {
    version: 1,
    id: "starter-elgato-marketplace",
    starter: "elgato-marketplace",
    name: "Elgato Marketplace video",
    description: "1920×1080, 30 fps MP4 for the Elgato Marketplace. Does not check the result against the Marketplace rules.",
    notes:
      "Makes a video for the Elgato Marketplace: always 1920×1080 (smaller or differently shaped videos get black bars, " +
      "never stretched) at a constant 30 fps, H.264 High profile level 4.1, quality CRF 18, AAC 192 kb/s stereo 48 kHz, " +
      "fast start; subtitles, chapters and metadata removed. The same encode as the old Elgato Marketplace option in " +
      "Prepare for Upload and the original BAT.\n\n" +
      "Not included: the check against the Marketplace rules after encoding. Command Builder runs one FFmpeg command per file " +
      "and can't run that check. To check a result yourself, open it in Inspect: it should say H.264, 1920×1080, " +
      "30 fps, yuv420p, and AAC 48 kHz stereo.",
    color: "blue",
    args: ELGATO_ARGS,
    outputExt: "mp4",
    trustedArgs: JSON.stringify(ELGATO_ARGS),
  },
  {
    version: 1,
    id: "starter-webm-vp9",
    starter: "webm-vp9",
    name: "Make a WebM (VP9)",
    description: "VP9 video and stereo Opus sound in a WebM, for web pages and browsers.",
    notes:
      "Makes a WebM from the first video track and the first sound track: VP9 video at quality CRF 30 (lower means a " +
      "better picture and a bigger file) and Opus sound at 128 kb/s, mixed to stereo (5.1 or 7.1 sound is mixed down). " +
      "A video without sound works too. Subtitles and other sound tracks are left out.\n\n" +
      "VP9 is slow to encode: expect it to take longer than Shrink. Not see-through: for OBS stingers with " +
      "transparency, use Overlays & Stingers.",
    color: "yellow",
    args: WEBM_ARGS,
    outputExt: "webm",
    trustedArgs: JSON.stringify(WEBM_ARGS),
  },
  {
    version: 1,
    id: "starter-vertical-shorts",
    starter: "vertical-shorts",
    name: "Vertical video for Shorts",
    description: "1080×1920 MP4 for Shorts, TikTok and Reels. Fills the frame: the sides of a wide video are cut off.",
    notes:
      "Makes a vertical 1080×1920 MP4 (H.264, AAC stereo) from any video. The picture fills the whole frame, without black " +
      "bars, and only the middle is kept.\n\n" +
      "What can go wrong: a wide video loses about two thirds of its picture, so anything at the sides is gone. If the " +
      "action isn't in the middle, crop it in a video editor first. A 1080p video is also enlarged to fill the frame, so it " +
      "looks softer; 4K stays sharp. HDR colors may look washed out. A video without sound works too. Subtitles and other " +
      "sound tracks are left out.",
    color: "pink",
    args: VERTICAL_ARGS,
    outputExt: "mp4",
    trustedArgs: JSON.stringify(VERTICAL_ARGS),
  },
  {
    version: 1,
    id: "starter-short-gif",
    starter: "short-gif",
    name: "Short GIF",
    description: "The first 5 seconds as a GIF: 480 wide, 12 frames per second, no sound.",
    notes:
      "Makes a GIF that repeats forever from the first 5 seconds, with colors picked from the clip itself. For another " +
      "moment, cut it out in Clip Cutter first. Change -t 5 for another length, 480 for another width.\n\n" +
      "What can go wrong: GIFs are big for what they are, so a busy clip can be several MB; make it shorter or narrower " +
      "if it is too big. A GIF has 256 colors at most, so soft skies and shadows can look grainy. A GIF never has sound.",
    color: "green",
    args: GIF_ARGS,
    outputExt: "gif",
    trustedArgs: JSON.stringify(GIF_ARGS),
  },
  {
    version: 1,
    id: "starter-make-1080p",
    starter: "make-1080p",
    name: "Make it 1080p",
    description: "A 4K or 1440p video as a 1080p MP4 that plays almost anywhere. Smaller videos keep their size.",
    notes:
      "Makes the picture smaller to 1080p and saves an H.264 MP4 with AAC stereo sound. The shape stays the same, and a " +
      "vertical video becomes 1080×1920.\n\n" +
      "What can go wrong: a video that is 1080p or smaller already is never enlarged, only encoded again, which gains " +
      "nothing. HDR colors may look washed out. A video without sound works too. Subtitles and other sound tracks are " +
      "left out. For the smallest file, use Shrink instead.",
    color: "orange",
    args: MAKE_1080P_ARGS,
    outputExt: "mp4",
    trustedArgs: JSON.stringify(MAKE_1080P_ARGS),
  },
  {
    version: 1,
    id: "starter-even-loudness",
    starter: "even-loudness",
    name: "Even out a video's loudness",
    description: "Brings quiet and loud parts closer together. The picture is copied unchanged.",
    notes:
      "Sets the sound to a normal online loudness (-16 LUFS) and saves it as AAC stereo in an MP4. The picture is copied " +
      "as it is, so this is quick and loses no picture quality.\n\n" +
      "What can go wrong: a video without sound is skipped, because there is nothing to even out. Music with quiet and " +
      "loud parts on purpose loses some of that difference. Old video types an MP4 can't hold (WMV, FLV) fail: make them " +
      "an MP4 with Prepare for Upload first. Subtitles and other sound tracks are left out.",
    color: "silver",
    args: LOUDNESS_ARGS,
    outputExt: "mp4",
    trustedArgs: JSON.stringify(LOUDNESS_ARGS),
  },
];

/** A ready-made example preset of a built-in tool (docs/26 E), added once like a starter tool. */
export interface StarterPreset {
  /** Remembered in settings.json "startersAdded", with the starter tools' ids. */
  starter: string;
  recipeId: string;
  name: string;
  options: OptionValues;
  color: string;
  description: string;
}

/**
 * Ten cards in all with the six tools above. There are six colors to give (never purple: that means AI), so since
 * docs/34 C5 four are used twice. Elgato is blue.
 * Shrink's quality ids: smaller = Smallest, higher = Highest.
 */
export const STARTER_PRESETS: StarterPreset[] = [
  {
    starter: "preset-cartoon-1080p",
    recipeId: "compress-hevc",
    name: "1080p cartoon, smallest",
    options: { content: "cartoon", quality: "smaller", encoder: "cpu" },
    color: "orange",
    description: "Great for cartoon Blu-rays at 1080p. For 4K, choose Balanced.",
  },
  {
    starter: "preset-live-action-highest",
    recipeId: "compress-hevc",
    name: "Live action, highest quality",
    options: { content: "video", quality: "higher", encoder: "cpu" },
    color: "green",
    description: "Camera footage and games: the finest detail, bigger files.",
  },
  {
    starter: "preset-discord-20mb",
    recipeId: "publish-upload",
    name: "Under 20 MB for Discord",
    options: { target: "size", sizeLimit: "discord" },
    color: "pink",
    description: "Fits Discord's free 20 MB limit; the picture is made smaller when it has to be.",
  },
  {
    // docs/27 #9: silver (never purple).
    starter: "preset-voice-radio",
    recipeId: "audio-voice-effects",
    name: "Voice effect: Radio",
    options: { effect: "radio" },
    color: "silver",
    description: "A crackly transmission. Works on sound files and videos; best on a voice alone, without music.",
  },
];
