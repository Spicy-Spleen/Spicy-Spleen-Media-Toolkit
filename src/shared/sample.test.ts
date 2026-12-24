// Sample & Compare engine (docs/11): spots, the black/still check, packets, the estimate (with the
// real numbers of docs/11 section 3), samples A/B and the chips.
import { describe, expect, it } from "vitest";
import { compressHevc } from "../recipes/compressHevc";
import { resolveOptions } from "../recipes/options";
import { parseProbe } from "./probe";
import { fullArgs } from "./queue";
import { formatBytes } from "./bytes";
import {
  ALL_STILL_MESSAGE,
  ESTIMATE_INFO,
  TOO_SHORT_FOR_SECOND,
  addSample,
  allPacketsArgs,
  addSpot,
  bytesBetween,
  parseStartTime,
  shiftPackets,
  changeText,
  chipLabels,
  clock,
  captionText,
  compareFootText,
  percentText,
  picksAfterRemove,
  declaredVfr,
  frameArgs,
  cleanPreset,
  frameKey,
  sameChanges,
  sampleLabel,
  frameTimes,
  readVideoInfo,
  HDR_LABEL,
  isHdrTransfer,
  lastPosition,
  openingPosition,
  TONEMAP_CHAIN,
  VFR_NOTE,
  WIDTH_LABEL,
  estimate,
  estimateText,
  firstSpot,
  movedMessage,
  overlaps,
  parseBitrate,
  parsePackets,
  parseStreamPackets,
  pickSpot,
  planAnotherSpot,
  planNewSample,
  readStillLog,
  removeSample,
  sampleArgs,
  secondSpot,
  settingsParts,
  soundBytesPerSec,
  spotAt,
  spotChoices,
  spotCandidates,
  spotsText,
  stillCheckArgs,
  totalBytes,
  type SampleEntry,
  type SampleViewEntry,
  type SampleSet,
  type Spot,
  type SpotMeasure,
  type StillCheck,
} from "./sample";

const MB = 1e6; // docs/11's tables are in millions of bytes

describe("spots (docs/11 section 6)", () => {
  it("takes 10 s at 35% of the file", () => {
    expect(firstSpot(1483.164)).toEqual({ start: 519.107, len: 10, whole: false });
    expect(firstSpot(100)).toEqual({ start: 35, len: 10, whole: false });
  });
  it("samples files of 10 s or less whole", () => {
    expect(firstSpot(10)).toEqual({ start: 0, len: 10, whole: true });
    expect(firstSpot(6.5)).toEqual({ start: 0, len: 6.5, whole: true });
  });
  it("moves the spot back so all 10 s fit (start = the smaller of 35% and length − 10)", () => {
    expect(firstSpot(12)).toEqual({ start: 2, len: 10, whole: false }); // 35% = 4.2 > 12 − 10
    expect(firstSpot(20)).toEqual({ start: 7, len: 10, whole: false }); // the Fractal clip: 0:07
    expect(spotAt(20, 0.65)).toEqual({ start: 10, len: 10, whole: false }); // was 13 s with only 7 s left
  });
  it("samples the first 10 s when the length is unknown", () => {
    expect(firstSpot(null)).toEqual({ start: 0, len: 10, whole: false });
  });
  it("offers a second spot near 65% only when it can't overlap the first (about 30 s and longer)", () => {
    const d = 1483.164;
    expect(secondSpot(d, [firstSpot(d)])).toEqual({ start: 964.057, len: 10, whole: false }); // Bebop's 65% spot
    expect(secondSpot(20, [firstSpot(20)])).toBeNull();
    expect(secondSpot(30, [firstSpot(30)])).toBeNull(); // 10.5-20.5 and 19.5-29.5 would overlap
    const s31 = secondSpot(31, [firstSpot(31)])!;
    expect(s31).not.toBeNull();
    expect(overlaps(s31, firstSpot(31))).toBe(false);
    expect(s31.start + s31.len).toBeLessThanOrEqual(31);
    expect(secondSpot(5, [firstSpot(5)])).toBeNull(); // whole-file sample
    expect(secondSpot(null, [firstSpot(null)])).toBeNull();
  });
  it("never overlaps: a second spot that would overlap moves to just after the first", () => {
    // 40 s: first 14-24, 65% = 26 → fine; 33 s: first 11.55-21.55, 65% = 21.45 → moved to 21.55
    expect(secondSpot(40, [firstSpot(40)])!.start).toBe(26);
    expect(secondSpot(33, [firstSpot(33)])!.start).toBe(21.55);
  });
});

