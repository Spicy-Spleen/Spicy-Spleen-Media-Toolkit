// Stage 5e: wording review follow-ups. Format warnings checked against real FFmpeg (see
// scripts/check-options.js "Format warnings"), duplicate -map tracks, "No audio track is
// included", the "Recommended" label, 64k/96k audio, the paste message, "Test 30 seconds".
import { describe, expect, it } from "vitest";
import { changesFromEdit } from "./cardChanges";
import { checkFormat, mapsSelect, mapTarget, parseRows, rowControl, rowNotes } from "./commandRows";
import { EDITOR_TEXT } from "./editorText";
import { parseCommand, testArgs, testStart, type CustomTool } from "./customTools";

const fmt = (ext: string, args: string) => checkFormat(ext, parseRows(`ffmpeg -i {input} ${args} {output}`));
const levels = (ext: string, args: string) => fmt(ext, args).map((p) => p.level);
const notesFor = (cmd: string) => {
  const rows = parseRows(cmd);
  return rowNotes(rows).map((n) => ({ option: rows[n.row].option, value: rows[n.row].value, level: n.level, text: n.text }));
};

describe("format warnings follow what FFmpeg actually does", () => {
  it("combinations FFmpeg writes get a note, not an error", () => {
    expect(levels("mp4", "-c:a pcm_s16le")).toEqual(["note"]);
    expect(levels("mp4", "-c:a libvorbis")).toEqual(["note"]);
    expect(levels("mov", "-c:a libvorbis")).toEqual(["note"]);
    expect(levels("mov", "-c:a pcm_s16le")).toEqual([]);
    expect(fmt("m4a", "-c:a aac")).toEqual([{ level: "note", text: "M4A is meant for audio; add -vn to leave the video out." }]);
    expect(levels("m4a", "-c:v libx264 -c:a aac")).toEqual(["note"]);
    expect(levels("flac", "-c:v libx264 -c:a flac")).toEqual(["note"]);
    expect(levels("wav", "-vn -c:a aac")).toEqual(["note"]);
  });

  it("combinations FFmpeg refuses stay errors, and new ones are caught", () => {
    expect(fmt("mov", "-c:a libopus")[0]).toEqual({ level: "error", text: "MOV can't hold Opus audio; use AAC, or save as MP4 or MKV." });
    expect(levels("m4v", "-c:a pcm_s16le")).toEqual(["error"]);
    expect(fmt("avi", "-c:s srt")[0].text).toBe("AVI can't hold SRT/ASS subtitles.");
    expect(levels("avi", "-c:a libopus")).toEqual(["error"]);
    expect(levels("mp3", "-c:v libx264 -c:a libmp3lame")).toEqual(["error"]);
    expect(levels("wav", "-c:v libx264 -c:a pcm_s16le")).toEqual(["error"]);
    expect(levels("mp4", "-c:v prores_ks")).toEqual(["error"]);
  });

  it("no 'add -vn' when the -map rows already take no video", () => {
    expect(fmt("m4a", "-map 0:a -c:a aac")).toEqual([]);
    expect(fmt("mp3", "-map 0:a:0 -c:a libmp3lame")).toEqual([]);
  });
});

