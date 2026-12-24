// Stage 5d: testing feedback on the command rows.
import { describe, expect, it } from "vitest";
import { IN } from "../../test/batArgs";
import { compressHevc } from "../recipes/compressHevc";
import { resolveOptions } from "../recipes/options";
import { buildWithChanges, cardCommandKey, describeChange } from "./cardChanges";
import { addOptionList, channelWarnings, missingTrack } from "./commandEdit";
import { optionInfo } from "./commandOptions";
import { applyToArgs, encoderChoices, parseRows, rowNotes } from "./commandRows";
import { buildCustomJob, customRecipe } from "./customTools";
import { friendlyError } from "./errors";
import { parseProbe } from "./probe";
import { STARTER_TOOLS } from "./starterTools";

const audioOnly = parseProbe({ streams: [{ codec_type: "audio", codec_name: "aac", channels: 2 }] });
const noAudio = parseProbe({ streams: [{ codec_type: "video", codec_name: "h264" }] });
const monoVideo = parseProbe({ streams: [{ codec_type: "video", codec_name: "h264" }, { codec_type: "audio", codec_name: "aac", channels: 1 }] });
const notes = (cmd: string) => {
  const rows = parseRows(cmd);
  return rowNotes(rows).map((n) => `${rows[n.row].option}: ${n.text}`);
};

