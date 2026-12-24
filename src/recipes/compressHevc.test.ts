import { describe, expect, it } from "vitest";
import { batFfmpegArgs, IN, plusAppleTag, plusNvidiaSteps, videoArgs } from "../../test/batArgs";
import { parseProbe, type ProbeInfo } from "../shared/probe";
import { compressHevc, QUALITY, nextSmallerStep, smallerTip } from "./compressHevc";
import { applyChange, numberUnder, resolveOptions } from "./options";
import type { FileOptions, OptionValues } from "./types";

const build = (chosen: OptionValues, probe: ProbeInfo | null = null, fileOptions?: FileOptions) =>
  compressHevc.build({ path: IN, fileOptions }, resolveOptions(compressHevc, chosen), probe)[0];

const argAfter = (args: string[], flag: string) => args[args.indexOf(flag) + 1];

/**
 * The command without the title/language tags the app adds on purpose (owner: titles always
 * describe what was written). Used where a scanned file is compared with a BAT.
 */
const withoutTags = (args: string[]) => args.filter((a, i) => !a.startsWith("-metadata") && !args[i - 1]?.startsWith("-metadata"));

/** A file with these audio languages (null = untagged) and subtitle [codec, language] pairs. */
function probeWith(audio: (string | null)[], subs: [string, string | null][] = []): ProbeInfo {
  return parseProbe({
    streams: [
      { codec_type: "video", codec_name: "h264" },
      ...audio.map((l) => ({ codec_type: "audio", codec_name: "aac", channels: 2, tags: l ? { language: l } : {} })),
      ...subs.map(([c, l]) => ({ codec_type: "subtitle", codec_name: c, tags: l ? { language: l } : {} })),
    ],
  });
}

describe("full commands identical to the BATs", () => {
  it("CPU_Cartoon.bat = Animation + CPU (all defaults)", () => {
    const bat = batFfmpegArgs("CPU_Cartoon.bat");
    expect(build({}).args).toEqual(plusAppleTag(bat.args));
    expect(bat.output).toBe("CPU_Cartoon_%%~na.mp4");
    expect(build({}).output).toEqual({ prefix: "CPU_Cartoon", ext: "mp4" });
  });

  it("CPU_Video.bat = Live action + CPU + Smallest", () => {
    const bat = batFfmpegArgs("CPU_Video.bat");
    expect(build({ content: "video", quality: "smaller" }).args).toEqual(plusAppleTag(bat.args));
    expect(build({ content: "video", quality: "smaller" }).output.prefix).toBe("CPU_Video");
  });

  it("CPU BATs also match on a scanned stereo file with text subtitles (apart from the new title tags)", () => {
    const args = build({}, probeWith(["jpn"], [["ass", "eng"]])).args;
    expect(withoutTags(args)).toEqual(plusAppleTag(batFfmpegArgs("CPU_Cartoon.bat").args));
    expect(args.join(" ")).toContain("-metadata:s:a:0 title=Japanese · Stereo AAC");
  });

  it("NVENC_Cartoon.bat / NVENC_Video.bat = NVIDIA, Smallest, with Subtitles None (docs/35: measured numbers and a 30 Mb/s limit, nothing else)", () => {
    for (const [bat, content, prefix, cq] of [
      ["NVENC_Cartoon.bat", "cartoon", "NVENC_Cartoon", 37],
      ["NVENC_Video.bat", "video", "NVENC_Video", 29],
    ] as const) {
      const job = build({ encoder: "nvenc", content, quality: "smaller", subtitles: "none" });
      expect(job.args).toEqual(plusAppleTag(plusNvidiaSteps(batFfmpegArgs(bat).args, cq)));
      expect(job.output.prefix).toBe(prefix);
    }
  });

  it("CPU_Cartoon_AudioN_only.bat = Pick track N + Subtitles None (the BAT's '-map -0:s' removes nothing else)", () => {
    for (const n of [1, 2, 3, 4]) {
      const bat = batFfmpegArgs(`CPU_Cartoon_Audio${n}_only.bat`).args;
      const at = bat.indexOf("-0:s");
      const withoutNegMap = [...bat.slice(0, at - 1), ...bat.slice(at + 1)];
      const probe = probeWith(["a", "b", "c", "d"]);
      expect(withoutTags(build({ audio: "pick", audioPick: [n - 1], subtitles: "none" }, probe).args)).toEqual(plusAppleTag(withoutNegMap));
    }
  });
});