describe("black / nearly-still check (docs/11 section 6)", () => {
  const spot: Spot = { start: 519.107, len: 10, whole: false };
  it("decodes only the spot of your file, to no output", () => {
    const a = stillCheckArgs("C:\\v\\ep.mkv", spot);
    expect(a.slice(a.indexOf("-ss"), a.indexOf("-i") + 2)).toEqual(["-ss", "519.107", "-t", "10", "-i", "C:\\v\\ep.mkv"]);
    expect(a.join(" ")).toContain("blackdetect=");
    expect(a.join(" ")).toContain("freezedetect=");
    expect(a.slice(-3)).toEqual(["-f", "null", "-"]);
  });
  it("reads black stretches", () => {
    const log = "[blackdetect @ 0x1] black_start:0 black_end:7.2 black_duration:7.2\n";
    expect(readStillLog(log, spot)).toMatchObject({ blackSec: 7.2, mostly: "black" });
  });
  it("reads freezes, including one still going at the end of the spot", () => {
    const log = [
      "[freezedetect @ 0x2] lavfi.freezedetect.freeze_start: 1",
      "[freezedetect @ 0x2] lavfi.freezedetect.freeze_duration: 2",
      "[freezedetect @ 0x2] lavfi.freezedetect.freeze_end: 3",
      "[freezedetect @ 0x2] lavfi.freezedetect.freeze_start: 6",
    ].join("\n");
    const c = readStillLog(log, spot);
    expect(c.frozenSec).toBeCloseTo(6); // 1-3 and 6-10
    expect(c.mostly).toBe("still");
  });
  it("counts black that is also frozen once", () => {
    const log = "black_start:0 black_end:4 black_duration:4\nlavfi.freezedetect.freeze_start: 0\nlavfi.freezedetect.freeze_end: 4\n";
    expect(readStillLog(log, spot)).toMatchObject({ stillSec: 4, mostly: null });
  });
  it("half or less is fine; more than half is not", () => {
    expect(readStillLog("black_start:0 black_end:5 black_duration:5", spot).mostly).toBeNull();
    expect(readStillLog("black_start:0 black_end:5.1 black_duration:5.1", spot).mostly).toBe("black");
  });
  it("handles times printed in your file's timeline", () => {
    const log = "black_start:520 black_end:528 black_duration:8";
    expect(readStillLog(log, spot)).toMatchObject({ blackSec: 8, mostly: "black" });
  });
  it("an empty log is a fine spot", () => {
    expect(readStillLog("", spot)).toEqual({ blackSec: 0, frozenSec: 0, stillSec: 0, mostly: null });
  });

  it("tries 35%, 45%, 55%… at most 5 spots, inside the file", () => {
    expect(spotCandidates(1000, 0.35).map((s) => s.start)).toEqual([350, 450, 550, 650, 750]);
    expect(spotCandidates(100, 0.35).map((s) => s.start)).toEqual([35, 45, 55, 65, 75]);
    // Near the end: moved back to fit, without repeats.
    expect(spotCandidates(100, 0.65).map((s) => s.start)).toEqual([65, 75, 85, 90]);
    expect(spotCandidates(8, 0.35)).toEqual([{ start: 0, len: 8, whole: true }]);
  });
  it("candidates for another spot stay off the spots already sampled", () => {
    const first = firstSpot(100);
    const c = spotCandidates(100, 0.65, [first]);
    expect(c[0].start).toBe(65);
    expect(c.every((s) => !overlaps(s, first))).toBe(true);
    expect(spotCandidates(20, 0.65, [firstSpot(20)])).toEqual([]);
  });

  const fine: StillCheck = { blackSec: 0, frozenSec: 0, stillSec: 0, mostly: null };
  const black: StillCheck = { blackSec: 8, frozenSec: 8, stillSec: 8, mostly: "black" };
  const still: StillCheck = { blackSec: 0, frozenSec: 9, stillSec: 9, mostly: "still" };
  const cands: Spot[] = [519.107, 667.424, 815.74].map((start) => ({ start, len: 10, whole: false }));
  it("uses the first spot when it is fine, with no message", () => {
    expect(pickSpot(cands, [fine])).toEqual({ done: true, spot: cands[0], message: null });
  });
  it("asks for the next spot while they fail", () => {
    expect(pickSpot(cands, [])).toEqual({ done: false, next: cands[0] });
    expect(pickSpot(cands, [black])).toEqual({ done: false, next: cands[1] });
  });
  it("moves on and says so (owner's text)", () => {
    expect(pickSpot(cands, [black, fine])).toEqual({ done: true, spot: cands[1], message: "Moved to 11:07: the spot at 8:39 was mostly black." });
    expect(pickSpot(cands, [still, still, fine]).done && (pickSpot(cands, [still, still, fine]) as { message: string }).message).toBe(
      "Moved to 13:35: the spot at 8:39 was mostly still.",
    );
  });
  it("when every spot fails, samples the first and warns", () => {
    expect(pickSpot(cands, [black, still, black])).toEqual({ done: true, spot: cands[0], message: ALL_STILL_MESSAGE });
    expect(ALL_STILL_MESSAGE).toBe("Most of this file is still or black: the estimate may be too small.");
  });
  it("clock and message format", () => {
    expect(clock(7)).toBe("0:07");
    expect(clock(519.107)).toBe("8:39");
    expect(clock(3725)).toBe("1:02:05");
    expect(movedMessage({ start: 519, len: 10, whole: false }, { start: 552, len: 10, whole: false }, "black")).toBe("Moved to 9:12: the spot at 8:39 was mostly black.");
  });
});

describe("packets", () => {
  it("reads pts_time,dts_time,size lines, falling back to the decode time", () => {
    const p = parsePackets("0.000000,0.000000,1000\nN/A,0.040000,200\n0.080000,N/A,300\n\nN/A,N/A,50\n");
    expect(p.map((x) => x.size)).toEqual([1000, 200, 300, 50]);
    expect(p[1].t).toBe(0.04);
    expect(Number.isNaN(p[3].t)).toBe(true);
    expect(totalBytes(p)).toBe(1550);
    expect(bytesBetween(p, 0, 0.08)).toBe(1200); // [from, to): 0.08 is outside, the no-time packet too
  });
});

// ---------------- the estimate, with docs/11 section 3's numbers ----------------

/** One spot with this shrink ratio (sizes chosen so the ratio is exact). */
const ratioSpot = (ratio: number, start = 0): SpotMeasure => ({
  spot: { start, len: 10, whole: false },
  sourceVideoBytes: 1_000_000,
  sourceBytes: 1_100_000,
  sampleVideoBytes: ratio * 1_000_000,
  sampleAudioBytes: 0,
  sampleBytes: ratio * 1_000_000,
});

describe("estimate: docs/11 section 3, method 3 (shrink ratio), Bebop ep 1", () => {
  // Measured: Bebop's whole video is 297,374,849 bytes, 1483.164 s; sound then was 128 kb/s stereo.
  const bebop = (ratio: number, spots = 1) =>
    estimate({ durationSec: 1483.164, fileBytes: 369_428_089, sourceVideoBytes: 297_374_849, soundBytesPerSec: 128_000 / 8, spots: Array.from({ length: spots }, () => ratioSpot(ratio)) })!.bytes / MB;
  // The table rounds the ratio to 3 decimals, so the estimate can differ by up to ~0.2 MB.
  it.each([
    ["CPU 35%", 0.196, 82.7],
    ["CPU 65%", 0.16, 72.0],
    ["CPU both", 0.191, 81.3],
    ["CPU 6 x 3 s", 0.276, 106.8],
    ["NVENC 35%", 0.048, 38.4],
    ["NVENC 65%", 0.104, 55.1],
    ["NVENC both", 0.055, 40.6],
    ["NVENC 6 x 3 s", 0.178, 77.5],
  ])("%s: ratio %s → %s MB", (_n, ratio, mb) => {
    expect(Math.abs(bebop(ratio) - mb)).toBeLessThan(0.25);
  });
  it("errors against the real full files, as in the table", () => {
    expect(Math.round((bebop(0.196) / 94.542621 - 1) * 100)).toBe(-12);
    expect(Math.round((bebop(0.048) / 62.552634 - 1) * 100)).toBe(-39);
  });
});

