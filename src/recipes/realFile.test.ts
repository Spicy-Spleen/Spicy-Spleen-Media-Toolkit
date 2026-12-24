// Tests built from the owner's real file:
// "[YakuboEncodes] Cowboy Bebop - 01 [BD 1080p 10bit][x265 HEVC][Dual Audio 5.1].mkv"
// (stream list as ffprobe / analyze_full.py reported it on 2026-11-21).

import { describe, expect, it } from "vitest";
import { IN } from "../../test/batArgs";
import { normalizeLanguage } from "../shared/languages";
import { parseProbe } from "../shared/probe";
import { chooseEnglishSubtitles, compressHevc } from "./compressHevc";
import { resolveOptions } from "./options";
import type { OptionValues } from "./types";

const stats = (frames: number) => ({ NUMBER_OF_FRAMES: String(frames), "NUMBER_OF_FRAMES-eng": String(frames) });

const bebop = parseProbe({
  format: {
    duration: "1483.164000",
    size: "369428089",
    format_name: "matroska,webm",
    tags: { title: "[YakuboEncodes] Cowboy Bebop - 01 [BD 1080p 10bit][x265 HEVC][Dual Audio 5.1]" },
  },
  chapters: [{}, {}, {}, {}, {}, {}],
  streams: [
    { codec_type: "video", codec_name: "hevc", width: 1448, height: 1080, avg_frame_rate: "24000/1001", tags: { language: "Japanese", title: "YakuboEncode (BD 1080p 10bit x265 HEVC)", ...stats(35559) } },
    { codec_type: "audio", codec_name: "opus", channels: 6, channel_layout: "5.1", tags: { language: "English", title: "English 5.1 Surround (Opus 192kbps)" } },
    { codec_type: "audio", codec_name: "opus", channels: 6, channel_layout: "5.1", tags: { language: "Japanese", title: "Japanese 5.1 Surround (Opus 192kbps)" } },
    { codec_type: "subtitle", codec_name: "ass", tags: { language: "eng", title: "Signs [OZC]", ...stats(10) } },
    { codec_type: "subtitle", codec_name: "ass", tags: { language: "jpn", title: "Subtitles [OZC]", ...stats(224) } },
    { codec_type: "attachment", tags: { filename: "encoding-source-code.7z", mimetype: "application/x-7z-compressed" } },
    { codec_type: "attachment", codec_name: "ttf", tags: { filename: "HelveticaNeueLTCom-MdSemiEx.ttf", mimetype: "application/x-truetype-font" } },
    { codec_type: "attachment", codec_name: "ttf", tags: { filename: "GaramondPremrPro.otf", mimetype: "application/x-truetype-font" } },
  ],
});

const build = (chosen: OptionValues, fileOptions?: { audioTracks?: number[]; subtitleTracks?: number[] }) =>
  compressHevc.build({ path: IN, fileOptions }, resolveOptions(compressHevc, chosen), bebop)[0];
const str = (o: OptionValues, f?: { audioTracks?: number[]; subtitleTracks?: number[] }) => build(o, f).args.join(" ");

describe("file scan of the real file", () => {
  it("normalises full-word language tags, reads line counts, signs-only titles, frames, fonts, chapters", () => {
    expect(bebop.video).toMatchObject({ language: "jpn", languageRaw: "Japanese", frames: 35559 });
    expect(bebop.audio.map((a) => [a.language, a.languageRaw])).toEqual([["eng", "English"], ["jpn", "Japanese"]]);
    expect(bebop.subtitles.map((s) => [s.title, s.lines, s.signsOnly])).toEqual([["Signs [OZC]", 10, true], ["Subtitles [OZC]", 224, false]]);
    expect(bebop.attachments.map((a) => a.isFont)).toEqual([false, true, true]);
    expect(bebop.chapters).toBe(6);
  });
});

describe("language tags", () => {
  it("normalises names, regional and two-letter codes to ISO 639-2", () => {
    expect(["English", "english", "en", "en-US", "ENG", "English (SDH)"].map(normalizeLanguage)).toEqual(Array(6).fill("eng"));
    expect(["Japanese", "ja", "jpn", "日本語"].map(normalizeLanguage)).toEqual(Array(4).fill("jpn"));
    expect(["Deutsch", "German", "de", "deu", "ger"].map(normalizeLanguage)).toEqual(Array(5).fill("ger"));
    expect(["Français", "fr", "fra"].map(normalizeLanguage)).toEqual(Array(3).fill("fre"));
    expect(["pt-BR", "Brazilian Portuguese"].map(normalizeLanguage)).toEqual(["por", "por"]);
    expect([null, "", "und", "Undefined", "zxx"].map(normalizeLanguage)).toEqual(Array(5).fill(null));
    expect(normalizeLanguage("xyz")).toBe("xyz"); // unknown 3-letter code kept
    expect(normalizeLanguage("Klingon dub")).toBeNull();
  });

  it("writes proper codes for every kept stream whose tag was a word (MP4 drops words)", () => {
    const args = str({ audio: "english", subtitles: "english" });
    expect(args).toContain("-metadata:s:v:0 language=jpn");
    expect(args).toContain("-metadata:s:a:0 language=eng");
    expect(args).not.toContain("-metadata:s:s:0 language"); // the subtitle tags were already codes
  });

  it("English only finds the audio tagged with the full word English", () => {
    expect(build({ audio: "english" }).choices?.audio?.reason).toBe("English audio (track 1 “English 5.1 Surround (Opus 192kbps)”)");
  });
});