describe("video settings identical to each BAT (owner: audio/subtitles are unified instead)", () => {
  const cases = [
    ["Radeon_Cartoon.bat", { encoder: "amf", content: "cartoon" }, "Radeon_Cartoon"],
    ["Radeon_Video.bat", { encoder: "amf", content: "video", quality: "smaller" }, "Radeon_Video"],
    ["Intel_Cartoon.bat", { encoder: "qsv", content: "cartoon" }, "INTEL_Cartoon"],
    ["Intel_video.bat", { encoder: "qsv", content: "video", quality: "smaller" }, "INTEL_Video"],
    ["NVENC_Cartoon.bat", { encoder: "nvenc", content: "cartoon" }, "NVENC_Cartoon"],
    ["NVENC_Video.bat", { encoder: "nvenc", content: "video", quality: "smaller" }, "NVENC_Video"],
    ["CPU_Cartoon.bat", { encoder: "cpu", content: "cartoon" }, "CPU_Cartoon"],
    ["CPU_Video.bat", { encoder: "cpu", content: "video", quality: "smaller" }, "CPU_Video"],
  ] as const;

  for (const [bat, opts, prefix] of cases) {
    it(`${bat}: same video arguments and output name`, () => {
      const b = batFfmpegArgs(bat);
      const job = build(opts);
      expect(videoArgs(job.args)).toEqual(plusAppleTag(plusNvidiaSteps(videoArgs(b.args), QUALITY.nvenc[opts.content].smaller)));
      expect(b.output.startsWith(prefix + "_")).toBe(true);
      expect(job.output.prefix).toBe(prefix);
    });
  }

  it("Radeon and Intel BATs used -y (overwrite); the app never does", () => {
    expect(batFfmpegArgs("Radeon_Cartoon.bat").hadOverwriteFlag).toBe(true);
    expect(batFfmpegArgs("Intel_video.bat").hadOverwriteFlag).toBe(true);
    expect(build({ encoder: "amf" }).args).not.toContain("-y");
  });

  it("documented unifications: Radeon Animation 96k → 128k; Intel all tracks → first; GPU subtitles included", () => {
    expect(argAfter(batFfmpegArgs("Radeon_Cartoon.bat").args, "-b:a")).toBe("96k");
    expect(argAfter(build({ encoder: "amf" }).args, "-b:a")).toBe("128k");
    expect(batFfmpegArgs("Intel_Cartoon.bat").args).toContain("0:a?");
    expect(build({ encoder: "qsv" }).args).toContain("0:a:0?");
    expect(build({ encoder: "nvenc" }).args.join(" ")).toContain("-map 0:s? -c:s mov_text");
  });
});

