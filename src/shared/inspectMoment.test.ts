// docs/27 #10: the moment line is at the same real time on the bitrate graph and the sound spectrum.
import { describe, expect, it } from "vitest";
import { bitrateSteps, fractionAt, momentClock, momentTimeline, playsInApp, stillArgs, timeAt } from "./inspectMoment";

const probe = (o: { dur: string; start?: string; video?: { start?: string; duration?: string }; audio?: { start?: string; duration?: string; tags?: Record<string, string> } | null }) => ({
  format: { duration: o.dur, start_time: o.start ?? "0.000000" },
  streams: [
    ...(o.video ? [{ codec_type: "video", start_time: o.video.start ?? o.start ?? "0", duration: o.video.duration }] : []),
    ...(o.audio ? [{ codec_type: "audio", start_time: o.audio.start ?? o.start ?? "0", duration: o.audio.duration, tags: o.audio.tags }] : []),
  ],
});

describe("Inspect moment line", () => {
  it("sound as long as the video: the spectrum covers the whole axis, like the bitrate graph", () => {
    const tl = momentTimeline(probe({ dur: "10.0", video: { duration: "10.0" }, audio: { duration: "10.0" } }));
    expect(tl.total).toBe(10);
    expect(tl.audio).toEqual({ start: 0, end: 10 });
    // 4.25 s is a quarter of the way plus a bit on both graphs.
    expect(fractionAt(4.25, tl.total)).toBeCloseTo(0.425);
    expect(timeAt(0.425, tl.total)).toBeCloseTo(4.25);
  });

  it("sound shorter than the video (and starting later): the spectrum covers only its own time", () => {
    const tl = momentTimeline(probe({ dur: "20.0", video: { duration: "20.0" }, audio: { start: "2.0", duration: "8.0" } }));
    expect(tl.total).toBe(20);
    expect(tl.audio).toEqual({ start: 2, end: 10 });
    // The spectrum picture's left edge (0:02) and right edge (0:10) sit at 10% and 50% of the width.
    expect(fractionAt(tl.audio!.start, tl.total)).toBe(0.1);
    expect(fractionAt(tl.audio!.end, tl.total)).toBe(0.5);
  });

  it("MKV: lengths from the DURATION tag; a file that starts late (MPEG-TS) is counted from its own start", () => {
    const mkv = momentTimeline(probe({ dur: "61.5", video: {}, audio: { tags: { DURATION: "00:00:30.250000000" } } }));
    expect(mkv.audio).toEqual({ start: 0, end: 30.25 });
    const ts = momentTimeline(probe({ dur: "10.0", start: "1.400000", video: { start: "1.4", duration: "10" }, audio: { start: "1.4", duration: "10" } }));
    expect(ts.audio).toEqual({ start: 0, end: 10 });
    // packet times include the 1.4 s start: second 1 of the packet list is 0:00–0:00.6 of the file.
    expect(ts.bucket(1)).toEqual({ start: 0, end: expect.closeTo(0.6) });
  });

  it("the very end: the last, partial second is drawn only across the time that is left", () => {
    const tl = momentTimeline(probe({ dur: "10.4", video: { duration: "10.4" }, audio: { duration: "10.4" } }));
    expect(tl.bucket(10)).toEqual({ start: 10, end: 10.4 });
    expect(tl.bucket(11)).toEqual({ start: 10.4, end: 10.4 }); // nothing past the end
    const values = [...Array(10).fill(1000), 9000]; // a jump in the last partial second
    const { line, max } = bitrateSteps(values, tl, 1040, 180);
    expect(max).toBe(9000);
    // Ends exactly at the right edge (10.4 s), not past it; the last step starts at 10 s (x = 1000).
    expect(line.endsWith("L1040.0,8.0")).toBe(true);
    expect(line).toContain("L1000.0,8.0L1040.0,8.0");
    // A click at the right edge is the end of the file, never past it.
    expect(timeAt(1.2, tl.total)).toBe(10.4);
    expect(timeAt(-0.1, tl.total)).toBe(0);
  });

  it("no sound: no spectrum span; the axis is the video's", () => {
    const tl = momentTimeline(probe({ dur: "5.0", video: { duration: "5.0" }, audio: null }));
    expect(tl.audio).toBeNull();
    expect(tl.total).toBe(5);
  });

  it("the time beside the line, to a tenth of a second", () => {
    expect(momentClock(0)).toBe("0:00.0");
    expect(momentClock(83.46)).toBe("1:23.5");
    expect(momentClock(3723.4)).toBe("1:02:03.4");
  });

  it("the player for the types Clip Cutter plays (and WebM); stills from FFmpeg for the rest", () => {
    expect(playsInApp("C:\\v\\a.mp4", "h264", "yuv420p")).toBe(true);
    expect(playsInApp("C:\\v\\a.webm", "vp9", "yuv420p")).toBe(true);
    expect(playsInApp("C:\\v\\a.mp4", "h264", "yuv420p10le")).toBe(false);
    expect(playsInApp("C:\\v\\a.mp4", "mpeg4", "yuv420p")).toBe(false); // plays black in the window (docs/05)
    expect(playsInApp("C:\\v\\a.avi", "h264", "yuv420p")).toBe(false);
    expect(stillArgs("C:\\v\\a.avi", 12.3456)).toEqual(["-hide_banner", "-loglevel", "error", "-ss", "12.346", "-i", "C:\\v\\a.avi", "-map", "0:V:0", "-frames:v", "1", "-vf", "scale=-2:360", "-c:v", "mjpeg", "-q:v", "3", "-f", "image2pipe", "pipe:1"]);
  });
});
