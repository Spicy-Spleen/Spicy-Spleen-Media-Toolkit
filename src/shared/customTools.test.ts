import { describe, expect, it } from "vitest";
import {
  aiPrompt,
  buildCustomJob,
  commandsFromBat,
  customRecipe,
  failureReport,
  withoutUserName,
  confirmedInEditor,
  isTrusted,
  keepsConfirmation,
  looksLikeCommand,
  testFolderLeftovers,
  parseCommand,
  readToolFile,
  soundOnlyType,
  testArgs,
  tokenize,
  toolPrefix,
  validateTool,
  type CustomTool,
} from "./customTools";
import { commandLine, fullArgs } from "./queue";

const tool = (over: Partial<CustomTool> = {}): CustomTool => ({
  version: 1,
  id: "t1",
  name: "Deinterlace fix",
  description: "Removes comb lines from old TV recordings",
  notes: "yadif, then x264 CRF 20",
  color: "blue",
  args: ["-i", "{input}", "-vf", "yadif", "-c:v", "libx264", "-crf", "20", "-c:a", "copy", "{output}"],
  outputExt: "mp4",
  ...over,
});

describe("reading a pasted command", () => {
  it("quotes, escaped quotes and line continuations", () => {
    expect(tokenize('ffmpeg -i "my clip.mp4" -vf "drawtext=text=\\"Hi\\"" out.mp4')).toEqual(["ffmpeg", "-i", "my clip.mp4", "-vf", 'drawtext=text="Hi"', "out.mp4"]);
    expect(tokenize("ffmpeg -i a.mp4 ^\r\n  -c copy b.mkv")).toEqual(["ffmpeg", "-i", "a.mp4", "-c", "copy", "b.mkv"]);
    expect(tokenize("ffmpeg -i a.mp4 `\n -c copy b.mkv")).toEqual(["ffmpeg", "-i", "a.mp4", "-c", "copy", "b.mkv"]);
    expect(tokenize('ffmpeg -i "%%a" -vf "fps=10" "frame_%%04d.png"', true)).toEqual(["ffmpeg", "-i", "%a", "-vf", "fps=10", "frame_%04d.png"]);
  });

  it("removes ffmpeg and -y, turns the input and output into placeholders, and says so", () => {
    const p = parseCommand('C:\\Tools\\ffmpeg\\bin\\ffmpeg.exe -y -i "D:\\Videos\\old tape.avi" -vf yadif -c:v libx264 -crf 20 "D:\\Videos\\fixed.mp4"');
    expect(p.error).toBeUndefined();
    expect(p.args).toEqual(["-i", "{input}", "-vf", "yadif", "-c:v", "libx264", "-crf", "20", "{output}"]);
    expect(p.outputExt).toBe("mp4");
    expect(p.changes.join("\n")).toContain("Removed -y");
    expect(p.changes.join("\n")).toContain('Your input "old tape.avi" became {input}');
    expect(p.changes.join("\n")).toContain('Your output "fixed.mp4" became {output}');
  });

  it("the arguments alone (no ffmpeg) work too", () => {
    expect(parseCommand("-i in.mkv -map 0 -c copy out.mkv").args).toEqual(["-i", "{input}", "-map", "0", "-c", "copy", "{output}"]);
  });

  it("refuses what a tool can't do, with the reason", () => {
    expect(parseCommand("ffmpeg -i a.mp4 -f null -").error).toContain("writes no file");
    expect(parseCommand("ffmpeg -i a.mp4 frames/frame_%04d.png").error).toContain("numbered pictures");
    expect(parseCommand("ffmpeg -c copy out.mp4").error).toContain("No input found");
    expect(parseCommand("ffmpeg -i a.mp4 -c copy out").error).toContain("has no file type");
    expect(parseCommand("ffmpeg -i a.mp4 -c:v libx264").error).toContain("ends with the option");
    expect(parseCommand("handbrake.exe -i a.mp4 b.mp4").error).toContain("Only FFmpeg commands");
  });

  it("shell syntax is cut off and explained (the app never uses a shell)", () => {
    const p = parseCommand("ffmpeg -i a.mp4 -c copy b.mkv && del a.mp4");
    expect(p.args).toEqual(["-i", "{input}", "-c", "copy", "{output}"]);
    expect(p.changes[0]).toContain('Removed "&& del a.mp4"');
  });

  it("a second input stays fixed, with a note", () => {
    const p = parseCommand('ffmpeg -i video.mp4 -i "C:\\Music\\intro.mp3" -map 0:v -map 1:a -c:v copy -shortest out.mp4');
    expect(p.args.slice(0, 4)).toEqual(["-i", "{input}", "-i", "C:\\Music\\intro.mp3"]);
    expect(p.warnings[0]).toContain('second input "intro.mp3" stays the same');
  });

  it("the app's own Show command turns back into a tool (Save as my tool)", () => {
    const shown = commandLine("C:\\Tools\\ffmpeg\\bin\\ffmpeg.exe", fullArgs(["-i", "D:\\v\\Clip & 01.mkv", "-c:v", "libx265", "-crf", "34"], "D:\\v\\CPU_Clip & 01.partial.mp4"));
    const p = parseCommand(shown);
    expect(p.error).toBeUndefined();
    expect(p.args).toEqual(["-i", "{input}", "-c:v", "libx265", "-crf", "34", "{output}"]);
    expect(p.outputExt).toBe("mp4");
  });
});