describe("docs/34 C3: the recommended step and starting choice", () => {
  const quality = (o: OptionValues) => resolveOptions(compressHevc, o).quality;
  const recommended = (o: OptionValues) => {
    const q = compressHevc.options.find((x) => x.id === "quality");
    if (q?.type !== "choice") throw new Error("no quality option");
    return q.choicesFrom!(resolveOptions(compressHevc, o)).filter((c) => c[2]?.includes("recommended")).map((c) => c[0]);
  };

  it("Smallest for animation, Balanced (24) for live action; the words follow", () => {
    expect([quality({}), quality({ content: "video" })]).toEqual(["smaller", "balanced"]);
    expect(argAfter(build({ content: "video" }).args, "-crf")).toBe("24");
    expect([recommended({}), recommended({ content: "video" })]).toEqual([["smaller"], ["balanced"]]);
  });

  it("docs/35: the same on a graphics card, where every step works and stays as picked", () => {
    for (const encoder of ["nvenc", "amf", "qsv"]) {
      expect([quality({ encoder }), quality({ content: "video", encoder })]).toEqual(["smaller", "balanced"]);
      expect([recommended({ encoder }), recommended({ content: "video", encoder })]).toEqual([["smaller"], ["balanced"]]);
      for (const content of ["cartoon", "video"]) for (const q of ["smaller", "balanced", "higher"]) expect(quality({ content, encoder, quality: q })).toBe(q);
      // Changing Processing keeps a picked step too.
      expect(quality(applyChange(compressHevc, { content: "video", quality: "higher" }, "encoder", encoder))).toBe("higher");
    }
    expect(argAfter(build({ content: "video", encoder: "nvenc" }).args, "-cq")).toBe("25");
  });

  it("a quality the user picked stays when Content changes; without a pick it follows", () => {
    expect(quality(applyChange(compressHevc, { quality: "smaller" }, "content", "video"))).toBe("smaller");
    expect(quality(applyChange(compressHevc, { quality: "higher" }, "content", "video"))).toBe("higher");
    expect(quality(applyChange(compressHevc, {}, "content", "video"))).toBe("balanced");
    expect(quality(applyChange(compressHevc, { content: "video" }, "content", "cartoon"))).toBe("smaller");
    // Custom from the untouched start: the number of that step.
    expect(applyChange(compressHevc, { content: "video" }, "quality", "custom").quality_number).toBe(24);
  });
});

