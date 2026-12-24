// Milestone 3 recipes against their original BATs (copies in test/fixtures/bat).
// The app's engine adds -hide_banner and -n (never overwrite) to every command itself, so those
// are removed from the BAT side before comparing; the BATs' -y is dropped by batFfmpegArgs.

import { describe, expect, it } from "vitest";
import { batFfmpegArgs, IN, IN2 } from "../../test/batArgs";
import { DEFAULT_OUTPUT, outputFileName, plannedOutput } from "../shared/output";
import { parseProbe, type ProbeInfo } from "../shared/probe";
import { audioExtract, audioNormalize, audioRepair, audioReplace } from "./audioTools";
import { resolveOptions } from "./options";
import { changeContainer as remuxMkvMp4 } from "./changeContainer";
import { subtitlesExtract } from "./subtitlesExtract";
import type { FileOptions, OptionValues, Recipe } from "./types";

const engineFlags = new Set(["-hide_banner", "-n"]);
const bat = (file: string, fill: Record<string, string> = {}) => {
  const b = batFfmpegArgs(file);
  return { ...b, args: b.args.filter((a) => !engineFlags.has(a)).map((a) => Object.entries(fill).reduce((x, [k, v]) => x.replace(k, v), a)) };
};
const build = (r: Recipe, chosen: OptionValues = {}, probe: ProbeInfo | null = null, extra: { fileOptions?: FileOptions; second?: string } = {}) =>
  r.build({ path: IN, ...extra }, resolveOptions(r, chosen), probe);
const name = (r: Recipe, spec: { output: { prefix: string; ext: string; n?: string } }) =>
  outputFileName(r.defaultPattern ?? DEFAULT_OUTPUT.pattern, { ...spec.output, name: "Clip 01" });

function probeWith(audio: [string, number, string | null][], subs: [string, string | null][] = []): ProbeInfo {
  return parseProbe({
    streams: [
      { codec_type: "video", codec_name: "h264" },
      ...audio.map(([codec_name, channels, channel_layout]) => ({ codec_type: "audio", codec_name, channels, channel_layout })),
      ...subs.map(([codec_name, language]) => ({ codec_type: "subtitle", codec_name, tags: language ? { language } : {} })),
    ],
  });
}

describe("Change file type (was Change container, Remux MKV → MP4)", () => {
  it("MP4 = Remux_MKV_to_MP4.bat for files without subtitles (and unscanned files)", () => {
    const b = bat("Remux_MKV_to_MP4.bat");
    expect(build(remuxMkvMp4)[0].args).toEqual(b.args);
    expect(build(remuxMkvMp4, {}, probeWith([["aac", 2, "stereo"]]))[0].args).toEqual(b.args);
    expect(b.output).toBe("remux_%%~na.mp4");
    expect(name(remuxMkvMp4, build(remuxMkvMp4)[0])).toBe("remux_Clip 01.mp4");
  });

  it("MP4/MOV: text subtitles become MP4 text (the BAT's -c copy fails on ASS/SRT)", () => {
    for (const target of ["mp4", "mov"]) {
      const job = build(remuxMkvMp4, { target }, probeWith([["aac", 2, "stereo"]], [["ass", "eng"], ["subrip", "jpn"]]))[0];
      expect(job.args.join(" ")).toContain("-map 0:s? -c copy -c:s mov_text -movflags +faststart -ignore_unknown");
      expect(job.output.ext).toBe(target);
    }
  });

  it("picture subtitles are left out with a warning and the fix Use MKV", () => {
    const job = build(remuxMkvMp4, {}, probeWith([["aac", 2, "stereo"]], [["hdmv_pgs_subtitle", "eng"], ["subrip", "eng"]]))[0];
    expect(job.args.join(" ")).toContain("-map 0:s:1 -c copy -c:s mov_text");
    expect(job.notices).toContainEqual({
      level: "warning",
      text: "Picture subtitles (PGS/DVD) aren't supported in MP4, so they won't be included.",
      fix: { label: "Use MKV", set: { target: "mkv" } },
    });
    expect(build(remuxMkvMp4, { target: "mov" }, probeWith([["aac", 2, "stereo"]], [["hdmv_pgs_subtitle", "eng"]]))[0].notices?.[0].text).toBe(
      "Picture subtitles (PGS/DVD) aren't supported in MOV, so they won't be included.",
    );
  });

  it("DTS/TrueHD/Vorbis become AAC with the same channels; the video is still copied", () => {
    const job = build(remuxMkvMp4, {}, probeWith([["dts", 6, "5.1(side)"], ["truehd", 8, "7.1"], ["vorbis", 2, "stereo"], ["aac", 2, "stereo"]]))[0];
    const args = job.args.join(" ");
    expect(args).toContain("-c copy -c:a:0 aac -b:a:0 256k -c:a:1 aac -b:a:1 256k -c:a:2 aac -b:a:2 192k -movflags");
    expect(args).not.toContain("-c:a:3");
    expect(args).not.toContain("-c:v");
    expect(job.notices).toContainEqual({ level: "info", text: "MP4 doesn't support DTS or TrueHD or Vorbis audio, so it's converted to AAC. The video is unchanged." });
    expect(build(remuxMkvMp4, {}, probeWith([["opus", 2, "stereo"]]))[0].notices).toContainEqual({ level: "info", text: "Opus audio kept: some TVs and older devices may not play it." });
  });

  it("MKV keeps every subtitle and audio as is, plus the fonts styled subtitles need", () => {
    const probe = parseProbe({
      streams: [
        { codec_type: "video", codec_name: "h264" },
        { codec_type: "audio", codec_name: "dts", channels: 6, channel_layout: "5.1" },
        { codec_type: "subtitle", codec_name: "ass" },
        { codec_type: "subtitle", codec_name: "hdmv_pgs_subtitle" },
        { codec_type: "attachment", tags: { filename: "a.7z", mimetype: "application/x-7z-compressed" } },
        { codec_type: "attachment", tags: { filename: "font.ttf", mimetype: "application/x-truetype-font" } },
      ],
    });
    const job = build(remuxMkvMp4, { target: "mkv" }, probe)[0];
    expect(job.args.join(" ")).toBe(`-i ${IN} -map 0:v:0 -map 0:a? -map 0:s? -c copy -map 0:t:1`);
    expect(job.output.ext).toBe("mkv");
    expect(job.warnings).toEqual([]);
  });
});

