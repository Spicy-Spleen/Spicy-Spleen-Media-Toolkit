// O2 (docs/16): a file with embedded cover art listed first must not have the picture encoded as its video.
// FFmpeg's "0:V:0" (capital V) skips attached pictures. Files WITHOUT cover art keep the BATs' "0:v:0"
// exactly, so every BAT-port test stays as it was.

import { describe, expect, it } from "vitest";
import { parseProbe, videoMap } from "../shared/probe";
import { audioReplace } from "./audioTools";
import { changeContainer } from "./changeContainer";
import { compressHevc } from "./compressHevc";
import { resolveOptions } from "./options";
import { publishUpload } from "./publishUpload";
import type { OptionValues, Recipe } from "./types";

const video = { codec_type: "video", codec_name: "h264", width: 1920, height: 1080, avg_frame_rate: "30/1" };
const cover = { codec_type: "video", codec_name: "mjpeg", width: 600, height: 600, disposition: { attached_pic: 1 } };
const audio = { codec_type: "audio", codec_name: "aac", channels: 2, channel_layout: "stereo" };
const withCover = parseProbe({ streams: [cover, video, audio] });
const plain = parseProbe({ streams: [video, audio] });

const mapped = (r: Recipe, o: OptionValues, probe: typeof plain, second?: string) => {
  const args = r.build({ path: "D:\v\Clip.mp4", second }, resolveOptions(r, o), probe)[0].args;
  return args.filter((a, i) => args[i - 1] === "-map" && /^0:v/i.test(a));
};

describe("O2: cover art is never picked as the video", () => {
  it("the probe notices cover art", () => {
    expect(withCover.coverArt).toBe(true);
    expect(plain.coverArt).toBe(false);
    expect(videoMap(withCover)).toBe("0:V:0");
    expect(videoMap(plain)).toBe("0:v:0");
    expect(videoMap(null)).toBe("0:v:0");
  });

  const cases: [string, Recipe, OptionValues, string?][] = [
    ["Shrink", compressHevc, {}],
    ["Change file type", changeContainer, {}],
    ["Upload-ready: YouTube", publishUpload, { target: "youtube" }],
    ["Upload-ready: general", publishUpload, { target: "general" }],
    ["Replace audio", audioReplace, {}, "D:\v\new.m4a"],
  ];
  for (const [label, recipe, opts, second] of cases) {
    it(`${label}: maps the real video when cover art is present, and keeps the BAT's 0:v:0 otherwise`, () => {
      expect(mapped(recipe, opts, withCover, second)).toEqual(["0:V:0"]);
      expect(mapped(recipe, opts, plain, second)).toEqual(["0:v:0"]);
    });
  }
});
