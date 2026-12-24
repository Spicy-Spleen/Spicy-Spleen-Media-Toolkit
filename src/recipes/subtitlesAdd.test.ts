// Subtitles → Add to a video (docs/25 step 2): name guesses, encodings, matching dropped SRTs, and the command.
import { describe, expect, it } from "vitest";
import { codePageFor, inspectSrtBytes, matchSubtitlesToVideos, newSubtitleFile, srtNameInfo, withLanguage } from "../shared/subtitleFiles";
import { knownLanguage, normalizeLanguage } from "../shared/languages";
import { parseProbe } from "../shared/probe";
import { isOwnOutput } from "../shared/output";
import { subtitlesAdd } from "./subtitlesAdd";
import type { SubtitleFile } from "./types";

const enc = (s: string) => new TextEncoder().encode(s);
const SRT = "1\r\n00:00:00,500 --> 00:00:02,000\r\nHello\r\n";

describe("what an SRT's name says", () => {
  it("reads a known language from the part after the video's name", () => {
    expect(srtNameInfo("Movie", "Movie.en.srt")).toEqual({ language: "eng", label: "", forced: false });
    expect(srtNameInfo("Movie", "Movie.French.srt").language).toBe("fre");
    expect(srtNameInfo("Movie", "Movie.pt-BR.srt").language).toBe("por");
    expect(srtNameInfo("Movie (2020)", "Movie (2020).ger.srt").language).toBe("ger");
  });
  it("never takes an unknown word as a language (normalizeLanguage would keep 'sdh' and 'web')", () => {
    expect(normalizeLanguage("sdh")).toBe("sdh"); // why the guess can't use normalizeLanguage
    expect(knownLanguage("sdh")).toBeNull();
    expect(srtNameInfo("Movie", "Movie.sdh.srt")).toEqual({ language: null, label: "SDH", forced: false });
    expect(srtNameInfo("Movie", "Movie.web.srt")).toEqual({ language: null, label: "", forced: false });
  });
  it("puts forced and sdh in the label; forced also sets the flag", () => {
    expect(srtNameInfo("Movie", "Movie.en.forced.srt")).toEqual({ language: "eng", label: "Forced", forced: true });
    expect(srtNameInfo("Movie", "Movie.en.sdh.srt")).toEqual({ language: "eng", label: "SDH", forced: false });
    expect(srtNameInfo("Movie", "Movie.forced.sdh.ja.srt")).toEqual({ language: "jpn", label: "Forced SDH", forced: true });
  });
  it("guesses nothing from the video's own name or from another name", () => {
    expect(srtNameInfo("English Lesson", "English Lesson.srt")).toEqual({ language: null, label: "", forced: false });
    expect(srtNameInfo("Movie", "Other.en.srt").language).toBeNull();
    expect(srtNameInfo("Episode 1", "Episode 10.en.srt").language).toBeNull();
  });
});

