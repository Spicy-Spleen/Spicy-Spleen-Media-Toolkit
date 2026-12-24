// "My Tools" (polish list, first feature after Milestone 7): the user's own FFmpeg commands as
// tools. A tool is FFmpeg's arguments with {input} where each file goes and {output} as the last
// argument; the app fills both, so it keeps its safety rules: it supplies the output name,
// writes to .partial, never overwrites (-y is removed, -n added), only ever runs ffmpeg.exe
// (with an argument list, no shell) and asks the user to confirm a command before its first run.
// Pure: parsing, the recipe adapter, the AI prompt and the failure report are all tested.

import type { JobSpec, Recipe } from "../recipes/types";
import { hvc1Copied } from "./hevcTag";

export const CUSTOM_TOOL_VERSION = 1;
export const CUSTOM_PREFIX = "custom:";

export interface CustomTool {
  version: number;
  id: string;
  name: string;
  /** One line, shown on the tool's card. */
  description: string;
  /** What this does and why (the user's own notes; also sent with "Ask an AI" and failure reports). */
  notes: string;
  /** A colour id from TOOL_COLORS. */
  color: string;
  /** FFmpeg's arguments (no "ffmpeg"), with "{input}" and, last, "{output}". */
  args: string[];
  /** Output file type, without the dot: "mp4", "mkv", "mp3"... */
  outputExt: string;
  /** The arguments the user confirmed with "Only run commands you understand or trust" (JSON). */
  trustedArgs?: string | null;
  /** Set on tools supplied with the app (starterTools.ts): the starter's id. Never imported. */
  starter?: string;
  created?: string;
  modified?: string;
}

// "silver" (docs/27 #9): the five other non-purple colors were all taken by the supplied cards.
export const TOOL_COLORS = ["orange", "blue", "green", "purple", "pink", "yellow", "silver"] as const;

/** Files a custom tool accepts: any common video, audio or picture file. */
export const CUSTOM_ACCEPTS = [
  "mp4", "mkv", "mov", "avi", "m4v", "webm", "wmv", "flv", "mpg", "mpeg", "ts", "mts", "m2ts", "vob", "3gp", "mxf", "ogv",
  "mp3", "m4a", "aac", "wav", "flac", "opus", "ogg", "mka", "ac3", "wma",
  "png", "jpg", "jpeg", "webp", "gif", "bmp", "tif", "tiff",
];

export const recipeIdOf = (tool: { id: string }) => `${CUSTOM_PREFIX}${tool.id}`;
export const isCustomRecipeId = (id: string) => id.startsWith(CUSTOM_PREFIX);

/** Short name used as the output prefix, e.g. "Deinterlace fix" → "Deinterlace_fix". */
/** Owner, 2026-11-25 (docs/10 M3): a pasted command that still has a BAT variable in it. */
const batVariable = (arg: string) => {
  const v = arg.match(/%~?[0-9a-z]+%?|%[A-Za-z_]+%|![A-Za-z_]+!/i)?.[0] ?? arg;
  return `This command still contains a Windows batch-file variable (${v}). Replace it with a fixed value before using it here.`;
};

export function toolPrefix(name: string): string {
  return (name.trim().replace(/[^A-Za-z0-9]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 24) || "MyTool");
}

/** True when the user has confirmed exactly these arguments. */
export function isTrusted(tool: CustomTool): boolean {
  return !!tool.trustedArgs && tool.trustedArgs === JSON.stringify(tool.args);
}

/**
 * In the editor (owner, 2026-11-26): "Only run commands you understand or trust" is asked once and
 * remembered until the command changes. `confirmedArgs` is the command confirmed while editing
 * (JSON), or null. A saved tool's own confirmation of the same command counts too.
 */
export function confirmedInEditor(tool: CustomTool, confirmedArgs: string | null): boolean {
  return isTrusted(tool) || (confirmedArgs !== null && confirmedArgs === JSON.stringify(tool.args));
}

