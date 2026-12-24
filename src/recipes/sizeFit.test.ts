// Prepare for Upload → Under a size limit (docs/25 step 3): the plan and the command.
import { describe, expect, it } from "vitest";
import { parseProbe } from "../shared/probe";
import { limitText, MB, SIZE_LIMITS, SIZE_LIMITS_CHECKED } from "../shared/sizeLimits";
import { resolveOptions } from "./options";
import { chosenLimitMb, PASSLOG, publishUpload } from "./publishUpload";
import { clock, nextTryKbps, planSizeFit } from "./sizeFit";

const video = (w: number, h: number, dur: number | null, extra: { fps?: string; size?: number; vbps?: number; abps?: number; noAudio?: boolean; hdr?: boolean; codec?: string } = {}) =>
  parseProbe({
    format: { ...(dur ? { duration: String(dur) } : {}), ...(extra.size ? { size: String(extra.size) } : {}) },
    streams: [
      { codec_type: "video", codec_name: extra.codec ?? "h264", width: w, height: h, avg_frame_rate: extra.fps ?? "30/1", ...(extra.vbps ? { bit_rate: String(extra.vbps) } : {}), ...(extra.hdr ? { color_transfer: "smpte2084" } : {}) },
      ...(extra.noAudio ? [] : [{ codec_type: "audio", codec_name: "aac", channels: 2, ...(extra.abps ? { bit_rate: String(extra.abps) } : {}) }]),
    ],
  });
const build = (o: Record<string, unknown>, probe: ReturnType<typeof video>) => publishUpload.build({ path: "C:\\v\\clip.mp4" }, resolveOptions(publishUpload, { target: "size", ...o } as never), probe)[0];
const plan = (p: ReturnType<typeof video>, mb = 20) => {
  const r = planSizeFit(p, mb, null);
  if ("error" in r) throw new Error(r.error);
  return r;
};

describe("size limits: one place", () => {
  it("Discord free 20 MB, Nitro Basic 50 MB, Nitro 1 GB, checked 2026-12-22; 1 MB = 1,000,000 bytes", () => {
    expect(SIZE_LIMITS.map((l) => [l.label, limitText(l.mb)])).toEqual([["Discord (free)", "20 MB"], ["Discord Nitro Basic", "50 MB"], ["Discord Nitro", "1 GB"]]);
    expect(SIZE_LIMITS_CHECKED).toBe("2026-12-22");
    expect(MB).toBe(1_000_000);
    expect(chosenLimitMb({ sizeLimit: "custom", sizeMb: 8 })).toBe(8);
    expect(chosenLimitMb({ sizeLimit: "nitro" })).toBe(1000);
  });
});