describe("quality", () => {
  it("CPU table: Smaller is tested, Balanced/Higher are proposals", () => {
    expect(argAfter(build({ quality: "balanced" }).args, "-crf")).toBe("30");
    expect(argAfter(build({ quality: "higher" }).args, "-crf")).toBe("26");
    expect(argAfter(build({ content: "video", quality: "balanced" }).args, "-crf")).toBe("24");
    expect(argAfter(build({ content: "video", quality: "higher" }).args, "-crf")).toBe("20");
  });

  it("docs/35: the graphics cards' numbers for every step, as the owner approved them", () => {
    const steps = (encoder: string, content: string, flag: string) => ["smaller", "balanced", "higher"].map((quality) => Number(argAfter(build({ encoder, content, quality }).args, flag)));
    expect([steps("nvenc", "cartoon", "-cq"), steps("nvenc", "video", "-cq")]).toEqual([[37, 33, 29], [29, 25, 21]]);
    expect([steps("amf", "cartoon", "-qp_i"), steps("amf", "video", "-qp_i")]).toEqual([[34, 30, 26], [26, 22, 18]]);
    expect([steps("qsv", "cartoon", "-global_quality"), steps("qsv", "video", "-global_quality")]).toEqual([[34, 30, 26], [28, 24, 20]]);
    expect([steps("cpu", "cartoon", "-crf"), steps("cpu", "video", "-crf")]).toEqual([[34, 30, 26], [28, 24, 20]]);
  });

  it("docs/35: NVIDIA gets the 30 Mb/s limit on every step and Custom; the other encoders' commands don't", () => {
    for (const quality of ["smaller", "balanced", "higher", "custom"]) expect(build({ encoder: "nvenc", quality }).args.join(" ")).toContain(" -maxrate 30M -bufsize 30M ");
    for (const encoder of ["cpu", "amf", "qsv"]) expect(build({ encoder }).args).not.toContain("-maxrate");
  });

  it("docs/35 #4: a file that came out bigger gets the next smaller step as its tip", () => {
    const tip = (o: OptionValues) => build(o).ifBigger;
    expect(tip({ quality: "higher" })).toBe("Choose Balanced for a smaller file.");
    expect(tip({ content: "video", encoder: "nvenc" })).toBe("Choose Smallest for a smaller file."); // Balanced, the start
    expect(tip({ quality: "custom", quality_number: 20 })).toBe("Choose a higher quality number for a smaller file.");
    expect(tip({})).toMatch(/keep your original\.$/);
    expect(tip({ encoder: "nvenc" })).toMatch(/^Smallest on the CPU may/);
    expect(smallerTip({ encoder: "cpu", quality: "smaller" })).not.toMatch(/CPU/);
  });

  it("docs/36 #8: the step for Try again, by the encoder's own numbers", () => {
    const next = (o: OptionValues) => nextSmallerStep(resolveOptions(compressHevc, o))?.label;
    expect([next({ quality: "higher" }), next({ quality: "balanced" }), next({ quality: "smaller" })]).toEqual(["Balanced", "Smallest", undefined]);
    expect(next({ encoder: "nvenc", content: "video" })).toBe("Smallest"); // Balanced, the start
    expect([next({ quality: "custom", quality_number: 31 }), next({ quality: "custom", quality_number: 40 })]).toEqual(["Smallest", undefined]);
    expect(next({ encoder: "nvenc", quality: "custom", quality_number: 31 })).toBe("Balanced");
  });

  it("Custom number goes to the right flag for each encoder", () => {
    expect(argAfter(build({ encoder: "nvenc", quality: "custom", quality_number: 40 }).args, "-cq")).toBe("40");
    const amf = build({ encoder: "amf", quality: "custom", quality_number: 30 }).args;
    expect([argAfter(amf, "-qp_i"), argAfter(amf, "-qp_p"), argAfter(amf, "-qp_b")]).toEqual(["30", "32", "34"]);
    expect(argAfter(build({ encoder: "qsv", quality: "custom", quality_number: 31 }).args, "-global_quality")).toBe("31");
  });

  it("O8: AMD P and B values never go above 51, which FFmpeg refuses (the BAT's +2/+4 steps are unchanged below that)", () => {
    const qp = (n: number) => {
      const a = build({ encoder: "amf", quality: "custom", quality_number: n }).args;
      return [argAfter(a, "-qp_i"), argAfter(a, "-qp_p"), argAfter(a, "-qp_b")];
    };
    expect(qp(47)).toEqual(["47", "49", "51"]); // the last value that needs no clamping
    expect(qp(48)).toEqual(["48", "50", "51"]);
    expect(qp(50)).toEqual(["50", "51", "51"]);
    expect(qp(51)).toEqual(["51", "51", "51"]);
  });

  it("typing a number switches to Custom; picking a step, encoder or content resets it", () => {
    let c = applyChange(compressHevc, {}, "quality_number", 31);
    expect(c.quality).toBe("custom");
    expect(argAfter(build(c).args, "-crf")).toBe("31");
    c = applyChange(compressHevc, c, "quality", "balanced");
    expect(c.quality_number).toBeUndefined();
    c = applyChange(compressHevc, applyChange(compressHevc, {}, "quality_number", 31), "encoder", "nvenc");
    expect(c.quality_number).toBeUndefined();
    expect(c.quality).toBeUndefined();
    expect(argAfter(build(c).args, "-cq")).toBe("37");
  });

  it("docs/34: Custom starts at the number of the step chosen before, on every encoder and content", () => {
    for (const encoder of ["cpu", "nvenc", "amf", "qsv"] as const) {
      for (const content of ["cartoon", "video"] as const) {
        for (const look of ["smaller", "balanced", "higher"] as const) {
          const before = { encoder, content, quality: look };
          const c = applyChange(compressHevc, before, "quality", "custom");
          expect(c.quality).toBe("custom");
          expect(c.quality_number).toBe(resolveOptions(compressHevc, before).quality_number);
          expect(build(c).args).toEqual(build(before).args); // nothing changes until a number is typed
        }
      }
    }
    expect(applyChange(compressHevc, { quality: "higher" }, "quality", "custom").quality_number).toBe(26);
    expect(applyChange(compressHevc, {}, "quality", "custom").quality_number).toBe(34); // untouched settings
    // Clicking Custom again keeps the typed number.
    expect(applyChange(compressHevc, { quality: "custom", quality_number: 21 }, "quality", "custom").quality_number).toBe(21);
  });

  it("docs/34: the quality number shows right under Quality only while it is on Custom, with one short line", () => {
    const quality = compressHevc.options.find((x) => x.id === "quality")!;
    const under = (o: OptionValues, option = quality) => numberUnder(compressHevc, resolveOptions(compressHevc, o), option);
    expect(under({ quality: "custom" })?.id).toBe("quality_number");
    expect(under({ quality: "custom" })?.overrides?.line).toBe("Lower = better picture, bigger file.");
    for (const look of ["smaller", "balanced", "higher"]) expect(under({ quality: look })).toBeUndefined();
    for (const other of compressHevc.options.filter((x) => x.id !== "quality")) expect(under({ quality: "custom" }, other)).toBeUndefined();
  });

  it("CPU-only options do not leak into GPU commands", () => {
    const args = build({ encoder: "nvenc", preset: "veryfast", vbvCap: false }).args;
    expect(args).not.toContain("-x265-params");
    expect(argAfter(args, "-preset")).toBe("slow");
  });
});

