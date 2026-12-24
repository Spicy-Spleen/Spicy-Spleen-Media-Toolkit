import { describe, expect, it } from "vitest";
import { webpLoopOffset, withLoopCount } from "./webpLoop";

/** A minimal animated WebP structure: RIFF/WEBP + VP8X + ANIM (loop count at its bytes 4-5) + one ANMF. */
function animatedWebp(loop: number): Uint8Array {
  const chunk = (tag: string, data: number[]) => {
    const n = data.length;
    return [...tag].map((c) => c.charCodeAt(0)).concat([n & 255, (n >> 8) & 255, 0, 0], data, n % 2 ? [0] : []);
  };
  const body = [
    ...[..."WEBP"].map((c) => c.charCodeAt(0)),
    ...chunk("VP8X", [2, 0, 0, 0, 143, 0, 0, 143, 0, 0]),
    ...chunk("ANIM", [0, 0, 0, 0, loop & 255, (loop >> 8) & 255]),
    ...chunk("ANMF", new Array(17).fill(0)),
  ];
  const size = body.length;
  return Uint8Array.from([..."RIFF"].map((c) => c.charCodeAt(0)).concat([size & 255, (size >> 8) & 255, 0, 0], body));
}

describe("WebP loop count (port of SPS_WebP_Change_Loop_Count.bat)", () => {
  it("finds the loop count and changes only those two bytes", () => {
    const src = animatedWebp(0);
    const off = webpLoopOffset(src);
    expect(off).toBeGreaterThan(0);
    const out = withLoopCount(src, 3);
    expect([out[off], out[off + 1]]).toEqual([3, 0]);
    expect(out.filter((v, i) => v !== src[i])).toHaveLength(1);
    expect(withLoopCount(src, 65535).slice(off, off + 2)).toEqual(Uint8Array.from([255, 255]));
    expect(src[off]).toBe(0); // the original bytes are never changed
  });

  it("static and damaged files are refused with a plain reason", () => {
    const stat = animatedWebp(0).slice(0, 12 + 18 + 14); // RIFF header + VP8X + ANIM, no frames
    stat[4] = stat.length - 8;
    expect(webpLoopOffset(stat)).toBe(-1);
    expect(() => withLoopCount(stat, 1)).toThrow("not animated");
    const cut = animatedWebp(0).slice(0, 40);
    expect(() => webpLoopOffset(cut)).toThrow("damaged");
    expect(() => webpLoopOffset(Uint8Array.from([1, 2, 3]))).toThrow("Not a WebP");
  });
});
