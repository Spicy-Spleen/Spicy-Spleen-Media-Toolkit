// "Never above the source" (polish stage 4): every tool caps audio bitrates and frame rates at
// the source's own, says so on the row, and "Allow higher than your file" turns the caps off.
// Unscanned files, and files at or above the chosen values, keep the BATs' exact arguments.

import { describe, expect, it } from "vitest";
import { parseProbe, type ProbeInfo } from "../shared/probe";
import { audioExtract, audioNormalize, audioRepair } from "./audioTools";
import { changeContainer } from "./changeContainer";
import { compressHevc } from "./compressHevc";
import { resolveOptions } from "./options";
import { deckButton, deckScreensaver, deckSliceKeys } from "./streamDeck";
import { alphaProres, transparentWebm } from "./transparent";
import { getRecipe } from "./index";
import type { OptionValues, Recipe } from "./types";

const after = (args: string[], flag: string) => args[args.indexOf(flag) + 1];
/** The info notes on a job, as text. */
const infos = (job: { notices?: { level: string; text: string }[] }) => (job.notices ?? []).filter((n) => n.level === "info").map((n) => n.text).join(" ");
const run = (r: Recipe, o: OptionValues, p: ProbeInfo | null) => r.build({ path: "D:\\v\\Clip.mkv" }, resolveOptions(r, o), p)[0];

const withAudio = (codec: string, channels: number, layout: string, bps: number | null, video: Record<string, unknown> = {}) =>
  parseProbe({
    streams: [
      { codec_type: "video", codec_name: "h264", width: 1920, height: 1080, avg_frame_rate: "30/1", ...video },
      { codec_type: "audio", codec_name: codec, channels, channel_layout: layout, ...(bps ? { bit_rate: String(bps) } : {}) },
    ],
  });
const lowStereo = withAudio("aac", 2, "stereo", 96_000);
const highStereo = withAudio("aac", 2, "stereo", 320_000);
const unknownRate = withAudio("aac", 2, "stereo", null);

describe("Every tool with an aboveSource option offers the override in Advanced, off by default", () => {
  it.each([compressHevc, changeContainer, audioExtract, audioNormalize, audioRepair, transparentWebm, alphaProres, deckScreensaver, deckSliceKeys, deckButton])("$id", (r) => {
    const opt = r.options.find((o) => o.id === "aboveSource");
    expect(opt).toMatchObject({ type: "toggle", default: false, advanced: true });
  });
});

