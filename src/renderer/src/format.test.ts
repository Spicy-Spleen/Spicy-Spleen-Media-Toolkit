import { describe, expect, it } from "vitest";
import { parseProbe } from "../../shared/probe";
import { biggerText, isSoundFile, ownOutputsText, sampleTip, shortFileName, skippedText, trackLabel } from "./format";

describe("track labels in the pickers", () => {
  it("show title and language separately, plus codec, layout and bitrate (stream bit_rate or MKV BPS tag)", () => {
    const p = parseProbe({
      streams: [
        { codec_type: "audio", codec_name: "dts", channels: 6, channel_layout: "5.1(side)", tags: { language: "English", title: "Director's commentary", BPS: "1509000" } },
        { codec_type: "audio", codec_name: "aac", channels: 2, channel_layout: "stereo", bit_rate: "192000", tags: { language: "und" } },
      ],
    });
    expect(trackLabel(p.audio[0])).toBe("Track 1 · title “Director's commentary” · tagged English · DTS 5.1(side) · 1509 kb/s");
    expect(trackLabel(p.audio[1])).toBe("Track 2 · no title · no language tag · AAC stereo · 192 kb/s");
  });

  it("subtitles show line count and signs-only (real file: Cowboy Bebop 01)", () => {
    const p = parseProbe({
      streams: [
        { codec_type: "subtitle", codec_name: "ass", tags: { language: "eng", title: "Signs [OZC]", NUMBER_OF_FRAMES: "10" } },
        { codec_type: "subtitle", codec_name: "ass", tags: { language: "jpn", title: "Subtitles [OZC]", NUMBER_OF_FRAMES: "224" } },
      ],
    });
    expect(trackLabel(p.subtitles[0])).toBe("Track 1 · title “Signs [OZC]” · tagged English · ASS · 10 lines · signs only");
    expect(trackLabel(p.subtitles[1])).toBe("Track 2 · title “Subtitles [OZC]” · tagged Japanese · ASS · 224 lines");
  });
});

describe("the Sample and compare tip (owner, 2026-11-26)", () => {
  it("names the file, shortened in the middle when long; no '(the first file)'", () => {
    expect(sampleTip("Fractal flight 01.mp4")).toBe(
      "Sample and compare: try these settings on 10 seconds of Fractal flight 01.mp4 and see the result next to the original, with a size estimate.\n\nYour files aren't changed. Another file? Use ⋮ on its row.",
    );
    const bebop = "[YakuboEncodes] Cowboy Bebop - 01 [BD 1080p 10bit][x265 HEVC][Dual Audio 5.1].mkv";
    expect(shortFileName(bebop)).toBe("[YakuboEncodes] Cowboy Beb…udio 5.1].mkv");
    expect([...shortFileName(bebop)]).toHaveLength(40);
    expect(sampleTip(bebop)).not.toContain("first file");
    expect(shortFileName("x".repeat(40))).toBe("x".repeat(40));
  });
});

describe("tool file rows (docs/28 #6)", () => {
  it("skipped files: the right words for one and for several, in any tool", () => {
    expect(skippedText(1)).toBe("1 file skipped: this tool can't use it");
    expect(skippedText(3)).toBe("3 files skipped: this tool can't use them");
    expect(ownOutputsText(1)).toBe("1 file skipped: this app made it");
    expect(ownOutputsText(3)).toBe("3 files skipped: this app made them");
  });
  it("a sound file gets the sound icon, also while it is still being read; a video or picture doesn't", () => {
    const probe = (...types: string[]) => parseProbe({ streams: types.map((codec_type) => ({ codec_type, codec_name: "x" })) });
    expect(isSoundFile("D:\\v\\line.mp3", null)).toBe(true);
    expect(isSoundFile("D:\\v\\clip.mp4", null)).toBe(false);
    expect(isSoundFile("D:\\v\\only sound.mp4", probe("audio"))).toBe(true);
    expect(isSoundFile("D:\\v\\clip.mkv", probe("video", "audio"))).toBe(false);
  });
});

describe("docs/35 #4: a finished Shrink file bigger than its original", () => {
  it("says how much bigger; nothing when it is smaller, the same or unknown", () => {
    expect(biggerText(1000, 1120)).toBe("The new file is 12% bigger than your original.");
    expect(biggerText(100000, 100100)).toBe("The new file is a little bigger than your original.");
    for (const [a, b] of [[1000, 1000], [1000, 400], [null, 5], [1000, null]] as const) expect(biggerText(a, b)).toBeNull();
  });
});
