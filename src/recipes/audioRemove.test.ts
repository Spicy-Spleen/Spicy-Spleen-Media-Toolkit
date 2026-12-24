// Audio → Remove sound (docs/25 step 3).
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { isOwnOutput } from "../shared/output";
import { parseProbe } from "../shared/probe";
import { ffmpeg, haveFfmpeg, probe, runJob } from "../test/realFfmpeg";
import { audioRemove } from "./audioTools";

const probeWith = (audio: number, extra: Record<string, unknown>[] = [], chapters = 0) =>
  parseProbe({
    format: { duration: "10" },
    streams: [{ codec_type: "video", codec_name: "h264" }, ...Array.from({ length: audio }, () => ({ codec_type: "audio", codec_name: "aac" })), ...extra],
    chapters: Array.from({ length: chapters }, () => ({})),
  });

describe("Remove sound: the command", () => {
  it("MKV: everything but the sound, copied; same type, NoSound_", () => {
    const [job] = audioRemove.build({ path: "C:\\v\\Movie.mkv" }, {}, probeWith(2));
    expect(job.args).toEqual(["-i", "C:\\v\\Movie.mkv", "-map", "0", "-map", "-0:a", "-map", "-0:d?", "-c", "copy"]);
    expect(job.output).toEqual({ prefix: "NoSound", ext: "mkv" });
    expect(job.note).toBe("2 sound tracks removed");
  });
  it("MP4: fast start; a data track other than timecode or chapters gets the same note as Add subtitles", () => {
    const probe = probeWith(1, [
      { codec_type: "data", codec_tag_string: "tmcd", tags: { handler_name: "TimeCodeHandler" } },
      { codec_type: "data", codec_tag_string: "text", tags: { handler_name: "SubtitleHandler" } },
      { codec_type: "data", codec_tag_string: "gpmd", tags: { handler_name: "GoPro MET" } },
    ], 2);
    const [job] = audioRemove.build({ path: "C:\\v\\Clip.MP4" }, {}, probe);
    expect(job.args.slice(-2)).toEqual(["-movflags", "+faststart"]);
    expect(job.output.ext).toBe("mp4");
    expect(job.notices?.map((n) => n.text)).toEqual(["The data track (GoPro MET) isn't copied: only video, sound, subtitles, fonts, chapters and cover art are."]);
    expect(job.note).toBe("1 sound track removed");
  });
  it("a file without sound is skipped with the reason", () => {
    expect(audioRemove.build({ path: "C:\\v\\silent.mp4" }, {}, probeWith(0))[0].nothing).toBe("This file has no sound, so there is nothing to remove.");
  });
  it("its outputs are skipped when a folder is added again", () => {
    expect(isOwnOutput("C:\\v\\NoSound_Movie.mkv")).toBe(true);
  });
});

describe.skipIf(!haveFfmpeg)("Remove sound, real FFmpeg", () => {
  let dir = "";
  const p = (n: string) => path.join(dir, n);
  beforeAll(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "ss-nosound-"));
    fs.writeFileSync(p("ch.txt"), ";FFMETADATA1\n[CHAPTER]\nTIMEBASE=1/1000\nSTART=0\nEND=1500\ntitle=One\n[CHAPTER]\nTIMEBASE=1/1000\nSTART=1500\nEND=3000\ntitle=Two\n");
    fs.writeFileSync(p("s.srt"), "1\r\n00:00:00,500 --> 00:00:02,000\r\nHello\r\n");
    fs.writeFileSync(p("font.ttf"), Buffer.alloc(64, 1));
    ffmpeg(["-f", "lavfi", "-i", "color=c=orange:s=64x64", "-frames:v", "1", p("cover.png")]);
    const av = ["-f", "lavfi", "-i", "testsrc=s=160x120:d=3", "-f", "lavfi", "-i", "sine=d=3", "-f", "lavfi", "-i", "sine=f=330:d=3"];
    // MKV: two sound tracks, a subtitle, a font, chapters.
    ffmpeg([...av, "-i", p("s.srt"), "-i", p("ch.txt"), "-map", "0", "-map", "1", "-map", "2", "-map", "3", "-map_chapters", "4", "-c:v", "libx264", "-c:a", "aac", "-c:s", "srt",
      "-attach", p("font.ttf"), "-metadata:s:t", "mimetype=application/x-truetype-font", p("Movie.mkv")]);
    // MP4: sound, a subtitle, chapters (a data track), a timecode (a data track) and cover art.
    ffmpeg([...av.slice(0, 8), "-i", p("s.srt"), "-i", p("ch.txt"), "-i", p("cover.png"), "-map", "0", "-map", "1", "-map", "2", "-map", "4", "-map_chapters", "3",
      "-c:v:0", "libx264", "-c:v:1", "png", "-disposition:v:1", "attached_pic", "-c:a", "aac", "-c:s", "mov_text", "-timecode", "01:00:00:00", p("Clip.mp4")]);
  });
  afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));

  const kinds = (raw: any) => raw.streams.map((s: any) => s.codec_type);
  it("MKV: no sound left; video, subtitle, font and chapters kept", () => {
    const info = probe(p("Movie.mkv"));
    expect(kinds(info.raw)).toEqual(["video", "audio", "audio", "subtitle", "attachment"]);
    const [job] = audioRemove.build({ path: p("Movie.mkv") }, {}, info.info);
    runJob(job.args, p("NoSound_Movie.mkv"));
    const out = probe(p("NoSound_Movie.mkv")).raw;
    expect(kinds(out)).toEqual(["video", "subtitle", "attachment"]);
    expect(out.chapters).toHaveLength(2);
    expect(out.streams[0].codec_name).toBe("h264");
  });
  it("MP4: no sound left; video, subtitle, cover art, chapters and timecode kept; no data-track note", () => {
    const info = probe(p("Clip.mp4"));
    expect(kinds(info.raw).filter((k: string) => k === "data").length).toBeGreaterThanOrEqual(1);
    const [job] = audioRemove.build({ path: p("Clip.mp4") }, {}, info.info);
    expect(job.notices).toBeUndefined();
    runJob(job.args, p("NoSound_Clip.mp4"));
    const out = probe(p("NoSound_Clip.mp4")).raw;
    expect(out.streams.filter((s: any) => s.codec_type === "audio")).toEqual([]);
    expect(out.streams.some((s: any) => s.codec_type === "subtitle" && s.codec_name === "mov_text")).toBe(true);
    expect(out.streams.some((s: any) => s.disposition?.attached_pic === 1)).toBe(true);
    expect(out.chapters.map((c: any) => c.tags?.title)).toEqual(["One", "Two"]);
    expect(out.streams.some((s: any) => s.tags?.timecode === "01:00:00:00")).toBe(true);
  });
});
