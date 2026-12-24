// Animated WebP, read from the file itself (docs/36). FFmpeg 8.1.1 can make animated WebP but not read it: it then says
// the file is damaged. The app looks at the file's own bytes, so it knows better, whatever the FFmpeg version.

import type { ProbeInfo } from "./probe";

export interface WebpAnimation {
  width: number;
  height: number;
  frames: number;
  /** Offset of the 2-byte loop count. */
  loopOffset: number;
}

/**
 * What an animated WebP holds; null for a still one. Throws when the file is damaged. The chunk walk is a port of
 * SPS_WebP_Change_Loop_Count.bat's PowerShell (Get-LoopOffset).
 */
export function webpAnimation(b: Uint8Array): WebpAnimation | null {
  const ascii = (at: number) => String.fromCharCode(b[at], b[at + 1], b[at + 2], b[at + 3]);
  const u24 = (at: number) => b[at] | (b[at + 1] << 8) | (b[at + 2] << 16);
  const u32 = (at: number) => (u24(at) | (b[at + 3] << 24)) >>> 0;
  if (b.length < 12 || ascii(0) !== "RIFF" || ascii(8) !== "WEBP") throw new Error("Not a WebP file.");
  if (u32(4) + 8 !== b.length) throw new Error("Invalid WebP file length (damaged or incomplete).");
  let p = 12;
  let loopOffset = -1;
  let frames = 0;
  let width = 0;
  let height = 0;
  while (p < b.length) {
    if (p + 8 > b.length) throw new Error("Truncated chunk header.");
    const tag = ascii(p);
    const n = u32(p + 4);
    const next = p + 8 + n + (n % 2);
    if (next > b.length) throw new Error("Truncated chunk data.");
    if (tag === "VP8X" && n >= 10) {
      width = u24(p + 12) + 1;
      height = u24(p + 15) + 1;
    }
    if (tag === "ANIM") {
      if (n !== 6 || loopOffset >= 0) throw new Error("Invalid or duplicate ANIM chunk.");
      loopOffset = p + 12;
    }
    if (tag === "ANMF") frames++;
    p = next;
  }
  return loopOffset < 0 || frames === 0 ? null : { width, height, frames, loopOffset };
}

/** A WebP described from its own bytes, for tools that need no FFmpeg. `animated` null: a still picture. */
export function webpProbe(sizeBytes: number, animated: WebpAnimation | null): ProbeInfo {
  return {
    durationSec: null, sizeBytes, bitRate: null, formatName: null,
    video: {
      codec: "webp", width: animated?.width ?? null, height: animated?.height ?? null, fps: null, frames: animated?.frames ?? null,
      pixFmt: null, rFrameRate: null, title: null, language: null, languageRaw: null,
    },
    audio: [], subtitles: [], attachments: [], coverArt: false, chapters: 0, title: null,
    ...(animated ? { webpAnimated: { readable: false } } : {}),
  };
}

/**
 * ffprobe's answer for a WebP that is animated according to its own bytes. Whether this FFmpeg can read it is found out
 * by what it made of the file, never by its version: an FFmpeg that can't gives no picture size at all.
 */
export function withWebpAnimation(info: ProbeInfo, animated: WebpAnimation): ProbeInfo {
  if (info.video?.width && info.video.height) return { ...info, webpAnimated: { readable: true } };
  return { ...webpProbe(info.sizeBytes ?? 0, animated), sizeBytes: info.sizeBytes };
}

/** An animated WebP that is fine, but that this FFmpeg can't read. */
export const unreadableWebp = (p: ProbeInfo | null | undefined): boolean => p?.webpAnimated?.readable === false;
