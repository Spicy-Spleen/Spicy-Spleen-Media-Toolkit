// Upload-ready (Publish): the YouTube target follows YouTube Help's "Recommended upload encoding
// settings" (support.google.com/youtube/answer/1722171, read 2026-11-22). Elgato Marketplace is a
// starter tool in My Tools now (src/shared/starterTools.test.ts).

import { describe, expect, it } from "vitest";
import { DEFAULT_OUTPUT, plannedOutput } from "../shared/output";
import { parseProbe, writtenFps } from "../shared/probe";
import { resolveOptions } from "./options";
import { publishUpload, sourceVideoBps, youtubeBitrate } from "./publishUpload";
import type { OptionValues } from "./types";
import { shortSideFilter } from "../shared/fitPicture";

const probe = (v: Record<string, unknown>, audio: Record<string, unknown>[] = [{ codec_name: "aac", channels: 2, channel_layout: "stereo" }]) =>
  parseProbe({ streams: [{ codec_type: "video", codec_name: "h264", ...v }, ...audio.map((a) => ({ codec_type: "audio", ...a }))] });
const build = (o: OptionValues, p = probe({ width: 1920, height: 1080, avg_frame_rate: "30/1" })) =>
  publishUpload.build({ path: "D:\\v\\Clip 01.mov" }, resolveOptions(publishUpload, o), p)[0];
const after = (args: string[], flag: string) => args[args.indexOf(flag) + 1];

describe("Upload-ready: YouTube", () => {
  it("YouTube's settings: H.264 High, 2 B-frames, closed GOP of half the frame rate, 4:2:0, fast start, no edit lists", () => {
    const job = build({ target: "youtube" });
    const a = job.args;
    expect(after(a, "-c:v")).toBe("libx264");
    expect(after(a, "-profile:v")).toBe("high");
    expect(after(a, "-pix_fmt")).toBe("yuv420p");
    expect(after(a, "-bf")).toBe("2");
    expect(after(a, "-g")).toBe("15");
    expect(after(a, "-flags")).toBe("+cgop");
    expect(after(a, "-movflags")).toBe("+faststart");
    expect(after(a, "-use_editlist")).toBe("0");
    expect(after(a, "-b:v")).toBe("8000k"); // 1080p standard frame rate
    expect(a).not.toContain("-r"); // frame rate kept as recorded
    expect(a).not.toContain("scale"); // size kept
    // Sound: AAC-LC 48 kHz, stereo 384 kb/s.
    expect([after(a, "-c:a"), after(a, "-b:a"), after(a, "-ar"), after(a, "-ac")]).toEqual(["aac", "384k", "48000", "2"]);
    expect(plannedOutput("D:\\v\\Clip 01.mov", job.output, { ...DEFAULT_OUTPUT, pattern: publishUpload.defaultPattern! })).toBe("D:\\v\\YouTube_Ready\\Clip 01.mp4");
    expect(job.verify?.video).toEqual({ codec: "h264", width: 1920, height: 1080, fps: 30, pixFmt: "yuv420p" });
  });

  it("bitrates from YouTube's SDR table, by the short side and frame rate", () => {
    expect(youtubeBitrate(1920, 1080, 60)).toMatchObject({ mbps: 12, highFrameRate: true });
    expect(youtubeBitrate(1080, 1920, 30)).toMatchObject({ label: "1080p", mbps: 8 }); // vertical
    expect(youtubeBitrate(3840, 2160, 24).mbps).toBe(45);
    expect(youtubeBitrate(3840, 2160, 60).mbps).toBe(68);
    expect(youtubeBitrate(2560, 1440, 25).mbps).toBe(16);
    expect(youtubeBitrate(1280, 720, 50).mbps).toBe(7.5);
    expect(youtubeBitrate(854, 480, 30).mbps).toBe(2.5);
    expect(youtubeBitrate(640, 360, 30).mbps).toBe(1);
    const fifty = build({ target: "youtube" }, probe({ width: 1280, height: 720, avg_frame_rate: "50/1" })).args;
    expect([after(fifty, "-b:v"), after(fifty, "-g")]).toEqual(["7500k", "25"]);
    expect(after(build({ target: "youtube", youtubeQuality: "crf18" }).args, "-crf")).toBe("18");
  });

  it("interlaced video is deinterlaced silently (1080i60 → 1080p30); HDR gets a warning", () => {
    const job = build({ target: "youtube" }, probe({ width: 1920, height: 1080, avg_frame_rate: "30000/1001", field_order: "tt", color_transfer: "smpte2084" }));
    expect(after(job.args, "-vf")).toBe("bwdif=mode=send_frame,format=yuv420p");
    expect(job.warnings).toEqual(["HDR video: this makes a standard (SDR) copy, and colors may look washed out. To keep HDR, upload the original file instead."]);
  });

  it("mono at 128k; surround mixed to stereo; Stereo + 5.1 = two tracks (384k + 512k)", () => {
    const mono = build({ target: "youtube" }, probe({ width: 1920, height: 1080, avg_frame_rate: "30/1" }, [{ codec_name: "aac", channels: 1, channel_layout: "mono" }]));
    expect([after(mono.args, "-b:a"), after(mono.args, "-ac")]).toEqual(["128k", "1"]);
    const surround = probe({ width: 1920, height: 1080, avg_frame_rate: "24/1" }, [{ codec_name: "ac3", channels: 6, channel_layout: "5.1(side)" }]);
    const st = build({ target: "youtube" }, surround).args;
    expect(after(st, "-filter:a")).toContain("pan=stereo");
    // (resolveOptions without the file list resets surround-only choices, so pass the options as the screen would.)
    const both = publishUpload.build({ path: "x" }, { ...resolveOptions(publishUpload, { target: "youtube" }), youtubeAudio: "stereo51" }, surround)[0].args;
    expect(both.filter((x) => x === "-map")).toHaveLength(3);
    expect(after(both, "-filter:a:0")).toContain("pan=stereo");
    expect([after(both, "-b:a:0"), after(both, "-b:a:1")]).toEqual(["384k", "512k"]);
  });
});

