import { describe, expect, it } from "vitest";
import { audioRemove, audioReplace } from "../recipes/audioTools";
import { changeContainer } from "../recipes/changeContainer";
import { compressHevc } from "../recipes/compressHevc";
import { resolveOptions } from "../recipes/options";
import { subtitlesAdd } from "../recipes/subtitlesAdd";
import type { OptionValues, Recipe, RecipeInput } from "../recipes/types";
import { buildWithChanges, cardCommandKey, type RowChange } from "./cardChanges";
import { instantArgs } from "./clipCutter/args";
import { parseProbe } from "./probe";

// docs/34 C1: Apple's players only open HEVC in MP4/MOV when it is tagged hvc1.
const file = (codec: string, more: Record<string, unknown> = {}, first: object[] = []) =>
  parseProbe({ streams: [...first, { codec_type: "video", codec_name: codec, ...more }, { codec_type: "audio", codec_name: "aac", channels: 2 }] });
const COVER = { codec_type: "video", codec_name: "mjpeg", disposition: { attached_pic: 1 } };
const run = (r: Recipe, o: OptionValues, p = file("hevc"), input: Partial<RecipeInput> = {}) => r.build({ path: "in.mp4", ...input }, resolveOptions(r, o), p)[0].args.join(" ");

describe("HEVC in MP4 and MOV gets Apple's tag", () => {
  it("Shrink: every encoder in MP4, never in MKV", () => {
    for (const encoder of ["cpu", "nvenc", "amf", "qsv"]) {
      expect(run(compressHevc, { encoder })).toContain("-tag:v hvc1 -movflags +faststart");
      expect(run(compressHevc, { encoder, container: "mkv" })).not.toContain("-tag");
    }
  });

  it("Change file type: HEVC into MP4 and MOV; not into MKV, not other codecs, not an unread file", () => {
    for (const target of ["mp4", "mov"]) expect(run(changeContainer, { target })).toContain("-tag:v hvc1");
    expect(run(changeContainer, { target: "mkv" })).not.toContain("-tag");
    for (const c of ["h264", "av1", "vp9", "mpeg4"]) expect(run(changeContainer, { target: "mp4" }, file(c))).not.toContain("-tag");
    expect(changeContainer.build({ path: "in.mkv" }, { target: "mp4" }, null)[0].args).not.toContain("-tag:v");
  });

  it("Dolby Vision keeps its own tag", () => {
    expect(run(changeContainer, { target: "mp4" }, file("hevc", { codec_tag_string: "dvh1" }))).not.toContain("-tag");
  });

  it("the other tools that copy video: Remove sound, Add subtitles (every stream), Replace audio", () => {
    expect(run(audioRemove, {})).toContain("-c copy -tag:v:0 hvc1");
    expect(run(audioRemove, {}, file("hevc"), { path: "in.mkv" })).not.toContain("-tag");
    // The cover art is a video stream too; with it first, the video is the second one.
    expect(run(audioRemove, {}, file("hevc", {}, [COVER]))).toContain("-tag:v:1 hvc1");
    const subtitles = [{ path: "a.srt", label: "", language: "eng", forced: false }] as unknown as RecipeInput["subtitles"];
    expect(run(subtitlesAdd, {}, file("hevc"), { subtitles })).toContain("-c copy -tag:v:0 hvc1");
    expect(run(subtitlesAdd, {}, file("hevc"), { subtitles, path: "in.mkv" })).not.toContain("-tag");
    expect(run(audioReplace, {}, file("hevc"), { second: "b.m4a" })).toContain("-tag:v hvc1");
    expect(run(audioReplace, {}, file("h264"), { second: "b.m4a" })).not.toContain("-tag");
  });

  it("Clip Cutter's Fast cut: HEVC clips in MP4/MOV only", () => {
    const cut = (ext: string, codec: string) => instantArgs("a", { in: 0, action: null, out: 5 }, { title: "", comment: "", original: "" }, ext, { codec }).join(" ");
    expect(cut("mp4", "hevc")).toContain("-c copy -tag:v hvc1");
    expect(cut("mov", "hevc")).toContain("-tag:v hvc1");
    expect(cut("mkv", "hevc")).not.toContain("-tag");
    expect(cut("mp4", "h264")).not.toContain("-tag");
  });
});

describe("the tag follows a card's own changes", () => {
  const card = (changes: RowChange[], o: OptionValues = {}) => buildWithChanges(compressHevc, { path: "in.mkv" }, resolveOptions(compressHevc, o), null, changes)[0].args;
  it("H.264 instead of HEVC: gone (FFmpeg refuses it there)", () => {
    expect(card([{ op: "set", option: "-c:v", value: "libx264" }])).not.toContain("-tag:v");
  });
  it("MKV → MP4 by a card: added; MP4 → MKV: gone", () => {
    expect(card([{ op: "set", option: "{output}", value: "mp4" }], { container: "mkv" }).join(" ")).toContain("-tag:v hvc1");
    expect(card([{ op: "set", option: "{output}", value: "mkv" }])).not.toContain("-tag:v");
  });
  it("a card that sets or removes the tag itself is left alone", () => {
    expect(card([{ op: "set", option: "-tag:v", value: "hev1" }]).join(" ")).toContain("-tag:v hev1");
    expect(card([{ op: "remove", option: "-tag:v" }])).not.toContain("-tag:v");
  });
  it("a card confirmed before the tag existed stays confirmed", () => {
    expect(cardCommandKey(compressHevc, {}, [{ op: "set", option: "-crf", value: "30" }])).not.toContain("hvc1");
  });
});
