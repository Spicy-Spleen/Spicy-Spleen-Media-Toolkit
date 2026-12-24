// Test helper: pulls the FFmpeg arguments out of an original BAT file, so recipe tests compare
// against the BAT's own text rather than a hand-copied list.

import * as fs from "node:fs";
import * as path from "node:path";

export const IN = "<INPUT>";
/** The second input of two-input BATs (Replace_Audio_In_MP4: the typed audio path). */
export const IN2 = "<INPUT2>";

/** How the BATs name their input file: loop variables, drag-and-drop %~1, or variables set from them. */
const INPUT_TOKENS = new Set(["%%a", "%%~fA", "%%F", "%~1", "%~f1", "%INPUT%", "%VIDEO%", "%SOURCE%", "%INPUT_FILE%"]);
const SECOND_INPUT_TOKENS = new Set(["%AUDIO%"]);

/**
 * Finds the `"%FFMPEG%" ...` command, joins `^` continuation lines, fills in `set "VAR=value"`
 * variables (the Radeon BATs use them), splits it into arguments the way cmd does for this
 * simple case (double quotes group, no escapes), replaces the loop variable %%a with IN,
 * drops `-y` (overwrite without asking, which the app never does) and the output argument.
 */
export function batFfmpegArgs(batFile: string, nth = 0): { args: string[]; output: string; hadOverwriteFlag: boolean } {
  const text = fs.readFileSync(path.join(__dirname, "fixtures", "bat", batFile), "utf8");
  const lines = text.split(/\r?\n/);

  const vars: Record<string, string> = {};
  for (const l of lines) {
    // set "NAME=value" and set NAME=value (not set /a or set /p, which compute or ask at run time)
    const m = /^\s*set\s+"([A-Z_]+)=([^"]*)"\s*$/i.exec(l) ?? /^\s*set\s+([A-Z_]+)=(\S*)\s*$/i.exec(l);
    if (m && m[1] !== "FFMPEG" && m[1] !== "FFPROBE") vars[m[1].toUpperCase()] = m[2];
  }

  // The nth "%FFMPEG%" command that runs a conversion (not "-version" checks).
  const starts = lines.flatMap((l, i) => (l.trim().startsWith('"%FFMPEG%"') && !/-version\b/.test(l) ? [i] : []));
  const start = starts[nth] ?? -1;
  if (start < 0) throw new Error(`No "%FFMPEG%" command in ${batFile}`);
  let cmd = "";
  for (let i = start; i < lines.length; i++) {
    const line = lines[i].trim();
    if (line.endsWith("^")) cmd += line.slice(0, -1) + " ";
    else {
      cmd += line;
      break;
    }
  }
  // Fill variables until nothing changes (OFFSET_X=TILE_W + GAP style chains are set /a, left as is).
  for (let i = 0; i < 3; i++) cmd = cmd.replace(/%([A-Z_]+)%/gi, (whole, name: string) => vars[name.toUpperCase()] ?? whole);

  const tokens: string[] = [];
  const re = /"([^"]*)"|(\S+)/g;
  for (let m = re.exec(cmd); m; m = re.exec(cmd)) tokens.push(m[1] ?? m[2]);

  tokens.shift(); // "%FFMPEG%"
  while (tokens.length && /^\d?>/.test(tokens[tokens.length - 1])) tokens.pop(); // ">nul 2>&1"
  const output = tokens.pop()!;
  const hadOverwriteFlag = tokens.includes("-y");
  return {
    args: tokens
      .filter((t) => t !== "-y")
      .map((t) => (INPUT_TOKENS.has(t) ? IN : SECOND_INPUT_TOKENS.has(t) ? IN2 : t)),
    output,
    hadOverwriteFlag,
  };
}

/** Flags that are about audio, subtitles, mapping, metadata or the container, not the picture. */
const NON_VIDEO_FLAGS = new Set([
  "-i", "-map", "-c:a", "-b:a", "-ac", "-ar", "-af", "-c:s", "-map_metadata", "-map_chapters", "-movflags",
]);
const NON_VIDEO_SWITCHES = new Set(["-sn", "-dn", "-an"]);

/**
 * The video settings only (codec, quality, preset, tuning, pixel format), in order.
 * The owner's decision: each BAT is the reference for its encoder's VIDEO settings; audio and
 * subtitle handling is unified across encoders instead of copying each BAT's differences.
 */
export function videoArgs(args: string[]): string[] {
  const out: string[] = [];
  for (let i = 0; i < args.length; i++) {
    if (NON_VIDEO_SWITCHES.has(args[i])) continue;
    if (NON_VIDEO_FLAGS.has(args[i])) {
      i++;
      continue;
    }
    out.push(args[i]);
  }
  return out;
}

/**
 * docs/34 C1, on purpose different from the BATs: HEVC in MP4 is written as "hvc1" so Apple's players open it. This is
 * the BAT's command with exactly that added, and nothing else.
 */
export function plusAppleTag(args: string[]): string[] {
  const at = args.indexOf("-movflags");
  return at < 0 ? [...args, "-tag:v", "hvc1"] : [...args.slice(0, at), "-tag:v", "hvc1", ...args.slice(at)];
}

/**
 * docs/35, on purpose different from the BATs: NVIDIA's measured quality number and the CPU's 30 Mb/s limit. This is the
 * BAT's command with exactly those two changes. Other encoders' commands come back as they are.
 */
export function plusNvidiaSteps(args: string[], cq: number): string[] {
  const at = args.indexOf("-cq");
  return at < 0 ? args : [...args.slice(0, at + 1), String(cq), "-maxrate", "30M", "-bufsize", "30M", ...args.slice(at + 2)];
}
