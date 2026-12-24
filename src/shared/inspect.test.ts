import { describe, expect, it } from "vitest";
import {
  buildFindings,
  ceilingReason,
  frameTiming,
  loudnessWords,
  buildSuggestions,
  dateClues,
  deepScanArgs,
  findEncoderSettings,
  lavfRelease,
  mp4Layout,
  packetStats,
  parseDeepLog,
  aiReportText,
  aiPreamble,
  probeJsonToCopy,
  reportText,
  withoutFolders,
  spectrumArgs,
  spectrumCeiling,
  summarizeEncoderSettings,
  type DeepResult,
  type InspectReport,
} from "./inspect";
import { buildFileReport, staleStatistics } from "./fileReport";

const probe = {
  format: { format_name: "mov,mp4,m4a,3gp,3g2,mj2", duration: "60", bit_rate: "8000000", tags: { creation_time: "2019-05-01T10:00:00.000000Z", encoder: "Lavf60.16.100" } },
  streams: [
    { index: 0, codec_type: "video", codec_name: "h264", width: 1920, height: 1080, avg_frame_rate: "24/1", r_frame_rate: "24/1", bit_rate: "7800000", tags: { handler_name: "VideoHandler" } },
    { index: 1, codec_type: "audio", codec_name: "aac", channels: 6, channel_layout: "5.1", sample_rate: "48000", tags: { language: "eng", "com.apple.quicktime.location.ISO6709": "+40.6892-074.0445/" } },
  ],
};

const base = (over: Partial<InspectReport> = {}): Omit<InspectReport, "findings" | "suggestions"> => ({
  version: 1,
  generated: "2026-11-21T12:00:00.000+00:00",
  file: { name: "a.mp4", path: "D:\\a.mp4", sizeBytes: 60_000_000, dates: { created: "2026-11-20T10:00:00.000+00:00", modified: "2026-11-01T10:00:00.000+00:00", accessed: null } },
  probe,
  head: { encoderSettings: null, mp4Layout: "faststart" },
  dateClues: dateClues(probe),
  deep: null,
  ...over,
});

describe("analyze_full.py port", () => {
  it("date clues: every tag whose name has date or time, container first, then streams", () => {
    const p = { format: { tags: { creation_time: "x", title: "t", DATE: "2020" } }, streams: [{ index: 3, codec_type: "subtitle", tags: { _STATISTICS_WRITING_DATE_UTC: "2021-01-01 10:00:00", language: "eng" } }] };
    expect(dateClues(p)).toEqual([
      { location: "format/container", key: "creation_time", value: "x" },
      { location: "format/container", key: "DATE", value: "2020" },
      { location: "stream 3 (subtitle)", key: "_STATISTICS_WRITING_DATE_UTC", value: "2021-01-01 10:00:00" },
    ]);
  });

  it("the text report keeps the script's sections and caveats", () => {
    const b = base();
    const findings = buildFindings(b);
    const text = reportText({ ...b, findings, suggestions: buildSuggestions({ ...b, findings }) }, JSON.stringify(probe));
    for (const s of ["FILESYSTEM DATES", "POSSIBLE EMBEDDED DATE / TIME CLUES", "ALL FORMAT / CONTAINER METADATA TAGS", "HOW TO INTERPRET DATES", "Compare the ORIGINAL OBS file"]) expect(text).toContain(s);
    expect(text).toContain("format/container -> creation_time : 2019-05-01T10:00:00.000000Z");
  });
});