describe("estimate: the Fractal clip", () => {
  it.each([
    [0.366, 15.9],
    [0.361, 15.7],
    [0.363, 15.8],
    [0.36, 15.7],
  ])("Live action: ratio %s → %s MB (+3% to +5% against the real 15.2 MB)", (ratio, mb) => {
    const e = estimate({ durationSec: 20, fileBytes: 42_701_603, sourceVideoBytes: 42_207_169, soundBytesPerSec: 128_000 / 8, spots: [ratioSpot(ratio)] })!;
    expect(Math.abs(e.bytes / MB - mb)).toBeLessThan(0.1);
  });

  // The mockup samples, measured exactly: the clip's video 7-17 s is 20,929,256 bytes; sample A
  // (CPU Animation Smaller) 3,030,843 video + 143,124 sound bytes; B (Balanced) 5,772,655 + 143,124.
  const fractal = (video: number): SpotMeasure => ({
    spot: { start: 7, len: 10, whole: false },
    sourceVideoBytes: 20_929_256,
    sourceBytes: 21_169_425,
    sampleVideoBytes: video,
    sampleAudioBytes: 143_124,
    sampleBytes: video + 153_702,
  });
  const est = (video: number) => estimate({ durationSec: 20, fileBytes: 42_701_603, sourceVideoBytes: 42_207_169, soundBytesPerSec: null, spots: [fractal(video)] })!;
  it("Animation Smaller: 6.46 MB estimated, 5.97 MB real (+8%)", () => {
    const e = est(3_030_843);
    expect(e.ratio).toBeCloseTo(0.1448, 4);
    expect(e.bytes / MB).toBeCloseTo(6.46, 2);
    expect(Math.round((e.bytes / 5_967_450 - 1) * 100)).toBe(8);
  });
  it("Animation Balanced: 12.05 MB estimated, 11.31 MB real (+7%)", () => {
    const e = est(5_772_655);
    expect(e.bytes / MB).toBeCloseTo(12.05, 2);
    expect(Math.round((e.bytes / 11_305_785 - 1) * 100)).toBe(7);
  });
  it("shows it rounded, in the app's own sizes, with 'about N% smaller'", () => {
    const t = estimateText(est(3_030_843), 42_701_603, false);
    // The file row shows this clip as "40.7 MB" (1 MB = 1024 × 1024 bytes), so the estimate does too.
    expect(t.headline).toBe("Estimated full size: ~6.2 MB, about 85% smaller");
    expect(t.rough).toBe("Rough guess from 1 spot: the real size can differ by a third or more.");
    expect(estimateText(est(3_030_843), 42_701_603, true).rough).toBe(
      "Rough guess from 1 spot: the real size can differ by a third or more. Sample another spot for a second opinion.",
    );
    expect(spotsText([fractal(3_030_843)])).toBe("These 10 s: 20.2 MB → 3.0 MB");
  });
});

describe("estimate: rules", () => {
  it("is video × ratio + sound × length, plus 1% for the container", () => {
    const e = estimate({ durationSec: 100, fileBytes: 50_000_000, sourceVideoBytes: 40_000_000, soundBytesPerSec: 16_000, spots: [ratioSpot(0.25)] })!;
    expect(e.bytes).toBeCloseTo((40_000_000 * 0.25 + 16_000 * 100) * 1.01, 3);
    expect(e).toMatchObject({ ratio: 0.25, spots: 1, exact: false });
  });
  it("two spots: one ratio from both together (as the 'both' rows), 'from 2 spots'", () => {
    const a = { ...ratioSpot(0.2), sourceVideoBytes: 3_000_000, sampleVideoBytes: 600_000 };
    const b = { ...ratioSpot(0.1, 60), sourceVideoBytes: 1_000_000, sampleVideoBytes: 100_000 };
    const e = estimate({ durationSec: 100, fileBytes: 1e8, sourceVideoBytes: 8e7, soundBytesPerSec: 0, spots: [a, b] })!;
    expect(e.ratio).toBeCloseTo(0.175, 6);
    expect(e.spots).toBe(2);
    expect(estimateText(e, 1e8, false).rough).toBe("Rough guess from 2 spots: the real size can differ by a third or more.");
    expect(spotsText([a, b])).toMatch(/^These 2 spots \(20 s\): /);
  });
  it("measures the sound from the samples when the job's rate can't be read", () => {
    const s = { ...ratioSpot(0.5), sampleAudioBytes: 200_000 };
    const e = estimate({ durationSec: 100, fileBytes: 1e8, sourceVideoBytes: 1e7, soundBytesPerSec: null, spots: [s] })!;
    expect(e.bytes).toBeCloseTo((1e7 * 0.5 + 20_000 * 100) * 1.01, 3);
  });
  it("a whole-file sample is exact: its own size", () => {
    const whole: SpotMeasure = { spot: { start: 0, len: 8, whole: true }, sourceVideoBytes: 9e6, sourceBytes: 1e7, sampleVideoBytes: 2e6, sampleAudioBytes: 1e5, sampleBytes: 2_200_000 };
    const e = estimate({ durationSec: 8, fileBytes: 1e7, sourceVideoBytes: 9e6, soundBytesPerSec: 16_000, spots: [whole] })!;
    expect(e).toMatchObject({ bytes: 2_200_000, exact: true });
    expect(estimateText(e, 1e7, false)).toEqual({ headline: "This is the whole file: 2.1 MB", rough: "" });
  });
  it("no estimate without a length or a measurable spot", () => {
    expect(estimate({ durationSec: null, fileBytes: 1, sourceVideoBytes: 1, soundBytesPerSec: 0, spots: [ratioSpot(0.2)] })).toBeNull();
    expect(estimate({ durationSec: 10, fileBytes: 1, sourceVideoBytes: 1, soundBytesPerSec: 0, spots: [] })).toBeNull();
    expect(estimate({ durationSec: 10, fileBytes: 1, sourceVideoBytes: 1, soundBytesPerSec: 0, spots: [{ ...ratioSpot(0.2), sourceVideoBytes: 0 }] })).toBeNull();
  });
  it("bigger or the same", () => {
    expect(changeText(120, 100)).toBe("about 20% bigger");
    expect(changeText(100.2, 100)).toBe("about the same size");
  });
});