/** After saving: keep the editor's answer when the tool was saved with that same command. */
export function keepsConfirmation(saved: CustomTool, confirmedArgs: string | null): boolean {
  return !isTrusted(saved) && confirmedArgs !== null && confirmedArgs === JSON.stringify(saved.args);
}

// ---------------- reading a pasted command ----------------

/**
 * Splits a Windows command line into arguments: double quotes group, \" is a quote inside quotes,
 * line continuations (^ in CMD/BAT, ` in PowerShell, \ in bash) join lines. `bat` also turns
 * BAT's %% into % and removes ^ escapes (^& → &).
 */
export function tokenize(text: string, bat = false): string[] {
  let s = text.replace(/\^\r?\n/g, " ").replace(/`\r?\n/g, " ").replace(/\\\r?\n/g, " ").replace(/\r?\n/g, " ");
  if (bat) s = s.replace(/%%/g, "%");
  const out: string[] = [];
  let cur = "";
  let started = false;
  let quoted = false;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (bat && !quoted && c === "^" && i + 1 < s.length) {
      cur += s[++i];
      started = true;
    } else if (c === "\\" && s[i + 1] === '"') {
      cur += '"';
      i++;
      started = true;
    } else if (c === '"') {
      quoted = !quoted;
      started = true;
    } else if (!quoted && /\s/.test(c)) {
      if (started) out.push(cur);
      cur = "";
      started = false;
    } else {
      cur += c;
      started = true;
    }
  }
  if (started) out.push(cur);
  return out;
}

const SHELL_TOKENS = new Set(["|", "||", "&", "&&", ">", ">>", "<", "2>", "2>&1", "1>", "2>>"]);
const DROP_FLAGS = new Set(["-y", "-n", "-hide_banner", "-nostats", "-stats"]);
const DROP_WITH_VALUE = new Set(["-progress", "-loglevel", "-v"]);
/** "ffmpeg", "ffmpeg.exe", a path ending in it, or a BAT variable like %FFMPEG%. */
export const isFfmpegToken = (t: string) => /(^|[\\/])ffmpeg(\.exe)?$/i.test(t.replace(/"/g, "")) || /^%[^%]*ffmpeg[^%]*%$/i.test(t);
const basename = (p: string) => p.split(/[\\/]/).pop() ?? p;
const extOf = (p: string) => {
  const m = /\.([A-Za-z0-9]{1,6})$/.exec(basename(p));
  return m ? m[1].toLowerCase() : "";
};

export interface ParsedCommand {
  /** Arguments with {input} and {output}; empty when `error` is set. */
  args: string[];
  outputExt: string;
  /** What the app changed, in plain words ("Removed -y: the app never overwrites files"). */
  changes: string[];
  /** Things to check (a second input stays fixed, a BAT variable is left...). */
  warnings: string[];
  error?: string;
}

/**
 * Turns a pasted FFmpeg command (or the arguments alone) into a tool command: removes "ffmpeg"
 * and the options the app sets itself, turns the first input into {input} and the output (the
 * last argument) into {output}. Every change is listed so the user can see what happened.
 */
export function parseCommand(text: string, opts: { bat?: boolean } = {}): ParsedCommand {
  const changes: string[] = [];
  const warnings: string[] = [];
  const fail = (error: string): ParsedCommand => ({ args: [], outputExt: "", changes, warnings, error });
  let t = tokenize(text, opts.bat);
  if (!t.length) return fail("Paste an FFmpeg command first.");

  // Shell syntax: the app runs FFmpeg directly, so anything after it would never run.
  const shellAt = t.findIndex((x) => SHELL_TOKENS.has(x));
  if (shellAt >= 0) {
    changes.push(`Removed "${t.slice(shellAt).join(" ")}": the app runs FFmpeg by itself, without a command prompt, so pipes, redirections and second commands can't be used.`);
    t = t.slice(0, shellAt);
  }
  const ff = t.findIndex(isFfmpegToken);
  if (ff > 0) {
    changes.push(`Removed '${t.slice(0, ff + 1).join(" ")}' from the start; the app runs FFmpeg itself.`);
    t = t.slice(ff + 1);
  } else if (ff === 0) {
    changes.push(`Removed '${t[0]}' from the start; the app runs FFmpeg itself.`);
    t = t.slice(1);
  } else if (t.length && !t[0].startsWith("-") && t[0] !== "{input}" && /^[^-].*\.(exe|bat|cmd|ps1|com)$/i.test(t[0])) {
    return fail(`Only FFmpeg commands can become tools; this one starts with "${t[0]}".`);
  }

  const kept: string[] = [];
  for (let i = 0; i < t.length; i++) {
    const a = t[i];
    if (DROP_FLAGS.has(a)) {
      if (a === "-y") changes.push("Removed -y (overwrite without asking): the app never overwrites files.");
      else if (a === "-n") changes.push("Removed -n: the app always adds it.");
      else changes.push(`Removed ${a}: the app sets FFmpeg's messages itself.`);
      continue;
    }
    if (DROP_WITH_VALUE.has(a) && i + 1 < t.length) {
      changes.push(`Removed ${a} ${t[i + 1]}: the app sets FFmpeg's messages and progress itself.`);
      i++;
      continue;
    }
    kept.push(a);
  }
  t = kept;

  const firstI = t.indexOf("-i");
  if (firstI < 0 || firstI + 1 >= t.length) return fail('No input found. An FFmpeg command reads its file after "-i", e.g. -i "video.mp4".');
  if (t[firstI + 1] !== "{input}") {
    changes.push(`Your input "${basename(t[firstI + 1])}" became {input}: each file you add takes its place.`);
    t[firstI + 1] = "{input}";
  }
  for (let i = firstI + 2; i < t.length - 1; i++) {
    if (t[i] === "-i") {
      const second = t[i + 1];
      if (/%~?[0-9a-z]|![a-z]/i.test(second)) warnings.push(batVariable(second));
      else warnings.push(`The second input "${basename(second)}" stays the same for every file.`);
    }
  }

  const last = t[t.length - 1];
  if (t.length < 3 || t.length - 1 <= firstI + 1) return fail("No output found. The last part of an FFmpeg command is the file it writes, e.g. \"result.mp4\".");
  if (last === "-" || /^(nul|NUL|\/dev\/null|pipe:.*)$/.test(last)) return fail("This command writes no file (its output is \"" + last + "\"). A tool has to write a file.");
  if (last.startsWith("-")) return fail(`The command ends with the option "${last}". The last part must be the file it writes.`);
  if (/%0?\d*d/.test(basename(last))) return fail("This command writes numbered pictures (like frame_%04d.png). Tools that write many files aren't supported yet.");
  let outputExt = "";
  if (last !== "{output}") {
    outputExt = extOf(last);
    if (!outputExt && t[t.length - 2]?.startsWith("-")) return fail(`The command ends with the option "${t[t.length - 2]} ${last}". The last part must be the file it writes, e.g. "result.mp4".`);
    if (!outputExt) return fail(`The output "${last}" has no file type (like .mp4). Add one so the app knows what to name the result.`);
    changes.push(`Your output "${basename(last)}" became {output}: the app names each result (never over an existing file) and the file type stays .${outputExt}.`);
    t[t.length - 1] = "{output}";
  }
  const middle = t.slice(0, -1);
  if (middle.includes("{output}")) return fail("{output} must be the last part of the command.");
  for (const a of middle) {
    if (/(^|[^%])%~?[0-9a-z]|%[A-Za-z_]+%|![A-Za-z_]+!/i.test(a) && !/%0?\d*d/.test(a) && a !== "{input}") {
      warnings.push(batVariable(a));
    }
  }
  // A second input that is a BAT variable is caught twice (as an input and in the middle): say it once.
  return { args: t, outputExt, changes, warnings: [...new Set(warnings)] };
}