describe("clues", () => {
  it("copy dates, embedded date far from Modified, FFmpeg version, fast start, GPS", () => {
    const f = buildFindings(base());
    const text = f.map((x) => x.text).join("\n");
    expect(text).toContain('This is a copy: Windows "Created" is later than "Modified"');
    expect(text).toContain("Embedded creation date: 2019-05-01 10:00:00 UTC");
    expect(text).toContain("Saved with FFmpeg 6.1 or newer, so this copy is from November 2023 or later");
    expect(text).toContain("Arranged for streaming");
    expect(f[0]).toMatchObject({ level: "warn", topic: "Privacy", text: "Contains a GPS location" });
  });

  it("FFmpeg versions from the libavformat tag", () => {
    expect(lavfRelease("Lavf58.76.100")).toEqual({ ffmpeg: "4.4", released: "April 2021" });
    expect(lavfRelease("Lavf61.7.100")).toEqual({ ffmpeg: "7.1", released: "September 2024" });
    expect(lavfRelease("Lavf57.83.100")).toBeNull();
    expect(lavfRelease("HandBrake 1.6")).toBeNull();
  });

  it("x264/x265 settings are found in the file and summarised", () => {
    const enc = new TextEncoder();
    const x264 = "x264 - core 164 r3108 31e19f9 - H.264/MPEG-4 AVC codec - Copyleft 2003-2023 - options: cabac=1 ref=3 rc=crf mbtree=1 crf=23.0 qcomp=0.60";
    const buf = new Uint8Array([...new Uint8Array(500), ...enc.encode(x264), 0, 1, 2]);
    expect(findEncoderSettings(buf)).toBe(x264);
    expect(summarizeEncoderSettings(x264)).toBe("x264 core 164, CRF 23");
    expect(summarizeEncoderSettings("x265 (build 199) - 3.5 - H.265/HEVC codec - options: crf=34.0 tune=animation")).toBe("x265 build 199, CRF 34, tune animation");
    expect(findEncoderSettings(new Uint8Array(100))).toBeNull();
  });

  it("MP4 layout: moov before mdat is fast start", () => {
    const box = (type: string, size: number) => [0, 0, (size >> 8) & 255, size & 255, ...[...type].map((c) => c.charCodeAt(0))];
    const file = (order: string[]) => {
      const bytes = order.flatMap((t) => [...box(t, 32), ...new Array(24).fill(0)]);
      return (o: number, n: number) => new Uint8Array(bytes.slice(o, o + n));
    };
    expect(mp4Layout(96, file(["ftyp", "moov", "mdat"]))).toBe("faststart");
    expect(mp4Layout(96, file(["ftyp", "mdat", "moov"]))).toBe("end");
    expect(mp4Layout(64, file(["RIFF", "mdat"]))).toBeNull();
  });
});