describe("-map rows", () => {
  it("reads what a map takes; can't-tell values give null", () => {
    expect(mapTarget("0:a?")).toEqual({ negative: false, input: "0", path: ["a"] });
    expect(mapTarget("-0:s")).toEqual({ negative: true, input: "0", path: ["s"] });
    expect(mapTarget("0:1")).toBeNull();
    expect(mapTarget("[out]")).toBeNull();
  });

  it("warns when two rows take the same track", () => {
    const twice = "Already included; the file will have it twice.";
    expect(notesFor("ffmpeg -i {input} -map 0 -map 0:a:0 {output}").filter((n) => n.text === twice)).toEqual([{ option: "-map", value: "0:a:0", level: "warning", text: twice }]);
    expect(notesFor("ffmpeg -i {input} -map 0:v -map 0:v {output}").some((n) => n.text === twice)).toBe(true);
    expect(notesFor("ffmpeg -i {input} -map 0:a:0 -map 0:a:1 {output}").some((n) => n.text === twice)).toBe(false);
    expect(notesFor("ffmpeg -i {input} -map 0:v -map 0:a? {output}").some((n) => n.text === twice)).toBe(false);
    // A minus map in between: the app can't be sure, so it says nothing.
    expect(notesFor("ffmpeg -i {input} -map 0 -map -0:a -map 0:a:0 {output}").some((n) => n.text === twice)).toBe(false);
  });

  it("notes a video command whose maps take no audio", () => {
    const none = "No audio track is included.";
    expect(notesFor("ffmpeg -i {input} -map 0:v -c:v libx264 {output}").filter((n) => n.text === none)).toEqual([{ option: "-map", value: "0:v", level: "note", text: none }]);
    expect(notesFor("ffmpeg -i {input} -map 0 -map -0:a -c:v libx264 {output}").some((n) => n.text === none)).toBe(true);
    expect(notesFor("ffmpeg -i {input} -map 0:v -map 0:a:0 {output}").some((n) => n.text === none)).toBe(false);
    expect(notesFor("ffmpeg -i {input} -map 0:v -an {output}").some((n) => n.text === none)).toBe(false);
    expect(notesFor("ffmpeg -i {input} -c:v libx264 {output}").some((n) => n.text === none)).toBe(false);
    expect(mapsSelect(parseRows("ffmpeg -i {input} -map 0 -map -0:a:1 {output}"), "a")).toBe(true);
  });
});

describe("dropdowns", () => {
  const detected = { encoders: ["libx264", "libx265", "aac", "libopus", "mov_text"] };
  const choices = (cmd: string, opt: string) => {
    const rows = parseRows(cmd);
    return rowControl(rows.find((r) => r.option === opt)!, rows, detected).choices ?? [];
  };
  const recommended = (cmd: string, opt: string) => choices(cmd, opt).filter((c) => c.recommended).map((c) => c.value);

  it("one 'Recommended' value where there is a clear default, none where it depends", () => {
    expect(recommended("ffmpeg -i {input} -c:a libopus {output}", "-c:a")).toEqual(["aac"]);
    expect(recommended("ffmpeg -i {input} -c:v libx265 {output}", "-c:v")).toEqual(["libx264"]);
    expect(recommended("ffmpeg -i {input} -c:s mov_text {output}", "-c:s")).toEqual([]);
    expect(recommended("ffmpeg -i {input} -pix_fmt yuv420p {output}", "-pix_fmt")).toEqual(["yuv420p"]);
    expect(recommended("ffmpeg -i {input} -ar 44100 {output}", "-ar")).toEqual(["48000"]);
    expect(recommended("ffmpeg -i {input} -movflags +faststart {output}", "-movflags")).toEqual(["+faststart"]);
    expect(recommended("ffmpeg -i {input} -c:v libx264 -profile:v main {output}", "-profile:v")).toEqual(["high"]);
    expect(recommended("ffmpeg -i {input} -c:v libx265 -profile:v main {output}", "-profile:v")).toEqual([]);
    expect(recommended("ffmpeg -i {input} -c:v libx265 -preset medium {output}", "-preset")).toEqual(["slow"]);
    expect(recommended("ffmpeg -i {input} -c:a aac -b:a 128k {output}", "-b:a")).toEqual([]);
    expect(EDITOR_TEXT.rows.recommended).toBe("Recommended");
  });

  it("audio bitrate offers 64k and 96k", () => {
    expect(choices("ffmpeg -i {input} -b:a 128k {output}", "-b:a").map((c) => c.value)).toEqual(["64k", "96k", "128k", "160k", "192k", "256k", "320k"]);
  });
});

describe("wording", () => {
  it("the paste panel says what was removed, plainly", () => {
    expect(parseCommand('ffmpeg -i "a.mp4" b.mkv').changes[0]).toBe("Removed 'ffmpeg' from the start; the app runs FFmpeg itself.");
    expect(parseCommand('"C:\\ff\\ffmpeg.exe" -i "a.mp4" b.mkv').changes[0]).toBe("Removed 'C:\\ff\\ffmpeg.exe' from the start; the app runs FFmpeg itself.");
  });

  it("-x265-params is not called a filter when it can't be kept on a card", () => {
    const r = changesFromEdit(["-i", "{input}", "-x265-params", "aq-mode=3"], ["-i", "{input}", "-x265-params", "aq-mode=2"]);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.needsCustomTool).toBe("The -x265-params text was rewritten. It is stored as a whole, so this needs a custom tool.");
  });

  it("the Test command result says Passed", () => {
    expect(EDITOR_TEXT.test.works.startsWith("Passed:")).toBe(true);
  });
});

