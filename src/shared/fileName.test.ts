import { describe, expect, it } from "vitest";
import { RECIPES } from "../recipes";
import { voiceEffects } from "../recipes/voiceEffects";
import { matchingPattern, namePatterns, shortList } from "./fileName";
import { basename, DEFAULT_OUTPUT, DEFAULT_PATTERN, isOwnOutput, plannedOutputs } from "./output";

const at = (pattern: string) => ({ ...DEFAULT_OUTPUT, pattern });

describe("File name (docs/29 #1)", () => {
  it("offers the tool's own default first, then the other way round; other defaults only themselves", () => {
    expect(namePatterns("{name}_{prefix}.{ext}")).toEqual(["{name}_{prefix}.{ext}", "{prefix}_{name}.{ext}"]);
    expect(namePatterns("{prefix}_{name}.{ext}")).toEqual(["{prefix}_{name}.{ext}", "{name}_{prefix}.{ext}"]);
    const single = RECIPES.filter((r) => namePatterns(r.defaultPattern ?? DEFAULT_PATTERN).length === 1).map((r) => r.id);
    expect(single).toEqual([
      "publish-upload", "audio-normalize", "subtitles-extract", "deck-slice-keys", "deck-stencil", "webp-extract-frames", "webp-rebuild", "webp-loop-count",
      "sprite-slice", "stinger-sound", "frame-slice", "frame-stitch", "image-to-jpeg", "icon-previews", "convert-images",
    ]);
  });

  it("a saved pattern shows as the choice it equals, any other as My own…", () => {
    const p = namePatterns("{name}_{prefix}.{ext}");
    expect(matchingPattern("{prefix}_{name}.{ext}", p)).toBe("{prefix}_{name}.{ext}");
    expect(matchingPattern(" {name}_{prefix} ", p)).toBe("{name}_{prefix}.{ext}");
    expect(matchingPattern("{name} (new).{ext}", p)).toBeNull();
    expect(matchingPattern("", p)).toBeNull();
  });

  it("three effects never get the same name, whatever the pattern", () => {
    const outs = voiceEffects.build({ path: "D:\\v\\line1.mp3" }, { effect: "android,rogue,radio", format: "mp3" }, null).map((j) => j.output);
    const names = (pattern: string, list = outs) => plannedOutputs("D:\\v\\line1.mp3", list, at(pattern), true).map(basename);
    expect(names("{name}_{prefix}.{ext}")).toEqual(["line1_Android.mp3", "line1_Roguesignal.mp3", "line1_Radio.mp3"]);
    expect(names("{prefix}_{name}.{ext}")).toEqual(["Android_line1.mp3", "Roguesignal_line1.mp3", "Radio_line1.mp3"]);
    expect(names("{name} new.{ext}")).toEqual(["line1 new_Android.mp3", "line1 new_Roguesignal.mp3", "line1 new_Radio.mp3"]);
    expect(names("{name}")).toEqual(["line1_Android.mp3", "line1_Roguesignal.mp3", "line1_Radio.mp3"]);
    expect(names("my voice")).toEqual(["my voice_Android.mp3", "my voice_Roguesignal.mp3", "my voice_Radio.mp3"]);
    // One ticked too, so the next one ticked isn't taken for it.
    expect(names("{name} new.{ext}", outs.slice(2))).toEqual(["line1 new_Radio.mp3"]);
  });

  it("numbered files get their number only when the names would be the same", () => {
    const subs = [{ prefix: "Subs", ext: "srt", n: "0" }, { prefix: "Subs", ext: "srt", n: "2" }];
    const names = (n: number, pattern: string) => plannedOutputs("D:\\v\\Movie.mkv", subs.slice(0, n), at(pattern)).map(basename);
    expect(names(2, "{name}.{ext}")).toEqual(["Movie_0.srt", "Movie_2.srt"]);
    expect(names(1, "{name}.{ext}")).toEqual(["Movie.srt"]);
    // Same name in different folders is fine (Loop count).
    expect(plannedOutputs("D:\\v\\a.webp", [{ prefix: "", ext: "webp", subfolder: "x" }, { prefix: "", ext: "webp", subfolder: "y" }], at("{name}.{ext}"))).toEqual(["D:\\v\\x\\a.webp", "D:\\v\\y\\a.webp"]);
  });

  it("files named the other way round are still known as the app's own, when their original is beside them", () => {
    const stems = new Set(["Ep 1", "Ep 1_CPU_Cartoon", "Ep 1_CPU_Cartoon (2)", "Song_Audio", "clip_alpha", "clip"]);
    expect(isOwnOutput("D:\\v\\Ep 1_CPU_Cartoon.mp4", stems)).toBe(true);
    expect(isOwnOutput("D:\\v\\Ep 1_CPU_Cartoon (2).mp4", stems)).toBe(true);
    expect(isOwnOutput("D:\\v\\Song_Audio.m4a", stems)).toBe(false);
    expect(isOwnOutput("D:\\v\\clip_alpha.mov", stems)).toBe(false);
    expect(isOwnOutput("D:\\v\\Ep 1.mkv", stems)).toBe(false);
  });

  it("a long list is cut short", () => {
    expect(shortList(["a", "b", "c"])).toBe("a, b, c");
    expect(shortList(["a", "b", "c", "d", "e"])).toBe("a, b, c and 2 more");
  });
});