describe("deep scan", () => {
  it("one FFmpeg run with all the analysis filters, output to null (nothing written)", () => {
    const a = deepScanArgs("in.mkv", true, true);
    const graph = a[a.indexOf("-filter_complex") + 1];
    for (const f of ["idet", "cropdetect", "blackdetect", "freezedetect", "vfrdet", "select='gt(scene,0.4)'", "mpdecimate", "silencedetect", "astats", "ebur128=peak=true:framelog=verbose"]) expect(graph).toContain(f);
    expect(a.slice(-3)).toEqual(["-f", "null", "-"]);
    expect(spectrumArgs("in.mkv", "s.png", "s.gray").join(" ")).toContain("showspectrumpic=s=1024x512:legend=0:drange=80");
    const audioOnly = deepScanArgs("in.mp3", false, true);
    expect(audioOnly[audioOnly.indexOf("-filter_complex") + 1]).not.toContain("[0:v:0]");
  });

  it("reads the filters' messages", () => {
    const log = [
      "[Parsed_idet_1 @ 0] Multi frame detection: TFF:   800 BFF:     0 Progressive:    12 Undetermined:    20",
      "[Parsed_vfrdet_4 @ 0] VFR:0.200000 (200/1000)",
      "[Parsed_cropdetect_9 @ 0] x1:0 x2:719 y1:60 y2:419 w:720 h:360 x:0 y:60 pts:1 t:0.04 limit:0.094 crop=720:360:0:60",
      "[blackdetect @ 0] black_start:0 black_end:2.02 black_duration:2.02",
      "[freezedetect @ 0] lavfi.freezedetect.freeze_start: 6.5",
      "[freezedetect @ 0] lavfi.freezedetect.freeze_duration: 3",
      "[freezedetect @ 0] lavfi.freezedetect.freeze_end: 9.5",
      "[Parsed_showinfo_6 @ 0] n:   0 pts:  50000 pts_time:2.04 duration: 1",
      "[silencedetect @ 0] silence_start: 0",
      "[silencedetect @ 0] silence_end: 2.5 | silence_duration: 2.5",
      "[Parsed_astats_15 @ 0] Channel: 1",
      "[Parsed_astats_15 @ 0] Peak level dB: -1.384500",
      "[Parsed_astats_15 @ 0] RMS level dB: -19.014527",
      "[Parsed_astats_15 @ 0] Channel: 4",
      "[Parsed_astats_15 @ 0] Peak level dB: -inf",
      "[Parsed_astats_15 @ 0] RMS level dB: -inf",
      "[Parsed_volumedetect_16 @ 0] mean_volume: -19.0 dB",
      "[Parsed_volumedetect_16 @ 0] max_volume: -1.4 dB",
      "[Parsed_ebur128_17 @ 0] Summary:",
      "",
      "  Integrated loudness:",
      "    I:         -18.4 LUFS",
      "    Threshold: -28.9 LUFS",
      "",
      "  Loudness range:",
      "    LRA:         8.4 LU",
      "",
      "  True peak:",
      "    Peak:       -1.1 dBFS",
    ].join("\n");
    const r = parseDeepLog(log, "5.1", 6);
    expect(r.idet).toEqual({ tff: 800, bff: 0, progressive: 12, undetermined: 20 });
    expect(r.vfr).toEqual({ changed: 200, total: 1200, min: null, max: null, avg: null });
    expect(parseDeepLog("[Parsed_vfrdet_0 @ 0] VFR:0.665272 (159/80) min: 33 max: 34 avg: 33", null, null).vfr).toEqual({ changed: 159, total: 239, min: 33, max: 34, avg: 33 });
    expect(r.crop).toEqual({ w: 720, h: 360, x: 0, y: 60 });
    expect(r.black).toEqual([{ start: 0, end: 2.02 }]);
    expect(r.frozen).toEqual([{ start: 6.5, end: 9.5 }]);
    expect(r.cuts).toEqual([2.04]);
    expect(r.silence).toEqual([{ start: 0, end: 2.5 }]);
    expect(r.channels).toEqual([
      { name: "FL", rms: -19.014527, peak: -1.3845 },
      { name: "LFE", rms: -Infinity, peak: -Infinity },
    ]);
    expect(r.volume).toEqual({ mean: -19, max: -1.4 });
    expect(r.loudness).toEqual({ integrated: -18.4, range: 8.4, truePeak: -1.1 });
  });

  it("spectrum ceiling: the highest row that is still a quarter as bright as the 1-8 kHz rows", () => {
    const w = 4;
    const h = 241; // 100 Hz per row at 48 kHz
    const gray = new Uint8Array(w * h);
    for (let y = 0; y < h; y++) {
      const hz = ((h - 1 - y) / (h - 1)) * 24000;
      gray.fill(hz <= 16000 ? 60 : 2, y * w, y * w + w);
    }
    expect(spectrumCeiling(gray, w, h, 48000)).toBe(16000);
    expect(spectrumCeiling(new Uint8Array(w * h), w, h, 48000)).toBeNull(); // silence: can't judge
  });

  it("packets: kb/s per second and keyframe spacing", () => {
    const csv = ["0.0,125000,K__", "0.5,125000,___", "1.0,250000,___", "2.0,0,K__", "6.0,1000,K__"].join("\n");
    expect(packetStats(csv, { videoIndex: 0 })).toMatchObject({ bitrate: [2000, 2000, 0, 0, 0, 0, 8], keyframes: { count: 3, avgGap: 3, maxGap: 4 } });
    // Every stream's packets: the video's graph plus each stream's measured average bitrate.
    const all = ["0,0.0,125000,K__", "1,0.0,4000,K__", "0,1.0,125000,___", "1,1.0,4000,K__"].join("\n");
    expect(packetStats(all, { videoIndex: 0, durationSec: 2 })).toMatchObject({ bitrate: [1000, 1000], streamRates: { 0: 1000000, 1: 32000 } });
  });

  it("deep findings in plain words", () => {
    const deep = {
      analysedSec: 60, frames: 1440, keptFrames: 720,
      idet: { tff: 800, bff: 0, progressive: 12, undetermined: 20 }, vfr: null,
      crop: { w: 1920, h: 800, x: 0, y: 140 }, black: [], frozen: [], cuts: [3, 7], silence: [],
      loudness: { integrated: -27, range: 6, truePeak: -3 }, volume: null,
      channels: ["FL", "FR", "FC", "LFE", "BL", "BR"].map((name) => ({ name, rms: name === "LFE" ? -Infinity : -20, peak: -3 })),
      ceilingHz: 16000, sampleRate: 48000, bitrate: [], keyframes: null, spectrumPng: null,
    };
    const text = buildFindings(base({ deep })).map((x) => x.text);
    expect(text).toContain("Interlaced (top field first)");
    // A mix of both field orders is a progressive picture fooling the detector, not interlacing.
    const mixed = buildFindings(base({ deep: { ...deep, idet: { tff: 87, bff: 54, progressive: 98, undetermined: 1 } } })).map((x) => x.text);
    expect(mixed.some((x) => x.startsWith("Interlaced"))).toBe(false);
    expect(text).toContain("Black bars top and bottom: the picture is 1920×800 inside 1920×1080");
    expect(text).toContain('Only about 12 new pictures per second (animated "on twos")');
    expect(text).toContain("TV and film level: -27.0 LUFS");
    expect(text).toContain("Silent channel: LFE");
    expect(text).toContain("The sound stops at about 16.0 kHz");
  });

  it("MKV millisecond rounding is not variable frame rate; black and frozen stretches are not animation", () => {
    const deep = {
      analysedSec: 10, frames: 250, keptFrames: 104, idet: null,
      vfr: { changed: 159, total: 239, min: 33, max: 34, avg: 33 },
      crop: null, black: [{ start: 0, end: 2 }], frozen: [{ start: 0, end: 2 }, { start: 6, end: null }], cuts: [], silence: [],
      loudness: null, volume: null, channels: [], ceilingHz: null, sampleRate: null, bitrate: [], keyframes: null, spectrumPng: null,
    };
    const t = buildFindings(base({ deep })).map((x) => x.text);
    expect(t.some((x) => x.startsWith("Variable frame rate"))).toBe(false);
    expect(t.some((x) => x.startsWith("Only about"))).toBe(false);
  });

  it("suggested tools match the file", () => {
    const b = base();
    const ids = buildSuggestions({ ...b, findings: buildFindings(b) }).map((s) => s.recipeId);
    expect(ids).toEqual(["compress-hevc", "audio-repair-stereo", "audio-extract"]);
  });
});

