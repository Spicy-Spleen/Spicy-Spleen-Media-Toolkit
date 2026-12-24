import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { describe, expect, it } from "vitest";
import { OPTION_INFO, optionInfo } from "./commandOptions";
import {
  applyToArgs,
  applyToText,
  checkFormat,
  encoderChoices,
  lex,
  parseRows,
  rowControl,
  rowNotes,
  rowsOfArgs,
  setOutputExt,
  setRowValue,
  visibleRows,
  type CommandRow,
} from "./commandRows";
import { quoteArg, tokenize, type CustomTool } from "./customTools";
import { STARTER_TOOLS } from "./starterTools";

/** The editor's text for a tool (same as MyToolsScreen's commandOf). */
const commandOf = (args: string[]) => `ffmpeg ${args.map(quoteArg).join(" ")}`;

/**
 * Round trip with no edits: every character outside the rows is a space or a line continuation,
 * the rows and gaps put back together give the text, no change gives the same text, and the
 * values are exactly what the app's own reader (tokenize) gets.
 */
function expectRoundTrip(text: string, bat = false): CommandRow[] {
  const rows = parseRows(text, { bat });
  let rebuilt = "";
  let at = 0;
  for (const r of rows) {
    const gap = text.slice(at, r.start);
    expect(gap.replace(/[\^`\\]?\r?\n/g, "").trim()).toBe("");
    rebuilt += gap + text.slice(r.start, r.end);
    at = r.end;
  }
  expect(text.slice(at).replace(/[\^`\\]?\r?\n/g, "").trim()).toBe("");
  rebuilt += text.slice(at);
  expect(rebuilt).toBe(text);
  expect(applyToText(text, [], { bat }).result).toBe(text);
  expect(lex(text, bat).map((t) => t.value)).toEqual(tokenize(text, bat));
  return rows;
}

/** The raw text of each `"%FFMPEG%" ...` command in a BAT, continuation lines included, as written. */
function batCommands(file: string): string[] {
  const text = fs.readFileSync(path.join(__dirname, "../../test/fixtures/bat", file), "utf8");
  const lines = text.split(/(?<=\n)/);
  const out: string[] = [];
  for (let i = 0; i < lines.length; i++) {
    if (!/^\s*"%FFMPEG%"\s/.test(lines[i]) || /-version\b/.test(lines[i])) continue;
    let cmd = "";
    let k = i;
    for (; k < lines.length; k++) {
      cmd += lines[k];
      if (!/\^\r?\n$/.test(lines[k])) break;
    }
    out.push(cmd.replace(/\r?\n$/, "").trim());
    i = k;
  }
  return out;
}

describe("round trip with no edits", () => {
  it("every starter tool", () => {
    for (const tool of STARTER_TOOLS) {
      const rows = expectRoundTrip(commandOf(tool.args));
      expect(rows.some((r) => r.kind === "raw")).toBe(false);
      expect(rows.find((r) => r.kind === "input")).toMatchObject({ value: "{input}", locked: true });
      expect(rows[rows.length - 1]).toMatchObject({ kind: "output", value: "{output}", locked: true });
      // The argument list reads the same way.
      expect(rowsOfArgs(tool.args).map((r) => [r.kind, r.option, r.value])).toEqual(rows.slice(1).map((r) => [r.kind, r.option, r.value]));
    }
  });

  // The owner's own saved tools on this PC (skipped where there are none, e.g. another PC).
  const toolsDir = path.join(process.env.APPDATA ?? path.join(os.homedir(), "AppData", "Roaming"), "SpicySpleen", "tools");
  const saved = fs.existsSync(toolsDir) ? fs.readdirSync(toolsDir).filter((f) => f.endsWith(".json")) : [];
  it.skipIf(saved.length === 0)(`every saved custom tool (${saved.length} in ${toolsDir})`, () => {
    for (const f of saved) {
      const tool = JSON.parse(fs.readFileSync(path.join(toolsDir, f), "utf8")) as CustomTool;
      const rows = expectRoundTrip(commandOf(tool.args));
      expect(rows.some((r) => r.kind === "raw")).toBe(false);
    }
  });

  it("CPU_Cartoon.bat and CPU_Video.bat exactly as written (multi-line, ^ continuations)", () => {
    for (const bat of ["CPU_Cartoon.bat", "CPU_Video.bat"]) {
      const [cmd] = batCommands(bat);
      expect(cmd).toContain("^\r\n");
      const rows = expectRoundTrip(cmd, true);
      expect(rows[0]).toMatchObject({ kind: "program", value: '"%FFMPEG%"' });
      expect(rows.some((r) => r.kind === "raw")).toBe(false);
      expect(rows.find((r) => r.kind === "input")?.value).toBe("%a");
      expect(rows.find((r) => r.option === "-crf")?.value).toMatch(/^\d+$/);
      expect(rows[rows.length - 1].kind).toBe("output");
    }
  });

  it("every FFmpeg command in every reference BAT", () => {
    const dir = path.join(__dirname, "../../test/fixtures/bat");
    let n = 0;
    for (const f of fs.readdirSync(dir).filter((x) => x.endsWith(".bat"))) {
      for (const cmd of batCommands(f)) {
        expectRoundTrip(cmd, true);
        n++;
      }
    }
    expect(n).toBeGreaterThan(30);
  });
});

describe("reading rows", () => {
  it("quoted paths with spaces", () => {
    const text = 'ffmpeg -i {input} -i "D:\\My Music\\song 1.mp3" -map 0:v -map 1:a -c:v copy -shortest {output}';
    const rows = expectRoundTrip(text);
    const second = rows.filter((r) => r.kind === "input")[1];
    expect(second).toMatchObject({ value: "D:\\My Music\\song 1.mp3", locked: false, occurrence: 1 });
    const changed = setRowValue(text, second, "E:\\Other folder\\b.mp3");
    expect(changed).toBe(text.replace('"D:\\My Music\\song 1.mp3"', '"E:\\Other folder\\b.mp3"'));
  });

  it("repeated -map: each is its own row, in order, and changes only touch the one named", () => {
    const text = "ffmpeg -i {input} -map 0:v:0 -map 0:a? -map 0:s? -c copy {output}";
    const rows = expectRoundTrip(text);
    expect(rows.filter((r) => r.option === "-map").map((r) => [r.occurrence, r.value])).toEqual([
      [0, "0:v:0"],
      [1, "0:a?"],
      [2, "0:s?"],
    ]);
    expect(applyToText(text, [{ op: "set", option: "-map", occurrence: 1, value: "0:a:0" }]).result).toBe(
      "ffmpeg -i {input} -map 0:v:0 -map 0:a:0 -map 0:s? -c copy {output}",
    );
    expect(applyToText(text, [{ op: "remove", option: "-map", occurrence: 2 }]).result).toBe("ffmpeg -i {input} -map 0:v:0 -map 0:a? -c copy {output}");
    expect(applyToText(text, [{ op: "add", option: "-map", value: "0:t?" }]).result).toBe(
      "ffmpeg -i {input} -map 0:v:0 -map 0:a? -map 0:s? -map 0:t? -c copy {output}",
    );
  });

  it("an unknown option keeps its value and gets a plain text row", () => {
    const text = "ffmpeg -i {input} -c:v libx265 -x265-foo 7 -bf 4 -spatial-aq 1 {output}";
    const rows = expectRoundTrip(text);
    const unknown = rows.find((r) => r.option === "-x265-foo")!;
    expect(unknown).toMatchObject({ kind: "option", value: "7", info: undefined });
    expect(rowControl(unknown, rows, {}).type).toBe("text");
    expect(rows.find((r) => r.option === "-bf")?.value).toBe("4");
  });

  it("an unknown option followed by another option is read as on/off", () => {
    const rows = expectRoundTrip("ffmpeg -i {input} -my_switch -c copy {output}");
    expect(rows.find((r) => r.option === "-my_switch")?.kind).toBe("flag");
  });

  it("negative values (-map -0:s, -map_metadata -1) stay with their option", () => {
    const rows = expectRoundTrip("ffmpeg -i {input} -map 0 -map -0:s -map_metadata -1 {output}");
    expect(rows.filter((r) => r.kind === "option").map((r) => [r.option, r.value])).toEqual([
      ["-map", "0"],
      ["-map", "-0:s"],
      ["-map_metadata", "-1"],
    ]);
  });

  it("options before -i belong to reading that input", () => {
    const rows = expectRoundTrip("ffmpeg -ss 00:01:00 -i {input} -r 30 -t 10 {output}");
    expect(rows.find((r) => r.option === "-ss")).toMatchObject({ scope: "input", inputIndex: 0 });
    expect(rows.find((r) => r.option === "-r")?.scope).toBe("output");
  });

  it("the options the app controls keep their place but are not shown", () => {
    const text = "ffmpeg -hide_banner -y -i {input} -loglevel error -c copy {output}";
    const rows = expectRoundTrip(text);
    expect(rows.filter((r) => r.kind === "app").map((r) => r.option)).toEqual(["-hide_banner", "-y", "-loglevel"]);
    expect(visibleRows(rows).map((r) => r.option ?? r.kind)).toEqual(["-i", "-c", "output"]);
  });

  it("filters stay one text row each, however complex", () => {
    const text = 'ffmpeg -i {input} -vf "scale=1280:-2,fps=30" -af "loudnorm=I=-14:TP=-1, volume=2" -filter_complex "[0:v]split[a][b]" -x265-params "aq-mode=3:psy-rd=1" {output}';
    const rows = expectRoundTrip(text);
    for (const o of ["-vf", "-af", "-filter_complex", "-x265-params"]) {
      const r = rows.find((x) => x.option === o)!;
      expect(rowControl(r, rows, {}).type).toBe("text");
    }
    expect(rows.find((r) => r.option === "-af")?.value).toBe("loudnorm=I=-14:TP=-1, volume=2");
  });
});

describe("changing a row changes only its characters", () => {
  const text = 'ffmpeg   -i {input}  -c:v libx265 -crf 34\t-preset slow -tune animation  -vf "scale=1280:-2"  {output}';

  it("one value", () => {
    const rows = parseRows(text);
    const out = setRowValue(text, rows.find((r) => r.option === "-crf")!, "28");
    expect(out).toBe(text.replace("-crf 34", "-crf 28"));
    // Everything else, odd spacing and the tab included, is untouched.
    expect(out.length).toBe(text.length);
    for (let i = 0; i < text.length; i++) if (i < text.indexOf("34") || i > text.indexOf("34") + 1) expect(out[i]).toBe(text[i]);
  });

  it("a quoted value stays quoted; a new value with spaces gets quotes", () => {
    const rows = parseRows(text);
    const vf = rows.find((r) => r.option === "-vf")!;
    expect(setRowValue(text, vf, "scale=640:-2")).toBe(text.replace('"scale=1280:-2"', '"scale=640:-2"'));
    const preset = rows.find((r) => r.option === "-preset")!;
    expect(setRowValue(text, preset, "very slow")).toBe(text.replace("-preset slow", '-preset "very slow"'));
  });

  it("removing and adding", () => {
    expect(applyToText(text, [{ op: "remove", option: "-tune" }]).result).toBe(text.replace(" -tune animation", ""));
    expect(applyToText(text, [{ op: "add", option: "-movflags", value: "+faststart" }]).result).toBe(text.replace("  {output}", "  -movflags +faststart {output}"));
    expect(applyToText(text, [{ op: "add", option: "-ss", value: "10", scope: "input" }]).result).toBe(text.replace("-i {input}", "-ss 10 -i {input}"));
    expect(applyToText(text, [{ op: "add", option: "-an" }]).result).toBe(text.replace("  {output}", "  -an {output}"));
  });

  it("in a BAT: % is doubled and line breaks stay", () => {
    const [cmd] = batCommands("CPU_Cartoon.bat");
    const rows = parseRows(cmd, { bat: true });
    const crf = rows.find((r) => r.option === "-crf")!;
    const out = setRowValue(cmd, crf, "30");
    expect(out).toBe(cmd.slice(0, crf.valueToken!.start) + "30" + cmd.slice(crf.valueToken!.end));
    expect(out.split("\n").length).toBe(cmd.split("\n").length);
    const meta = applyToText(cmd, [{ op: "add", option: "-metadata", value: "comment=100%" }], { bat: true }).result;
    expect(meta).toContain("comment=100%%");
    expect(tokenize(meta, true)).toContain("comment=100%");
  });

  it("the same changes on an argument list", () => {
    const args = ["-i", "{input}", "-c:v", "libx265", "-crf", "34", "-map", "0:v", "-map", "0:a?", "{output}"];
    expect(applyToArgs(args, []).result).toBe(args);
    expect(
      applyToArgs(args, [
        { op: "set", option: "-crf", value: "30" },
        { op: "remove", option: "-map", occurrence: 1 },
        { op: "add", option: "-map", value: "0:s?" },
      ]).result,
    ).toEqual(["-i", "{input}", "-c:v", "libx265", "-crf", "30", "-map", "0:v", "-map", "0:s?", "{output}"]);
  });

  it("changes that no longer fit are reported, not guessed", () => {
    const r = applyToText("ffmpeg -i {input} -c copy {output}", [{ op: "remove", option: "-crf" }]);
    expect(r.result).toBe("ffmpeg -i {input} -c copy {output}");
    expect(r.problems).toHaveLength(1);
    // A value set on an option the command no longer has is added, and said so.
    const s = applyToText("ffmpeg -i {input} -c:v libx264 {output}", [{ op: "set", option: "-crf", value: "20" }]);
    expect(s.result).toBe("ffmpeg -i {input} -c:v libx264 -crf 20 {output}");
    expect(s.problems[0]).toMatch(/added instead/);
    expect(applyToText("ffmpeg -i {input} -an {output}", [{ op: "set", option: "-an", value: "1" }]).problems[0]).toMatch(/takes no value/);
  });
});

describe("commands that can't be read fully", () => {
  it("a pipe: the rest is one raw row, and the text still round-trips", () => {
    const text = 'ffmpeg -i {input} -c copy {output} | findstr "frame"';
    const rows = expectRoundTrip(text);
    const raw = rows[rows.length - 1];
    expect(raw).toMatchObject({ kind: "raw", value: '| findstr "frame"', locked: true });
    expect(rows.find((r) => r.kind === "output")?.value).toBe("{output}");
    // Rows before it can still be changed.
    expect(applyToText(text, [{ op: "set", option: "-c", value: "copy" }]).result).toBe(text);
  });

  it("a quote that is never closed", () => {
    const text = 'ffmpeg -i {input} -crf 20 -vf "scale=1280:-2 {output}';
    const rows = expectRoundTrip(text);
    // -vf loses its value to the broken quote, so both are shown as they are.
    expect(rows.filter((r) => r.kind === "raw").map((r) => r.value)).toEqual(["-vf", '"scale=1280:-2 {output}']);
    expect(applyToText(text, [{ op: "set", option: "-crf", value: "22" }]).result).toBe(text.replace("20", "22"));
  });

  it("a stray word and an option missing its value", () => {
    const rows = expectRoundTrip("ffmpeg -i {input} oops -c:v libx264 {output} -crf");
    // {output} is only the output when it comes last.
    expect(rows.filter((r) => r.kind === "raw").map((r) => r.value)).toEqual(["oops", "{output}", "-crf"]);
    expect(rows.some((r) => r.kind === "output")).toBe(false);
  });
});

describe("the option list", () => {
  it("every option in test/fixtures/command-options.md is on the list", () => {
    const doc = fs.readFileSync(path.join(__dirname, "../../test/fixtures/command-options.md"), "utf8");
    const listed = [...doc.matchAll(/^\| `(-[^`\s]+)`/gm)].map((m) => m[1]).filter((o) => !o.endsWith("…"));
    expect(listed.length).toBeGreaterThan(50);
    for (const o of listed) expect(optionInfo(o), o).toBeDefined();
  });

  it("explanations stay short", () => {
    for (const o of OPTION_INFO) expect(o.explain.split(/\s+/).length, o.option).toBeLessThanOrEqual(20);
  });

  it("stream specifiers and other spellings find the entry", () => {
    expect(optionInfo("-b:a:0")?.option).toBe("-b:a");
    expect(optionInfo("-vcodec")?.option).toBe("-c:v");
    expect(optionInfo("-c:a:1")?.option).toBe("-c:a");
    expect(optionInfo("-metadata:s:a:0")?.option).toBe("-metadata:s");
    expect(optionInfo("-disposition:a:0")?.option).toBe("-disposition");
    expect(optionInfo("-level:v")?.option).toBe("-level");
    expect(optionInfo("-foo")).toBeUndefined();
  });
});

describe("dropdowns", () => {
  const detected = { encoders: ["libx264", "libx265", "aac", "libopus", "hevc_nvenc", "hevc_amf", "mov_text"], gpu: { nvenc: { ok: true }, amf: { ok: false }, qsv: { ok: false } } };

  it("encoders: only those found in this FFmpeg, GPU ones only when the hardware test passed", () => {
    expect(encoderChoices("video", detected).map((c) => c.value)).toEqual(["copy", "libx264", "libx265", "hevc_nvenc"]);
    expect(encoderChoices("audio", detected).map((c) => c.value)).toEqual(["copy", "aac", "libopus"]);
    // Not tested yet: only copy (plus what the command already says, marked).
    expect(encoderChoices("video", {}, "hevc_amf")).toEqual([
      { value: "copy", label: "copy (no re-encode)" },
      { value: "hevc_amf", label: "hevc_amf (H.265, AMD)", notDetected: true },
    ]);
    // An encoder not on the list keeps its value as a choice.
    expect(encoderChoices("video", detected, "h264_vaapi").pop()).toEqual({ value: "h264_vaapi", label: "h264_vaapi", notDetected: true });
  });

  it("-preset, -tune and -rc follow the encoder; an unknown encoder gives a text box", () => {
    const control = (cmd: string, opt: string) => {
      const rows = parseRows(cmd);
      return rowControl(rows.find((r) => r.option === opt)!, rows, detected);
    };
    expect(control("ffmpeg -i {input} -c:v libx265 -preset slow {output}", "-preset").choices?.map((c) => c.value)).toContain("veryslow");
    expect(control("ffmpeg -i {input} -c:v hevc_nvenc -preset p5 {output}", "-preset").choices?.map((c) => c.value)).toEqual(["p1", "p2", "p3", "p4", "p5", "p6", "p7"]);
    expect(control("ffmpeg -i {input} -c:v hevc_nvenc -preset slow {output}", "-preset").choices?.map((c) => c.value)).toContain("slow"); // old name kept
    expect(control("ffmpeg -i {input} -c:v libx265 -tune animation {output}", "-tune").choices?.map((c) => c.value)).not.toContain("film");
    expect(control("ffmpeg -i {input} -c:v libx264 -tune film {output}", "-tune").choices?.map((c) => c.value)).toContain("stillimage");
    expect(control("ffmpeg -i {input} -c:v hevc_amf -rc cqp {output}", "-rc").choices?.map((c) => c.value)).toContain("cqp");
    expect(control("ffmpeg -i {input} -c:v h264_vaapi -preset slow {output}", "-preset").type).toBe("text");
    expect(control("ffmpeg -i {input} -preset slow {output}", "-preset").type).toBe("text");
    expect(control("ffmpeg -i {input} -c:v hevc_nvenc -c:v libx264 -preset slow {output}", "-preset").choices?.map((c) => c.value)).toContain("veryfast"); // last -c:v wins
  });

  it("fixed dropdowns keep a value that is not among the choices; numbers and toggles", () => {
    const rows = parseRows("ffmpeg -i {input} -b:a 112k -crf 20 -an {output}");
    expect(rowControl(rows.find((r) => r.option === "-b:a")!, rows, detected).choices?.pop()).toEqual({ value: "112k", label: "112k" });
    expect(rowControl(rows.find((r) => r.option === "-crf")!, rows, detected).type).toBe("number");
    expect(rowControl(rows.find((r) => r.option === "-an")!, rows, detected).type).toBe("toggle");
  });
});

describe("editor rules 4-6: quality options and hardware", () => {
  const gpu = { nvenc: { ok: true }, amf: { ok: false }, qsv: { ok: false } };
  const control = (cmd: string, opt: string, detected = {}) => {
    const rows = parseRows(cmd);
    return rowControl(rows.find((r) => r.option === opt)!, rows, detected);
  };

  it("quality numbers show the range for the command's encoder", () => {
    expect(control("ffmpeg -i {input} -c:v libx265 -crf 30 {output}", "-crf")).toEqual({ type: "number", hint: "H.265: about 20-34" });
    expect(control("ffmpeg -i {input} -c:v libx264 -crf 20 {output}", "-crf").hint).toBe("H.264: about 18-28");
    expect(control("ffmpeg -i {input} -c:v hevc_nvenc -cq 28 {output}", "-cq").hint).toMatch(/NVIDIA/);
  });

  it("a quality option the encoder ignores is warned about, never converted", () => {
    const text = "ffmpeg -i {input} -c:v hevc_nvenc -crf 28 {output}";
    const rows = parseRows(text);
    expect(rowNotes(rows).map((n) => n.text)).toEqual(["hevc_nvenc doesn't read -crf, so FFmpeg ignores it. Its quality option is -cq or -qp."]);
    // Changing the encoder leaves -crf exactly as written.
    const changed = applyToText(text, [{ op: "set", option: "-c:v", value: "libx265" }]).result;
    expect(changed).toBe("ffmpeg -i {input} -c:v libx265 -crf 28 {output}");
    expect(rowNotes(parseRows(changed))).toEqual([]);
    // Unknown encoder: no guess.
    expect(rowNotes(parseRows("ffmpeg -i {input} -c:v h264_vaapi -crf 28 {output}"))).toEqual([]);
  });

  it("GPU decoding only offers hardware that passed the test", () => {
    const cmd = "ffmpeg -hwaccel auto -i {input} {output}";
    expect(control(cmd, "-hwaccel").choices?.map((c) => c.value)).toEqual(["auto"]);
    expect(control(cmd, "-hwaccel", { gpu }).choices?.map((c) => c.value)).toEqual(["auto", "cuda", "d3d11va"]);
    // A value already in the command is kept.
    expect(control("ffmpeg -hwaccel qsv -i {input} {output}", "-hwaccel", { gpu }).choices?.map((c) => c.value)).toEqual(["auto", "cuda", "d3d11va", "qsv"]);
  });
});

describe("values FFmpeg rejects with some encoders (scripts/check-options.js)", () => {
  const detected = { encoders: ["libx264", "libx265", "libvpx-vp9", "prores_ks", "aac", "libmp3lame", "libopus"] };
  const choices = (cmd: string, opt: string) => {
    const rows = parseRows(cmd);
    return rowControl(rows.find((r) => r.option === opt)!, rows, detected).choices?.map((c) => c.value);
  };

  it("transparency and 10-bit colour formats only with encoders that take them", () => {
    expect(choices("ffmpeg -i {input} -c:v libx265 -pix_fmt yuv420p {output}", "-pix_fmt")).toEqual(["yuv420p", "yuv420p10le"]);
    expect(choices("ffmpeg -i {input} -c:v libvpx-vp9 -pix_fmt yuv420p {output}", "-pix_fmt")).toEqual(["yuv420p", "yuv420p10le", "yuva420p"]);
    expect(choices("ffmpeg -i {input} -c:v prores_ks -pix_fmt yuva444p10le {output}", "-pix_fmt")).toEqual(["yuva444p10le"]);
    expect(choices("ffmpeg -i {input} -c:v h264_nvenc -pix_fmt yuv420p {output}", "-pix_fmt")).toEqual(["yuv420p"]);
    // Unknown or no encoder: everything is offered.
    expect(choices("ffmpeg -i {input} -pix_fmt yuv420p {output}", "-pix_fmt")).toHaveLength(4);
  });

  it("MP3 has no 5.1, Opus has no 44100", () => {
    expect(choices("ffmpeg -i {input} -c:a libmp3lame -ac 2 {output}", "-ac")).toEqual(["1", "2"]);
    expect(choices("ffmpeg -i {input} -c:a libopus -ar 48000 {output}", "-ar")).toEqual(["48000"]);
    expect(choices("ffmpeg -i {input} -c:a aac -ar 48000 {output}", "-ar")).toEqual(["44100", "48000"]);
  });

  it("a value already in the command that doesn't fit stays, with a warning", () => {
    const rows = parseRows("ffmpeg -i {input} -c:a libopus -ar 44100 {output}");
    expect(choices("ffmpeg -i {input} -c:a libopus -ar 44100 {output}", "-ar")).toEqual(["48000", "44100"]);
    expect(rowNotes(rows).map((n) => n.text)).toEqual(["libopus can't use 44100: FFmpeg stops with an error or drops it."]);
  });
});

describe("notes and warnings", () => {
  const notesFor = (cmd: string, source?: { audioKbps?: number }) => {
    const rows = parseRows(cmd);
    return rowNotes(rows, source).map((n) => `${rows[n.row].option}: ${n.text}`);
  };

  it("-ss and -r say what their position means", () => {
    expect(notesFor("ffmpeg -ss 10 -r 24 -i {input} {output}")).toEqual([
      "-ss: Before -i: fast. Exact when re-encoding; with copy it may start slightly earlier.",
      "-r: Before -i: treats your file as this frame rate, ignoring its own timing; this can speed it up or slow it down.",
    ]);
    expect(notesFor("ffmpeg -i {input} -ss 10 -r 24 {output}")[0]).toMatch(/^-ss: After -i: reads from the start/);
  });

  it("-t with -to, maximum file size, audio bitrate above the source", () => {
    expect(notesFor("ffmpeg -i {input} -to 60 -t 10 {output}").join("\n")).toMatch(/ignores End at/);
    expect(notesFor("ffmpeg -i {input} -fs 50M {output}")[0]).toMatch(/cut off/);
    expect(notesFor("ffmpeg -i {input} -c:a aac -b:a 320k {output}", { audioKbps: 128 })).toEqual(["-b:a: Above your file's 128 kb/s: a bigger file, and it can't restore quality already lost."]);
    expect(notesFor("ffmpeg -i {input} -c:a aac -b:a 128k {output}", { audioKbps: 128 })).toEqual([]);
    expect(notesFor("ffmpeg -i {input} -stream_loop -1 {output}")[0]).toBe("-stream_loop: Only works before -i.");
  });
});

describe("output file type", () => {
  it("{output}: only the tool's file type changes, the text stays", () => {
    const text = "ffmpeg -i {input} -c copy {output}";
    expect(setOutputExt(text, ".MKV")).toEqual({ text, outputExt: "mkv" });
  });

  it("a real file name: only its extension's characters change", () => {
    const text = 'ffmpeg -i {input} -c copy "D:\\out\\my clip.mp4"';
    expect(setOutputExt(text, "mov")).toEqual({ text: 'ffmpeg -i {input} -c copy "D:\\out\\my clip.mov"', outputExt: "mov" });
  });

  it("codec and file type mismatches", () => {
    const check = (cmd: string, ext: string) => checkFormat(ext, parseRows(cmd)).map((p) => `${p.level}: ${p.text}`);
    expect(check("ffmpeg -i {input} -c:v libx264 -c:a aac {output}", "webm")).toEqual([
      "error: WebM holds only VP9, VP8 or AV1 video, not libx264.",
      "error: WebM holds only Opus or Vorbis audio, not aac.",
    ]);
    expect(check("ffmpeg -i {input} -c:v libvpx-vp9 -c:a libopus {output}", "webm")).toEqual([]);
    expect(check("ffmpeg -i {input} -c:v libx264 -c:s srt {output}", "mp4")[0]).toBe("error: MP4 can't hold SRT subtitles as they are; convert them to mov_text.");
    expect(check("ffmpeg -i {input} -c copy {output}", "mp4")[0]).toMatch(/^note: Copying subtitles into MP4/);
    expect(check("ffmpeg -i {input} -c:v libx264 -c:s mov_text {output}", "mkv")[0]).toMatch(/MKV can't hold MP4 text/);
    expect(check("ffmpeg -i {input} -vn -c:a libmp3lame {output}", "mp3")).toEqual([]);
    expect(check("ffmpeg -i {input} -c:a aac {output}", "mp3")[0]).toMatch(/can't hold aac/);
    expect(check("ffmpeg -i {input} -c:v prores_ks {output}", "mp4")[0]).toMatch(/ProRes goes in MOV/);
    expect(check("ffmpeg -i {input} -c:v prores_ks -c:a pcm_s16le {output}", "mov")).toEqual([]);
  });
});