describe("O5: Stereo + 5.1 sets the sample rate and channels on the audio tracks, not on stream 0 (the video)", () => {
  const opts = (probeIn: ReturnType<typeof probe>) =>
    publishUpload.build({ path: "x" }, { ...resolveOptions(publishUpload, { target: "youtube" }), youtubeAudio: "stereo51" }, probeIn)[0].args;
  it("from a 5.1 file: both tracks are 48 kHz, and nothing is aimed at the video stream", () => {
    const a = opts(probe({ width: 1920, height: 1080, avg_frame_rate: "24/1" }, [{ codec_name: "ac3", channels: 6, channel_layout: "5.1(side)" }]));
    expect([after(a, "-ar:a:0"), after(a, "-ar:a:1")]).toEqual(["48000", "48000"]);
    expect(a.filter((x) => /^-(ar|ac):\d/.test(x))).toEqual([]); // "-ar:0" / "-ac:0" would mean the video
  });
  it("from a 7.1 file too", () => {
    const a = opts(probe({ width: 1920, height: 1080, avg_frame_rate: "24/1" }, [{ codec_name: "eac3", channels: 8, channel_layout: "7.1" }]));
    expect([after(a, "-ar:a:0"), after(a, "-ar:a:1")]).toEqual(["48000", "48000"]);
    expect(a.filter((x) => /^-(ar|ac):\d/.test(x))).toEqual([]);
  });
});