describe("importing from a BAT file", () => {
  it("finds the FFmpeg lines (for-loops, %%~na, continuations) and skips the rest", () => {
    const bat = [
      "@echo off",
      "rem Deinterlace every AVI",
      'set "FF=C:\\Tools\\ffmpeg\\bin\\ffmpeg.exe"',
      'for %%a in (*.avi) do "C:\\Tools\\ffmpeg\\bin\\ffmpeg.exe" -y -i "%%a" -vf yadif ^',
      '  -c:v libx264 -crf 20 "Fixed_%%~na.mp4"',
      "pause",
    ].join("\r\n");
    const found = commandsFromBat(bat);
    expect(found).toHaveLength(1);
    expect(found[0].parsed.error).toBeUndefined();
    expect(found[0].parsed.args).toEqual(["-i", "{input}", "-vf", "yadif", "-c:v", "libx264", "-crf", "20", "{output}"]);
    expect(found[0].parsed.outputExt).toBe("mp4");
  });

  it("C1: a quoted %FFMPEG% line imports, as in the owner's own BATs", () => {
    const found = commandsFromBat('"%FFMPEG%" -hide_banner -loglevel warning -stats -y -i "%~1" -c:v libx264 -crf 20 "%~dpn1_out.mp4"');
    expect(found).toHaveLength(1);
    expect(found[0].parsed.error).toBeUndefined();
    expect(found[0].parsed.args).toEqual(["-i", "{input}", "-c:v", "libx264", "-crf", "20", "{output}"]);
  });

  it("C1: an ffmpeg path with spaces in quotes is not cut in the middle", () => {
    const found = commandsFromBat('"C:\\Program Files\\ffmpeg\\bin\\ffmpeg.exe" -i "%~1" -c:v libx264 "%~n1_out.mp4"');
    expect(found).toHaveLength(1);
    expect(found[0].parsed.error).toBeUndefined();
    expect(found[0].parsed.args).toEqual(["-i", "{input}", "-c:v", "libx264", "{output}"]);
  });

  it("C1: a for-loop line still starts at ffmpeg", () => {
    const found = commandsFromBat('for %%a in (*.mp4) do "%FFMPEG%" -i "%%a" -c:v libx264 "%%~na_out.mp4"');
    expect(found[0].parsed.error).toBeUndefined();
    expect(found[0].parsed.args).toEqual(["-i", "{input}", "-c:v", "libx264", "{output}"]);
  });

  it("a BAT variable left in the middle is pointed out", () => {
    const found = commandsFromBat('ffmpeg -i "%~1" -vf "scale=%WIDTH%:-2" "%~n1_small.mp4"');
    expect(found[0].parsed.warnings.join(" ")).toContain("%WIDTH%");
  });
});