describe("titles describe what was written (owner, 2026-11-21)", () => {
  it("audio titles are generated from the output", () => {
    expect(str({ audio: "english" })).toContain("-metadata:s:a:0 title=English · Stereo AAC");
    expect(str({ audio: "english", audioFormat: "dialogue" })).toContain("title=English · Stereo AAC, clearer voices");
    expect(str({ audio: "english", audioFormat: "surround", container: "mkv" })).toContain("title=English · 5.1 Surround Opus");
    expect(str({ audio: "english", audioFormat: "surround" })).toContain("title=English · 5.1 Surround AAC");
    expect(str({ audio: "english", audioFormat: "copy", container: "mkv" })).toContain("title=English · 5.1 Surround Opus");
  });

  it("the video gets a title from the output, and the container title is removed", () => {
    const args = str({});
    expect(args).toContain("-metadata:s:v:0 title=HEVC · 1448×1080");
    expect(args).toContain("-metadata title= ");
  });

  it("subtitle titles that describe content are kept", () => {
    expect(str({ audio: "english", subtitles: "english" })).not.toContain("-metadata:s:s:0 title");
  });

  it("content titles such as Commentary are kept after the new description", () => {
    const p = parseProbe({ streams: [{ codec_type: "video", codec_name: "h264" }, { codec_type: "audio", codec_name: "ac3", channels: 2, tags: { language: "eng", title: "Director's commentary" } }] });
    expect(compressHevc.build({ path: IN }, resolveOptions(compressHevc, {}), p)[0].args.join(" ")).toContain(
      "title=English · Stereo AAC · Director's commentary",
    );
  });

  it("Keep original titles (off by default) copies titles unchanged but still fixes language codes", () => {
    const args = str({ audio: "english", keepTitles: true });
    expect(args).not.toContain("title=");
    expect(args).toContain("-metadata:s:a:0 language=eng");
  });
});

describe("subtitle choice (owner's rules, real file)", () => {
  it("Japanese audio → the full 224-line track tagged jpn, with the reason", () => {
    const job = build({ audio: "pick", audioPick: [1], subtitles: "english" });
    expect(job.args.join(" ")).toContain("-map 0:s:1 -c:s mov_text");
    expect(job.choices?.subtitles?.reason).toMatch(/^Likely full English subtitles for the Japanese audio: track 2 “Subtitles \[OZC\]”, 224 lines/);
  });

  it("English audio → the English signs track", () => {
    const job = build({ audio: "english", subtitles: "english" });
    expect(job.args.join(" ")).toContain("-map 0:s:0 -c:s mov_text");
    expect(job.choices?.subtitles?.reason).toMatch(/^Signs only \(track 1 “Signs \[OZC\]”, 10 lines\)/);
  });

  it("a per-file choice still wins", () => {
    expect(str({ audio: "english", subtitles: "english" }, { subtitleTracks: [1] })).toContain("-map 0:s:1 -c:s mov_text");
  });

  it("rules on their own", () => {
    const sub = (index: number, language: string | null, title: string | null, lines: number | null) => ({
      index, codec: "ass", language, languageRaw: language, title, lines, signsOnly: /signs|songs|forced/i.test(title ?? ""), imageBased: false,
    });
    // Japanese audio, an English full track exists: take it.
    expect(chooseEnglishSubtitles([sub(0, "eng", "Signs", 10), sub(1, "eng", "Full", 300)], "jpn")?.tracks).toEqual([1]);
    // English audio, no signs track: the English full track.
    expect(chooseEnglishSubtitles([sub(0, "eng", null, 300)], "eng")?.tracks).toEqual([0]);
    // Japanese audio, only a Japanese-tagged track with few lines and no "Subtitles" title: not trusted.
    expect(chooseEnglishSubtitles([sub(0, "jpn", "Karaoke", 12), sub(1, "jpn", null, 20)], "jpn")).toBeNull();
    // Japanese audio, only English signs: used, and the reason says there are no full subtitles.
    expect(chooseEnglishSubtitles([sub(0, "eng", "Songs & Signs", 30)], "jpn")?.reason).toContain("no full subtitles");
  });
});

describe("fonts, styled subtitles and chapters", () => {
  it("MP4 with ASS + font attachments: a warning with the fix Use MKV (owner, 2026-11-25)", () => {
    expect(build({ audio: "english", subtitles: "english" }).notices).toContainEqual({
      level: "warning",
      text: "Styled subtitles (ASS with fonts) lose their styling in MP4; MKV keeps it.",
      fix: { label: "Use MKV", set: { container: "mkv" } },
    });
    // The fix alone is enough: in MKV the styled subtitles and their fonts are copied, and the warning is gone.
    const fixed = { audio: "english", subtitles: "english", container: "mkv" };
    expect(build(fixed).notices ?? []).toEqual([]);
    expect(str(fixed)).toContain("-c:s copy -map 0:t:1 -map 0:t:2");
  });

  it("MKV copying ASS maps the fonts only, never the .7z or other attachments", () => {
    const args = str({ subtitles: "keepall", container: "mkv" });
    expect(args).toContain("-map 0:s? -c:s copy -map 0:t:1 -map 0:t:2");
    expect(args).not.toContain("0:t:0");
    expect(build({ subtitles: "keepall", container: "mkv" }).warnings).toEqual([]);
  });

  it("no attachments are mapped when subtitles are converted or dropped", () => {
    expect(str({ subtitles: "none", container: "mkv" })).not.toContain("0:t:");
    expect(str({})).not.toContain("0:t:");
  });

  it("chapters are kept by default (as the BATs) and can be switched off", () => {
    expect(str({})).toContain("-map_chapters 0");
    expect(str({ chapters: false })).toContain("-map_chapters -1");
  });
});
