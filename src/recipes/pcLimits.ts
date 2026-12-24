// What this PC's graphics card can't do, from the hardware test (docs/34 C2). Set once per side: the main process
// (queue, samples) when it has the result, and the window (Show command, previews) when it gets it. Recipes only read it.

let nvencBFrames = true;

/** False on NVIDIA cards that can't make HEVC with B-frames (GTX 900 and 10 series): Shrink then leaves out -bf. */
export const hasNvencBFrames = (): boolean => nvencBFrames;

export function setPcLimits(hardware: { encoders: { nvenc?: { ok: boolean; noBFrames?: boolean } } } | null): void {
  nvencBFrames = !hardware?.encoders.nvenc?.noBFrames;
}