// Polish list 2026-11-22, "Inspect accuracy" (owner's 23.976 fps Blu-ray MKV).
describe("Inspect accuracy fixes", () => {
  const emptyDeep = {
    analysedSec: 60, frames: null, keptFrames: null, idet: null, vfr: null, crop: null, black: [], frozen: [], cuts: [], silence: [],
    loudness: null, volume: null, channels: [], ceilingHz: null, sampleRate: null, bitrate: [], keyframes: null, spectrumPng: null,
  };
  /** Presentation times of a steady 24000/1001 fps video stored in whole milliseconds, as MKV does. */
  const mkvTimes = (n: number) => Array.from({ length: n }, (_, i) => Math.round((i * 1001) / 24) / 1000);

  it("23.976 fps in MKV (41/42 ms) is steady, even with one odd frame and vfrdet counting 58% as changed", () => {
    const times = mkvTimes(35488);
    times.splice(20000, 1); // one dropped frame: an 83 ms gap
    const timing = frameTiming(times, 0.001)!;
    expect(timing.offBeat).toBe(1);
    expect(timing.typicalMs).toBeCloseTo(42, 6);
    const deep = { ...emptyDeep, vfr: { changed: 20701, total: 35487, min: 41, max: 83, avg: 41 }, timing };
    const f = buildFindings(base({ deep }));
    expect(f.some((x) => x.text.startsWith("Variable frame rate"))).toBe(false);
    const steady = f.find((x) => x.text.startsWith("Steady frame rate"))!;
    expect(steady.text).toBe("Steady frame rate (23.976 fps)");
    expect(steady.detail).toContain("container rounding");
  });

  it("B-frames arrive out of order: times are sorted first", () => {
    const t = mkvTimes(100);
    const shuffled = t.map((x, i) => (i % 3 === 1 ? t[i + 1] ?? x : i % 3 === 2 ? t[i - 1] : x));
    expect(frameTiming(shuffled, 0.001)!.offBeat).toBe(0);
  });

  it("a phone video with really changing frame lengths is still caught", () => {
    let t = 0;
    const times = Array.from({ length: 600 }, (_, i) => (t += i % 7 === 0 ? 0.05 : i % 5 === 0 ? 0.0167 : 0.0333));
    const deep = { ...emptyDeep, timing: frameTiming(times, 1 / 90000) };
    expect(buildFindings(base({ deep })).some((x) => x.text === "Variable frame rate confirmed")).toBe(true);
  });

  const staleProbe = {
    format: { format_name: "matroska,webm", duration: "1440", size: String(322 * 1024 ** 2), bit_rate: "1876000" },
    streams: [
      { index: 0, codec_type: "video", codec_name: "hevc", width: 1440, height: 1080, avg_frame_rate: "24000/1001", r_frame_rate: "24000/1001", tags: { "BPS-eng": "6025000", "NUMBER_OF_BYTES-eng": String(1.1 * 1024 ** 3) } },
      { index: 1, codec_type: "audio", codec_name: "opus", channels: 6, channel_layout: "5.1", sample_rate: "48000", tags: { BPS: "192000", NUMBER_OF_BYTES: "34560000" } },
    ],
  };

  it("statistics tags from an earlier mux: measured bitrate shown, clue added", () => {
    const f = buildFindings(base({ probe: staleProbe, dateClues: [] }));
    expect(f.some((x) => x.text === "Statistics tags describe an earlier version of this file (probably the source before re-encoding)")).toBe(true);
    expect(staleStatistics(staleProbe)).not.toBeNull();
    const report = buildFileReport(JSON.stringify(staleProbe), "D:\a.mkv", { 0: 1459000, 1: 192000 });
    expect(report).toContain("1459 kb/s measured (tags say 6025 kb/s, from an earlier version of the file)");
    expect(buildFileReport(JSON.stringify(staleProbe), "D:\a.mkv")).toContain("6025 kb/s per old statistics tags");
    // Honest tags are left alone.
    const fresh = { ...staleProbe, streams: [{ ...staleProbe.streams[0], tags: { BPS: "1459000", NUMBER_OF_BYTES: String(300 * 1024 ** 2) } }] };
    expect(staleStatistics(fresh)).toBeNull();
    expect(buildFileReport(JSON.stringify(fresh), "D:\a.mkv")).toContain("Bitrate          1459 kb/s");
  });

  it("audio ceiling: low bitrate per channel is named as the likely cause", () => {
    const low = ceilingReason(9.9, "opus", 6, 192000);
    expect(low).toContain("Encoded at a low bitrate per channel (192 kb/s for 6 channels, about 32 kb/s each)");
    expect(low).not.toContain("MP3");
    expect(ceilingReason(16, "aac", 2, 320000)).toContain("the sound was once a smaller lossy file");
    expect(ceilingReason(16, "flac", 2, 900000)).toContain("stored losslessly now");
    const deep = { ...emptyDeep, ceilingHz: 9900, sampleRate: 48000, streamRates: { 1: 192000 } };
    const f = buildFindings(base({ probe: staleProbe, dateClues: [], deep }));
    expect(f.find((x) => x.text.startsWith("The sound stops"))!.detail).toContain("about 32 kb/s each");
  });

  it("loudness: film and TV levels are information, not a problem", () => {
    expect(loudnessWords(-22.5)).toMatchObject({ level: "info", text: "TV and film level" });
    expect(loudnessWords(-22.5).detail).toContain("YouTube plays at about -14");
    expect(loudnessWords(-14).level).toBe("good");
    expect(loudnessWords(-33).text).toBe("Quiet");
    expect(loudnessWords(-40).text).toBe("Very quiet");
  });

  it("black sections at chapter starts say so", () => {
    const p = { ...probe, chapters: [{ start_time: "0", tags: { title: "Opening" } }, { start_time: "700.5", tags: { title: "Part B" } }] };
    const deep = { ...emptyDeep, black: [{ start: 699.8, end: 701.0 }, { start: 1200, end: 1201 }] };
    const black = buildFindings(base({ probe: p, deep })).find((x) => x.text.includes("black section"))!;
    expect(black.text).toBe("2 black sections (2.2 s), 1 at chapter starts");
    expect(black.detail).toContain("(chapter 2: Part B)");
  });
});

