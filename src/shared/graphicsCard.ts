// The graphics card test in plain words (docs/36 #3-5): on the "FFmpeg found" page, in Settings and on Shrink's GPU line.

import { newerThan811, RECOMMENDED_FFMPEG } from "./ffmpegVersions";
import type { GpuEncoder, HardwareStatus } from "./ipc";

/** Graphics card makers, as the app names them. */
export const GPU_NAME: Record<GpuEncoder, string> = { nvenc: "NVIDIA", amf: "AMD", qsv: "Intel" };

export const NO_CARD = "No compatible graphics card or driver found";
export const NOT_IN_BUILD = "Not included in this FFmpeg build";
export const DRIVER_TOO_OLD = "NVIDIA driver too old";

export interface CardSummary {
  /** "NVIDIA" or "NVIDIA and Intel"; null when Shrink will use the CPU. */
  ready: string | null;
  /** Why not, as a sentence, and in a few words for Shrink's GPU line. */
  why: string | null;
  short: string | null;
  driverTooOld: boolean;
}

export function cardSummary(hw: HardwareStatus): CardSummary {
  const all = Object.entries(hw.encoders) as [GpuEncoder, HardwareStatus["encoders"][GpuEncoder]][];
  const ready = all.filter(([, r]) => r.ok).map(([id]) => GPU_NAME[id]);
  const driverTooOld = !!hw.encoders.nvenc?.driverTooOld;
  if (ready.length) return { ready: ready.join(" and "), why: null, short: null, driverTooOld };
  if (driverTooOld) return { ready: null, why: `${DRIVER_TOO_OLD}.`, short: DRIVER_TOO_OLD, driverTooOld };
  // A card that is there but failed says more than the makers that aren't.
  const failed = all.find(([, r]) => r.reason && r.reason !== NO_CARD && r.reason !== NOT_IN_BUILD);
  if (failed) {
    const reason = failed[1].reason!;
    return { ready: null, why: `${GPU_NAME[failed[0]]}: ${reason.replace(/\.?$/, ".")}`, short: /driver/i.test(reason) ? `${GPU_NAME[failed[0]]} driver too old or missing` : `${GPU_NAME[failed[0]]} card failed the test`, driverTooOld };
  }
  if (all.some(([, r]) => r.reason === NO_CARD)) return { ready: null, why: `${NO_CARD}.`, short: "No compatible card found", driverTooOld };
  return { ready: null, why: "This FFmpeg build has no graphics card support.", short: "Not in this FFmpeg", driverTooOld };
}

/** The last NVIDIA drivers for GTX 900 and 10 cards are the 580 series (580 to 582); the next series starts at 590. */
const AFTER_580_SERIES = 590;

export interface DriverHelp {
  text: string;
  /** Show the download of the recommended FFmpeg: a new driver may not exist for this card. */
  download: boolean;
}

/**
 * What helps when the NVIDIA driver is too old (docs/38). Goes by the driver number in FFmpeg's own error message: a version
 * number doesn't tell which driver a build needs (8.1.1 asks for 570, 8.1.2 for 610). Only without a number, by version.
 */
export function driverHelp(needed: string | undefined, ffmpegVersion: string, inSettings = false): DriverHelp {
  const tooNew = needed ? Number(needed) >= AFTER_580_SERIES : newerThan811(ffmpegVersion);
  if (!tooNew) return { text: `Update your NVIDIA driver, then press Re-test${inSettings ? "" : " in Settings"}.`, download: false };
  const driver = needed ? `NVIDIA driver ${needed.replace(/\.0+$/, "")} or newer` : "a newer NVIDIA driver";
  return { text: `This FFmpeg needs ${driver}. GTX 900 and 10 cards can't get it. FFmpeg ${RECOMMENDED_FFMPEG} works with them.`, download: true };
}
