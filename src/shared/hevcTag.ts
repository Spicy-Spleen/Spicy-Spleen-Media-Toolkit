// docs/34 C1: HEVC in MP4 or MOV is written as "hvc1". FFmpeg's own choice, "hev1", plays almost everywhere except in
// Apple's players (QuickTime, iPhone, Finder previews). Only the label changes, not the picture. MKV and other video
// codecs have no such tag (H.264 with it fails: "Tag hvc1 incompatible with output codec id").

import type { ProbeInfo } from "./probe";

const APPLE_FILES = ["mp4", "m4v", "mov"];
export const holdsHvc1 = (ext: string) => APPLE_FILES.includes(ext.toLowerCase());

/** For a video this app encodes to HEVC. */
export const hvc1Encoded = (ext: string): string[] => (holdsHvc1(ext) ? ["-tag:v", "hvc1"] : []);

/**
 * For a video copied as it is: only when it is HEVC. Dolby Vision keeps its own tag (dvh1 tells players how to show it).
 * `all`: every stream is copied (-map 0), so the cover art, which is a video stream too, must not get it.
 */
export function hvc1Copied(video: { codec: string; dolbyVision?: boolean; order?: number } | null | undefined, ext: string, all = false): string[] {
  if (!video || video.codec !== "hevc" || video.dolbyVision || !holdsHvc1(ext)) return [];
  return [all ? `-tag:v:${video.order ?? 0}` : "-tag:v", "hvc1"];
}

/** The last value of an option in a command (FFmpeg uses the last one). */
function last(args: string[], names: string[]): string | undefined {
  for (let i = args.length - 2; i >= 0; i--) if (names.includes(args[i])) return args[i + 1];
  return undefined;
}

/**
 * A card can change what its tool built (another encoder, another file type): the tag then follows the result. A card
 * that sets -tag:v itself is left alone.
 */
export function refitHvc1(args: string[], ext: string, probe: ProbeInfo | null, ownTag: boolean): string[] {
  if (ownTag) return args;
  const at = args.findIndex((a, i) => a === "-tag:v" && args[i + 1] === "hvc1");
  const codec = last(args, ["-c:v", "-codec:v", "-vcodec", "-c:v:0", "-c"]) ?? "";
  const hevc = codec === "libx265" || codec.startsWith("hevc_") || (codec === "copy" && hvc1Copied(probe?.video, ext).length > 0);
  const want = hevc && holdsHvc1(ext);
  if (want === at >= 0) return args;
  // Taken out, or added at the end, where output options may stand.
  return want ? [...args, "-tag:v", "hvc1"] : [...args.slice(0, at), ...args.slice(at + 2)];
}