describe("audio choices (same on every encoder)", () => {
  it("first track is the default", () => {
    expect(build({}, probeWith(["jpn", "eng"])).args.join(" ")).toContain("-map 0:a:0? -c:a aac -b:a 128k");
  });

  it("English only picks the English track", () => {
    const job = build({ audio: "english" }, probeWith(["jpn", "eng"]));
    expect(job.args.join(" ")).toContain("-map 0:a:1? -c:a aac");
    expect(job.needs).toEqual([]);
  });

  it("English only with no English track asks instead of guessing", () => {
    const job = build({ audio: "english" }, probeWith(["jpn", "fre"]));
    expect(job.needs).toEqual(["audio"]);
    expect(job.warnings).toContain("No English audio: pick a track below.");
  });

  it("English only with a single untagged track uses it, silently (what the user expects)", () => {
    const job = build({ audio: "english" }, probeWith([null]));
    expect(job.needs).toEqual([]);
    expect(job.args).toContain("0:a:0?");
    expect(job.warnings).toEqual([]);
    expect(job.notices ?? []).toEqual([]);
  });

  it("a per-file choice resolves it", () => {
    const job = build({ audio: "english" }, probeWith(["jpn", "fre"]), { audioTracks: [1] });
    expect(job.needs).toEqual([]);
    expect(job.args).toContain("0:a:1?");
    expect(build({ audio: "english" }, probeWith(["jpn"]), { audioTracks: [] }).args).not.toContain("-c:a");
  });

  it("Keep all maps every track with one set of AAC settings", () => {
    expect(build({ audio: "all", content: "video" }).args.join(" ")).toContain("-map 0:a? -c:a aac -b:a 192k -ac 2 -ar 48000");
  });

  it("Pick tracks maps the chosen ones and flags files that lack them", () => {
    expect(build({ audio: "pick", audioPick: [0, 2] }, probeWith(["a", "b", "c"])).args.join(" ")).toContain("-map 0:a:0? -map 0:a:2? -c:a aac");
    const short = build({ audio: "pick", audioPick: [1] }, probeWith(["a"]));
    expect(short.needs).toEqual(["audio"]);
    expect(short.warnings).toContain("This file has no audio track 2: pick from its tracks below.");
  });

  it("timing repair adds the aresample filter from the guide", () => {
    expect(argAfter(build({ timingRepair: true }).args, "-af")).toBe("aresample=async=1:first_pts=0");
  });
});