describe("sound at the job's real bitrate", () => {
  it("reads one -b:a for every kept track", () => {
    expect(soundBytesPerSec(["-i", "x", "-map", "0:v:0", "-map", "0:a:0?", "-c:a", "aac", "-b:a", "128k"], 2, () => null)).toBe(16_000);
    expect(soundBytesPerSec(["-map", "0:a?", "-c:a", "aac", "-b:a", "96k"], 2, () => null)).toBe(24_000);
  });
  it("reads per-track rates (Surround)", () => {
    const a = ["-map", "0:a:0?", "-map", "0:a:1?", "-c:a:0", "libopus", "-b:a:0", "256k", "-c:a:1", "aac", "-b:a:1", "128k"];
    expect(soundBytesPerSec(a, 2, () => null)).toBe(48_000);
  });
  it("a copied track counts at your file's own size for it (Keep original)", () => {
    expect(soundBytesPerSec(["-map", "0:a:1?", "-c:a", "copy"], 2, (t) => (t === 1 ? 80_000 : null))).toBe(80_000);
    expect(soundBytesPerSec(["-map", "0:a:0?", "-c:a", "copy"], 1, () => null)).toBeNull();
  });
  it("tracks the file doesn't have ('?') are left out; no sound = 0", () => {
    expect(soundBytesPerSec(["-map", "0:a:0?", "-c:a", "aac", "-b:a", "128k"], 0, () => null)).toBe(0);
    expect(soundBytesPerSec(["-map", "0:v:0", "-an"], 2, () => null)).toBe(0);
  });
  it("unreadable rate → null (measure the sample instead)", () => {
    expect(soundBytesPerSec(["-map", "0:a:0?", "-c:a", "aac", "-q:a", "2"], 1, () => null)).toBeNull();
  });
  it("parses bitrates", () => {
    expect(parseBitrate("128k")).toBe(128_000);
    expect(parseBitrate("1.5M")).toBe(1_500_000);
    expect(parseBitrate("96000")).toBe(96_000);
    expect(parseBitrate("fast")).toBeNull();
    expect(parseBitrate(undefined)).toBeNull();
  });

  // Shrink's real arguments, all three Sound forms, are readable.
  const probe = parseProbe({
    format: { duration: "100", size: "50000000" },
    streams: [
      { codec_type: "video", codec_name: "h264", width: 1920, height: 1080, avg_frame_rate: "24/1" },
      { codec_type: "audio", codec_name: "ac3", channels: 6, channel_layout: "5.1(side)", bit_rate: "448000", sample_rate: "48000" },
    ],
  });
  const args = (o: Record<string, string>) => compressHevc.build({ path: "C:\\v.mkv" }, resolveOptions(compressHevc, o), probe)[0].args;
  it("Shrink Stereo: the stereo size from the job", () => {
    const a = args({ audioFormat: "stereo" });
    const rate = parseBitrate(a[a.lastIndexOf("-b:a") + 1])!;
    expect(soundBytesPerSec(a, 1, () => null)).toBe(rate / 8);
  });
  it("Shrink Surround: per-track rate", () => {
    expect(soundBytesPerSec(args({ audioFormat: "surround" }), 1, () => null)).toBeGreaterThan(0);
  });
  it("Shrink Keep original: your file's own sound", () => {
    expect(soundBytesPerSec(args({ audioFormat: "copy" }), 1, () => 56_000)).toBe(56_000);
  });
});

// ---------------- samples A and B (docs/11 section 4) ----------------

const opts = (o: Record<string, string | number>) => resolveOptions(compressHevc, o);
let runs = 0;
const entry = (letter: "A" | "B", o: Record<string, string | number>, start = 7, file = `${letter}.mp4`): SampleEntry => ({
  run: ++runs,
  letter,
  options: opts(o),
  spots: [{ ...ratioSpot(0.2, start) }],
  files: [file],
});
const F = "C:\\Videos\\Fractal flight 01.mp4";