describe("running a tool", () => {
  it("fills {input}; the queue adds the output (always last); the name gets the tool's prefix", () => {
    const job = buildCustomJob(tool(), "D:\\v\\tape 1.avi");
    expect(job.args).toEqual(["-i", "D:\\v\\tape 1.avi", "-vf", "yadif", "-c:v", "libx264", "-crf", "20", "-c:a", "copy"]);
    expect(job.output).toEqual({ prefix: "Deinterlace_fix", ext: "mp4" });
    expect(fullArgs(job.args, "D:\\v\\Deinterlace_fix_tape 1.partial.mp4").slice(0, 2)).toEqual(["-hide_banner", "-n"]);
    expect(customRecipe(tool()).id).toBe("custom:t1");
    expect(testArgs(tool(), "x.avi").slice(-2)).toEqual(["-t", "30"]);
    expect(toolPrefix("  !!  ")).toBe("MyTool");
  });

  it("checks before saving; confirmation belongs to exact arguments", () => {
    expect(validateTool(tool())).toEqual([]);
    expect(validateTool(tool({ args: ["-i", "{input}", "{output}", "-c", "copy"] })).join(" ")).toContain("must end with {output}");
    expect(validateTool(tool({ name: " ", outputExt: "" })).length).toBe(2);
    const t = tool({ trustedArgs: JSON.stringify(tool().args) });
    expect(isTrusted(t)).toBe(true);
    expect(isTrusted({ ...t, args: [...t.args.slice(0, -1), "-an", "{output}"] })).toBe(false);
  });

  it("imported tool files never bring their confirmation along", () => {
    const t = readToolFile({ ...tool(), trustedArgs: JSON.stringify(tool().args) })!;
    expect(t.trustedArgs).toBeNull();
    expect(readToolFile({ name: "x", args: "nope" })).toBeNull();
  });
});

describe("help texts", () => {
  it("Ask an AI explains the placeholders and rules and includes the goal", () => {
    const p = aiPrompt(tool());
    expect(p).toContain("{input}");
    expect(p).toContain("End the command with output plus the right file type, for example output.mp4 or output.mp3.");
    expect(p).toContain("Do not use -y");
    expect(p).toContain("Removes comb lines");
    expect(p).toContain("ffmpeg -i {input} -vf yadif");
  });

  it("docs/27 #11: asks the AI to ask first when unclear; the main page's 'What should it do?' becomes 'What I want'", () => {
    expect(aiPrompt(tool())).toContain("- If anything is unclear, ask me first.");
    const p = aiPrompt({ name: "", description: "Make every video black and white", notes: "", args: [], outputExt: "" });
    expect(p).toContain("What I want: Make every video black and white");
    expect(p).toContain("My current command (may be empty or wrong): (none yet)");
    expect(aiPrompt({ name: "", description: "", notes: "", args: [], outputExt: "" })).toContain("What I want: (describe it here)");
  });

  it("docs/28 #3: the request never asks for a bare {output}, and the answer's file type is read from it", () => {
    const p = aiPrompt(tool({ outputExt: "mkv" }));
    expect(p).not.toContain("{output}");
    expect(p).toContain("-c:a copy output.mkv");
    expect(parseCommand("ffmpeg -i {input} -vn -c:a libmp3lame -b:a 192k output.mp3")).toMatchObject({ outputExt: "mp3", args: ["-i", "{input}", "-vn", "-c:a", "libmp3lame", "-b:a", "192k", "{output}"] });
  });

  it("docs/28 #3: a sound-only command with a bare {output} gets its codec's file type; anything unclear stays as it was", () => {
    const type = (cmd: string) => soundOnlyType(parseCommand(cmd).args)?.ext ?? null;
    for (const [codec, ext] of [["libmp3lame", "mp3"], ["aac", "m4a"], ["pcm_s16le", "wav"], ["flac", "flac"], ["libopus", "opus"]]) {
      expect(type(`ffmpeg -i {input} -vn -c:a ${codec} {output}`)).toBe(ext);
      expect(type(`ffmpeg -i {input} -vn -acodec ${codec} {output}`)).toBe(ext);
    }
    expect(type("ffmpeg -i {input} -c:a libmp3lame {output}")).toBeNull(); // the picture may stay
    expect(type("ffmpeg -i {input} -vn -c:a copy {output}")).toBeNull();
    expect(type("ffmpeg -i {input} -vn {output}")).toBeNull();
    expect(type("ffmpeg -i {input} -vn -c:a aac -f adts {output}")).toBeNull(); // the command names its own format
    expect(type("ffmpeg -i {input} -vn -c:a:0 aac -c:a:1 flac {output}")).toBeNull();
  });

  it("docs/28 #2: the 'Request copied' line goes when a command is pasted, not for the request itself or a few words", () => {
    expect(looksLikeCommand('ffmpeg -i "my video.mp4" -vf hue=s=0 output.mp4')).toBe(true);
    expect(looksLikeCommand("-i {input} -vn {output}")).toBe(true);
    expect(looksLikeCommand("ffmpeg")).toBe(false);
    expect(looksLikeCommand(aiPrompt(tool()))).toBe(false);
  });

  it("the failure report has the reason, the command and FFmpeg's last lines", () => {
    const r = failureReport({ toolName: "Deinterlace fix", custom: true, notes: "yadif", inputPath: "D:\\v\\tape.avi", command: "ffmpeg -i tape.avi …", message: "FFmpeg doesn't know the option -crff.", logTail: "Unrecognized option 'crff'.", ffmpegVersion: "8.0" });
    for (const s of ["failed", "my own tool", "File: tape.avi", "-crff", "Exact command:", "Unrecognized option 'crff'.", "FFmpeg version: 8.0"]) expect(r).toContain(s);
  });

  it("docs/32 #4: the failure report has <you> for the Windows user name, and keeps the rest of the path", () => {
    const info = {
      toolName: "Subtitles", custom: false, inputPath: "C:\\Users\\Some Body\\Videos\\tape.avi",
      command: `ffmpeg.exe -i "C:\\Users\\Some Body\\Videos\\tape.avi" -vf "subtitles='C\\:/Users/Some Body/subs/a.srt'" "D:\\Out\\tape.mp4"`,
      message: "Can't write to C:/Users/Some Body/Videos/Done.",
      logTail: "c:\\\\users\\\\Some Body\\\\Videos\\\\tape.avi: Permission denied\nC:\\Users\\Some Body: No such file",
    };
    const before = JSON.stringify(info);
    const r = failureReport(info);
    expect(r).not.toContain("Some Body");
    for (const s of [
      '"C:\\Users\\<you>\\Videos\\tape.avi"', "'C\\:/Users/<you>/subs/a.srt'", '"D:\\Out\\tape.mp4"', "C:/Users/<you>/Videos/Done.",
      "c:\\\\users\\\\<you>\\\\Videos\\\\tape.avi: Permission denied", "C:\\Users\\<you>: No such file",
    ]) expect(r).toContain(s);
    expect(JSON.stringify(info)).toBe(before); // the real command and log are not touched
    expect(withoutUserName("D:\\Users guide\\a.mp4 and https://x.com/users/me")).toBe("D:\\Users guide\\a.mp4 and https://x.com/users/me");
  });
});

