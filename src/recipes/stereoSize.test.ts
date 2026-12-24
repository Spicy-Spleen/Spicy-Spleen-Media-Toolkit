// Shrink: Advanced "Stereo size", the "Allow higher than your file" warning with its fix, and the
// kb/s shown on the Sound choice (owner, 2026-11-25; levels in docs/10_Notes_and_warnings.md).

import { describe, expect, it } from "vitest";
import { parseProbe } from "../shared/probe";
import { compressHevc, soundDetail, STEREO_SIZES } from "./compressHevc";
import { resolveOptions } from "./options";
import type { ChoiceOption, OptionValues } from "./types";

const after = (args: string[], flag: string) => args[args.indexOf(flag) + 1];
const audio = (bps: number | null, channels = 2, layout = "stereo", codec = "aac") =>
  parseProbe({
    streams: [
      { codec_type: "video", codec_name: "h264", width: 1920, height: 1080, avg_frame_rate: "24/1" },
      { codec_type: "audio", codec_name: codec, channels, channel_layout: layout, ...(bps ? { bit_rate: String(bps) } : {}) },
    ],
  });
const job = (o: OptionValues, bps: number | null = 320_000) => compressHevc.build({ path: "D:\\v\\Clip.mkv" }, resolveOptions(compressHevc, o), audio(bps))[0];
const option = compressHevc.options.find((x) => x.id === "stereoBitrate") as ChoiceOption;

describe("Stereo size", () => {
  it("defaults to Recommended = the BATs' rates: 128k animation, 192k live action", () => {
    expect(option.default).toBe("recommended");
    expect(after(job({}).args, "-b:a")).toBe("128k");
    expect(after(job({ content: "video" }).args, "-b:a")).toBe("192k");
  });

  it("Smallest and Higher are one step either side, per content", () => {
    expect(STEREO_SIZES).toEqual({
      cartoon: { small: "96k", recommended: "128k", higher: "192k" },
      video: { small: "128k", recommended: "192k", higher: "256k" },
    });
    expect(after(job({ stereoBitrate: "small" }).args, "-b:a")).toBe("96k");
    expect(after(job({ stereoBitrate: "higher", content: "video" }).args, "-b:a")).toBe("256k");
  });

  it("shows the kb/s for the chosen content on screen", () => {
    expect(option.choicesFrom!(resolveOptions(compressHevc, {}))).toEqual([
      ["small", "96 kb/s", "Smallest"],
      ["recommended", "128 kb/s", "Recommended"],
      ["higher", "192 kb/s", "Higher"],
    ]);
    expect(option.choicesFrom!(resolveOptions(compressHevc, { content: "video" })).map((c) => c[1])).toEqual(["128 kb/s", "192 kb/s", "256 kb/s"]);
    expect(option.showIf!(resolveOptions(compressHevc, { audioFormat: "copy" }))).toBe(false);
  });

  it("is capped at the file's own rate, as an info note", () => {
    const j = job({ stereoBitrate: "higher" }, 96_000);
    expect(after(j.args, "-b:a")).toBe("96k");
    expect(j.notices).toEqual([{ level: "info", text: "Audio: 96 kb/s, the same as your file. Going higher wouldn't sound better, only bigger." }]);
  });
});

describe("Allow higher than your file + a rate above the file's", () => {
  it("is a warning with the fix Use <the file's rate>, which turns the cap back on", () => {
    const j = job({ content: "video", aboveSource: true }, 96_000);
    expect(after(j.args, "-b:a")).toBe("192k");
    expect(j.notices).toEqual([
      {
        level: "warning",
        text: "Your file's audio is 96 kb/s. 192 kb/s adds size with no better sound.",
        fix: { label: "Use 96 kb/s", set: { aboveSource: false } },
      },
    ]);
    // Applying the fix gives the file's own rate, with the quiet info note instead.
    const fixed = job({ content: "video", aboveSource: true, ...j.notices![0].fix!.set }, 96_000);
    expect(after(fixed.args, "-b:a")).toBe("96k");
    expect(fixed.notices?.map((n) => n.level)).toEqual(["info"]);
  });

  it("says nothing when the file's own rate is higher, or unknown", () => {
    expect(job({ aboveSource: true }, 320_000).notices).toEqual([]);
    expect(job({ aboveSource: true }, null).notices).toEqual([]);
  });
});

describe("Sound choice shows the resulting rate", () => {
  const o = (x: OptionValues = {}) => resolveOptions(compressHevc, x);
  it("the same as the file when every file keeps its own lower rate", () => {
    expect(soundDetail("stereo", o(), [audio(96_000)])).toBe("· 96 kb/s (same as your file)");
    expect(soundDetail("stereo", o(), [audio(96_000), audio(96_000)])).toBe("· 96 kb/s (same as your files)");
  });
  it("the chosen rate otherwise; 'up to' when files differ; nothing for Keep original", () => {
    expect(soundDetail("stereo", o(), [audio(320_000)])).toBe("· 128 kb/s");
    expect(soundDetail("stereo", o({ content: "video" }), [])).toBe("· 192 kb/s");
    expect(soundDetail("stereo", o(), [audio(96_000), audio(320_000)])).toBe("· up to 128 kb/s");
    expect(soundDetail("copy", o(), [audio(96_000)])).toBeNull();
  });
  it("Surround uses Surround size, capped per surround track", () => {
    expect(soundDetail("surround", o(), [audio(640_000, 6, "5.1(side)", "ac3")])).toBe("· 256 kb/s");
    expect(soundDetail("surround", o(), [audio(192_000, 6, "5.1(side)", "ac3")])).toBe("· 192 kb/s (same as your file)");
    expect(soundDetail("surround", o(), [audio(96_000)])).toBeNull(); // stereo files only: the choice is greyed out, no rate
    expect(soundDetail("surround", o(), [])).toBe("· 256 kb/s"); // no files yet: the chosen rate
  });
});