describe("samples A and B", () => {
  it("the first sample is A, at a spot still to pick", () => {
    expect(planNewSample(null, F)).toEqual({ letter: "A", spot: null, discard: [] });
  });
  it("the next sample becomes B, at A's spot (same file and same spot, so the pictures match)", () => {
    const set = addSample(null, F, entry("A", { quality: "smaller" }));
    expect(planNewSample(set, F.toUpperCase())).toEqual({ letter: "B", spot: { start: 7, len: 10, whole: false }, discard: [] });
  });
  it("a third sample replaces B; A stays the reference (decision 7)", () => {
    let set = addSample(null, F, entry("A", {}));
    set = addSample(set, F, entry("B", { quality: "balanced" }));
    const plan = planNewSample(set, F);
    expect(plan).toEqual({ letter: "B", spot: { start: 7, len: 10, whole: false }, discard: ["B.mp4"] });
    set = addSample(set, F, entry("B", { quality: "higher" }, 7, "B2.mp4"));
    expect(set.samples.map((s) => [s.letter, s.options.quality, s.files[0]])).toEqual([
      ["A", "smaller", "A.mp4"],
      ["B", "higher", "B2.mp4"],
    ]);
  });
  it("another file starts over with a new A, deleting the old samples (decision 9)", () => {
    let set = addSample(null, F, entry("A", {}));
    set = addSample(set, F, entry("B", { quality: "balanced" }));
    expect(planNewSample(set, "C:\\Videos\\Other.mkv")).toEqual({ letter: "A", spot: null, discard: ["A.mp4", "B.mp4"] });
    set = addSample(set, "C:\\Videos\\Other.mkv", entry("A", {}, 30, "new.mp4"));
    expect(set).toEqual({ filePath: "C:\\Videos\\Other.mkv", samples: [expect.objectContaining({ letter: "A", files: ["new.mp4"] })] });
  });
  it("a chip's × frees its letter; the next sample fills it (decision 7)", () => {
    let set: SampleSet | null = addSample(null, F, entry("A", {}));
    set = addSample(set, F, entry("B", { quality: "balanced" }));
    const r = removeSample(set, "A");
    expect(r.discard).toEqual(["A.mp4"]);
    expect(r.set!.samples.map((s) => s.letter)).toEqual(["B"]);
    expect(planNewSample(r.set, F)).toEqual({ letter: "A", spot: { start: 7, len: 10, whole: false }, discard: [] });
    const last = removeSample(r.set!, "B");
    expect(last).toEqual({ set: null, discard: ["B.mp4"] });
  });
  it("'Sample another spot' refines the sample on screen, no new letter (decision 8)", () => {
    const d = 100;
    let set = addSample(null, F, { ...entry("A", {}, 35), spots: [{ ...ratioSpot(0.2), spot: firstSpot(d) }] });
    const plan = planAnotherSpot(set, "A", d);
    expect(plan).toEqual({ spot: { start: 65, len: 10, whole: false } });
    set = addSpot(set, "A", { ...ratioSpot(0.3), spot: (plan as { spot: Spot }).spot }, "A2.mp4");
    expect(set.samples).toHaveLength(1);
    expect(set.samples[0].spots.map((s) => s.spot.start)).toEqual([35, 65]);
    expect(set.samples[0].files).toEqual(["A.mp4", "A2.mp4"]);
    expect(planAnotherSpot(set, "A", d)).toEqual({ reason: "Both spots are sampled." });
    // Deleting the sample deletes both of its files.
    expect(removeSample(set, "A").discard).toEqual(["A.mp4", "A2.mp4"]);
  });
  it("no second spot for short files or whole-file samples", () => {
    const short = addSample(null, F, { ...entry("A", {}), spots: [{ ...ratioSpot(0.2), spot: firstSpot(20) }] });
    expect(planAnotherSpot(short, "A", 20)).toEqual({ reason: TOO_SHORT_FOR_SECOND });
    expect(TOO_SHORT_FOR_SECOND).toBe("This file is too short for a second spot.");
    const whole = addSample(null, F, { ...entry("A", {}), spots: [{ ...ratioSpot(0.2), spot: firstSpot(8) }] });
    expect(planAnotherSpot(whole, "A", 8)).toEqual({ reason: "This sample is the whole file." });
    expect(planAnotherSpot(whole, "B", 8)).toEqual({ reason: "That sample is gone." });
  });
});

describe("chip labels (decision 3): processing + quality, plus whatever else differs", () => {
  const labels = (a: Record<string, string | number>, b?: Record<string, string | number>) =>
    chipLabels(compressHevc, b ? [entry("A", a), entry("B", b)] : [entry("A", a)]);
  it("one sample: processing and quality", () => {
    expect(labels({})).toEqual({ A: "CPU Smallest" });
    expect(labels({ encoder: "nvenc" })).toEqual({ A: "NVIDIA Smallest" });
  });
  it("A vs B with another quality (the owner's example)", () => {
    expect(labels({ quality: "smaller" }, { quality: "balanced" })).toEqual({ A: "CPU Smallest", B: "CPU Balanced" });
  });
  it("the quality number standing in for a preset doesn't count; a Custom one does", () => {
    expect(labels({ quality: "smaller" }, { quality: "custom", quality_number: 30 })).toEqual({ A: "CPU Smallest", B: "CPU Custom 30" });
  });
  it("another difference is added to both chips", () => {
    expect(labels({ content: "cartoon" }, { content: "video" })).toEqual({ A: "CPU Smallest · Animation", B: "CPU Balanced · Live action" });
    expect(labels({ encoder: "cpu", container: "mp4" }, { encoder: "nvenc", container: "mkv" })).toEqual({ A: "CPU Smallest · MP4", B: "NVIDIA Smallest · MKV" });
  });
  it("same settings: B says so", () => {
    expect(labels({ quality: "balanced" }, { quality: "balanced" })).toEqual({ A: "CPU Balanced", B: "same settings" });
  });
});

// ---------------- 1b additions ----------------

describe("the sample command (1b)", () => {
  const probe = parseProbe({
    format: { duration: "1483.164", size: "369428089" },
    streams: [
      { codec_type: "video", codec_name: "hevc", width: 1920, height: 1080, avg_frame_rate: "24000/1001", pix_fmt: "yuv420p10le" },
      { codec_type: "audio", codec_name: "flac", channels: 6, channel_layout: "5.1(side)", sample_rate: "48000", tags: { language: "eng" } },
    ],
  });
  const job = compressHevc.build({ path: "C:\v\ep.mkv" }, resolveOptions(compressHevc, {}), probe)[0];
  it("is the job's exact command plus only -ss before -i and -t 10 before the output", () => {
    const spot: Spot = { start: 519.107, len: 10, whole: false };
    const a = sampleArgs(job.args, spot, "C:\Temp\A.mp4");
    const i = a.indexOf("-i");
    expect(a.slice(i - 2, i)).toEqual(["-ss", "519.107"]);
    expect(a.slice(-3)).toEqual(["-t", "10", "C:\Temp\A.mp4"]);
    // Take those two pairs out and it is exactly what the queue would run.
    const without = [...a.slice(0, i - 2), ...a.slice(i, -3), a[a.length - 1]];
    expect(without).toEqual(fullArgs(job.args, "C:\Temp\A.mp4"));
    expect(a.filter((x) => x === "-ss" || x === "-t")).toEqual(["-ss", "-t"]);
  });
  it("a whole-file sample adds nothing", () => {
    expect(sampleArgs(job.args, { start: 0, len: 8, whole: true }, "o.mp4")).toEqual(fullArgs(job.args, "o.mp4"));
  });
  it("HDR stays 10-bit, as in Shrink", () => {
    const hdr = parseProbe({
      format: { duration: "60", size: "1" },
      streams: [{ codec_type: "video", codec_name: "hevc", width: 3840, height: 2160, avg_frame_rate: "24/1", pix_fmt: "yuv420p10le", color_transfer: "smpte2084" }],
    });
    const args = sampleArgs(compressHevc.build({ path: "C:\hdr.mkv" }, resolveOptions(compressHevc, {}), hdr)[0].args, firstSpot(60), "o.mp4");
    expect(args[args.indexOf("-pix_fmt") + 1]).toBe("yuv420p10le");
  });
});