/** The file type each sound codec belongs in, when a command makes only sound. */
const SOUND_TYPES: Record<string, string> = { libmp3lame: "mp3", aac: "m4a", pcm_s16le: "wav", flac: "flac", libopus: "opus" };

/**
 * docs/28 #3: a command that ends with a bare {output} says no file type. When it makes only sound (-vn) and its sound
 * codec is clear, this is the type it needs (an AI's MP3 command was saved as .mp4). Null when it isn't clear.
 */
export function soundOnlyType(args: string[]): { codec: string; ext: string } | null {
  if (args[args.length - 1] !== "{output}") return null;
  const out = args.slice(args.lastIndexOf("-i") + 2);
  if (!out.includes("-vn") || out.includes("-f")) return null;
  const codecs = new Set(out.filter((_, i) => /^(-acodec|-(c|codec)(:a(:\d+)?)?)$/.test(out[i - 1] ?? "")));
  const [codec] = codecs;
  return codecs.size === 1 && Object.hasOwn(SOUND_TYPES, codec) ? { codec, ext: SOUND_TYPES[codec] } : null;
}

export interface BatCommand {
  /** The BAT line (joined if it continued with ^), as written. */
  line: string;
  parsed: ParsedCommand;
}

/** Every FFmpeg command in a BAT file, ready to become a tool (the user picks one). */
export function commandsFromBat(text: string): BatCommand[] {
  const joined = text.replace(/\^\r?\n/g, " ").split(/\r?\n/);
  const out: BatCommand[] = [];
  for (const raw of joined) {
    const line = raw.trim();
    if (!line || /^(rem\b|::|echo\b|@?echo\b|set\b)/i.test(line)) continue;
    const tokens = tokenize(line, true);
    const at = tokens.findIndex(isFfmpegToken);
    if (at < 0 || !tokens.includes("-i")) continue;
    // The whole line goes to parseCommand: it already skips everything up to the ffmpeg token
    // ("for %%a in (*.mp4) do ...", "%FFMPEG%", a quoted path with spaces), as it reads quotes properly.
    out.push({ line, parsed: parseCommand(line, { bat: true }) });
  }
  return out;
}