describe("Copy report for AI has no folder paths (docs/30 #11)", () => {
  const FOLDER = "C:\\Users\\Some Body\\My Videos";
  const tagged = { ...probe, format: { ...probe.format, filename: `${FOLDER}\\a.mp4`, tags: { ...probe.format.tags, project_path: "D:/Edits/Some Body/holiday.prproj", source: "\\\\NAS\\Some Body\\raw\\tape 1.mov", folder: "C:\\Users\\Some Body" } } };
  const deep: DeepResult = {
    idet: null, vfr: null, crop: null, black: [], frozen: [], silence: [], cuts: [], loudness: null, volume: null, channels: [],
    analysedSec: 60, frames: null, keptFrames: null, ceilingHz: 16000, sampleRate: 48000, bitrate: [], keyframes: null, timing: null, streamRates: {},
    spectrumPng: "C:\\Users\\Some Body\\AppData\\Local\\Temp\\SpicySpleen Inspect\\a_Full_Report_Spectrum.png",
  };
  for (const [name, d] of [["without a deep scan", null], ["with a deep scan", deep]] as const) {
    it(name, () => {
      const b = base({ probe: tagged, deep: d, file: { ...base().file, path: `${FOLDER}\\a.mp4` }, head: { encoderSettings: "cabac=1 / stats=C:/Users/Some Body/x264.log / crf=20.0", mp4Layout: null } });
      const findings = buildFindings(b);
      const r = { ...b, findings, suggestions: buildSuggestions({ ...b, findings }) };
      const ai = aiReportText(r, JSON.stringify(tagged));
      expect(ai).not.toMatch(/[A-Za-z]:[\\/](?!\/)|\\/);
      for (const s of ["Some Body", "My Videos", "AppData", "Edits", "NAS"]) expect(ai).not.toContain(s);
      expect(ai.startsWith(aiPreamble(r))).toBe(true);
      for (const s of ["Name      : a.mp4", "Name             a.mp4", "holiday.prproj", "tape 1.mov", "stats=x264.log / crf=20.0"]) expect(ai).toContain(s);
      // The report on screen and the saved one keep them.
      const full = reportText(r, JSON.stringify(tagged));
      expect(full).toContain(`Path      : ${FOLDER}\\a.mp4`);
      expect(full.includes("_Spectrum.png")).toBe(!!d);
    });
  }
  it("leaves web addresses, dates and other text as they are", () => {
    for (const s of ["https://www.youtube.com/watch?v=x", "encoder : Lavf60.16.100", "24000/1001 fps, 4:2:0", "2019-05-01T10:00:00/x"]) expect(withoutFolders(s)).toBe(s);
  });
});