describe("1. missing tracks: skipped with plain words", () => {
  it("a required video or audio map on a file without it", () => {
    expect(missingTrack(["-i", IN, "-map", "0:v:0", "-c", "copy"], audioOnly)).toBe("This tool needs a video; this file is audio only.");
    expect(missingTrack(["-i", IN, "-map", "0:a:0"], noAudio)).toBe("This tool needs audio; this file has no sound.");
    expect(missingTrack(["-i", IN, "-map", "0:a:1"], monoVideo)).toBe("This tool needs audio track 2; this file has 1.");
    // Optional maps (?) and files that have the track: nothing to say.
    expect(missingTrack(["-i", IN, "-map", "0:v:0?", "-map", "0:a?"], audioOnly)).toBeNull();
    expect(missingTrack(["-i", IN, "-map", "0:v:0"], monoVideo)).toBeNull();
    expect(missingTrack(["-i", IN, "-map", "0:v:0"], null)).toBeNull();
  });

  it("the starter tool and Shrink skip an audio-only file instead of failing", () => {
    const elgato = customRecipe(STARTER_TOOLS[0]);
    expect(buildWithChanges(elgato, { path: IN }, {}, audioOnly)[0].nothing).toBe("This tool needs a video; this file is audio only.");
    expect(buildWithChanges(compressHevc, { path: IN }, resolveOptions(compressHevc, {}), audioOnly)[0].nothing).toBe("This tool needs a video; this file is audio only.");
    // A normal file: the job is exactly as before.
    expect(buildWithChanges(elgato, { path: IN }, {}, monoVideo)[0]).toEqual(buildCustomJob(STARTER_TOOLS[0], IN));
  });

  it("FFmpeg's \"matches no streams\" gets the same words", () => {
    expect(friendlyError("Stream map '0:v:0' matches no streams.\nTo ignore this, add a trailing '?' to the map.", 1)).toBe("This tool needs a video; this file is audio only.");
    expect(friendlyError("Stream map '0:a' matches no streams.", 1)).toBe("This tool needs audio; this file has no sound.");
    expect(friendlyError("Filtering and streamcopy cannot be used together.\nError opening output files: Invalid argument", 1)).toMatch(/copied unchanged \(copy\), so it can't be filtered/);
  });
});

describe("3. + Add option: only what fits the command and this PC; the rest with a reason", () => {
  const thisPC = { encoders: ["libx264", "libx265", "h264_nvenc", "hevc_nvenc", "h264_amf", "hevc_amf", "aac"], gpu: { nvenc: { ok: true }, amf: { ok: false }, qsv: { ok: false } } };
  const list = addOptionList(parseRows("ffmpeg -i {input} -c:v libx264 {output}"), "", thisPC);
  const of = (o: string) => list.find((c) => c.option === o);
  it("fitting and general options are shown; others are held back with the reason", () => {
    expect(of("-preset")?.hidden).toBeUndefined();
    expect(of("-movflags")?.hidden).toBeUndefined();
    expect(of("-quality")?.hidden).toBe("AMD only, not detected");
    expect(of("-cq")?.hidden).toBe("NVIDIA only; this command uses libx264");
    expect(of("-global_quality")?.hidden).toBe("Intel only, not detected");
  });
  it("an NVIDIA command: -cq is shown", () => {
    expect(addOptionList(parseRows("ffmpeg -i {input} -c:v hevc_nvenc {output}"), "", thisPC).find((c) => c.option === "-cq")?.hidden).toBeUndefined();
  });
});

describe("4. encoder labels say what they are and what runs them", () => {
  it("video and audio", () => {
    const d = { encoders: ["libx265", "hevc_nvenc", "h264_qsv", "aac"], gpu: { nvenc: { ok: true }, qsv: { ok: true } } };
    expect(encoderChoices("video", d).map((c) => c.label)).toEqual(["copy (no re-encode)", "libx265 (H.265, CPU)", "hevc_nvenc (H.265, NVIDIA)", "h264_qsv (H.264, Intel)"]);
    expect(encoderChoices("audio", d).map((c) => c.label)).toEqual(["copy (no re-encode)", "aac (AAC)"]);
  });
});

describe("5. conflict warnings", () => {
  it("options for another encoder", () => {
    expect(notes("ffmpeg -i {input} -c:v libx264 -quality speed -global_quality 25 -cq 28 {output}")).toEqual([
      "-quality: libx264 doesn't read -quality, so FFmpeg ignores it.",
      "-global_quality: libx264 doesn't read -global_quality, so FFmpeg ignores it. Its quality option is -crf or -qp.",
      "-cq: libx264 doesn't read -cq, so FFmpeg ignores it. Its quality option is -crf or -qp.",
    ]);
  });
  it("copy with filters or encoder settings for the same kind of track", () => {
    expect(notes("ffmpeg -i {input} -c:v copy -vf scale=1280:-2 -crf 20 -preset slow -c:a copy -af loudnorm -b:a 192k {output}")).toEqual([
      "-vf: The video is copied unchanged (copy), so it can't be filtered: FFmpeg stops with an error. Choose an encoder or remove this.",
      "-crf: The video is copied unchanged (copy), so FFmpeg ignores this.",
      "-preset: The video is copied unchanged (copy), so FFmpeg ignores this.",
      "-af: The audio is copied unchanged (copy), so it can't be filtered: FFmpeg stops with an error. Choose an encoder or remove this.",
      "-b:a: The audio is copied unchanged (copy), so FFmpeg ignores this.",
    ]);
    // -c copy covers both; audio re-encoded: its settings are fine.
    expect(notes("ffmpeg -i {input} -c copy -crf 20 {output}")).toEqual(["-crf: The video is copied unchanged (copy), so FFmpeg ignores this."]);
    expect(notes("ffmpeg -i {input} -c:v copy -c:a aac -b:a 192k {output}")).toEqual([]);
  });
});

describe("7. the output type on a tool card is an advanced change", () => {
  const opts = resolveOptions(compressHevc, {});
  const mkv = [{ op: "set" as const, option: "{output}", value: "mkv" }];
  it("changes the file type only, never the command (but MKV has no Apple tag, docs/34 C1)", () => {
    const [job] = buildWithChanges(compressHevc, { path: IN }, opts, null, mkv);
    expect(job.output.ext).toBe("mkv");
    const own = compressHevc.build({ path: IN }, opts, null)[0].args;
    expect(job.args).toEqual(own.filter((a) => a !== "-tag:v" && a !== "hvc1"));
    expect(applyToArgs(["-i", IN], mkv)).toEqual({ result: ["-i", IN], problems: [] });
    expect(describeChange(mkv[0])).toBe("output → .mkv");
    // Same command: no new confirmation needed just for the file type.
    expect(cardCommandKey(compressHevc, {}, mkv)).toBe(cardCommandKey(compressHevc, {}, []));
  });
});

describe("11. channel warning for a mono video with -ac 2", () => {
  it("fires for -ac 2 on a mono file", () => {
    expect(channelWarnings(buildCustomJob(STARTER_TOOLS[0], IN).args, monoVideo).map((n) => [n.text, n.fix?.label])).toEqual([
      ["Your file has 1 audio channel. 2 won't make real surround sound, only a bigger file.", "Use 1 channel"],
    ]);
  });
});

describe("12. order warnings (nothing is moved)", () => {
  it("an output option before -i, anything after the output file", () => {
    expect(notes("ffmpeg -crf 20 -ss 10 -i {input} -c:v libx264 {output}")).toContain(
      "-crf: Before -i this applies to reading the input, not to the new file. Move it after -i.",
    );
    expect(notes("ffmpeg -ss 10 -i {input} {output}").some((n) => n.includes("Move it after"))).toBe(false);
    expect(notes("ffmpeg -i {input} -c:v libx264 {output} -crf 20")).toContain("-crf: After the output file: FFmpeg ignores it. Move it before the output.");
  });
});

describe("13. negative switches say what off means", () => {
  it("No subtitles, No audio...", () => {
    expect(optionInfo("-sn")?.offMeaning).toBe("Off: subtitles are kept");
    expect(optionInfo("-an")?.offMeaning).toBe("Off: audio is kept");
    expect(optionInfo("-vn")?.offMeaning).toBe("Off: video is kept");
    expect(optionInfo("-dn")?.offMeaning).toBe("Off: data tracks are kept");
  });
});