describe("an SRT's text encoding", () => {
  it("UTF-8 (with or without BOM) and plain ASCII need nothing", () => {
    expect(inspectSrtBytes(enc(SRT))).toEqual({ encoding: "utf-8", cues: 1, problem: null });
    expect(inspectSrtBytes(enc(`\uFEFF${SRT.replace("Hello", "Été")}`)).encoding).toBe("utf-8");
  });
  it("UTF-16 with a BOM needs nothing", () => {
    const le = new Uint8Array([0xff, 0xfe, ...Array.from(SRT).flatMap((c) => [c.charCodeAt(0), 0])]);
    expect(inspectSrtBytes(le)).toMatchObject({ encoding: "utf-16", cues: 1, problem: null });
  });
  it("Windows-1252 accents are found (é = 0xE9 is not valid UTF-8)", () => {
    const bytes = enc(SRT.replace("Hello", "Caf?")).map((b) => (b === 0x3f ? 0xe9 : b));
    expect(inspectSrtBytes(bytes)).toEqual({ encoding: "other", cues: 1, problem: null });
  });
  it("an empty or broken SRT gets a plain message", () => {
    expect(inspectSrtBytes(enc("")).problem).toBe("This SRT file is empty.");
    expect(inspectSrtBytes(enc("  \r\n ")).problem).toBe("This SRT file is empty.");
    expect(inspectSrtBytes(enc("just some text")).problem).toMatch(/no subtitle times/);
  });
  it("the code page follows the language, Western European when unknown, unless picked by hand", () => {
    expect(codePageFor("fre")).toBe("CP1252");
    expect(codePageFor("pol")).toBe("CP1250");
    expect(codePageFor("rus")).toBe("CP1251");
    expect(codePageFor(null)).toBe("CP1252");
    const s = newSubtitleFile("Movie", "C:\\v\\Movie.srt", { encoding: "other", problem: null });
    expect(s.charset).toBe("CP1252");
    expect(withLanguage(s, "gre").charset).toBe("CP1253");
    expect(withLanguage({ ...s, charset: "CP1257", charsetPicked: true }, "gre").charset).toBe("CP1257");
    expect(newSubtitleFile("Movie", "C:\\v\\Movie.ru.srt", { encoding: "other", problem: null }).charset).toBe("CP1251");
    expect(newSubtitleFile("Movie", "C:\\v\\Movie.ru.srt", { encoding: "utf-8", problem: null }).charset).toBeNull();
  });
});

describe("SRTs dropped on the page", () => {
  it("go to the video whose name they start with; the longest name wins; the rest are reported", () => {
    const videos = ["C:\\v\\Movie.mkv", "C:\\v\\Movie.Extended.mkv", "C:\\v\\Episode 1.mp4"];
    const r = matchSubtitlesToVideos(videos, ["D:\\s\\Movie.en.srt", "D:\\s\\Movie.Extended.en.srt", "D:\\s\\Episode 10.srt", "D:\\s\\episode 1.FR.srt"]);
    expect(r.matched.get("C:\\v\\Movie.mkv")).toEqual(["D:\\s\\Movie.en.srt"]);
    expect(r.matched.get("C:\\v\\Movie.Extended.mkv")).toEqual(["D:\\s\\Movie.Extended.en.srt"]);
    expect(r.matched.get("C:\\v\\Episode 1.mp4")).toEqual(["D:\\s\\episode 1.FR.srt"]);
    expect(r.unmatched).toEqual(["D:\\s\\Episode 10.srt"]);
  });
});

const sub = (over: Partial<SubtitleFile> = {}): SubtitleFile => ({ path: "C:\\v\\Movie.en.srt", language: "eng", label: "", forced: false, charset: null, ...over });
const probeWith = (subs: Record<string, unknown>[] = [], extra: Record<string, unknown>[] = []) =>
  parseProbe({ format: { duration: "60" }, streams: [{ codec_type: "video", codec_name: "h264" }, { codec_type: "audio", codec_name: "aac" }, ...subs, ...extra] });