describe("O1: Change file type to MKV converts mov_text subtitles to srt", () => {
  it("each mov_text track becomes srt at its place in the output; other kinds stay copies", () => {
    const a = build(remuxMkvMp4, { target: "mkv" }, probeWith([["aac", 2, "stereo"]], [["mov_text", "eng"], ["subrip", "eng"], ["mov_text", "jpn"]]))[0].args;
    expect(a).toEqual(["-i", IN, "-map", "0:v:0", "-map", "0:a?", "-map", "0:s?", "-c", "copy", "-c:s:0", "srt", "-c:s:2", "srt"]);
  });
  it("without mov_text the command is the BAT's, unchanged", () => {
    const a = build(remuxMkvMp4, { target: "mkv" }, probeWith([["aac", 2, "stereo"]], [["subrip", "eng"]]))[0].args;
    expect(a).toEqual(["-i", IN, "-map", "0:v:0", "-map", "0:a?", "-map", "0:s?", "-c", "copy"]);
  });
});

describe("O3: MOV has its own audio rules", () => {
  const mov = (audio: [string, number, string | null][]) => build(remuxMkvMp4, { target: "mov" }, probeWith(audio))[0];
  it("Opus is converted to AAC and FLAC to ALAC (still lossless) in MOV", () => {
    const job = mov([["opus", 2, "stereo"], ["flac", 2, "stereo"]]);
    const args = job.args.join(" ");
    expect(args).toContain("-c:a:0 aac -b:a:0 192k");
    expect(args).toContain("-c:a:1 alac");
    expect(args).not.toContain("-b:a:1");
    expect(job.notices).toContainEqual({ level: "info", text: "MOV doesn't support Opus audio, so it's converted to AAC. The video is unchanged." });
    expect(job.notices).toContainEqual({ level: "info", text: "MOV doesn't support FLAC audio, so it's converted to ALAC (still lossless). The video is unchanged." });
    expect(job.notices?.some((n) => n.text.includes("may not play"))).toBe(false);
  });
  it("PCM is copied unchanged into MOV; other unsupported audio still becomes AAC", () => {
    const job = mov([["pcm_s24le", 2, "stereo"], ["dts", 6, "5.1(side)"]]);
    const args = job.args.join(" ");
    expect(args).not.toContain("-c:a:0");
    expect(args).toContain("-c:a:1 aac -b:a:1 256k");
  });
  it("MP4 is unchanged: Opus/FLAC kept with the notice, PCM still converted", () => {
    const job = build(remuxMkvMp4, {}, probeWith([["opus", 2, "stereo"], ["flac", 2, "stereo"], ["pcm_s16le", 2, "stereo"]]))[0];
    const args = job.args.join(" ");
    expect(args).not.toContain("-c:a:0");
    expect(args).not.toContain("-c:a:1");
    expect(args).toContain("-c:a:2 aac");
    expect(job.notices).toContainEqual({ level: "info", text: "Opus and FLAC audio kept: some TVs and older devices may not play it." });
  });
});

