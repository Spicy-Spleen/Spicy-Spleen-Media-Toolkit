// Prepare for Upload → "Under a size limit" (docs/25 step 3): plan a two-pass H.264 MP4 that ends under a size.
//
// - The bitrate comes from the length: (limit × 96 % ÷ length) minus the sound. The 4 % margin covers the MP4's own
//   overhead and x264 landing a little high; the queue still checks the real size and tries lower when it is over.
// - Never above the video's own bitrate, never enlarged.
// - The picture is made smaller when the bitrate is too low for its size: the largest of the usual sizes (by the short
//   side, so vertical video works the same) that gets at least 0.05 bits per pixel per frame (frames above 30 fps count
//   half) from the bitrate the limit allows (before the cap to the video's own). Below 480p (or the video's own size
//   when smaller) it would not look decent: the row says so, in orange, with roughly the length that would, and the
//   user can still go on.
// Pure: the queue does the running, retrying and size check (src/main/queue.ts, fitSize).

import { MB, limitText } from "../shared/sizeLimits";
import type { ProbeInfo } from "../shared/probe";

/** Short sides tried, largest first (the video's own size is tried before these). */
const RUNGS = [2160, 1440, 1080, 720, 540, 480, 360, 240];
const BITS_PER_PIXEL = 0.05;
/** Below this the picture is not "decent". */
const DECENT_SHORT_SIDE = 480;
/** The first try aims at this share of the limit. */
export const FIRST_TRY_SHARE = 0.96;
/** Fewer video kb/s than this is not a video any more: refused before Start. */
export const MIN_VIDEO_KBPS = 40;
/** Tries at most (the first one included). */
export const SIZE_TRIES = 3;

export interface SizePlan {
  maxBytes: number;
  videoKbps: number;
  /** 0 when there is no sound. */
  audioKbps: number;
  from: { width: number; height: number; label: string };
  to: { width: number; height: number; label: string };
  /** The bitrate was lowered to the video's own. */
  cappedBySource: boolean;
  /** The picture would be smaller than "decent": roughly the length (seconds) that would look decent. */
  tooLong: { okSec: number } | null;
  /** The original is already under the limit. */
  fitsAlready: boolean;
}

const shortSide = (w: number, h: number) => Math.min(w, h);
const even = (n: number) => Math.max(2, Math.round(n / 2) * 2);
/** "1080p" from the short side, so a vertical 1080×1920 video is 1080p too. */
export const pLabel = (w: number, h: number) => `${shortSide(w, h)}p`;

/** The output size for a short side, keeping the shape (and never larger than the video). */
function sizeFor(w: number, h: number, short: number): { width: number; height: number } {
  if (short >= shortSide(w, h)) return { width: w, height: h };
  return w >= h ? { width: even((w * short) / h), height: short } : { width: short, height: even((h * short) / w) };
}

/** kb/s a picture of this size needs to look decent. */
function neededKbps(width: number, height: number, fps: number): number {
  const f = fps <= 30 ? fps : 30 + (fps - 30) / 2;
  return (width * height * f * BITS_PER_PIXEL) / 1000;
}

/** The plan, or why it can't be done. `sourceVideoBps`: the video's own bitrate (null: unknown or no cap). */
export function planSizeFit(probe: ProbeInfo | null, maxMb: number, sourceVideoBps: number | null): SizePlan | { error: string } {
  const limit = limitText(maxMb);
  const v = probe?.video;
  const dur = probe?.durationSec ?? null;
  if (!v?.width || !v.height) return { error: "This file's picture size is unknown, so it can't be fitted to a size." };
  if (!dur || !(dur > 0)) {
    return { error: "This video's length is unknown, so it can't be fitted to a size. Change file type (Utilities) to MP4 or MKV first, then try again." };
  }
  const maxBytes = Math.floor(maxMb * MB);
  const totalKbps = (maxBytes * 8 * FIRST_TRY_SHARE) / dur / 1000;
  const a = probe?.audio[0] ?? null;
  let audioKbps = !a ? 0 : totalKbps >= 2000 ? 128 : totalKbps >= 800 ? 96 : 64;
  if (a?.bitRate && a.bitRate >= 32000) audioKbps = Math.min(audioKbps, Math.floor(a.bitRate / 1000));
  // What the limit allows. The picture size, the "too long" note and the "far too long" refusal come from this, not
  // from the capped bitrate: a small, low-bitrate file is not "too long" for a big limit.
  const limitKbps = Math.floor(totalKbps - audioKbps);
  let videoKbps = limitKbps;
  let cappedBySource = false;
  if (sourceVideoBps && videoKbps * 1000 > sourceVideoBps) {
    // The encode itself never goes above the video's own bitrate.
    videoKbps = Math.max(MIN_VIDEO_KBPS, Math.floor(sourceVideoBps / 1000));
    cappedBySource = true;
  }
  const fps = v.fps ?? 30;
  const w = v.width;
  const h = v.height;
  const own = shortSide(w, h);
  const candidates = [own, ...RUNGS.filter((r) => r < own)];
  const fitting = candidates.find((s) => {
    const z = sizeFor(w, h, s);
    return neededKbps(z.width, z.height, fps) <= limitKbps;
  });
  const chosen = fitting ?? candidates[candidates.length - 1];
  const to = sizeFor(w, h, chosen);
  const decent = Math.min(DECENT_SHORT_SIDE, own);
  const decentSize = sizeFor(w, h, decent);
  const tooLong =
    shortSide(to.width, to.height) < decent || !fitting
      ? { okSec: Math.floor((maxBytes * 8 * FIRST_TRY_SHARE) / ((neededKbps(decentSize.width, decentSize.height, fps) + audioKbps) * 1000)) }
      : null;
  if (limitKbps < MIN_VIDEO_KBPS) {
    return {
      error:
        `This video is far too long for ${limit}: there would be almost nothing left for the picture. ` +
        `Cut it in Clip Cutter first (to about ${clock(tooLong?.okSec ?? 0)} or shorter), then try again.`,
    };
  }
  return {
    maxBytes,
    videoKbps,
    audioKbps,
    from: { width: w, height: h, label: pLabel(w, h) },
    to: { ...to, label: pLabel(to.width, to.height) },
    cappedBySource,
    tooLong,
    fitsAlready: !!probe?.sizeBytes && probe.sizeBytes <= maxBytes,
  };
}

/** m:ss or h:mm:ss. */
export function clock(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  const hh = Math.floor(s / 3600);
  const mm = Math.floor((s % 3600) / 60);
  const ss = String(s % 60).padStart(2, "0");
  return hh ? `${hh}:${String(mm).padStart(2, "0")}:${ss}` : `${mm}:${ss}`;
}

/**
 * The next try's video bitrate after a file came out at `actualBytes` (over `maxBytes`): in proportion (aiming at
 * 96 % of the limit), and always at least 8 % lower. Null when it would be too low to try.
 * In proportion, not "minus the overshoot": on a very noisy 1080p test video x264 came out at twice the asked bitrate
 * (its first pass underestimated the noise), and taking the whole overshoot off the video dropped it to 272 kb/s
 * (1 MB for a 20 MB limit); in proportion it lands near the limit.
 */
export function nextTryKbps(kbps: number, actualBytes: number, maxBytes: number): number | null {
  const next = Math.floor(Math.min((kbps * maxBytes * FIRST_TRY_SHARE) / actualBytes, kbps * 0.92));
  return next >= MIN_VIDEO_KBPS ? next : null;
}
