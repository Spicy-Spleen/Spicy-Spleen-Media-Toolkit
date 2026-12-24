// Engine: which GPU encoders really work on this PC (spec section 4, "Hardware check").
// Listing encoders is not enough (FFmpeg lists ones the machine cannot use), so each one
// encodes one second of black video to nowhere, with Shrink's own settings (docs/34 C2: a GTX 900 or 10
// passed a test without them, and then failed in Shrink on "-bf 4").

import { execFile } from "node:child_process";
import { encoderTestArgs } from "../../recipes/compressHevc";
import { DRIVER_TOO_OLD, NO_CARD, NOT_IN_BUILD } from "../../shared/graphicsCard";
import type { GpuEncoder, HardwareStatus } from "../../shared/ipc";

const GPU_ENCODERS: GpuEncoder[] = ["nvenc", "amf", "qsv"];

/** Raised when the test itself changes: results saved by an older test are made again. */
export const HARDWARE_TEST = 5; // 3: Shrink's NVIDIA command got a bitrate limit (docs/35); 4: says when the driver is too old (docs/36); 5: keeps the driver number FFmpeg asks for (docs/38)

/** Is a saved result still good for this FFmpeg and this test? */
export const stillValid = (saved: HardwareStatus | undefined, ffmpegPath: string, version: string): saved is HardwareStatus =>
  !!saved && saved.test === HARDWARE_TEST && saved.ffmpegPath === ffmpegPath && saved.ffmpegVersion === version;

export function hardwareTestArgs(id: GpuEncoder, bFrames = true): string[] {
  const video = encoderTestArgs(id).filter((a, i, all) => bFrames || !(a === "-bf" || all[i - 1] === "-bf"));
  return ["-hide_banner", "-v", "error", "-nostdin", "-f", "lavfi", "-i", "color=black:s=256x256:d=1", ...video, "-f", "null", "-"];
}

/** NVENC's words on a card without HEVC B-frames: "Max B-frames 4 exceed 0". */
export const onlyBFrames = (stderr: string): boolean => /Max B-frames \d+ exceed/i.test(stderr);

/**
 * NVENC's own words when the driver is older than this FFmpeg was built for ("Driver does not support the required
 * nvenc API version. Required: 13.1 Found: 12.2" / "The minimum required Nvidia driver for nvenc is …").
 */
export const nvidiaDriverTooOld = (stderr: string): boolean => /required nvenc API version|minimum required Nvidia driver/i.test(stderr);

/** The number in it: "The minimum required Nvidia driver for nvenc is 610.00 or newer". */
const driverNeeded = (stderr: string): string | undefined => /minimum required Nvidia driver for nvenc is (\d+(?:\.\d+)?)/i.exec(stderr)?.[1];

const failed = (id: GpuEncoder, stderr: string): HardwareStatus["encoders"][GpuEncoder] => ({
  ok: false,
  reason: failureReason(stderr),
  ...(id === "nvenc" && nvidiaDriverTooOld(stderr) ? { driverTooOld: true, ...(driverNeeded(stderr) ? { driverNeeded: driverNeeded(stderr) } : {}) } : {}),
});

/** Plain reason from FFmpeg's error text. */
export function failureReason(stderr: string): string {
  if (/Unknown encoder|Encoder .* not found/i.test(stderr)) return NOT_IN_BUILD;
  if (nvidiaDriverTooOld(stderr)) return DRIVER_TOO_OLD;
  if (/amfrt64\.dll|No NVENC capable devices|Cannot load nvcuda|mfx session|not supported|No device available/i.test(stderr)) {
    return NO_CARD;
  }
  if (/driver/i.test(stderr)) return "Graphics driver too old or missing";
  const first = stderr.split(/\r?\n/).find((l) => l.trim());
  return first ? first.replace(/^\[[^\]]+\]\s*/, "").slice(0, 160) : "Did not work";
}

type Try = { ok: true } | { ok: false; stderr: string };

const encode = (ffmpegPath: string) => (args: string[]): Promise<Try> =>
  new Promise((resolve) => {
    execFile(ffmpegPath, args, { windowsHide: true, timeout: 20000 }, (err, _stdout, stderr) => {
      resolve(err ? { ok: false, stderr: String(stderr || err.message) } : { ok: true });
    });
  });

/** Tests one encoder; when only the B-frames are the problem, once more without them. */
export async function tryEncoder(id: GpuEncoder, run: (args: string[]) => Promise<Try>): Promise<HardwareStatus["encoders"][GpuEncoder]> {
  const first = await run(hardwareTestArgs(id));
  if (first.ok) return { ok: true };
  if (id !== "nvenc" || !onlyBFrames(first.stderr)) return failed(id, first.stderr);
  const second = await run(hardwareTestArgs(id, false));
  return second.ok ? { ok: true, noBFrames: true } : failed(id, second.stderr);
}

export async function testHardware(ffmpegPath: string, ffmpegVersion: string): Promise<HardwareStatus> {
  const encoders = {} as HardwareStatus["encoders"];
  for (const id of GPU_ENCODERS) encoders[id] = await tryEncoder(id, encode(ffmpegPath));
  return { ffmpegPath, ffmpegVersion, testedAt: new Date().toISOString(), test: HARDWARE_TEST, encoders };
}