describe("O4: video MP4/MOV can't hold gets a warning and Use MKV", () => {
  const withVideo = (codec: string) => parseProbe({ streams: [{ codec_type: "video", codec_name: codec }, { codec_type: "audio", codec_name: "aac", channels: 2, channel_layout: "stereo" }] });
  it("MP4: WMV, FLV, Theora, VP8 and old codecs warn, naming the codec, with the fix Use MKV", () => {
    for (const [codec, label] of [["wmv2", "WMV"], ["msmpeg4v3", "MS-MPEG4"], ["flv1", "FLV"], ["theora", "Theora"], ["vp8", "VP8"]]) {
      expect(build(remuxMkvMp4, {}, withVideo(codec))[0].notices).toContainEqual({
        level: "warning",
        text: `MP4 can't hold ${label} video, so this file won't convert. MKV can.`,
        fix: { label: "Use MKV", set: { target: "mkv" } },
      });
    }
  });
  it("MOV: VP8/VP9 warn; WMV is fine there; MKV never warns", () => {
    expect(build(remuxMkvMp4, { target: "mov" }, withVideo("vp9"))[0].notices?.[0]).toMatchObject({ level: "warning", text: "MOV can't hold VP9 video, so this file won't convert. MKV can." });
    expect(build(remuxMkvMp4, { target: "mov" }, withVideo("wmv2"))[0].notices ?? []).toEqual([]);
    // Checked with real FFmpeg: MOV writes Sorenson (svq1) fine; MP4 refuses it.
    expect(build(remuxMkvMp4, { target: "mov" }, withVideo("svq1"))[0].notices ?? []).toEqual([]);
    expect(build(remuxMkvMp4, {}, withVideo("svq1"))[0].notices?.[0]).toMatchObject({ level: "warning" });
    expect(build(remuxMkvMp4, { target: "mkv" }, withVideo("wmv2"))[0].notices ?? []).toEqual([]);
  });
  it("H.264, HEVC, VP9 (MP4) and unscanned files give no warning and the BAT's arguments", () => {
    for (const c of ["h264", "hevc", "vp9", "av1", "mpeg4"]) expect(build(remuxMkvMp4, {}, withVideo(c))[0].notices ?? []).toEqual([]);
    expect(build(remuxMkvMp4)[0].notices ?? []).toEqual([]);
  });
});

describe("Audio: extract", () => {
  it("M4A track 1 = Audio_Extract_1(M4A).bat, track 2 = Audio_Extract_2(M4A).bat", () => {
    expect(build(audioExtract, { keepChapters: true })[0].args).toEqual(bat("Audio_Extract_1(M4A).bat").args);
    expect(build(audioExtract, { track: 2, keepChapters: true })[0].args).toEqual(bat("Audio_Extract_2(M4A).bat").args);
    // Default: chapters left out of audio-only files.
    expect(build(audioExtract)[0].args.slice(-2)).toEqual(["-map_chapters", "-1"]);
    expect(name(audioExtract, build(audioExtract)[0])).toBe("Audio_Clip 01.m4a");
  });

  it("MP3 = Audio_Extractor_MP3.bat / Extract_All_To_MP3.bat plus the chosen track (the BATs let FFmpeg pick)", () => {
    for (const f of ["Audio_Extractor_MP3.bat", "Extract_All_To_MP3.bat"]) {
      const b = bat(f);
      const ours = build(audioExtract, { format: "mp3", keepChapters: true })[0].args;
      expect(ours.filter((a, i) => a !== "-map" && ours[i - 1] !== "-map")).toEqual(b.args);
      expect(ours.join(" ")).toContain("-map 0:a:0?");
    }
    expect(name(audioExtract, build(audioExtract, { format: "mp3" })[0])).toBe("Clip 01.mp3");
  });

  it("MP3 from a surround track uses the approved stereo mix", () => {
    const args = build(audioExtract, { format: "mp3" }, probeWith([["ac3", 6, "5.1(side)"]]))[0].args.join(" ");
    expect(args).toContain("-filter:a:0 aformat=sample_fmts=fltp,pan=stereo|");
    expect(args).toContain("-ac 2");
  });

  it("O7: 'No audio' picked for a file skips it with a reason, in Extract (M4A and MP3) and Repair to stereo", () => {
    const probe = probeWith([["aac", 2, "stereo"]]);
    for (const [recipe, opts] of [[audioExtract, {}], [audioExtract, { format: "mp3" }], [audioRepair, {}]] as const) {
      const job = build(recipe, opts, probe, { fileOptions: { audioTracks: [] } })[0];
      expect(job.nothing).toContain("No audio");
      expect(job.args).toEqual([]);
      expect(job.needs).toBeUndefined();
    }
    // Not picking anything still works as before.
    expect(build(audioExtract, {}, probe)[0].nothing).toBeUndefined();
  });

  it("a file without the chosen track asks, and the row choice wins", () => {
    const probe = probeWith([["aac", 2, "stereo"]]);
    expect(build(audioExtract, { track: 2 }, probe)[0].needs).toEqual(["audio"]);
    expect(build(audioExtract, { track: 2 }, probe, { fileOptions: { audioTracks: [0] } })[0].args).toContain("0:a:0?");
  });
});

