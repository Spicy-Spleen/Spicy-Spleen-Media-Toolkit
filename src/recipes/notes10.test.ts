// docs/10 decisions (owner, 2026-11-25): Publish 7.1 -> 5.1 for "Stereo + 5.1"; Shrink HDR 10-bit.
import { describe, expect, it } from "vitest";
import { parseProbe } from "../shared/probe";
import { compressHevc } from "./compressHevc";
import { resolveOptions } from "./options";
import { publishUpload, SEVEN_ONE_TO_FIVE_ONE } from "./publishUpload";

const withAudio = (channels: number, layout: string) =>
  parseProbe({ streams: [{ codec_type: "video", codec_name: "h264", width: 1920, height: 1080, avg_frame_rate: "30/1" }, { codec_type: "audio", codec_name: "aac", channels, channel_layout: layout }] });
const job = (p: ReturnType<typeof parseProbe>) => publishUpload.build({ path: "D:\v\a.mkv" }, resolveOptions(publishUpload, { target: "youtube", youtubeAudio: "stereo51" }), p)[0];
const after = (a: string[], f: string) => a[a.indexOf(f) + 1];

describe("Publish: Stereo + 5.1 from a 7.1 file", () => {
  it("mixes standard 7.1 down to 5.1 (side + back into the surrounds, equal halves) with an info note", () => {
    const j = job(withAudio(8, "7.1"));
    expect(after(j.args, "-filter:a:1")).toBe(`aformat=sample_fmts=fltp,${SEVEN_ONE_TO_FIVE_ONE}`);
    expect(SEVEN_ONE_TO_FIVE_ONE).toBe("pan=5.1|FL=FL|FR=FR|FC=FC|LFE=LFE|BL<BL+SL|BR<BR+SR");
    expect(j.notices).toContainEqual({ level: "info", text: "This file has 7.1 sound, so it's mixed down to 5.1 for YouTube." });
  });
  it("other 7.1 layouts and stereo files: stereo only, with an info note", () => {
    expect(job(withAudio(8, "7.1(wide)")).notices).toContainEqual({ level: "info", text: "This file has 7.1 sound. Only stereo is included." });
    expect(job(withAudio(2, "stereo")).notices).toContainEqual({ level: "info", text: "This file has no 5.1 sound, so only stereo is included." });
  });
});

// Owner, 2026-11-25 (docs/10 P5a): Shrink keeps HDR files 10-bit; SDR files stay 8-bit as the BATs.

describe("Shrink: HDR in, 10-bit out", () => {
  const probeOf = (transfer: string | null) =>
    parseProbe({
      streams: [
        { codec_type: "video", codec_name: "h264", width: 3840, height: 2160, avg_frame_rate: "24/1", pix_fmt: transfer ? "yuv420p10le" : "yuv420p", color_transfer: transfer ?? undefined, color_primaries: transfer ? "bt2020" : undefined },
        { codec_type: "audio", codec_name: "aac", channels: 2, channel_layout: "stereo" },
      ],
    });
  const shrink = (encoder: string, transfer: string | null) =>
    compressHevc.build({ path: "D:\v\a.mkv" }, resolveOptions(compressHevc, { encoder }), probeOf(transfer))[0].args;

  it("CPU: HDR10 (PQ) and HLG become 10-bit (x265 picks Main 10 from yuv420p10le)", () => {
    expect(after(shrink("cpu", "smpte2084"), "-pix_fmt")).toBe("yuv420p10le");
    expect(after(shrink("cpu", "arib-std-b67"), "-pix_fmt")).toBe("yuv420p10le");
  });
  it("GPU encoders: p010le with the Main 10 profile", () => {
    for (const enc of ["nvenc", "amf", "qsv"]) {
      const a = shrink(enc, "smpte2084");
      expect(after(a, "-pix_fmt")).toBe("p010le");
      expect(after(a, "-profile:v")).toBe("main10");
    }
  });
  it("SDR files are unchanged: 8-bit, and NVENC keeps the BAT's Main profile", () => {
    for (const enc of ["cpu", "nvenc", "amf", "qsv"]) expect(after(shrink(enc, null), "-pix_fmt")).toBe("yuv420p");
    expect(after(shrink("nvenc", null), "-profile:v")).toBe("main");
    expect(shrink("amf", null)).not.toContain("-profile:v");
    expect(shrink("qsv", null)).not.toContain("-profile:v");
  });
  it("no note: keeping HDR is what the user expects (silent)", () => {
    const j = compressHevc.build({ path: "D:\v\a.mkv" }, resolveOptions(compressHevc, {}), probeOf("smpte2084"))[0];
    expect([...(j.warnings ?? []), ...(j.notices ?? []).map((n) => n.text)].join(" ")).not.toMatch(/HDR/);
  });
});