describe("Copy report for AI says what it has and what the AI can ask for (docs/32 #3)", () => {
  const [v, a] = probe.streams;
  const cover = { index: 2, codec_type: "video", codec_name: "mjpeg", disposition: { attached_pic: 1 } };
  const deep = (over: Partial<DeepResult> = {}): DeepResult => ({
    idet: null, vfr: null, crop: null, black: [], frozen: [], silence: [], cuts: [], loudness: null, volume: null, channels: [], analysedSec: 60, frames: null, keptFrames: null,
    ceilingHz: 16000, sampleRate: 48000, bitrate: [900, 1200], keyframes: null, timing: null, streamRates: {}, spectrumPng: "C:\\x.png", ...over,
  });
  const front = (streams: object[], d: DeepResult | null, format_name = "mov,mp4,m4a,3gp,3g2,mj2") => aiPreamble({ probe: { format: { format_name }, streams }, deep: d });
  const always = (t: string) => {
    expect(t).toContain('the complete ffprobe data ("Copy ffprobe data (JSON)" under Raw details)');
    expect(t).toContain("Answer from this report first. Ask for more only if it would change your answer.\n\n");
    expect(t.trim().split("\n").length).toBeLessThanOrEqual(8);
  };

  it("a video with a deep scan", () => {
    const t = front([v, a], deep());
    always(t);
    expect(t).toContain("about a video file,");
    expect(t).toContain("the findings, dates, tracks, tags and the deep scan.");
    expect(t).toContain("- the bitrate graph, the sound spectrum and the video picture at any moment (a screenshot of Look closer)");
    expect(t).not.toContain("not run");
  });
  it("a video without a deep scan: says so, what it would add and how to get it", () => {
    const t = front([v, a], null);
    always(t);
    expect(t).toContain("the findings, dates, tracks and tags.");
    expect(t).toContain("The deep scan was not run. It would add interlacing, black bars, the real frame rate, bitrate over time, loudness and how high the sound reaches.");
    expect(t).toContain('press "Deep scan" in Inspect and copy this report again');
    expect(t).toContain("(a screenshot of Look closer, after a deep scan)");
  });
  it("a video without sound: nothing about sound", () => {
    for (const d of [null, deep({ spectrumPng: null, ceilingHz: null })]) {
      const t = front([v], d);
      always(t);
      expect(t).toContain("about a video file,");
      expect(t).toContain("- the bitrate graph and the video picture at any moment (");
      expect(t).not.toMatch(/sound|loudness/);
    }
  });
  it("a sound file, also with cover art: nothing about a video", () => {
    for (const d of [null, deep({ bitrate: [] })]) {
      const t = front([a, cover], d, "mp3");
      always(t);
      expect(t).toContain("about a sound file,");
      expect(t).toContain("- the sound spectrum (a screenshot of Look closer");
      expect(t).not.toMatch(/video|bitrate|black bars/);
    }
  });
  it("a GIF, and a file with no picture or sound, are a media file", () => {
    expect(front([v], null, "gif")).toContain("about a media file,");
    const t = front([{ codec_type: "subtitle" }], null, "srt");
    expect(t).toContain("about a media file,");
    expect(t).not.toMatch(/deep scan|Look closer/i);
  });
});

describe("Copy ffprobe data (JSON): the file's name, not its folder (docs/32 #3)", () => {
  it("changes only format.filename and stays valid JSON", () => {
    const file = 'C:\\Users\\Some Body\\My "best" Videos\\été 1.mkv';
    const data = { streams: [{ index: 2, codec_type: "attachment", tags: { filename: "font.ttf" } }], format: { filename: file, size: "9007199254740993", tags: { title: "a.mp4", filename: "tape.mov" } } };
    const text = JSON.stringify(data, null, 4);
    const copy = probeJsonToCopy(text);
    expect(JSON.parse(copy)).toEqual({ ...data, format: { ...data.format, filename: "été 1.mkv" } });
    expect(copy).toBe(text.replace(JSON.stringify(file), '"été 1.mkv"'));
    expect(probeJsonToCopy(text.replaceAll("\\\\", "/"))).not.toContain("Some Body");
  });
  it("without a filename nothing changes", () => {
    const text = JSON.stringify(probe);
    expect(probeJsonToCopy(text)).toBe(text);
  });
});