describe("Audio: normalise MP3", () => {
  it("one pass (Accurate off) = MP3_Loudness_Normalizer.bat, into Normalized", () => {
    const [job] = build(audioNormalize, { accurate: false });
    expect(job.args).toEqual(bat("MP3_Loudness_Normalizer.bat").args);
    expect(plannedOutput("D:\\m\\Song.mp3", job.output, { ...DEFAULT_OUTPUT, pattern: audioNormalize.defaultPattern! })).toBe(
      "D:\\m\\Normalized\\Song.mp3",
    );
    expect(job.measure).toBeUndefined();
  });

  it("accurate (default): measures first, then applies the measured values", () => {
    const [job] = build(audioNormalize); // two passes by default (owner, 2026-11-21)
    expect(job.measure?.args.join(" ")).toBe(`-i ${IN} -af loudnorm=I=-16:TP=-1:LRA=11:print_format=json -f null -`);
    expect(job.args.join(" ")).toContain(`loudnorm=I=-16:TP=-1:LRA=11:linear=true:${job.measure!.placeholder}`);
  });
});

describe("Audio: repair to stereo", () => {
  it("= Repair_Downmix_To_Stereo.bat (its typed track = the Track setting)", () => {
    expect(build(audioRepair, { keepChapters: true })[0].args).toEqual(bat("Repair_Downmix_To_Stereo.bat", { "%TRACK%": "0" }).args);
    expect(build(audioRepair, { track: 3, keepChapters: true })[0].args).toEqual(bat("Repair_Downmix_To_Stereo.bat", { "%TRACK%": "2" }).args);
    expect(build(audioRepair)[0].args.slice(-2)).toEqual(["-map_chapters", "-1"]);
    expect(name(audioRepair, build(audioRepair)[0])).toBe("RepairedStereo_Clip 01.m4a");
  });

  it("a surround track gets the approved stereo mix before the timing repair", () => {
    const af = build(audioRepair, {}, probeWith([["dts", 6, "5.1"]]))[0].args;
    expect(af[af.indexOf("-af") + 1]).toMatch(/^aformat=sample_fmts=fltp,pan=stereo\|.*,alimiter=.*,aresample=async=1:first_pts=0$/);
  });
});

describe("Audio: replace", () => {
  it("= Replace_Audio_In_MP4.bat (its typed audio path = the file chosen on the row)", () => {
    const [job] = build(audioReplace, {}, null, { second: IN2 });
    expect(job.args).toEqual(bat("Replace_Audio_In_MP4.bat").args);
    expect(name(audioReplace, job)).toBe("ReplacedAudio_Clip 01.mp4");
  });

  it("asks for the audio file until one is chosen", () => {
    expect(build(audioReplace)[0].needs).toEqual(["second file"]);
  });
});

describe("Subtitles → SRT", () => {
  it("each text track = Subtitle_Extract_(SRT).bat's command for that track", () => {
    const probe = probeWith([], [["ass", "eng"], ["hdmv_pgs_subtitle", "eng"], ["subrip", "jpn"]]);
    const jobs = build(subtitlesExtract, {}, probe);
    expect(jobs.map((j) => j.args)).toEqual([
      bat("Subtitle_Extract_(SRT).bat").args, // its loop starts at track 0
      ["-i", IN, "-map", "0:s:2", "-c:s", "srt"],
    ]);
    expect(jobs.map((j) => name(subtitlesExtract, j))).toEqual(["Subs_Clip 01_0.srt", "Subs_Clip 01_2.srt"]);
    expect(jobs[0].warnings).toEqual(["Picture subtitles skipped: track 2 (cannot become text)"]);
    expect(jobs.map((j) => j.label)).toEqual(["English", "Japanese"]);
    expect(jobs[0].note).toBe("1 picture track skipped");
  });

  it("nothing to do: no subtitles, or only picture ones", () => {
    expect(build(subtitlesExtract, {}, probeWith([]))[0].nothing).toBe("This file has no subtitles.");
    expect(build(subtitlesExtract, {}, probeWith([], [["dvd_subtitle", null]]))[0].nothing).toBe("This file only has picture subtitles, which can't be turned into text.");
  });
});