describe("Audio bitrate never above the source's", () => {
  it("Shrink: stereo 192k (live action) from a 96k track → 96k, with a note; override keeps 192k", () => {
    const job = run(compressHevc, { content: "video" }, lowStereo);
    expect(after(job.args, "-b:a")).toBe("96k");
    expect(infos(job)).toBe("Audio: 96 kb/s, the same as your file. Going higher wouldn't sound better, only bigger.");
    expect(job.warnings ?? []).not.toContain(expect.stringContaining("96 kb/s"));
    expect(after(run(compressHevc, { content: "video", aboveSource: true }, lowStereo).args, "-b:a")).toBe("192k");
  });

  it("Shrink: higher or unknown source bitrates keep the BAT's 128k, with no note", () => {
    for (const p of [highStereo, unknownRate]) {
      const job = run(compressHevc, {}, p);
      expect(after(job.args, "-b:a")).toBe("128k");
      expect(job.notices ?? []).toEqual([]);
    }
  });

  it("Shrink: surround follows the override too", () => {
    const surround = withAudio("ac3", 6, "5.1(side)", 192_000);
    expect(after(run(compressHevc, { audioFormat: "surround" }, surround).args, "-b:a:0")).toBe("192k");
    expect(after(run(compressHevc, { audioFormat: "surround", aboveSource: true }, surround).args, "-b:a:0")).toBe("256k");
  });

  it("Extract audio (M4A and MP3), Normalise, Repair to stereo", () => {
    expect(after(run(audioExtract, {}, lowStereo).args, "-b:a")).toBe("96k");
    expect(after(run(audioExtract, { format: "mp3" }, lowStereo).args, "-b:a")).toBe("96k");
    expect(after(run(audioExtract, { aboveSource: true }, lowStereo).args, "-b:a")).toBe("192k");
    const mp3 = parseProbe({ streams: [{ codec_type: "audio", codec_name: "mp3", channels: 2, channel_layout: "stereo", bit_rate: "128000" }] });
    const norm = run(audioNormalize, {}, mp3);
    expect(after(norm.args, "-b:a")).toBe("128k");
    expect(infos(norm)).toBe("Audio: 128 kb/s, the same as your file. Going higher wouldn't sound better, only bigger.");
    expect(infos(run(audioExtract, {}, lowStereo))).toContain("Audio: 96 kb/s, the same as your file.");
    expect(infos(run(audioRepair, {}, withAudio("aac", 2, "stereo", 64_000)))).toContain("Audio: 64 kb/s, the same as your file.");
    expect(after(run(audioRepair, {}, withAudio("aac", 2, "stereo", 64_000)).args, "-b:a")).toBe("64k");
    expect(after(run(audioRepair, {}, highStereo).args, "-b:a")).toBe("128k");
  });

  it("Change file type: audio it must convert keeps at most its own bitrate", () => {
    const vorbis = withAudio("vorbis", 2, "stereo", 112_000);
    const job = run(changeContainer, {}, vorbis);
    expect(after(job.args, "-b:a:0")).toBe("96k");
    expect(infos(job)).toContain("Audio track 1: 96 kb/s, the same as your file. Going higher wouldn't sound better, only bigger.");
    expect(after(run(changeContainer, { aboveSource: true }, vorbis).args, "-b:a:0")).toBe("192k");
  });

  it("Shrink: surround capped at the source's says so as info, naming surround", () => {
    const surround = withAudio("ac3", 6, "5.1(side)", 192_000);
    expect(infos(run(compressHevc, { audioFormat: "surround" }, surround))).toBe(
      "Surround audio: 192 kb/s, the same as your file. Going higher wouldn't sound better, only bigger.",
    );
  });

  it("Transparent WebM: Opus 192k capped at the source's", () => {
    expect(after(run(transparentWebm, {}, lowStereo).args, "-b:a")).toBe("96k");
    expect(infos(run(transparentWebm, {}, lowStereo))).toContain("Audio: 96 kb/s, the same as your file.");
    expect(after(run(transparentWebm, {}, highStereo).args, "-b:a")).toBe("192k");
  });
});

describe("Frame rate never above the source's", () => {
  const slow = (fps: string) => withAudio("aac", 2, "stereo", null, { avg_frame_rate: fps });

  it("ProRes 4444: 60 fps from a 30 fps stinger keeps 30 (source timing), with a note", () => {
    const job = run(alphaProres, { fps: "60" }, slow("30/1"));
    expect(after(job.args, "-vf")).toBe("null");
    expect(infos(job)).toBe("Frame rate: 30 fps, the same as your file. Going higher would only repeat frames.");
    expect(after(run(alphaProres, { fps: "60", aboveSource: true }, slow("30/1")).args, "-vf")).toBe("fps=60");
    expect(after(run(alphaProres, { fps: "30" }, slow("30000/1001")).args, "-vf")).toBe("fps=30"); // 29.97 counts as 30
  });

  it("Stream Deck: a 10 fps GIF is not padded out to 15 fps", () => {
    const gif = slow("10/1");
    const s = run(deckScreensaver, {}, gif);
    expect(after(s.args, "-vf").startsWith("scale=")).toBe(true);
    expect(s.progress).toBeUndefined();
    expect(after(run(deckButton, {}, gif).args, "-vf")).toBe("scale=144:144:flags=lanczos");
    expect(after(run(deckSliceKeys, {}, gif).args, "-vf").startsWith("fps=15")).toBe(false);
    expect(after(run(deckScreensaver, { aboveSource: true }, gif).args, "-vf").startsWith("fps=15,")).toBe(true);
    expect(after(run(deckScreensaver, {}, slow("30/1")).args, "-vf").startsWith("fps=15,")).toBe(true);
  });
});

describe("docs/27 #4: Allow higher names what it changes", () => {
  const label = (id: string) => getRecipe(id)!.options.find((o) => o.id === "aboveSource")?.label;
  it("each tool says bitrate or frame rate, as the code really caps", () => {
    for (const id of ["compress-hevc", "publish-upload", "change-container", "audio-extract", "audio-normalize", "audio-repair-stereo", "transparent-webm"])
      expect(label(id), id).toBe("Allow a higher bitrate than your file");
    for (const id of ["alpha-prores"]) expect(label(id), id).toBe("Allow a higher frame rate than your file");
  });
});
