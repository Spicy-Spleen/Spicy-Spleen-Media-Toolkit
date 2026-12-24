import { describe, expect, it } from "vitest";
import { parseProbe } from "./probe";
import { convertImages } from "../recipes/convertImages";
import { newerThan811, NEWER_FFMPEG, RECOMMENDED_FFMPEG } from "./ffmpegVersions";
import { unreadableWebp, webpAnimation, webpProbe, withWebpAnimation } from "./webpAnim";

const chunk = (tag: string, data: number[]) => [...Buffer.from(tag), data.length & 255, data.length >> 8, 0, 0, ...data, ...(data.length % 2 ? [0] : [])];
const riff = (body: number[]) => Uint8Array.from([...Buffer.from("RIFF"), (body.length + 4) & 255, (body.length + 4) >> 8, 0, 0, ...Buffer.from("WEBP"), ...body]);
/** 480×272, looping `loop` times, two frames (their content isn't looked at). */
export const animatedWebpBytes = (loop = 0) =>
  riff([...chunk("VP8X", [2, 0, 0, 0, 0xdf, 1, 0, 0x0f, 1, 0]), ...chunk("ANIM", [0, 0, 0, 0, loop, 0]), ...chunk("ANMF", [1, 2, 3]), ...chunk("ANMF", [4, 5])]);
const still = riff(chunk("VP8 ", [1, 2, 3, 4]));

/** What ffprobe really says about the same animated WebP: 8.1.1 (and 8.1.2, and older), and a newer FFmpeg. */
const from812 = parseProbe({ format: { format_name: "webp_pipe", size: "478754" }, streams: [{ codec_type: "video", codec_name: "webp", width: 0, height: 0 }] });
const from91 = parseProbe({ format: { format_name: "webp_anim", size: "478754" }, streams: [{ codec_type: "video", codec_name: "webp_anim", width: 480, height: 272 }] });

describe("animated WebP, from the file itself (docs/36)", () => {
  it("knows an animated file, its size and frames; a still one is null; a damaged one throws", () => {
    expect(webpAnimation(animatedWebpBytes())).toMatchObject({ width: 480, height: 272, frames: 2 });
    expect(webpAnimation(still)).toBeNull();
    expect(() => webpAnimation(animatedWebpBytes().slice(0, -4))).toThrow(/damaged/);
    expect(() => webpAnimation(Uint8Array.from(Buffer.from("not a webp file")))).toThrow("Not a WebP");
  });

  it("whether this FFmpeg can read it comes from what it made of the file, not from its version", () => {
    const anim = webpAnimation(animatedWebpBytes())!;
    const old = withWebpAnimation(from812, anim);
    expect(unreadableWebp(old)).toBe(true);
    expect(old.video).toMatchObject({ width: 480, height: 272 }); // the row still shows its size
    expect(old.sizeBytes).toBe(478754);
    const newer = withWebpAnimation(from91, anim);
    expect(unreadableWebp(newer)).toBe(false);
    expect(newer.video!.codec).toBe("webp_anim");
  });

  it("a still or damaged WebP is never called unreadable", () => {
    expect(unreadableWebp(webpProbe(100, null))).toBe(false);
    expect(unreadableWebp(from812)).toBe(false); // no word from the file itself: the old message stays
    expect(unreadableWebp(null)).toBe(false);
    expect(convertImages.build({ path: "C:\\a.webp" }, { format: "png" }, webpProbe(100, null))[0].nothing).toBeUndefined();
  });
});

describe("newer than 8.1.1? (only for a driver error without a number)", () => {
  it.each([
    ["8.1.1-full_build-www.gyan.dev", false], ["8.1.2-full_build-www.gyan.dev", true], ["8.1", false], ["n7.1", false], ["8.0.1-essentials", false], ["2025-11-02-git-abc", false],
    ["9.1-full_build-www.gyan.dev", true], ["8.2", true], ["10.0", true], ["2026-07-27-git-a757b708ae-full_build-www.gyan.dev", true], ["N-120000-gabcdef", true],
  ])("%s → %s", (v, newer) => expect(newerThan811(v)).toBe(newer));
  it("the two versions the app offers", () => {
    expect(newerThan811(RECOMMENDED_FFMPEG)).toBe(false);
    expect(newerThan811(NEWER_FFMPEG)).toBe(true);
  });
});