describe("packets of every stream at once (1b)", () => {
  it("splits packets by stream index", () => {
    const m = parseStreamPackets("0,0.000,0.000,5000\n1,0.000,0.000,300\n0,N/A,0.042,4000\n2,12.5,12.5,20\nbad line\n");
    expect(m.get(0)).toEqual([{ t: 0, size: 5000 }, { t: 0.042, size: 4000 }]);
    expect(m.get(1)).toEqual([{ t: 0, size: 300 }]);
    expect(m.get(2)).toEqual([{ t: 12.5, size: 20 }]);
  });
  it("one ffprobe read of the file", () => {
    expect(allPacketsArgs("C:\v.mkv")).toEqual(["-v", "error", "-show_entries", "packet=stream_index,pts_time,dts_time,size", "-of", "csv=p=0", "C:\v.mkv"]);
  });
});

describe("settings line (1b)", () => {
  it("'CPU · Smallest' for the sample bar", () => {
    expect(settingsParts(compressHevc, resolveOptions(compressHevc, {})).join(" · ")).toBe("CPU · Smallest");
    expect(settingsParts(compressHevc, resolveOptions(compressHevc, { encoder: "nvenc" })).join(" · ")).toBe("NVIDIA · Smallest");
  });
});

// ---------------- 1c: frames for Compare ----------------

describe("frames for Compare (1c)", () => {
  it("one PNG at a moment: fast seek before -i, the first video, one frame, to stdout", () => {
    const a = frameArgs("C:\v\ep.mkv", 523.107, false);
    expect(a.slice(a.indexOf("-ss"), a.indexOf("-i") + 2)).toEqual(["-ss", "523.107", "-i", "C:\v\ep.mkv"]);
    expect(a).toEqual(expect.arrayContaining(["-map", "0:v:0", "-frames:v", "1"]));
    expect(a.slice(-5)).toEqual(["-f", "image2pipe", "-c:v", "png", "pipe:1"]);
  });
  it("SDR: no tone mapping; every side ends in the same 8-bit RGB, wider than 1920 scaled down", () => {
    const a = frameArgs("x.mp4", 4, false);
    expect(a[a.indexOf("-vf") + 1]).toBe("scale='min(1920,iw)':-2:flags=lanczos,format=rgb24");
  });
  it("HDR: the zscale + tonemap chain from docs/05 first, then the same ending", () => {
    const vf = frameArgs("hdr.mp4", 4, true)[frameArgs("hdr.mp4", 4, true).indexOf("-vf") + 1];
    expect(vf).toBe(`${TONEMAP_CHAIN},scale='min(1920,iw)':-2:flags=lanczos,format=rgb24`);
    expect(TONEMAP_CHAIN).toBe("zscale=t=linear:npl=100,format=gbrpf32le,zscale=p=bt709,tonemap=tonemap=hable:desat=0,zscale=t=bt709:m=bt709:r=tv,format=yuv420p");
    expect(HDR_LABEL).toBe("HDR shown tone-mapped for this screen (both sides the same)");
  });
  it("the same moment on both sides (matched by time, so variable frame rates line up)", () => {
    expect(frameTimes({ start: 519.107, len: 10, whole: false }, 4)).toEqual({ fileAt: 523.107, sampleAt: 4 });
    expect(frameTimes({ start: 0, len: 3, whole: true }, 2.5)).toEqual({ fileAt: 2.5, sampleAt: 2.5 });
  });
  it("the sample's video starting late in its own file (Keep original sound) moves the sample's moment", () => {
    // The owner's bug (2026-11-26): Bebop sampled at 8:39 with Keep original; the sample's video
    // starts at 2.778 s in the sample file, so "4 s" there is 1.222 s of its pictures. Matched by
    // PSNR on the real files: sample 0 s = your file 519.107 s; sample 4 s = your file 520.329 s.
    const spot = { start: 519.107, len: 10, whole: false };
    expect(frameTimes(spot, 4, { file: 0, sample: 2.778 })).toEqual({ fileAt: 523.107, sampleAt: 6.778 });
    // A whole-file sample keeps your file's own start: only the difference counts.
    expect(frameTimes({ start: 0, len: 3, whole: true }, 2, { file: 1, sample: 1 })).toEqual({ fileAt: 2, sampleAt: 2 });
    expect(frameTimes({ start: 0, len: 3, whole: true }, 2, { file: 1, sample: 1.5 })).toEqual({ fileAt: 2, sampleAt: 2.5 });
  });
  it("reads where the video starts (the real Bebop sample's ffprobe answer)", () => {
    const real = '{"programs":[],"stream_groups":[],"streams":[{"start_time":"2.778000"}],"format":{"start_time":"0.000000"}}';
    expect(readVideoInfo(real)).toEqual({ offset: 2.778, transfer: "" });
    expect(readVideoInfo('{"streams":[{"start_time":"1.5","color_transfer":"smpte2084"}],"format":{"start_time":"0.5"}}')).toEqual({ offset: 1, transfer: "smpte2084" });
    expect(readVideoInfo('{"streams":[{"start_time":"0.000000"}],"format":{"start_time":"1.400000"}}').offset).toBe(0); // never below 0
    expect(readVideoInfo("not json")).toEqual({ offset: 0, transfer: "" });
    expect(readVideoInfo('{"streams":[]}').offset).toBe(0);
  });
  it("the frame cache key is the sample's own identity, never its letter", () => {
    const spot = { start: 519.107, len: 10, whole: false };
    const a1 = { run: 1, file: "C:\\T\\B-1 ep.mkv", spot, options: { quality: "smaller" } };
    const b3 = { run: 3, file: "C:\\T\\B-3 ep.mkv", spot, options: { quality: "balanced" } };
    // A new B after × Remove, or a third sample replacing B: a different run, so a different key.
    expect(frameKey("C:\\ep.mkv", a1, 4)).not.toBe(frameKey("C:\\ep.mkv", b3, 4));
    expect(frameKey("C:\\ep.mkv", { ...a1, run: 2 }, 4)).not.toBe(frameKey("C:\\ep.mkv", a1, 4));
    // The same run at another spot (its second file) or other settings: different keys too.
    expect(frameKey("C:\\ep.mkv", { ...a1, spot: { ...spot, start: 964 } }, 4)).not.toBe(frameKey("C:\\ep.mkv", a1, 4));
    expect(frameKey("C:\\ep.mkv", { ...a1, options: { quality: "higher" } }, 4)).not.toBe(frameKey("C:\\ep.mkv", a1, 4));
    // Your file: the file and the moment; never shared with a sample.
    expect(frameKey("C:\\ep.mkv", null, 523.107)).toBe("file|c:\\ep.mkv|523.107");
    expect(frameKey("C:\\ep.mkv", a1, 4)).not.toContain("|B|");
  });
  it("timeline: half-second steps, opening at 0:04 of a 10 s spot, never past the end", () => {
    expect(lastPosition(10)).toBe(9.5);
    expect(lastPosition(3)).toBe(2.5);
    expect(lastPosition(6.5)).toBe(6);
    expect(openingPosition(10)).toBe(4);
    expect(openingPosition(3)).toBe(1);
    expect(openingPosition(0.4)).toBe(0);
  });
  it("declared variable frame rate, as Inspect (stated vs average differ by more than 2%)", () => {
    const p = (r: string, a: string) => parseProbe({ streams: [{ codec_type: "video", codec_name: "h264", r_frame_rate: r, avg_frame_rate: a }] });
    expect(declaredVfr(p("30/1", "30/1"))).toBe(false);
    expect(declaredVfr(p("30000/1001", "30/1"))).toBe(false); // 0.1 %
    expect(declaredVfr(p("60/1", "28761/1000"))).toBe(true); // a phone recording
    expect(declaredVfr(null)).toBe(false);
    expect(VFR_NOTE).toBe("The original's frame rate varies: pictures are matched by time, so they can be one frame apart.");
  });
});