describe("size limit: the plan", () => {
  it("bitrate from the length with a 4 % margin, minus the sound", () => {
    const p = plan(video(1920, 1080, 30));
    // 20 MB × 8 × 0.96 / 30 s = 5120 kb/s; sound 128k → video 4992k
    expect([p.videoKbps, p.audioKbps, p.maxBytes]).toEqual([4992, 128, 20_000_000]);
    expect(p.to).toEqual({ width: 1920, height: 1080, label: "1080p" });
  });
  it("a longer video: smaller picture, shape kept; vertical video by its short side", () => {
    expect(plan(video(1920, 1080, 90)).to).toEqual({ width: 1280, height: 720, label: "720p" });
    expect(plan(video(1920, 1080, 120)).to).toEqual({ width: 960, height: 540, label: "540p" });
    expect(plan(video(1080, 1920, 90)).to).toEqual({ width: 720, height: 1280, label: "720p" });
    expect(plan(video(1440, 1080, 90)).to).toEqual({ width: 960, height: 720, label: "720p" });
  });
  it("never enlarges, never above the video's own bitrate", () => {
    const small = planSizeFit(video(640, 360, 10, { vbps: 800_000 }), 20, 800_000);
    expect(small).toMatchObject({ to: { width: 640, height: 360 }, videoKbps: 800, cappedBySource: true });
  });
  it("too long to look decent: an orange note with roughly the length that would", () => {
    const p = plan(video(1920, 1080, 600));
    expect(p.to.label).toBe("240p");
    expect(p.tooLong).not.toBeNull();
    // 480p (854×480) at 30 fps needs ~615 kb/s + 64k sound: 20 MB × 0.96 holds about 3:46.
    expect(clock(p.tooLong!.okSec)).toBe("3:46");
    expect(plan(video(1920, 1080, 30)).tooLong).toBeNull();
  });
  it("a low-bitrate file: size and warning come from the limit, only the encode is capped to the file's own", () => {
    // 30 s, 2 MB, 1080p at 400 kb/s, limit 20 MB: stays 1080p, no "too long", encoded at the file's ~400 kb/s.
    const small = video(1920, 1080, 30, { size: 2_000_000, vbps: 400_000, abps: 128_000 });
    const p = planSizeFit(small, 20, 400_000);
    expect(p).toMatchObject({ to: { width: 1920, height: 1080, label: "1080p" }, tooLong: null, videoKbps: 400, cappedBySource: true, fitsAlready: true });
    const job = build({}, small);
    expect(job.notices?.map((n) => n.text)).toEqual(["Already under 20 MB: you can upload the original as it is.", "Stays 1080p to fit 20 MB"]);
    expect(job.fitSize!.videoKbps).toBeLessThanOrEqual(400);
    // 1080p HEVC at 1.5 Mb/s, 30 s: stays 1080p, no warning.
    const hevc = video(1920, 1080, 30, { codec: "hevc", vbps: 1_500_000, size: 6_100_000 });
    expect(planSizeFit(hevc, 20, 1_500_000)).toMatchObject({ to: { label: "1080p" }, tooLong: null, videoKbps: 1500, cappedBySource: true });
    expect(build({}, hevc).notices?.some((n) => n.level === "warning")).toBe(false);
    // Really too long, even with a low-bitrate file: still warns.
    const long = video(1920, 1080, 600, { vbps: 400_000 });
    expect(planSizeFit(long, 20, 400_000)).toMatchObject({ to: { label: "240p" }, tooLong: { okSec: expect.any(Number) } });
    expect(build({}, long).notices?.find((n) => n.level === "warning")?.text).toMatch(/^Too long to look good at 20 MB/);
  });
  it("can't be done: unknown length, or far too long", () => {
    expect(planSizeFit(video(1920, 1080, null), 20, null)).toEqual({ error: expect.stringMatching(/^This video's length is unknown/) });
    expect(planSizeFit(video(1920, 1080, 20000), 20, null)).toEqual({ error: expect.stringMatching(/^This video is far too long for 20 MB/) });
  });
  it("already under the limit: says the original can go as it is", () => {
    expect(plan(video(1280, 720, 30, { size: 12_000_000 })).fitsAlready).toBe(true);
    expect(plan(video(1280, 720, 30, { size: 25_000_000 })).fitsAlready).toBe(false);
  });
  it("a retry always goes lower, in proportion", () => {
    expect(nextTryKbps(1000, 21_000_000, 20_000_000)).toBe(914); // 19.2 / 21
    expect(nextTryKbps(1000, 20_100_000, 20_000_000)).toBe(920); // at least 8 % lower
    expect(nextTryKbps(7552, 37_600_000, 20_000_000)).toBe(3856); // twice over: half, not almost nothing
    expect(nextTryKbps(45, 30_000_000, 20_000_000)).toBeNull();
  });
});

describe("size limit: the command and the row", () => {
  it("H.264 MP4, two passes with the log in the queue's temp folder, first audio as stereo AAC", () => {
    const job = build({ sizeLimit: "discord" }, video(1920, 1080, 90));
    expect(job.output).toEqual({ prefix: "", ext: "mp4", subfolder: "Under_20MB" });
    expect(job.fitSize).toEqual({ maxBytes: 20_000_000, videoKbps: expect.any(Number), pass1: expect.any(Array), tries: 3, limit: "20 MB" });
    const kb = `${job.fitSize!.videoKbps}k`;
    const buf = `${job.fitSize!.videoKbps * 2}k`;
    expect(job.fitSize!.pass1).toEqual(["-i", "C:\\v\\clip.mp4", "-map", "0:v:0", "-vf", "scale=1280:720:flags=lanczos,format=yuv420p", "-c:v", "libx264", "-preset", "slow", "-profile:v", "high", "-pix_fmt", "yuv420p", "-b:v", kb, "-maxrate", kb, "-bufsize", buf, "-pass", "1", "-passlogfile", PASSLOG, "-an", "-sn", "-dn", "-f", "null"]);
    expect(job.args).toEqual(["-i", "C:\\v\\clip.mp4", "-map", "0:v:0", "-map", "0:a:0?", "-vf", "scale=1280:720:flags=lanczos,format=yuv420p", "-c:v", "libx264", "-preset", "slow", "-profile:v", "high", "-pix_fmt", "yuv420p", "-b:v", kb, "-maxrate", kb, "-bufsize", buf, "-pass", "2", "-passlogfile", PASSLOG, "-c:a", "aac", "-b:a", "96k", "-ar", "48000", "-ac", "2", "-sn", "-dn", "-movflags", "+faststart"]);
  });
  it("the row shows the planned size before Start", () => {
    const texts = (j: ReturnType<typeof build>) => j.notices?.map((n) => n.text);
    expect(texts(build({}, video(1920, 1080, 90)))).toEqual(["1080p → 720p to fit 20 MB"]);
    expect(texts(build({}, video(1920, 1080, 30)))).toEqual(["Stays 1080p to fit 20 MB"]);
    expect(texts(build({ sizeLimit: "custom", sizeMb: 8 }, video(1080, 1920, 60)))).toEqual(["1080p → 540p to fit 8 MB"]);
    const long = build({}, video(1920, 1080, 600));
    expect(long.notices?.find((n) => n.level === "warning")?.text).toBe("Too long to look good at 20 MB: about 3:46 or shorter would. Cut it in Clip Cutter first, or go on anyway.");
    expect(texts(build({}, video(1280, 720, 30, { size: 9_000_000 })))?.[0]).toBe("Already under 20 MB: you can upload the original as it is.");
  });
  it("unknown length: skipped with the reason; HDR: the washed-out warning", () => {
    expect(build({}, video(1920, 1080, null)).nothing).toMatch(/^This video's length is unknown/);
    expect(build({}, video(1920, 1080, 30, { hdr: true })).warnings?.[0]).toMatch(/^HDR video/);
  });
  it("no sound: no audio arguments; Nitro goes to Under_1GB", () => {
    const job = build({ sizeLimit: "nitro" }, video(1280, 720, 30, { noAudio: true }));
    expect(job.args).not.toContain("-c:a");
    expect(job.output.subfolder).toBe("Under_1GB");
  });
});