// ---------------- running ----------------

const copiesVideo = (args: string[]) => args.some((a, i) => a === "-c:v" && args[i + 1] === "copy") && !args.includes("-tag:v");

/** The tool as a recipe, so it runs through the same file list, queue and safety rules as every tool. */
export function customRecipe(tool: CustomTool): Recipe {
  return {
    id: recipeIdOf(tool),
    section: "custom",
    name: tool.name,
    shortName: tool.name,
    summary: tool.description || "Your own FFmpeg command.",
    help: tool.notes,
    accepts: CUSTOM_ACCEPTS,
    inputMode: "batch",
    options: [],
    build(input, _o, probe): JobSpec[] {
      const job = buildCustomJob(tool, input.path);
      // Your own command runs exactly as written. Only a card supplied with the app that copies the picture gets Apple's
      // tag for an HEVC video (docs/34 C1), which a fixed command can't choose by itself.
      return [tool.starter && isTrusted(tool) ? { ...job, args: [...job.args, ...(copiesVideo(job.args) ? hvc1Copied(probe?.video, job.output.ext) : [])] } : job];
    },
  };
}

/** The job for one file: {input} filled in; {output} is the app's own name, added by the queue. */
export function buildCustomJob(tool: CustomTool, inputPath: string): JobSpec {
  const body = tool.args[tool.args.length - 1] === "{output}" ? tool.args.slice(0, -1) : tool.args;
  return {
    args: body.map((a) => a.split("{input}").join(inputPath)),
    output: { prefix: toolPrefix(tool.name), ext: tool.outputExt || "mp4" },
    // A custom command can change the frame rate or drop the video: measure progress by time.
    progress: { by: "time" },
  };
}