describe("is a sample HDR? (1c)", () => {
  it("reads ffprobe's transfer, with the trailing comma it really prints", () => {
    expect(isHdrTransfer("smpte2084,\r\n")).toBe(true); // a real Shrink HDR result
    expect(isHdrTransfer("arib-std-b67\n")).toBe(true);
    expect(isHdrTransfer("bt709,\r\n")).toBe(false);
    expect(isHdrTransfer("")).toBe(false);
  });
});

// ---------------- Compare's captions and bottom line (Compare polish, 2026-11-26) ----------------

describe("Compare's captions under the pictures and the bottom line", () => {
  const FILE = 42_701_603; // the Fractal clip, "40.7 MB"
  const v = (letter: "A" | "B", bytes: number, spots = 1, sampleBytes = 3_184_545, exact = false, label = "CPU Smaller"): SampleViewEntry => ({
    letter,
    label,
    bytes: sampleBytes * spots,
    spots: Array.from({ length: spots }, (_, i) => ({ start: 7 + i * 30, len: exact ? 3 : 10, whole: exact })),
    estimate: { headline: "", rough: "", bytes, exact },
    spotsText: "",
    perSpot: Array.from({ length: spots }, (_, i) => ({ len: exact ? 3 : 10, sourceBytes: 21_169_425, sampleBytes: sampleBytes + i * 1_048_576 })),
    another: { ok: true },
  });
  it("the original: 'Original' and its size, no estimate", () => {
    expect(captionText(null, 0, FILE)).toEqual({ name: "Original", numbers: "40.7 MB" });
  });
  it("a sample: name, this 10 s, the whole-file estimate with its percentage", () => {
    expect(captionText(v("A", 6_462_408), 0, FILE)).toEqual({
      name: "Sample A · CPU Smaller",
      numbers: "This 10 s: 3.0 MB · estimated whole file ~6.2 MB (85% smaller)",
    });
  });
  it("two spots: 'This 10 s' is the spot on screen, the estimate says 'from 2 spots'", () => {
    expect(captionText(v("B", 6_462_408, 2), 1, FILE).numbers).toBe("This 10 s: 4.0 MB · estimated whole file ~6.2 MB (85% smaller, from 2 spots)");
    expect(captionText(v("B", 6_462_408, 2), 0, FILE).numbers).toMatch(/^This 10 s: 3\.0 MB /);
  });
  it("bigger, the same size, a whole file, no estimate", () => {
    expect(captionText(v("A", 50_000_000), 0, FILE).numbers).toMatch(/\(17% bigger\)$/);
    expect(captionText(v("A", FILE), 0, FILE).numbers).toMatch(/\(about the same size\)$/);
    expect(captionText(v("A", 342_000, 1, 342_000, true), 0, 2_000_000).numbers).toBe("This is the whole file: 334 KB (83% smaller)");
    expect(captionText({ ...v("A", 1), estimate: null }, 0, FILE).numbers).toBe("This 10 s: 3.0 MB");
    expect(percentText(6_462_408, FILE)).toBe("85% smaller");
  });
  it("the bottom line: one short line, the caution kept for 1 and 2 spots", () => {
    expect(compareFootText([v("A", 6e6)])).toEqual({
      text: "Just an estimate, based on this 10-second part.",
      caution: "Rough guess: the real size can differ by a third or more.",
      info: true,
    });
    expect(compareFootText([v("A", 6e6, 2), v("B", 1.2e7, 2)])!.text).toBe("Just an estimate, based on two 10-second parts.");
    expect(compareFootText([v("A", 6e6, 2), v("B", 1.2e7, 2)])!.caution).toBe("Rough guess: the real size can differ by a third or more.");
    expect(compareFootText([v("A", 6e6, 2), v("B", 1.2e7)])!.text).toBe("Just an estimate, based on 10-second parts of your original.");
  });
  it("whole files are exact; nothing to say without an estimate", () => {
    expect(compareFootText([v("A", 342_000, 1, 342_000, true)])).toEqual({ text: "This sample is the whole file, so its size is exact.", caution: "", info: false });
    expect(compareFootText([{ ...v("A", 1), estimate: null }])).toBeNull();
  });
  it("the ⓘ text is the owner's (Compare polish)", () => {
    expect(ESTIMATE_INFO).toBe(
      "Worked out from how much this 10-second part shrank compared with the same part of your original. Busy and calm scenes shrink differently, so the real size can differ.",
    );
  });
});

