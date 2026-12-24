// Changes the loop count of an animated WebP without decoding or re-encoding anything: only the
// two loop-count bytes in its ANIM chunk change. A port of SPS_WebP_Change_Loop_Count.bat's
// PowerShell (Get-LoopOffset), so frames, size, timing and image data stay exactly the same.

import { webpAnimation } from "../../shared/webpAnim";

/** Offset of the 2-byte loop count, or -1 for a static (not animated) WebP. Throws on a damaged file. */
export const webpLoopOffset = (b: Uint8Array): number => webpAnimation(b)?.loopOffset ?? -1;

/** A copy of the file's bytes with a new loop count (0 = forever, otherwise total plays). */
export function withLoopCount(b: Uint8Array, count: number): Uint8Array {
  if (!Number.isInteger(count) || count < 0 || count > 65535) throw new Error("Loop count must be 0 to 65535.");
  const offset = webpLoopOffset(b);
  if (offset < 0) throw new Error("This WebP is not animated, so it has no loop count.");
  const out = Uint8Array.from(b);
  out[offset] = count & 255;
  out[offset + 1] = (count >> 8) & 255;
  return out;
}