/** Length of "Test 30 seconds", in seconds. */
export const TEST_SECONDS = 30;

/**
 * Where "Test 30 seconds" starts in a file: about a third of the way in for files over 2 minutes
 * (past intros and titles), otherwise the start. Always the start when the command seeks by
 * itself (-ss) or doesn't read the file with a plain "-i {input}".
 */
export function testStart(tool: CustomTool, durationSec: number | null | undefined): number {
  const plainInput = tool.args.some((a, i) => a === "{input}" && tool.args[i - 1] === "-i");
  if (!plainInput || tool.args.includes("-ss")) return 0;
  return durationSec && durationSec > 120 ? Math.round(durationSec / 3) : 0;
}

/** The arguments for the test: -ss before the file's -i (when starting later), -t 30 as an output option. */
export function testArgs(tool: CustomTool, inputPath: string, startSec = 0): string[] {
  const args = buildCustomJob(tool, inputPath).args;
  const at = args.findIndex((a, i) => a === inputPath && args[i - 1] === "-i");
  const seek = startSec > 0 && at > 0 ? [...args.slice(0, at - 1), "-ss", String(startSec), ...args.slice(at - 1)] : args;
  return [...seek, "-t", String(TEST_SECONDS)];
}

/** Checks a tool before it is saved. Returns plain-language problems (empty = fine). */
export function validateTool(tool: CustomTool): string[] {
  const p: string[] = [];
  if (!tool.name.trim()) p.push("Give the tool a name.");
  if (!tool.args.includes("{input}") && !tool.args.some((a) => a.includes("{input}"))) p.push("The command needs {input} (after -i).");
  if (tool.args[tool.args.length - 1] !== "{output}") p.push("The command must end with {output}.");
  if (tool.args.slice(0, -1).some((a) => a.includes("{output}"))) p.push("{output} can only appear once, at the end.");
  if (!/^[a-z0-9]{1,6}$/i.test(tool.outputExt)) p.push("Choose the output file type (like mp4).");
  if (tool.args.some((a) => DROP_FLAGS.has(a) && (a === "-y"))) p.push("Remove -y: the app never overwrites files.");
  return p;
}

/** Reads a tool file (export/import). Returns null when it isn't one. Trust is never imported. */
export function readToolFile(data: unknown): CustomTool | null {
  const d = data as Partial<CustomTool> | null;
  if (!d || typeof d !== "object" || typeof d.name !== "string" || !Array.isArray(d.args) || !d.args.every((a) => typeof a === "string")) return null;
  return {
    version: CUSTOM_TOOL_VERSION,
    id: typeof d.id === "string" ? d.id : "",
    name: d.name.slice(0, 60),
    description: typeof d.description === "string" ? d.description.slice(0, 200) : "",
    notes: typeof d.notes === "string" ? d.notes.slice(0, 5000) : "",
    color: TOOL_COLORS.includes(d.color as (typeof TOOL_COLORS)[number]) ? (d.color as string) : "orange",
    args: d.args,
    outputExt: typeof d.outputExt === "string" ? d.outputExt : "mp4",
    trustedArgs: null,
  };
}

// ---------------- AI help and failure reports ----------------

/** True once the Command box holds a command (it reads a file with -i), and not the copied request itself. */
export const looksLikeCommand = (text: string): boolean => /(^|\s)-i\s/.test(text) && !text.includes("What I want:");

