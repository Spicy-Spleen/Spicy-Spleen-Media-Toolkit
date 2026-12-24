// Subtitles → Add to a video with the real FFmpeg, checked with ffprobe (docs/25 step 2).
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { spawnSync } from "node:child_process";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { FFMPEG, ffmpeg, haveFfmpeg, probe, runJob } from "../test/realFfmpeg";
import { inspectSrtBytes, newSubtitleFile } from "../shared/subtitleFiles";
import { subtitlesAdd } from "./subtitlesAdd";

let dir = "";
const p = (n: string) => path.join(dir, n);
const subsOf = (raw: any) => raw.streams.filter((s: any) => s.codec_type === "subtitle");
const srtFile = (name: string) => {
  const info = inspectSrtBytes(new Uint8Array(fs.readFileSync(p(name))));
  return newSubtitleFile("Movie", p(name), info);
};
/** The text of one output subtitle track, through FFmpeg. */
const trackText = (file: string, n: number) => spawnSync(FFMPEG!, ["-v", "error", "-i", file, "-map", `0:s:${n}`, "-f", "srt", "-"], { encoding: "utf8" }).stdout;

describe.skipIf(!haveFfmpeg)("Add subtitles, real FFmpeg", () => {
  beforeAll(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "ss-subadd-"));
    fs.writeFileSync(p("Movie.en.sdh.srt"), "1\r\n00:00:00,500 --> 00:00:02,000\r\nHello there\r\n", "utf8");
    // Windows-1252, with accents (é = 0xE9, à = 0xE0, – = 0x96).
    fs.writeFileSync(p("Movie.fr.forced.srt"), Buffer.from("1\r\n00:00:00,500 --> 00:00:02,000\r\n\xC9t\xE9 d\xE9j\xE0 \x96 caf\xE9\r\n", "latin1"));
    fs.writeFileSync(p("existing.srt"), "1\r\n00:00:01,000 --> 00:00:02,000\r\nKonnichiwa\r\n", "utf8");
    fs.writeFileSync(p("ch.txt"), ";FFMETADATA1\n[CHAPTER]\nTIMEBASE=1/1000\nSTART=0\nEND=1500\ntitle=One\n[CHAPTER]\nTIMEBASE=1/1000\nSTART=1500\nEND=3000\ntitle=Two\n");
    fs.writeFileSync(p("font.ttf"), Buffer.alloc(64, 1));
    const av = ["-f", "lavfi", "-i", "testsrc=s=160x120:d=3", "-f", "lavfi", "-i", "sine=d=3"];
    // An MKV that already has a subtitle (Japanese, named, switched on), a font and chapters.
    ffmpeg([...av, "-i", p("existing.srt"), "-i", p("ch.txt"), "-map", "0", "-map", "1", "-map", "2", "-map_chapters", "3", "-c:v", "libx264", "-c:a", "aac", "-c:s", "srt",
      "-metadata:s:s:0", "language=jpn", "-metadata:s:s:0", "title=Existing", "-disposition:s:0", "default",
      "-attach", p("font.ttf"), "-metadata:s:t", "mimetype=application/x-truetype-font", p("Movie.mkv")]);
    // An MP4 with an extra data track (timecode).
    ffmpeg([...av, "-c:v", "libx264", "-c:a", "aac", "-timecode", "01:00:00:00", p("Movie.mp4")]);
    // An MP4 with chapters: they sit in a data track (tag "text", handler "SubtitleHandler").
    ffmpeg([...av, "-i", p("ch.txt"), "-map", "0", "-map", "1", "-map_chapters", "2", "-c:v", "libx264", "-c:a", "aac", p("Chapters.mp4")]);
  });
  afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));

  it("MKV with subtitles already: two SRTs at once (one Windows-1252 with accents); everything else kept", () => {
    const subs = [srtFile("Movie.en.sdh.srt"), srtFile("Movie.fr.forced.srt")];
    expect(subs.map((s) => [s.language, s.label, s.forced, s.charset])).toEqual([["eng", "SDH", false, null], ["fre", "Forced", true, "CP1252"]]);
    const [job] = subtitlesAdd.build({ path: p("Movie.mkv"), subtitles: subs }, {}, probe(p("Movie.mkv")).info);
    const out = p("Subtitled_Movie.mkv");
    runJob(job.args, out);
    const { raw } = probe(out);
    const s = subsOf(raw);
    expect(s.map((x: any) => [x.tags?.language, x.tags?.title, x.disposition.default, x.disposition.forced])).toEqual([
      ["jpn", "Existing", 1, 0],
      ["eng", "SDH", 0, 0],
      ["fre", "Forced", 0, 1],
    ]);
    expect(raw.streams.filter((x: any) => x.codec_type === "attachment")).toHaveLength(1);
    expect(raw.streams.filter((x: any) => x.codec_type === "video")).toHaveLength(1);
    expect(raw.streams.filter((x: any) => x.codec_type === "audio")).toHaveLength(1);
    expect(raw.chapters).toHaveLength(2);
    expect(trackText(out, 2)).toContain("Été déjà – café");
  });

  it("MP4 with a data track: works, the label survives (as handler_name), the timecode comes back", () => {
    const [job] = subtitlesAdd.build({ path: p("Movie.mp4"), subtitles: [srtFile("Movie.en.sdh.srt")] }, {}, probe(p("Movie.mp4")).info);
    const out = p("Subtitled_Movie.mp4");
    runJob(job.args, out);
    const { raw } = probe(out);
    const [s] = subsOf(raw);
    expect(s.codec_name).toBe("mov_text");
    expect(s.tags.language).toBe("eng");
    expect(s.tags.handler_name).toBe("SDH");
    expect(raw.streams.some((x: any) => x.codec_type === "data" && x.tags?.timecode === "01:00:00:00")).toBe(true);
    expect(trackText(out, 0)).toContain("Hello there");
  });

  it("MP4 with chapters: the chapters come back, and the row says nothing about a lost data track", () => {
    const info = probe(p("Chapters.mp4"));
    expect(info.raw.streams.some((x: any) => x.codec_type === "data" && x.codec_tag_string === "text")).toBe(true);
    const [job] = subtitlesAdd.build({ path: p("Chapters.mp4"), subtitles: [srtFile("Movie.en.sdh.srt")] }, {}, info.info);
    expect(job.notices?.map((n) => n.text).filter((t) => t.includes("data track"))).toEqual([]);
    const out = p("Subtitled_Chapters.mp4");
    runJob(job.args, out);
    const { raw } = probe(out);
    expect(raw.chapters.map((c: any) => c.tags?.title)).toEqual(["One", "Two"]);
    expect(subsOf(raw)).toHaveLength(1);
  });
});