describe("Test 30 seconds", () => {
  const tool = (args: string[]): CustomTool => ({ id: "t", name: "T", description: "", notes: "", color: "blue", args, outputExt: "mp4" }) as CustomTool;
  const plain = tool(["-i", "{input}", "-c:v", "libx264", "{output}"]);

  it("starts about a third of the way into files over 2 minutes, otherwise at the start", () => {
    expect(testStart(plain, 600)).toBe(200);
    expect(testStart(plain, 120)).toBe(0);
    expect(testStart(plain, null)).toBe(0);
    // The command seeks by itself: the test respects it.
    expect(testStart(tool(["-ss", "5", "-i", "{input}", "{output}"]), 600)).toBe(0);
  });

  it("puts -ss before the file's -i and -t 30 at the end", () => {
    expect(testArgs(plain, "x.mkv", 200)).toEqual(["-ss", "200", "-i", "x.mkv", "-c:v", "libx264", "-t", "30"]);
    expect(testArgs(plain, "x.mkv")).toEqual(["-i", "x.mkv", "-c:v", "libx264", "-t", "30"]);
  });
});

describe("docs/08 final wording", () => {
  const fmtText = (ext: string, args: string) => checkFormat(ext, parseRows(`ffmpeg -i {input} ${args} {output}`)).map((p) => `${p.level}: ${p.text}`);

  it("format messages use the decided text and keep their checked levels", () => {
    expect(fmtText("webm", "-c copy")).toEqual(["note: Copy works only if every chosen track is already WebM-ready: VP8, VP9 or AV1 video; Opus or Vorbis audio; WebVTT subtitles."]);
    expect(fmtText("mp4", "-c copy")).toEqual(["note: Copying subtitles into MP4 depends on their type; SRT and ASS need converting to mov_text."]);
    expect(fmtText("mp4", "-c:s ass")).toEqual(["error: MP4 can't hold ASS subtitles as they are; convert them to mov_text."]);
    expect(fmtText("mp3", "-c:v libx264 -c:a libmp3lame")).toEqual(["error: An .mp3 can't hold a playable video (only cover art): remove the video codec or add -vn."]);
    expect(fmtText("m4a", "-map 0:a -c:a libmp3lame")).toEqual(["error: A .m4a can't hold MP3 audio; use AAC or ALAC, or save as .mp3."]);
    // A cover picture in an MP3: FFmpeg writes it, so no error.
    expect(fmtText("mp3", "-c:v mjpeg -c:a libmp3lame")).toEqual([]);
  });

  it("-t and -to show the same text on both rows", () => {
    const both = "Both Length (-t) and End at (-to) are set; FFmpeg uses Length and ignores End at.";
    expect(notesFor("ffmpeg -i {input} -to 60 -t 10 {output}").map((n) => n.text)).toEqual([both, both]);
  });

  it("frame timing and fix start timing explain the chosen value; auto is offered", () => {
    const rows = parseRows("ffmpeg -i {input} -fps_mode vfr -avoid_negative_ts make_zero {output}");
    const fps = rows.find((r) => r.option === "-fps_mode")!;
    expect(fps.info?.valueExplain?.vfr).toBe("Variable: keeps the timing as it varies.");
    expect(rowControl(fps, rows, {}).choices?.map((c) => c.value)).toContain("auto");
    expect(rows.find((r) => r.option === "-avoid_negative_ts")!.info?.valueExplain?.make_zero).toBe("Shifts the timing so the new file starts at 0.");
  });

  it("editor labels", () => {
    expect(EDITOR_TEXT.rows.off).toBe("Off");
    expect(EDITOR_TEXT.addOption.fits).toBe("Supported by this command's encoder");
    expect(EDITOR_TEXT.addOption.added("Encoding speed")).toBe("Added Encoding speed. Change the value in its row.");
    expect(EDITOR_TEXT.rowExplain.inputPasted).toBe("The file named in your command; each file you add replaces it.");
  });
});