describe("the editor asks once per command (owner, 2026-11-26)", () => {
  const base = { ...(JSON.parse(JSON.stringify(starterLike())) as CustomTool) };
  function starterLike(): CustomTool {
    return { version: 1, id: "", name: "T", description: "", notes: "", color: "orange", args: ["-i", "{input}", "-c:v", "libx264", "{output}"], outputExt: "mp4", trustedArgs: null, created: "", modified: "" } as CustomTool;
  }
  it("asked once: the confirmed command isn't asked again; a changed command is", () => {
    expect(confirmedInEditor(base, null)).toBe(false);
    const answer = JSON.stringify(base.args);
    expect(confirmedInEditor(base, answer)).toBe(true);
    expect(confirmedInEditor({ ...base, args: [...base.args.slice(0, -1), "-crf", "20", "{output}"] }, answer)).toBe(false);
  });
  it("a saved tool's own confirmation of the same command counts", () => {
    expect(confirmedInEditor({ ...base, trustedArgs: JSON.stringify(base.args) }, null)).toBe(true);
  });
  it("saving with the confirmed command keeps the answer; another command doesn't", () => {
    const answer = JSON.stringify(base.args);
    expect(keepsConfirmation({ ...base, id: "x" }, answer)).toBe(true);
    expect(keepsConfirmation({ ...base, id: "x", args: ["-i", "{input}", "{output}"] }, answer)).toBe(false);
    expect(keepsConfirmation({ ...base, id: "x" }, null)).toBe(false);
    expect(keepsConfirmation({ ...base, id: "x", trustedArgs: answer }, answer)).toBe(false); // already kept
  });
});

describe("Test 30 seconds results are deleted when the app closes (owner, 2026-11-26)", () => {
  it("every result goes; the reused 1-second clip stays", () => {
    expect(testFolderLeftovers(["_test-clip-1s.mkv", "MYTOOL_ep_test.mp4", "MYTOOL_ep_test (2).mp4", "x.png"])).toEqual([
      "MYTOOL_ep_test.mp4",
      "MYTOOL_ep_test (2).mp4",
      "x.png",
    ]);
    expect(testFolderLeftovers(["_TEST-CLIP-1S.MKV"])).toEqual([]);
    expect(testFolderLeftovers([])).toEqual([]);
  });
});