describe("Upload-ready: YouTube never makes a file bigger (owner, 2026-11-22)", () => {
  // A 1080p30 file of 2.4 Mb/s video + 128 kb/s AAC (like the owner's 11.5 MB, 47 s test clip).
  const small = parseProbe({
    format: { duration: "47", size: String(Math.round((47 * 2_528_000) / 8)), bit_rate: "2528000" },
    streams: [
      { codec_type: "video", codec_name: "h264", width: 1920, height: 1080, avg_frame_rate: "30/1", bit_rate: "2400000" },
      { codec_type: "audio", codec_name: "aac", channels: 2, channel_layout: "stereo", bit_rate: "128000" },
    ],
  });

  it("video and audio stay at the source's bitrate when YouTube's is higher, with a note", () => {
    const job = build({ target: "youtube" }, small);
    expect(after(job.args, "-b:v")).toBe("2400k");
    expect(after(job.args, "-b:a")).toBe("128k");
    expect(job.notices).toContainEqual({ level: "info", text: "Video: 2.4 Mb/s, the same as your file. Going higher wouldn't look better, only bigger." });
    expect(job.warnings ?? []).toEqual([]);
  });

  it("CRF 18 gets a ceiling at the source's bitrate", () => {
    const a = build({ target: "youtube", youtubeQuality: "crf18" }, small).args;
    expect([after(a, "-crf"), after(a, "-maxrate"), after(a, "-bufsize")]).toEqual(["18", "2400k", "4800k"]);
  });

  it("a stale, too-high BPS tag loses to the file's real size", () => {
    const stale = parseProbe({
      format: { duration: "100", size: String(100 * 1_000_000 / 8), bit_rate: "1000000" },
      streams: [{ codec_type: "video", codec_name: "hevc", width: 1920, height: 1080, avg_frame_rate: "24/1", tags: { "BPS-eng": "6025000" } }],
    });
    expect(sourceVideoBps(stale)).toBe(1_000_000);
  });

  it("Allow higher than your file turns the caps off", () => {
    const job = build({ target: "youtube", aboveSource: true }, small);
    expect([after(job.args, "-b:v"), after(job.args, "-b:a")]).toEqual(["8000k", "384k"]);
    expect(job.warnings ?? []).toEqual([]);
    expect(build({ target: "youtube", youtubeQuality: "crf18", aboveSource: true }, small).args).not.toContain("-maxrate");
  });

  it("big sources still get YouTube's recommended rate", () => {
    const big = parseProbe({ format: { bit_rate: "40000000" }, streams: [{ codec_type: "video", codec_name: "prores", width: 1920, height: 1080, avg_frame_rate: "30/1" }] });
    expect(after(build({ target: "youtube" }, big).args, "-b:v")).toBe("8000k");
  });
});

describe("Upload-ready: General", () => {
  it("H.264 High CRF 18 + AAC 192k stereo MP4 with fast start, into Upload_Ready", () => {
    const job = build({ target: "general" });
    expect([after(job.args, "-crf"), after(job.args, "-b:a"), after(job.args, "-movflags")]).toEqual(["18", "192k", "+faststart"]);
    expect(job.output.subfolder).toBe("Upload_Ready");
  });

  it("audio never above the source's own bitrate, with a note", () => {
    const low = probe({ width: 1280, height: 720, avg_frame_rate: "30/1" }, [{ codec_name: "aac", channels: 2, channel_layout: "stereo", bit_rate: "96000" }]);
    const job = build({ target: "general" }, low);
    expect(after(job.args, "-b:a")).toBe("96k");
    expect(job.notices).toEqual([{ level: "info", text: "Audio: 96 kb/s, the same as your file. Going higher wouldn't sound better, only bigger." }]);
    expect(after(build({ target: "general", aboveSource: true }, low).args, "-b:a")).toBe("192k");
  });

  it("docs/26 C: Plays anywhere is first and the default, then Under a size limit, then YouTube", () => {
    const target = publishUpload.options.find((o) => o.id === "target");
    expect(target).toMatchObject({ default: "general" });
    expect(target?.type === "choice" && target.choices.map(([id, label]) => [id, label])).toEqual([
      ["general", "Plays anywhere"],
      ["size", "Under a size limit"],
      ["youtube", "YouTube"],
    ]);
    // A set of choices with no target (or the old Elgato one) gets the default here; saved files are upgraded
    // to YouTube before they reach a recipe (src/main/migrate.ts).
    expect(build({ target: "elgato" }).output.subfolder).toBe("Upload_Ready");
  });
});

