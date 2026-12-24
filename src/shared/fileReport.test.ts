import { describe, expect, it } from "vitest";
import { buildFileReport } from "./fileReport";

describe("File info report (replaces Video_Diagnostics.bat)", () => {
  it("lays out the BAT's fields, normalised languages, chapters and attachments", () => {
    const json = JSON.stringify({
      format: { format_name: "matroska,webm", format_long_name: "Matroska / WebM", duration: "1483.164", size: "369428089", bit_rate: "1992648", tags: { title: "Bebop 01" } },
      streams: [
        { index: 0, codec_type: "video", codec_name: "hevc", codec_long_name: "H.265 / HEVC", width: 1448, height: 1080, pix_fmt: "yuv420p10le", avg_frame_rate: "24000/1001", tags: { language: "Japanese", NUMBER_OF_FRAMES: "35559" }, disposition: { default: 1 } },
        { index: 1, codec_type: "audio", codec_name: "opus", channels: 6, channel_layout: "5.1", sample_rate: "48000", tags: { language: "English", title: "English 5.1" } },
        { index: 3, codec_type: "subtitle", codec_name: "ass", tags: { language: "jpn", title: "Subtitles [OZC]", NUMBER_OF_FRAMES: "224" } },
        { index: 5, codec_type: "attachment", tags: { filename: "calibri.ttf", mimetype: "application/x-truetype-font" } },
      ],
      chapters: [{ start_time: "0.000000", tags: { title: "Prologue" } }, { start_time: "139.178", tags: { title: "Opening Credits" } }],
    });
    const r = buildFileReport(json, "D:\\v\\Bebop 01.mkv");
    expect(r).toContain("Container        Matroska / WebM (matroska,webm)");
    expect(r).toContain("Duration         24:43 (1483.164 s)");
    expect(r).toContain("Size             352.31 MB (369,428,089 bytes)");
    expect(r).toContain("Frame rate       23.976 fps (24000/1001)");
    expect(r).toContain('Language         Japanese (tagged "Japanese")');
    expect(r).toContain("Channels         6 (5.1)");
    expect(r).toContain("Lines            224");
    expect(r).toContain("Language         Japanese (jpn)");
    expect(r).toContain("1. calibri.ttf  [application/x-truetype-font]");
    expect(r).toContain(" 2.   2:19  Opening Credits");
    expect(r).toContain("Flags            default");
  });
});