describe("Add subtitles: the command", () => {
  it("MKV: copies everything, adds each SRT after the existing tracks, switched off, with language and name", () => {
    const probe = probeWith([{ codec_type: "subtitle", codec_name: "ass", tags: { language: "jpn" } }]);
    const [job] = subtitlesAdd.build({ path: "C:\\v\\Movie.mkv", subtitles: [sub({ label: "SDH" }), sub({ path: "C:\\v\\Movie.fr.srt", language: "fre", forced: true, label: "Forced" })] }, {}, probe);
    expect(job.args).toEqual([
      "-i", "C:\\v\\Movie.mkv", "-i", "C:\\v\\Movie.en.srt", "-i", "C:\\v\\Movie.fr.srt",
      "-map", "0", "-map", "-0:d?", "-map", "1:0", "-map", "2:0", "-c", "copy",
      "-c:s:1", "srt", "-metadata:s:s:1", "language=eng", "-metadata:s:s:1", "title=SDH", "-disposition:s:1", "0",
      "-c:s:2", "srt", "-metadata:s:s:2", "language=fre", "-metadata:s:s:2", "title=Forced", "-disposition:s:2", "forced",
    ]);
    expect(job.output).toEqual({ prefix: "Subtitled", ext: "mkv" });
    expect(job.notices).toEqual([]);
  });
  it("MP4: MP4's text format, the label also as handler_name (MP4 drops title), and the 'one track on' note", () => {
    const [job] = subtitlesAdd.build({ path: "C:\\v\\Clip.mp4", subtitles: [sub({ label: "English", charset: "CP1252", language: null })] }, {}, probeWith());
    expect(job.args).toEqual([
      "-i", "C:\\v\\Clip.mp4", "-sub_charenc", "CP1252", "-i", "C:\\v\\Movie.en.srt",
      "-map", "0", "-map", "-0:d?", "-map", "1:0", "-c", "copy",
      "-c:s:0", "mov_text", "-metadata:s:s:0", "language=und", "-metadata:s:s:0", "title=English", "-metadata:s:s:0", "handler_name=English", "-disposition:s:0", "0",
    ]);
    expect(job.output.ext).toBe("mp4");
    expect(job.notices?.map((n) => n.text)).toEqual([expect.stringMatching(/^In MP4 one subtitle track is always marked as on/)]);
  });
  it("no note about MP4 when one of its subtitles is already on; a data track other than timecode is named", () => {
    const probe = probeWith([{ codec_type: "subtitle", codec_name: "mov_text", disposition: { default: 1 } }], [
      { codec_type: "data", codec_tag_string: "tmcd", tags: { handler_name: "TimeCodeHandler" } },
      { codec_type: "data", codec_tag_string: "gpmd", tags: { handler_name: "GoPro MET" } },
    ]);
    const [job] = subtitlesAdd.build({ path: "C:\\v\\Clip.mp4", subtitles: [sub()] }, {}, probe);
    expect(job.args).toContain("-c:s:1");
    expect(job.notices?.map((n) => n.text)).toEqual(["The data track (GoPro MET) isn't copied: only video, sound, subtitles, fonts, chapters and cover art are."]);
  });
  it("an MP4's chapter track (tag text) gets no note: the chapters come back; without chapters it would", () => {
    const chapterTrack = [{ codec_type: "data", codec_tag_string: "text", tags: { handler_name: "SubtitleHandler" } }];
    const withChapters = { ...probeWith([], chapterTrack), chapters: 2 };
    expect(subtitlesAdd.build({ path: "C:\\v\\Clip.mp4", subtitles: [sub()] }, {}, withChapters)[0].notices?.some((n) => n.text.includes("data track"))).toBe(false);
    expect(subtitlesAdd.build({ path: "C:\\v\\Clip.mp4", subtitles: [sub()] }, {}, probeWith([], chapterTrack))[0].notices?.some((n) => n.text.includes("data track"))).toBe(true);
  });
  it("waits for SRT files, and for a broken one to be removed", () => {
    expect(subtitlesAdd.build({ path: "C:\\v\\a.mkv" }, {}, probeWith())[0]).toMatchObject({ args: [], needs: ["subtitle files"] });
    const [job] = subtitlesAdd.build({ path: "C:\\v\\a.mkv", subtitles: [sub({ problem: "This SRT file is empty." })] }, {}, probeWith());
    expect(job.needs).toEqual(["subtitle files"]);
    expect(job.warnings).toEqual(["Movie.en.srt: This SRT file is empty. Remove it to go on."]);
  });
  it("its outputs are skipped when a folder is added again", () => {
    expect(isOwnOutput("C:\\v\\Subtitled_Movie.mkv")).toBe(true);
  });
});