describe("O6: the verify step compares the frame rate FFmpeg writes, not the average", () => {
  it("a variable frame rate file is checked against its base rate (r_frame_rate), not the average", () => {
    const vfr = probe({ width: 1920, height: 1080, avg_frame_rate: "300/19", r_frame_rate: "30/1" });
    expect(vfr.video?.fps).toBeCloseTo(15.789, 2); // what the picture averages
    expect(build({ target: "youtube" }, vfr).verify?.video?.fps).toBe(30); // what FFmpeg writes
  });
  it("writtenFps: base rate first, average if there is none, null if neither", () => {
    expect(writtenFps({ fps: 15.79, rFrameRate: "30/1" })).toBe(30);
    expect(writtenFps({ fps: 29.97, rFrameRate: "30000/1001" })).toBeCloseTo(29.97, 2);
    expect(writtenFps({ fps: 24, rFrameRate: null })).toBe(24);
    expect(writtenFps({ fps: null, rFrameRate: "0/0" })).toBeNull();
  });
  it("constant frame rate files are unchanged", () => {
    expect(build({ target: "youtube" }, probe({ width: 1920, height: 1080, avg_frame_rate: "30/1", r_frame_rate: "30/1" })).verify?.video?.fps).toBe(30);
  });
});

describe("docs/34 C4: Plays anywhere, Picture size", () => {
  const size = (pictureSize: string, w: number, h: number, more = {}) => build({ target: "general", pictureSize }, probe({ width: w, height: h, ...more }));
  const same = (w: number, h: number) => build({ target: "general" }, probe({ width: w, height: h })).args;

  it("Keep is the default and changes nothing", () => {
    expect(size("keep", 3840, 2160).args).toEqual(same(3840, 2160));
    expect(after(same(3840, 2160), "-vf")).toBe("format=yuv420p");
    expect(size("keep", 3840, 2160).notices).toBeUndefined();
  });

  it("4K goes down by its short side, wide or vertical, and the row says so", () => {
    for (const [w, h] of [[3840, 2160], [2160, 3840]]) {
      const job = size("1080", w, h);
      expect(after(job.args, "-vf")).toBe(`${shortSideFilter(1080)},format=yuv420p`);
      expect(job.notices?.[0].text).toBe("2160p → 1080p");
    }
    expect(size("720", 1080, 1920).notices?.[0].text).toBe("1080p → 720p");
  });

  it("never enlarged: small enough already is exactly the Keep command", () => {
    for (const [s, w, h] of [["1080", 1920, 1080], ["1080", 1080, 1920], ["1080", 640, 360], ["720", 1280, 720]] as const) {
      expect(size(s, w, h).args).toEqual(same(w, h));
    }
    expect(size("1080", 640, 360).notices?.[0].text).toBe("Stays 360p: a picture is never made bigger.");
  });

  it("interlaced video is deinterlaced before it is made smaller; an unread file gets the filter, which never enlarges", () => {
    expect(after(size("720", 1920, 1080, { field_order: "tt" }).args, "-vf")).toBe(`bwdif=mode=send_frame,${shortSideFilter(720)},format=yuv420p`);
    expect(after(publishUpload.build({ path: "a.mp4" }, resolveOptions(publishUpload, { target: "general", pictureSize: "720" }), null)[0].args, "-vf")).toContain("min(720,ih)");
  });

  it("only Plays anywhere has it", () => {
    for (const target of ["size", "youtube"]) expect(build({ target, pictureSize: "720" }).args).toEqual(build({ target }).args);
  });
});