/** "Ask an AI": a prompt that explains the placeholders and rules, with the user's goal and current command. */
export function aiPrompt(tool: Pick<CustomTool, "name" | "description" | "notes" | "args" | "outputExt">): string {
  // The current command ends the way the answer should: with a file type, not a bare {output} (docs/28 #3).
  const args = tool.args.map((a, i) => (i === tool.args.length - 1 && a === "{output}" ? `output.${tool.outputExt || "mp4"}` : a));
  const cmd = args.length ? `ffmpeg ${args.map(quoteArg).join(" ")}` : "(none yet)";
  return [
    "I use Spicy Spleen Media Toolkit, a Windows app that runs FFmpeg commands I save as my own tools.",
    "Please write (or fix) ONE FFmpeg command for me, following these rules:",
    "- Write {input} where the input file goes (after -i). The app puts each of my files there.",
    "- End the command with output plus the right file type, for example output.mp4 or output.mp3. The app chooses the real name and folder.",
    "- Do not use -y or -n, pipes (|), redirections (>) or && : the app runs ffmpeg.exe directly, never a shell, and never overwrites files.",
    "- One output file per input file. No numbered picture sequences.",
    "- Explain in plain words what each part does.",
    "- If anything is unclear, ask me first.",
    "",
    `What I want: ${tool.description || tool.name || "(describe it here)"}`,
    tool.notes ? `My notes: ${tool.notes}` : "",
    `My current command (may be empty or wrong): ${cmd}`,
    tool.outputExt ? `Output file type now: .${tool.outputExt}` : "",
  ]
    .filter((l) => l !== "")
    .join("\n");
}

export function quoteArg(a: string): string {
  return a === "" || /[\s&|<>^%!()"';,=]/.test(a) ? `"${a.replace(/"/g, '\\"')}"` : a;
}

export interface FailureInfo {
  toolName: string;
  custom: boolean;
  notes?: string;
  inputPath: string;
  command: string;
  message: string | null;
  logTail: string;
  ffmpegVersion?: string | null;
}

/**
 * The Windows user name in any C:\Users\<name> path becomes <you>; the rest of the path stays, it can explain the error
 * (docs/32 #4). Also written with /, with \\, or with the colon escaped as inside a filter (C\:/Users/...).
 */
export function withoutUserName(text: string): string {
  return text.replace(/(?<![A-Za-z])([A-Za-z]\\*:[\\/]+Users[\\/]+)(?:[^\\/:*?"<>|\r\n]|\\+')+/gi, "$1<you>");
}

/** "Copy failure report": everything an AI assistant (or a person) needs to explain the failure. */
export function failureReport(f: FailureInfo): string {
  const text = [
    "An FFmpeg command run by Spicy Spleen Media Toolkit failed. Please explain in plain words what went wrong and how to fix the command.",
    f.custom ? "It is one of my own tools: {input} is where the app puts my file, and the app adds the output file itself (always the last argument). The app removes -y and adds -n (it never overwrites), and adds -hide_banner -progress pipe:1 -nostats for its progress bar." : "It is one of the app's built-in tools.",
    "",
    `Tool: ${f.toolName}${f.custom ? " (my own tool)" : ""}`,
    f.notes ? `My notes about it: ${f.notes}` : "",
    `File: ${basename(f.inputPath)}`,
    `What the app said: ${f.message ?? "(nothing)"}`,
    f.ffmpegVersion ? `FFmpeg version: ${f.ffmpegVersion}` : "",
    "",
    "Exact command:",
    f.command,
    "",
    "Last lines of FFmpeg's output:",
    f.logTail || "(none)",
  ]
    .filter((l, i, a) => l !== "" || (a[i - 1] ?? "") !== "")
    .join("\n");
  return withoutUserName(text);
}

/** The 1-second clip "Test command" runs on: made once in the test folder and reused. */
export const TEST_CLIP_NAME = "_test-clip-1s.mkv";

/**
 * What to delete from the test folder when the app closes or starts (owner, 2026-11-26): every
 * "Test 30 seconds" result, never the reused 1-second clip. Names only (the folder is the app's own).
 */
export function testFolderLeftovers(names: string[]): string[] {
  return names.filter((n) => n.toLowerCase() !== TEST_CLIP_NAME.toLowerCase());
}
