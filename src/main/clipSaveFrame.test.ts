// Clip Cutter → Save frame (docs/25 step 3): the arguments, the name, and with the real FFmpeg that the saved picture is
// exactly the frame at the player's time: a 60 fps clip (also its first and last frame), and a clip whose video starts
// 0.5 s after its sound. Each frame's number is coded in its colour, so the picture says which frame it is.
import { spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { frameFileName, saveFrameArgs } from "../shared/clipCutter/args";
import { FFMPEG, FFPROBE, ffmpeg, haveFfmpeg, probe } from "../test/realFfmpeg";
import { ClipCutterService } from "./clipCutter";

describe("Save frame: arguments and name", () => {
  it("keeps the frame's own times and leaves the last frame up to the time", () => {
    expect(saveFrameArgs("C:\\c\\clip.mp4", 0, 12.35)).toEqual([
      "-hide_banner", "-v", "error", "-nostdin", "-ss", "10.35", "-copyts", "-i", "C:\\c\\clip.mp4",
      "-map", "0:V:0", "-vf", "trim=end=12.351000", "-update", "1", "-c:v", "png",
    ]);
    expect(saveFrameArgs("C:\\c\\clip.mp4", 1.4, 0.5)).toContain("trim=end=1.901000");
    expect(saveFrameArgs("C:\\c\\clip.mp4", 0, 0.5)[5]).toBe("0");
  });
  it("named after the clip and the time", () => {
    expect(frameFileName("C:\\c\\Halo Infinite-2026_12_01-20_15_33.mp4", 72.3504)).toBe("Halo Infinite-2026_12_01-20_15_33 1m12.350s.png");
    expect(frameFileName("C:\\c\\a.mkv", 0)).toBe("a 0m00.000s.png");
  });
});

describe.skipIf(!haveFfmpeg)("Save frame, real FFmpeg", () => {
  let dir = "";
  const p = (...n: string[]) => path.join(dir, ...n);
  let svc: ClipCutterService;
  /** The frame number coded in a picture's colour. */
  const frameOf = (png: string) => {
    const b = spawnSync(FFMPEG!, ["-v", "error", "-i", png, "-vf", "format=rgb24,crop=1:1:5:5", "-f", "rawvideo", "-"]).stdout as Buffer;
    return Math.round((b[1] - 8) / 16) * 16 + Math.round((b[0] - 8) / 16);
  };
  beforeAll(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "ss-frame-"));
    fs.mkdirSync(p("clips"));
    // 60 fps, 3 s, frame N coloured red = (N mod 16)·16+8, green = ⌊N/16⌋·16+8.
    ffmpeg(["-f", "lavfi", "-i", "nullsrc=s=320x180:r=60:d=3,geq=r='mod(N\\,16)*16+8':g='floor(N/16)*16+8':b=128", "-f", "lavfi", "-i", "sine=d=3",
      "-c:v", "libx264", "-crf", "10", "-pix_fmt", "yuv420p", "-c:a", "aac", p("clips", "f60.mp4")]);
    // The same, with the video starting 0.5 s after the sound.
    ffmpeg(["-itsoffset", "0.5", "-i", p("clips", "f60.mp4"), "-i", p("clips", "f60.mp4"), "-map", "0:v", "-map", "1:a", "-c", "copy", p("clips", "late.mp4")]);
    // An HDR-tagged clip (PQ transfer), and a plain one is not.
    ffmpeg(["-f", "lavfi", "-i", "testsrc=s=160x90:d=1", "-c:v", "libx264", "-pix_fmt", "yuv420p10le", "-x264-params", "colorprim=bt2020:transfer=smpte2084:colormatrix=bt2020nc", p("clips", "hdr.mp4")]);
    expect(probe(p("clips", "hdr.mp4")).raw.streams[0].color_transfer).toBe("smpte2084");
    svc = new ClipCutterService({
      ffmpeg: async () => ({ ok: true, ffmpegPath: FFMPEG!, ffprobePath: FFPROBE!, source: "path", version: "x", ffprobeVersion: "x", gpl: true }) as never,
      storeDir: p("store"),
      previewDir: p("previews"),
      startQueue: () => ({ ok: true, added: 0 }) as never,
      trash: async () => {},
    });
    svc.openFolder(p("clips"));
  });
  afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));

  const save = async (file: string, t: number) => {
    const r = await svc.saveFrame(p("clips", file), t, p("out"));
    if (!r.ok) throw new Error(r.message);
    return r;
  };

  it("60 fps: the first frame, one frame in, the middle, the last frame; full size; in Frames", async () => {
    expect(probe(p("clips", "late.mp4")).raw.streams.find((s: any) => s.codec_type === "video").start_time).toBe("0.500000");
    const cases: [number, number][] = [[0, 0], [1 / 60, 1], [30 / 60, 30], [1.5, 90], [179 / 60, 179]];
    for (const [t, frame] of cases) {
      const r = await save("f60.mp4", t);
      expect(path.dirname(r.path)).toBe(p("out", "Frames"));
      expect(frameOf(r.path)).toBe(frame);
    }
    const r = await save("f60.mp4", 0.25);
    expect(probe(r.path).raw.streams[0]).toMatchObject({ codec_name: "png", width: 320, height: 180 });
  });

  it("never overwrites: the same moment twice gives (2)", async () => {
    const a = await save("f60.mp4", 2);
    const b = await save("f60.mp4", 2);
    expect(path.basename(a.path)).toBe("f60 0m02.000s.png");
    expect(path.basename(b.path)).toBe("f60 0m02.000s (2).png");
    expect(fs.readdirSync(p("out", "Frames")).filter((n) => n.includes(".partial"))).toEqual([]);
  });

  it("video starting at 0.5 s: frames by their own time; before the first frame, the first frame", async () => {
    expect(frameOf((await save("late.mp4", 0.5)).path)).toBe(0);
    expect(frameOf((await save("late.mp4", 1.0)).path)).toBe(30);
    expect(frameOf((await save("late.mp4", 0.2)).path)).toBe(0);
  });

  it("HDR: says so (the message adds that colours may look washed out); a plain clip doesn't", async () => {
    expect((await save("hdr.mp4", 0.5)).hdr).toBe(true);
    expect((await save("f60.mp4", 0.5)).hdr).toBe(false);
  });

  it("refuses a file outside the opened clip folders, and a preview copy", async () => {
    expect(await svc.saveFrame(p("elsewhere.mp4"), 1, p("out"))).toMatchObject({ ok: false });
    expect(await svc.saveFrame(p("previews", "x.mp4"), 1, p("out"))).toMatchObject({ ok: false });
  });
});
