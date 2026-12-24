// "Never above the source" (owner, 2026-11-23, polish stage 4): an audio bitrate or frame rate
// above the source file's own only makes the output bigger, never better. Tools cap at the
// source and say so on the file's row; Advanced "Allow a higher bitrate / frame rate than your file" turns the caps
// off for that tool. A source whose value is unknown (not in the file scan) is never capped.

import { capBitrate } from "../shared/audioLayouts";
import type { Notice, OptionValues, ToggleOption } from "./types";

/**
 * The "Allow higher" toggle, named for what it really lifts in each tool (docs/27 #4): the bitrate, the frame rate, or
 * both. The option id stays "aboveSource", so saved presets and settings keep working.
 */
export function aboveSourceFor(what: "bitrate" | "frameRate" | "both"): ToggleOption {
  const label = {
    bitrate: "Allow a higher bitrate than your file",
    frameRate: "Allow a higher frame rate than your file",
    both: "Allow a higher bitrate and frame rate than your file",
  }[what];
  const help = {
    bitrate:
      "Off (recommended): the bitrate never goes above your file's own, because more only makes the file bigger, " +
      "not better. On: always use exactly the bitrate chosen.",
    frameRate:
      "Off (recommended): the frame rate never goes above your file's own, because extra frames would only repeat " +
      "pictures and make the file bigger. On: always use exactly the frame rate chosen.",
    both:
      "Off (recommended): bitrates and frame rates never go above your file's own, because more only makes the " +
      "file bigger, not better. On: always use exactly the values chosen.",
  }[what];
  return { id: "aboveSource", type: "toggle", label, advanced: true, default: false, help };
}

/** Audio bitrates only (Shrink, Change file type, the Audio tools, Transparent WebM). */
export const aboveSourceOption: ToggleOption = aboveSourceFor("bitrate");

/** True unless the user turned on "Allow a higher … than your file". */
export const capsOn = (o: OptionValues): boolean => o.aboveSource !== true;

const kbps = (rate: string) => `${parseInt(rate, 10)} kb/s`;

/** The info note when a rate was kept at the file's own (owner, 2026-11-25: fact first, one number). */
export const sameAsSourceNote = (what: string, rate: string) =>
  `${what}: ${kbps(rate)}, the same as your file. Going higher wouldn't sound better, only bigger.`;

/** An info notice from a note text (or nothing). */
export const infoNotice = (text: string | null | undefined): Notice[] => (text ? [{ level: "info", text }] : []);

/**
 * An audio bitrate ("192k") capped at the source track's own bitrate (bits/s), with the info note
 * for the row when it was lowered. `what` names the track in the note ("Audio", "Surround audio").
 */
export function audioRate(chosen: string, sourceBps: number | null | undefined, o: OptionValues, what = "Audio"): { rate: string; note: string | null } {
  if (!capsOn(o)) return { rate: chosen, note: null };
  const rate = capBitrate(chosen, sourceBps ?? null);
  return rate === chosen ? { rate, note: null } : { rate, note: sameAsSourceNote(what, rate) };
}

/**
 * "Allow a higher bitrate than your file" is on and the chosen rate is above the file's own: a warning with
 * the fix "Use <the file's rate>", which turns the cap back on (every file then keeps its own rate).
 */
export function aboveSourceWarning(chosen: string, sourceBps: number | null | undefined, o: OptionValues): Notice | null {
  if (capsOn(o) || !sourceBps) return null;
  const own = capBitrate(chosen, sourceBps);
  if (own === chosen) return null;
  return {
    level: "warning",
    text: `Your file's audio is ${kbps(own)}. ${kbps(chosen)} adds size with no better sound.`,
    fix: { label: `Use ${kbps(own)}`, set: { aboveSource: false } },
  };
}

/** The highest bitrate among tracks, or null when any of them is unknown (then nothing is capped). */
export function highestBps(tracks: { bitRate: number | null }[] | null | undefined): number | null {
  if (!tracks?.length || tracks.some((t) => !t.bitRate)) return null;
  return Math.max(...tracks.map((t) => t.bitRate!));
}

/**
 * True when a chosen output frame rate is above the source's (5% leeway, so 29.97 counts as 30):
 * the extra frames would only repeat pictures. False when capping is off or the rate is unknown.
 */
export function fpsAboveSource(chosen: number, sourceFps: number | null | undefined, o: OptionValues): boolean {
  return capsOn(o) && !!sourceFps && sourceFps > 0 && chosen > sourceFps * 1.05;
}

/** The row note when the frame rate was kept at the source's. */
export const fpsNote = (_chosen: number, sourceFps: number) =>
  `Frame rate: ${Number(sourceFps.toFixed(2))} fps, the same as your file. Going higher would only repeat frames.`;