// ---------------- the spot switch (owner, 2026-11-26) ----------------

describe("spot switch", () => {
  const sp = (start: number): Spot => ({ start, len: 10, whole: false });
  it("one spot: only Spot 1 (no switch shown)", () => {
    expect(spotChoices([{ letter: "A", spots: [sp(519)] }], ["file", "A"])).toEqual([{ index: 0, spot: sp(519), ok: true, reason: null }]);
  });
  it("A and B both with 2 spots: Spot 2 can be chosen", () => {
    const c = spotChoices([{ letter: "A", spots: [sp(519), sp(964)] }, { letter: "B", spots: [sp(519), sp(964)] }], ["A", "B"]);
    expect(c.map((x) => [x.index, x.spot.start, x.ok])).toEqual([[0, 519, true], [1, 964, true]]);
  });
  it("Spot 2 only where every sample on screen has it; your file has every spot", () => {
    const samples = [{ letter: "A" as const, spots: [sp(519), sp(964)] }, { letter: "B" as const, spots: [sp(519)] }];
    expect(spotChoices(samples, ["A", "B"])[1]).toEqual({ index: 1, spot: sp(964), ok: false, reason: "Sample B has no spot 2." });
    expect(spotChoices(samples, ["file", "A"])[1].ok).toBe(true);
  });
  it("the width label", () => {
    expect(WIDTH_LABEL).toBe("Shown at 1920 px wide for speed, both sides the same");
  });
});

describe("removing a sample in Compare (Compare polish)", () => {
  it("its side shows the original; the other side stays", () => {
    expect(picksAfterRemove(["A", "B"], ["B"])).toEqual(["file", "B"]);
    expect(picksAfterRemove(["A", "B"], ["A"])).toEqual(["A", "file"]);
  });
  it("the original already on the other side: the other remaining sample", () => {
    expect(picksAfterRemove(["file", "A"], ["B"])).toEqual(["file", "B"]);
    expect(picksAfterRemove(["B", "file"], ["A"])).toEqual(["A", "file"]);
  });
  it("a sample not on screen changes nothing", () => {
    expect(picksAfterRemove(["file", "A"], ["A"])).toEqual(["file", "A"]);
  });
});

describe("a sample named after the user's preset (owner, 2026-11-26)", () => {
  const colors = ["orange", "blue", "green"] as const;
  it("an unchanged own preset: its name (and colour) instead of the settings", () => {
    expect(sampleLabel("CPU Smaller", { name: "Alex", color: "blue" })).toBe("Alex");
    expect(sampleLabel("CPU Smaller", null)).toBe("CPU Smaller");
    expect(sampleLabel("CPU Smaller", undefined)).toBe("CPU Smaller");
  });
  it("settings or advanced changes edited after loading it: no longer that preset", () => {
    const saved = [{ kind: "set", option: "-crf", value: "30" }];
    expect(sameChanges(saved, [{ kind: "set", option: "-crf", value: "30" }])).toBe(true);
    expect(sameChanges(saved, [{ kind: "set", option: "-crf", value: "31" }])).toBe(false);
    expect(sameChanges(saved, [])).toBe(false);
    expect(sameChanges([], [])).toBe(true);
  });
  it("the main process keeps only a clean name and a known colour", () => {
    expect(cleanPreset({ name: "  Alex  ", color: "blue" }, colors)).toEqual({ name: "Alex", color: "blue" });
    expect(cleanPreset({ name: "Alex", color: "magenta" }, colors)).toEqual({ name: "Alex", color: null });
    expect(cleanPreset({ name: "x".repeat(80) }, colors)!.name).toHaveLength(60);
    expect(cleanPreset({ name: "  " }, colors)).toBeNull();
    expect(cleanPreset(null, colors)).toBeNull();
    expect(cleanPreset("Alex", colors)).toBeNull();
  });
});

describe("C3: files that don't start at time zero (.ts, .m2ts, .mts)", () => {
  it("reads the file's start time (ffprobe prints N/A when it has none)", () => {
    expect(parseStartTime("1.400000\n")).toBeCloseTo(1.4);
    expect(parseStartTime("36000.5")).toBeCloseTo(36000.5);
    expect(parseStartTime("N/A")).toBe(0);
    expect(parseStartTime("")).toBe(0);
    expect(parseStartTime("-0.02")).toBe(0); // a tiny negative start is the same as zero
  });

  it("the same stretch of the file is measured once the start time is taken off", () => {
    // A file that begins at 10 s: a spot "0 to 2 s into the file" must find packets stamped 10 to 12.
    const raw = [
      { t: 10, size: 100 },
      { t: 11, size: 200 },
      { t: 12, size: 400 },
      { t: Number.NaN, size: 5 },
    ];
    expect(bytesBetween(raw, 0, 2)).toBe(0); // the old result: nothing found
    const shifted = shiftPackets(raw, 10);
    expect(bytesBetween(shifted, 0, 2)).toBe(300);
    expect(shifted[3].size).toBe(5); // a packet with no time still counts toward totals
    expect(shiftPackets(raw, 0)).toBe(raw);
  });
});
