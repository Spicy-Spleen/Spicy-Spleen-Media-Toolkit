import { describe, expect, it } from "vitest";
import { missingEncoders, NEEDED_ENCODERS, parseEncoders } from "./requirements";

// The start of `ffmpeg -hide_banner -encoders` (gyan.dev full build), shortened.
const SAMPLE = [
  "Encoders:",
  " V..... = Video",
  " A..... = Audio",
  " ------",
  " V....D a64multi             Multicolor charset for Commodore 64 (codec a64_multi)",
  " V....D libx264              libx264 H.264 / AVC / MPEG-4 AVC / MPEG-4 part 10 (codec h264)",
  " V....D libx265              libx265 H.265 / HEVC (codec hevc)",
  " A....D aac                  AAC (Advanced Audio Coding)",
  " S..... mov_text             3GPP Timed Text subtitle",
].join("\r\n");

describe("FFmpeg build requirements (spec 10, Option A step 4)", () => {
  it("reads encoder names, not the legend", () => {
    expect(parseEncoders(SAMPLE)).toEqual(["a64multi", "libx264", "libx265", "aac", "mov_text"]);
  });

  it("names the tools a build without libvpx-vp9, libwebp, libopus and LAME cannot run", () => {
    const missing = missingEncoders(parseEncoders(SAMPLE));
    expect(missing.map((m) => m.encoder)).toEqual(["libvpx-vp9", "libwebp", "libopus", "libmp3lame"]);
    expect(missing.flatMap((m) => m.tools)).toContain("Transparent WebM");
    expect(missingEncoders(NEEDED_ENCODERS.map((n) => n.encoder))).toEqual([]);
    expect(missingEncoders(undefined)).toEqual([]); // list unknown: say nothing rather than guess
  });
});
