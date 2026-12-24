import { describe, expect, it } from "vitest";
import {
  DEFAULT_OUTPUT,
  isOwnOutput,
  outputFileName,
  partialPath,
  plannedOutput,
  resolveCollision,
  samePath,
} from "./output";
import { parseProbe } from "./probe";
import { parseClock, percentDone, positionSec, ProgressParser } from "./progress";

const IN = "D:\\Anime & Co\\Season 1\\Episode 03!.mkv";
const OUT = { prefix: "CPU_Cartoon", ext: "mp4" };

describe("output naming", () => {
  it("defaults to the BAT naming in the source folder", () => {
    expect(plannedOutput(IN, OUT, DEFAULT_OUTPUT)).toBe("D:\\Anime & Co\\Season 1\\CPU_Cartoon_Episode 03!.mp4");
  });

  it("subfolder and fixed folder destinations", () => {
    expect(plannedOutput(IN, OUT, { ...DEFAULT_OUTPUT, destination: "subfolder" })).toBe(
      "D:\\Anime & Co\\Season 1\\Converted\\CPU_Cartoon_Episode 03!.mp4",
    );
    expect(plannedOutput(IN, OUT, { ...DEFAULT_OUTPUT, destination: "folder", folder: "E:\\Out" })).toBe(
      "E:\\Out\\CPU_Cartoon_Episode 03!.mp4",
    );
  });

  it("custom patterns, missing {ext}, and unsafe characters", () => {
    expect(outputFileName("{name} [small]", { prefix: "P", name: "Ep 1", ext: "mp4" })).toBe("Ep 1 [small].mp4");
    expect(outputFileName("{name}/x:y", { prefix: "P", name: "a", ext: "mp4" })).toBe("a_x_y.mp4");
    expect(outputFileName("   ", { prefix: "P", name: "a", ext: "mp4" })).toBe("P_a.mp4");
  });

  it("partial files", () => {
    expect(partialPath("C:\\v\\CPU_Cartoon_a.b.mp4")).toBe("C:\\v\\CPU_Cartoon_a.b.partial.mp4");
  });

  it("recognises the app's own outputs and partial files", () => {
    expect(isOwnOutput("C:\\v\\CPU_Cartoon_Ep1.mp4")).toBe(true);
    expect(isOwnOutput("C:\\v\\intel_video_Ep1.mp4")).toBe(true);
    expect(isOwnOutput("C:\\v\\CPU_Cartoon_Ep1.partial.mp4")).toBe(true);
    expect(isOwnOutput("C:\\v\\Ep1.mkv")).toBe(false);
  });

  it("compares paths without caring about case or slashes", () => {
    expect(samePath("C:/V/a.mp4", "c:\\v\\A.MP4")).toBe(true);
  });
});

describe("collisions never overwrite", () => {
  it("skips an existing output by default", () => {
    const r = resolveCollision("C:\\v\\a.mp4", "skip", (p) => p === "C:\\v\\a.mp4", new Set());
    expect(r).toEqual({ path: "C:\\v\\a.mp4", skip: true });
  });

  it("adds a number when asked", () => {
    const exists = (p: string) => p === "C:\\v\\a.mp4" || p === "C:\\v\\a (2).mp4";
    expect(resolveCollision("C:\\v\\a.mp4", "number", exists, new Set())).toEqual({ path: "C:\\v\\a (3).mp4", skip: false });
  });

  it("numbers two files in one batch that would share a name", () => {
    const taken = new Set<string>();
    expect(resolveCollision("C:\\v\\a.mp4", "skip", () => false, taken).path).toBe("C:\\v\\a.mp4");
    expect(resolveCollision("C:\\v\\A.mp4", "skip", () => false, taken).path).toBe("C:\\v\\A (2).mp4");
  });
});

describe("progress", () => {
  it("parses blocks split across chunks", () => {
    const p = new ProgressParser();
    expect(p.push("frame=10\nout_time_us=1500000\nspeed=2.5x\nprog")).toEqual([]);
    expect(p.push("ress=continue\nout_time_us=N/A\nout_time=00:00:03.000000\nspeed=N/A\nprogress=end\n")).toEqual([
      { outTimeSec: 1.5, frame: 10, fps: null, speed: 2.5, done: false },
      { outTimeSec: 3, frame: null, fps: null, speed: null, done: true },
    ]);
  });

  it("measures by video frames, not out_time (real case: Cowboy Bebop 01 jumped to 92%)", () => {
    // Its only "Signs" subtitle lines are in the ending credits; FFmpeg wrote them first, so
    // out_time read 22:54.7 one second into the encode while 46 of 35,559 frames were done.
    const u = new ProgressParser().push("frame=46\nfps=44.99\nout_time_us=1374697000\nspeed=1.34e+03x\nprogress=continue\n")[0];
    expect(percentDone(u.outTimeSec, 1483.164)).toBeGreaterThan(92);
    const pos = positionSec(u, { fps: 24000 / 1001, frames: 35559 }, 1483.164)!;
    expect(pos).toBeCloseTo(1.92, 1);
    expect(percentDone(pos, 1483.164)).toBeLessThan(0.2);
    // Without a frame total, fps is used; without video, out_time.
    expect(positionSec(u, { fps: 23, frames: null }, 1483)).toBe(2);
    expect(positionSec(u, null, 1483)).toBeCloseTo(1374.7);
  });

  it("clock and percent", () => {
    expect(parseClock("01:02:03.5")).toBe(3723.5);
    expect(parseClock("-00:00:01.0")).toBeNull();
    expect(percentDone(30, 120)).toBe(25);
    expect(percentDone(30, null)).toBeNull();
    expect(percentDone(500, 120)).toBe(100);
  });
});

describe("probe parsing", () => {
  it("reads streams, skips cover art, flags picture subtitles", () => {
    const info = parseProbe({
      format: { duration: "1452.3", size: "1300000000", bit_rate: "7000000", format_name: "matroska,webm" },
      streams: [
        { codec_type: "video", codec_name: "mjpeg", disposition: { attached_pic: 1 } },
        { codec_type: "video", codec_name: "h264", width: 1920, height: 1080, avg_frame_rate: "24000/1001" },
        { codec_type: "audio", codec_name: "aac", channels: 2, tags: { language: "jpn" } },
        { codec_type: "audio", codec_name: "ac3", channels: 6, tags: { LANGUAGE: "eng", title: "Commentary" } },
        { codec_type: "subtitle", codec_name: "hdmv_pgs_subtitle", tags: { language: "und" } },
      ],
    });
    expect(info.subtitles[0].language).toBeNull(); // "und" means no language was set
    expect(info.durationSec).toBe(1452.3);
    expect(info.video).toMatchObject({ codec: "h264", width: 1920, height: 1080 });
    expect(info.video!.fps).toBeCloseTo(23.976, 2);
    expect(info.audio.map((a) => [a.index, a.language, a.title])).toEqual([
      [0, "jpn", null],
      [1, "eng", "Commentary"],
    ]);
    expect(info.subtitles[0].imageBased).toBe(true);
  });
});