describe("subtitle choices (same on every encoder)", () => {
  it("Include maps only text subtitles when picture ones are present", () => {
    const job = build({}, probeWith(["jpn"], [["hdmv_pgs_subtitle", "eng"], ["subrip", "eng"]]));
    expect(job.args.join(" ")).toContain("-map 0:s:1 -c:s mov_text");
    expect(job.warnings).toContain("Some picture subtitles will be skipped");
  });

  it("Include with only picture subtitles drops them with a warning", () => {
    const job = build({}, probeWith(["jpn"], [["dvd_subtitle", "eng"]]));
    expect(job.args).not.toContain("-c:s");
    expect(job.warnings).toContain("Picture subtitles, will be skipped");
  });

  it("English only picks one English track, and asks when there are none", () => {
    const probe = probeWith(["jpn"], [["ass", "jpn"], ["subrip", "eng"], ["ass", "eng"]]);
    const job = build({ subtitles: "english" }, probe);
    expect(job.args.join(" ")).toContain("-map 0:s:1 -c:s mov_text");
    expect(job.args).not.toContain("0:s:2");
    expect(job.choices?.subtitles?.reason).toContain("Full English subtitles for Japanese audio");
    const none = build({ subtitles: "english" }, probeWith(["jpn"], [["ass", "jpn"]]));
    expect(none.needs).toEqual(["subtitles"]);
    expect(none.warnings).toContain("No English subtitles: pick one below, or None.");
    expect(build({ subtitles: "english" }, probeWith(["jpn"])).needs).toEqual([]); // no subtitles at all is fine
  });

  it("Keep all as-is switches that file to MKV when MP4 cannot hold its subtitles", () => {
    const job = build({ subtitles: "keepall" }, probeWith(["jpn"], [["hdmv_pgs_subtitle", "eng"]]));
    expect(job.output.ext).toBe("mkv");
    expect(job.args.join(" ")).toContain("-map 0:s? -c:s copy");
    expect(job.args).not.toContain("-movflags");
    expect(job.notices).toContainEqual({ level: "info", text: "Saved as MKV: MP4 doesn't support these subtitles as they are." });
    expect(build({ subtitles: "keepall" }, probeWith(["jpn"])).output.ext).toBe("mp4"); // no subtitles: stays MP4
  });

  it("MKV file type copies all subtitles", () => {
    const job = build({ container: "mkv" }, probeWith(["jpn"], [["hdmv_pgs_subtitle", "eng"]]));
    expect(job.output.ext).toBe("mkv");
    expect(job.args.join(" ")).toContain("-map 0:s? -c:s copy");
    expect(job.warnings).toEqual([]);
  });

  it("None and per-file choices", () => {
    expect(build({ subtitles: "none" }).args).not.toContain("-c:s");
    const probe = probeWith(["jpn"], [["ass", "jpn"], ["ass", "spa"]]);
    expect(build({ subtitles: "english" }, probe, { subtitleTracks: [1] }).args.join(" ")).toContain("-map 0:s:1 -c:s mov_text");
  });
});

describe("option values", () => {
  it("ignores invalid saved values", () => {
    expect(resolveOptions(compressHevc, { content: "nonsense", quality_number: 99, encoder: "gpu", audioPick: [-1] })).toMatchObject({
      content: "cartoon",
      quality_number: 34,
      encoder: "cpu",
      audioPick: [],
    });
  });
});

describe("O1: MP4/MOV text subtitles (mov_text) become srt when the output is MKV", () => {
  // MKV can't hold mov_text, so copying it fails. Only mov_text tracks change; every other kind stays a copy.
  const probe = probeWith(["eng"], [["mov_text", "eng"], ["subrip", "eng"], ["mov_text", "jpn"]]);
  const subArgs = (a: string[]) => a.filter((x, i) => x.startsWith("-c:s") || a[i - 1]?.startsWith("-c:s"));
  for (const subtitles of ["include", "keepall"]) {
    it(`Shrink to MKV, subtitles "${subtitles}": each mov_text track is converted at its place in the output`, () => {
      const a = build({ container: "mkv", subtitles }, probe).args;
      expect(subArgs(a)).toEqual(["-c:s", "copy", "-c:s:0", "srt", "-c:s:2", "srt"]);
      expect(a).toContain("0:s?");
    });
  }
  it("a track pick keeps the output numbering (only the picked tracks count)", () => {
    const a = build({ container: "mkv" }, probe, { subtitleTracks: [1, 2] }).args;
    expect(subArgs(a)).toEqual(["-c:s", "copy", "-c:s:1", "srt"]);
  });
  it("files with no mov_text keep exactly the BAT arguments", () => {
    const a = build({ container: "mkv", subtitles: "keepall" }, probeWith(["eng"], [["subrip", "eng"], ["ass", "eng"]])).args;
    expect(subArgs(a)).toEqual(["-c:s", "copy"]);
  });
  it("MP4 output still converts to mov_text", () => {
    expect(subArgs(build({ container: "mp4", subtitles: "include" }, probe).args)).toEqual(["-c:s", "mov_text"]);
  });
});
