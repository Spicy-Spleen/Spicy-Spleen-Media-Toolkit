// Command rows for the My Tools editor (stage 5a, engine only, no screens yet).
//
// A command is split into rows: one per option (with its value), on/off flags, the {input} and
// {output} parts (locked), and "raw" rows for anything that can't be read with confidence.
// Every row remembers WHERE it is in the original text. A change rewrites only those characters:
// the text is never rebuilt from the pieces, so spacing, quotes, escapes, line breaks, order,
// repeated options and unknown options all survive untouched. With no change, the text comes
// back exactly as it was.
//
// The same grouping also works on an argument list (a tool's JobSpec.args): positions are then
// list indexes. cardChanges.ts uses that for the "advanced changes" stored on tool cards.

import { APP_FLAGS, APP_WITH_VALUE, AUDIO_ENCODERS, ENCODER_SPECIFIC, fitsEncoder, GPU_ENCODER_OF, HWACCEL_NEEDS, OUTPUT_ONLY, KNOWN_FLAGS, QUALITY_HINTS, QUALITY_OPTIONS, SUBTITLE_ENCODERS, VIDEO_ENCODERS, WHOLE_TEXT, optionInfo, streamKindOf, type Choice, type OptionInfo, type ValueType } from "./commandOptions";
import { isFfmpegToken } from "./customTools";

// ---------------- tokens ----------------

export interface Token {
  /** The argument as FFmpeg receives it (quotes and escapes removed). */
  value: string;
  /** Position in the source: characters for text, list indexes for an argument list. */
  start: number;
  end: number;
  /** Written with quotes in the text. */
  quoted: boolean;
  /** A quote that is never closed (text only). */
  unterminated?: boolean;
}

const SHELL_TOKENS = new Set(["|", "||", "&", "&&", ">", ">>", "<", "2>", "2>&1", "1>", "2>>"]);

/** Line continuations: ^ (CMD/BAT), ` (PowerShell), \ (bash). They count as spaces. */
function continuationAt(s: string, i: number): number {
  const c = s[i];
  if (c !== "^" && c !== "`" && c !== "\\") return 0;
  if (s[i + 1] === "\n") return 2;
  if (s[i + 1] === "\r" && s[i + 2] === "\n") return 3;
  return 0;
}

/**
 * Splits text into tokens with their positions. Reads exactly like customTools.tokenize (double
 * quotes group, \" is a literal quote, line continuations are spaces; `bat` turns %% into % and
 * reads ^x as x outside quotes), so the values equal what the app would run.
 */
export function lex(text: string, bat = false): Token[] {
  const out: Token[] = [];
  let i = 0;
  const n = text.length;
  while (i < n) {
    const cont = continuationAt(text, i);
    if (cont) {
      i += cont;
      continue;
    }
    if (/\s/.test(text[i])) {
      i++;
      continue;
    }
    const start = i;
    let value = "";
    let quoted = false;
    let inQuotes = false;
    while (i < n) {
      const c = text[i];
      const contHere = continuationAt(text, i);
      if (contHere && !inQuotes) break;
      if (contHere && inQuotes) {
        // tokenize() turns it into a space even inside quotes.
        value += " ";
        i += contHere;
        continue;
      }
      if (bat && c === "%" && text[i + 1] === "%") {
        value += "%";
        i += 2;
      } else if (bat && !inQuotes && c === "^" && i + 1 < n) {
        value += text[i + 1];
        i += 2;
      } else if (c === "\\" && text[i + 1] === '"') {
        value += '"';
        i += 2;
      } else if (c === '"') {
        inQuotes = !inQuotes;
        quoted = true;
        i++;
      } else if (!inQuotes && /\s/.test(c)) {
        break;
      } else {
        value += c;
        i++;
      }
    }
    out.push({ value, start, end: i, quoted, ...(inQuotes ? { unterminated: true } : {}) });
  }
  return out;
}

/** An argument list as tokens: positions are indexes. */
export function tokensOfArgs(args: string[]): Token[] {
  return args.map((value, i) => ({ value, start: i, end: i + 1, quoted: false }));
}

// ---------------- rows ----------------

export type RowKind =
  /** "ffmpeg" (and anything in front of it, e.g. a BAT's "for ... do"): locked, not shown. */
  | "program"
  /** Options the app sets itself (-y, -progress...): kept in place, never shown (docs/06). */
  | "app"
  /** -i and its file. {input} is locked; a second input's path can be edited. */
  | "input"
  /** The last part: {output} (or a file name). Locked; its file type is edited separately. */
  | "output"
  /** An option with a value. */
  | "option"
  /** An option without a value (on/off). */
  | "flag"
  /** A part the reader could not place with confidence: shown as one plain text row, kept as is. */
  | "raw";

export interface CommandRow {
  kind: RowKind;
  /** The option as written, e.g. "-c:v" ("-i" for inputs). */
  option?: string;
  /** The value as FFmpeg receives it. For raw rows: the original text of the part. */
  value?: string;
  optionToken?: Token;
  valueToken?: Token;
  /** Span of the whole row in the source. */
  start: number;
  end: number;
  /** Cannot be edited as a row (program, app, {input}, {output}, raw parts of a broken command). */
  locked: boolean;
  /** "input" = before an -i (applies to reading that input), "output" = applies to the new file. */
  scope: "input" | "output";
  /** Which -i an input-scope option belongs to (0 = first). */
  inputIndex?: number;
  /** Nth row (0-based) with this exact option spelling. */
  occurrence: number;
  /** The curated entry, when the option is on the list. */
  info?: OptionInfo;
  /** Raw rows: why the part could not be read. */
  reason?: string;
}

const looksLikeOption = (v: string) => v.length > 1 && v.startsWith("-") && !/^-[\d.]/.test(v);

/** True when an option never takes a value. */
function isFlag(option: string): boolean {
  if (KNOWN_FLAGS.has(option)) return true;
  const info = optionInfo(option);
  return !!info?.flag;
}

/** True when the option is known to take a value (so the next word is always its value). */
function knownToTakeValue(option: string): boolean {
  return option === "-i" || APP_WITH_VALUE.has(option) || (!!optionInfo(option) && !isFlag(option));
}

/**
 * Groups tokens into rows. `source` is the text the tokens came from (for raw rows' text); for
 * argument lists pass null.
 */
export function rowsOfTokens(tokens: Token[], source: string | null): CommandRow[] {
  const rows: CommandRow[] = [];
  const counts = new Map<string, number>();
  const occ = (option: string) => {
    const k = counts.get(option) ?? 0;
    counts.set(option, k + 1);
    return k;
  };
  const rawText = (a: Token, b: Token) => (source !== null ? source.slice(a.start, b.end) : tokens.slice(tokens.indexOf(a), tokens.indexOf(b) + 1).map((t) => t.value).join(" "));

  // Everything up to and including "ffmpeg" (e.g. a BAT's `for %%a in (*.mp4) do "%FFMPEG%"`).
  let i = 0;
  const ff = tokens.findIndex((t) => isFfmpegToken(t.value));
  if (ff >= 0 && tokens.slice(0, ff).every((t) => !looksLikeOption(t.value))) {
    rows.push({ kind: "program", value: rawText(tokens[0], tokens[ff]), start: tokens[0].start, end: tokens[ff].end, locked: true, scope: "output", occurrence: 0 });
    i = ff + 1;
  }

  // Where reading stops: a shell operator or a quote that is never closed. The rest is one raw row.
  let stop = tokens.length;
  let stopReason = "";
  for (let k = i; k < tokens.length; k++) {
    const t = tokens[k];
    if (t.unterminated) {
      stop = k;
      stopReason = "A quote here is never closed.";
      break;
    }
    if (!t.quoted && SHELL_TOKENS.has(t.value)) {
      stop = k;
      stopReason = `"${t.value}" belongs to the command prompt, not FFmpeg; the app can't run it.`;
      break;
    }
  }
  const last = stop - 1; // the output is the last token before the stop

  for (; i < stop; i++) {
    const t = tokens[i];
    const next = i + 1 < stop ? tokens[i + 1] : undefined;
    if (looksLikeOption(t.value)) {
      const option = t.value;
      if (isFlag(option)) {
        const app = APP_FLAGS.has(option);
        rows.push({ kind: app ? "app" : "flag", option, optionToken: t, start: t.start, end: t.end, locked: app, scope: "output", occurrence: occ(option), info: optionInfo(option) });
        continue;
      }
      const takesNext = next !== undefined && (knownToTakeValue(option) ? true : !looksLikeOption(next.value) && i + 1 !== last);
      if (!takesNext) {
        if (knownToTakeValue(option)) {
          rows.push({ kind: "raw", value: rawText(t, t), start: t.start, end: t.end, locked: true, scope: "output", occurrence: 0, reason: `${option} needs a value after it.` });
        } else {
          // An option we don't know, followed by another option: read it as on/off.
          rows.push({ kind: "flag", option, optionToken: t, start: t.start, end: t.end, locked: false, scope: "output", occurrence: occ(option) });
        }
        continue;
      }
      const v = next!;
      if (option === "-i") {
        rows.push({ kind: "input", option, value: v.value, optionToken: t, valueToken: v, start: t.start, end: v.end, locked: v.value === "{input}", scope: "input", occurrence: occ(option) });
      } else {
        const app = APP_WITH_VALUE.has(option);
        rows.push({ kind: app ? "app" : "option", option, value: v.value, optionToken: t, valueToken: v, start: t.start, end: v.end, locked: app, scope: "output", occurrence: occ(option), info: optionInfo(option) });
      }
      i++;
      continue;
    }
    if (i === last) {
      rows.push({ kind: "output", value: t.value, valueToken: t, start: t.start, end: t.end, locked: true, scope: "output", occurrence: 0 });
    } else {
      rows.push({ kind: "raw", value: rawText(t, t), start: t.start, end: t.end, locked: true, scope: "output", occurrence: 0, reason: "A word that is not an option or its value." });
    }
  }
  if (stop < tokens.length) {
    rows.push({ kind: "raw", value: rawText(tokens[stop], tokens[tokens.length - 1]), start: tokens[stop].start, end: tokens[tokens.length - 1].end, locked: true, scope: "output", occurrence: 0, reason: stopReason });
  }

  // Scope: options before an -i apply to reading that input.
  let inputNo = 0;
  let pending: CommandRow[] = [];
  for (const r of rows) {
    if (r.kind === "input") {
      for (const p of pending) {
        p.scope = "input";
        p.inputIndex = inputNo;
      }
      r.inputIndex = inputNo++;
      pending = [];
    } else if (r.kind === "option" || r.kind === "flag") pending.push(r);
  }
  return rows;
}

/** The rows of a command as typed or pasted (the editor's text). */
export function parseRows(text: string, opts: { bat?: boolean } = {}): CommandRow[] {
  return rowsOfTokens(lex(text, opts.bat), text);
}

/** The rows of an argument list (positions are indexes). */
export function rowsOfArgs(args: string[]): CommandRow[] {
  return rowsOfTokens(tokensOfArgs(args), null);
}

/** Rows the editor shows (not "ffmpeg" and not the options the app controls). */
export const visibleRows = (rows: CommandRow[]) => rows.filter((r) => r.kind !== "program" && r.kind !== "app");

// ---------------- writing a value back ----------------

/**
 * How a new value is written into the text. Keeps quotes when the old value had them; adds them
 * when needed. In BAT text, % becomes %%.
 */
export function encodeValue(value: string, opts: { bat?: boolean; quoted?: boolean } = {}): string {
  const v = opts.bat ? value.replace(/%/g, "%%") : value;
  const needsQuotes = value === "" || /[\s"&|<>^()]/.test(value) || !!opts.quoted;
  if (!needsQuotes) return v;
  if (/\\$/.test(value)) throw new Error("A value in quotes can't end with \\ (it would hide the closing quote).");
  return `"${v.replace(/"/g, '\\"')}"`;
}

// ---------------- changes ----------------

/** A "set" change with this option changes the output file type (tool cards, stage 5d). */
export const OUTPUT_CHANGE = "{output}";

/** One row-level change. Occurrences count rows with that exact option spelling, from 0. */
export type RowChange =
  | { op: "set"; option: string; occurrence?: number; value: string }
  | { op: "add"; option: string; value?: string; scope?: "input" | "output" }
  | { op: "remove"; option: string; occurrence?: number };

interface Plan {
  /** Positions in the source: replace [start, end) with the change's text. */
  start: number;
  end: number;
  kind: "value" | "remove" | "insertAfter" | "insertBefore";
  option?: string;
  value?: string;
  oldToken?: Token;
  order: number;
}

export interface ApplyResult<T> {
  result: T;
  /** Changes that did not apply as written (plain words), e.g. the option is no longer there. */
  problems: string[];
}

/** The setting a change is about, in plain words and quotes (“Audio bitrate”), else the option itself. */
const settingName = (option: string) => `“${optionInfo(option)?.name ?? option}”`;
/** "an audio bitrate setting" */
const aSetting = (option: string) => {
  const name = optionInfo(option)?.name;
  const lower = name ? name.charAt(0).toLowerCase() + name.slice(1) : option;
  return `${/^[aeiou]/i.test(lower) ? "an" : "a"} ${lower} setting`;
};
/**
 * Owner, 2026-11-25 (docs/10 M2): one template for every change that couldn't be applied:
 * "[Setting] wasn't changed: <why, in plain words>."
 */
export const CHANGE_PROBLEM = {
  input: (o: string) => `${settingName(o)} wasn't changed: a change can't add or remove an input file.`,
  missing: (o: string) => `${settingName(o)} wasn't changed: this command no longer has ${aSetting(o)}.`,
  yourFile: (o: string) => `${settingName(o)} wasn't changed: your file ({input}) can't be removed.`,
  noValue: (o: string) => `${settingName(o)} wasn't changed: it's an on/off setting and takes no value.`,
  locked: (o: string) => `${settingName(o)} wasn't changed: this part of the command is locked.`,
  added: (o: string) => `${settingName(o)} was added instead: this command no longer had ${aSetting(o)}.`,
  twice: (o: string) => `${settingName(o)} wasn't changed: another change already sets it.`,
};

/** Finds the row a set/remove change points at. */
export function findRow(rows: CommandRow[], option: string, occurrence = 0): CommandRow | undefined {
  return rows.find((r) => r.option === option && (r.kind === "option" || r.kind === "flag" || r.kind === "input") && r.occurrence === occurrence);
}

/** Where an added option goes: after the last row with the same option, else before {output}, else at the end. */
function insertionPoint(rows: CommandRow[], option: string, scope: "input" | "output", docEnd: number): Pick<Plan, "start" | "end" | "kind"> {
  const same = rows.filter((r) => r.option === option && r.scope === scope && (r.kind === "option" || r.kind === "flag"));
  if (same.length) {
    const r = same[same.length - 1];
    return { start: r.end, end: r.end, kind: "insertAfter" };
  }
  if (scope === "input") {
    const firstInput = rows.find((r) => r.kind === "input");
    if (firstInput) return { start: firstInput.start, end: firstInput.start, kind: "insertBefore" };
  }
  const out = rows.find((r) => r.kind === "output");
  if (out) return { start: out.start, end: out.start, kind: "insertBefore" };
  const tail = [...rows].reverse().find((r) => r.kind !== "raw") ?? rows[rows.length - 1];
  const at = tail ? tail.end : docEnd;
  return { start: at, end: at, kind: "insertAfter" };
}

function plan(rows: CommandRow[], changes: RowChange[], docEnd: number): { plans: Plan[]; problems: string[] } {
  const plans: Plan[] = [];
  const problems: string[] = [];
  changes.forEach((c, order) => {
    // The output file type ({output}) is not in the command text; buildWithChanges applies it.
    if (c.option === OUTPUT_CHANGE) return;
    if (c.option === "-i" && c.op !== "set") {
      problems.push(CHANGE_PROBLEM.input(c.option));
      return;
    }
    if (c.op === "add") {
      const scope = c.scope ?? (optionInfo(c.option)?.inputOnly ? "input" : "output");
      plans.push({ ...insertionPoint(rows, c.option, scope, docEnd), option: c.option, value: c.value, order });
      return;
    }
    const row = findRow(rows, c.option, c.occurrence ?? 0);
    if (c.op === "remove") {
      if (!row) problems.push(CHANGE_PROBLEM.missing(c.option));
      else if (row.kind === "input" && row.locked) problems.push(CHANGE_PROBLEM.yourFile(c.option));
      else plans.push({ start: row.start, end: row.end, kind: "remove", order });
      return;
    }
    // set
    if (row?.kind === "flag") {
      problems.push(CHANGE_PROBLEM.noValue(c.option));
    } else if (row?.valueToken) {
      if (row.locked) problems.push(CHANGE_PROBLEM.locked(c.option));
      else plans.push({ start: row.valueToken.start, end: row.valueToken.end, kind: "value", value: c.value, oldToken: row.valueToken, order });
    } else {
      // The tool no longer writes this option (e.g. for this file): add it instead.
      problems.push(CHANGE_PROBLEM.added(c.option));
      plans.push({ ...insertionPoint(rows, c.option, "output", docEnd), option: c.option, value: c.value, order });
    }
  });
  // Back to front, so earlier positions stay valid; at one position, later changes first so the
  // final order follows the order of the changes.
  plans.sort((a, b) => b.start - a.start || b.order - a.order);
  // Two changes touching the same characters can't both apply: the earlier change wins.
  const kept: Plan[] = [];
  for (const p of plans) {
    const clash = kept.find((q) => p.end > p.start && q.end > q.start && p.start < q.end && q.start < p.end);
    if (!clash) kept.push(p);
    else {
      problems.push(CHANGE_PROBLEM.twice(changes[Math.max(p.order, clash.order)].option));
      if (p.order < clash.order) kept.splice(kept.indexOf(clash), 1, p);
    }
  }
  plans.length = 0;
  plans.push(...kept.sort((a, b) => b.start - a.start || b.order - a.order));
  return { plans, problems };
}

/** Applies changes to command TEXT, touching only the characters of the affected rows. */
export function applyToText(text: string, changes: RowChange[], opts: { bat?: boolean } = {}): ApplyResult<string> {
  if (!changes.length) return { result: text, problems: [] };
  const rows = parseRows(text, opts);
  const { plans, problems } = plan(rows, changes, text.trimEnd().length);
  let s = text;
  for (const p of plans) {
    if (p.kind === "value") {
      s = s.slice(0, p.start) + encodeValue(p.value!, { bat: opts.bat, quoted: p.oldToken?.quoted }) + s.slice(p.end);
    } else if (p.kind === "remove") {
      // Remove the row and the spaces before it (or after it, at the start of a line).
      let a = p.start;
      let b = p.end;
      while (a > 0 && (s[a - 1] === " " || s[a - 1] === "\t")) a--;
      if (a === 0 || s[a - 1] === "\n") {
        a = p.start;
        while (b < s.length && (s[b] === " " || s[b] === "\t")) b++;
      }
      s = s.slice(0, a) + s.slice(b);
    } else {
      const piece = p.option! + (p.value !== undefined ? " " + encodeValue(p.value, { bat: opts.bat }) : "");
      s = p.kind === "insertAfter" ? s.slice(0, p.start) + " " + piece + s.slice(p.start) : s.slice(0, p.start) + piece + " " + s.slice(p.start);
    }
  }
  return { result: s, problems };
}

/** Applies changes to an ARGUMENT LIST (a tool's JobSpec.args), by list position. */
export function applyToArgs(args: string[], changes: RowChange[]): ApplyResult<string[]> {
  if (!changes.length) return { result: args, problems: [] };
  const rows = rowsOfArgs(args);
  const { plans, problems } = plan(rows, changes, args.length);
  const out = [...args];
  for (const p of plans) {
    if (p.kind === "value") out.splice(p.start, 1, p.value!);
    else if (p.kind === "remove") out.splice(p.start, p.end - p.start);
    else out.splice(p.start, 0, p.option!, ...(p.value !== undefined ? [p.value] : []));
  }
  return { result: out, problems };
}

/** Changes one row's value in the text: only that value's characters change. */
export function setRowValue(text: string, row: CommandRow, value: string, opts: { bat?: boolean } = {}): string {
  if (!row.valueToken || row.locked) throw new Error("This row has no value that can be changed.");
  return text.slice(0, row.valueToken.start) + encodeValue(value, { bat: opts.bat, quoted: row.valueToken.quoted }) + text.slice(row.valueToken.end);
}

// ---------------- the output file type ----------------

export const OUTPUT_TYPES = ["mp4", "mkv", "mov", "webm", "m4v", "avi", "ts", "gif", "mp3", "m4a", "aac", "wav", "flac", "opus", "ogg", "png", "jpg", "webp"];

/**
 * The file type of the output row. For {output} it is the tool's outputExt (kept outside the
 * text); for a file name it is the name's extension.
 */
export function outputExtOf(rows: CommandRow[], toolExt?: string): string {
  const out = rows.find((r) => r.kind === "output");
  if (!out?.value) return toolExt ?? "";
  if (out.value === "{output}") return toolExt ?? "";
  return /\.([A-Za-z0-9]{1,6})$/.exec(out.value)?.[1].toLowerCase() ?? "";
}

/**
 * Changes the output file type. With {output} only the tool's outputExt changes (the text stays);
 * with a file name, only its extension's characters change.
 */
export function setOutputExt(text: string, ext: string, opts: { bat?: boolean } = {}): { text: string; outputExt: string } {
  const clean = ext.replace(/^\./, "").toLowerCase();
  if (!/^[a-z0-9]{1,6}$/.test(clean)) throw new Error("A file type is 1-6 letters or digits, like mp4.");
  const out = parseRows(text, opts).find((r) => r.kind === "output");
  if (!out?.valueToken || out.value === "{output}") return { text, outputExt: clean };
  const raw = text.slice(out.valueToken.start, out.valueToken.end);
  const m = /\.([A-Za-z0-9]{1,6})("?)$/.exec(raw);
  if (!m) return { text, outputExt: clean };
  const at = out.valueToken.start + raw.length - m[0].length + 1;
  return { text: text.slice(0, at) + clean + text.slice(at + m[1].length), outputExt: clean };
}

// ---------------- what each row can be set to ----------------

/** What the app knows about the user's FFmpeg and hardware (settings: encoders, HardwareStatus). */
export interface Detected {
  /** Encoder names from `ffmpeg -encoders`; undefined or empty = not known yet. */
  encoders?: string[];
  /** GPU test results; GPU encoders are only offered when their test passed. */
  gpu?: Partial<Record<"nvenc" | "amf" | "qsv", { ok: boolean }>> | null;
}

export interface EncoderChoice {
  value: string;
  label: string;
  /** The command uses it, but the app has not found it in this FFmpeg/hardware. */
  notDetected?: boolean;
}

/**
 * Encoders the dropdown may offer: "copy", plus only encoders found in the user's FFmpeg; GPU
 * encoders also need a passed hardware test. The current value is always kept (marked when it
 * was not detected), so the row can show what the command says.
 */
export function encoderChoices(kind: "video" | "audio" | "subtitle", detected: Detected, current?: string): EncoderChoice[] {
  const list = kind === "video" ? VIDEO_ENCODERS : kind === "audio" ? AUDIO_ENCODERS : SUBTITLE_ENCODERS;
  const have = new Set(detected.encoders ?? []);
  const usable = (enc: string) => {
    if (enc === "copy") return true;
    if (!have.has(enc)) return false;
    const gpu = GPU_ENCODER_OF[enc];
    return !gpu || !!detected.gpu?.[gpu]?.ok;
  };
  const out: EncoderChoice[] = list.filter(([v]) => usable(v)).map(([value, label]) => ({ value, label }));
  if (current && !out.some((c) => c.value === current)) {
    const known = list.find(([v]) => v === current);
    out.push({ value: current, label: known ? known[1] : current, notDetected: !usable(current) });
  }
  return out;
}

/**
 * What a -map value picks: the input number and the path after it ("0:a:1" → ["a", "1"]; "0" →
 * []). Null when the app can't tell which kind of track it is (filter labels like "[out]", plain
 * track numbers like "0:1", metadata matches like "0:m:language:eng").
 */
export function mapTarget(value: string): { negative: boolean; input: string; path: string[] } | null {
  const negative = value.startsWith("-");
  const m = /^(\d+)(?::(.*))?$/.exec(value.replace(/^-/, "").replace(/\?$/, ""));
  if (!m) return null;
  const path = m[2] ? m[2].split(":").map((p) => (p === "V" ? "v" : p)) : [];
  if (path.length && !["v", "a", "s"].includes(path[0])) return null;
  return { negative, input: m[1], path };
}

/** True when map `a` takes in everything map `b` takes (same input, a's path is the start of b's). */
const mapCovers = (a: { input: string; path: string[] }, b: { input: string; path: string[] }) =>
  a.input === b.input && a.path.length <= b.path.length && a.path.every((p, i) => p === b.path[i]);

/**
 * Whether the command's -map rows take any track of a kind: true / false, or undefined when there
 * are no -map rows (FFmpeg then picks tracks itself) or one the app can't read.
 */
export function mapsSelect(rows: CommandRow[], kind: "v" | "a" | "s"): boolean | undefined {
  const maps = rows.filter((r) => r.kind === "option" && r.option === "-map" && r.scope === "output").map((r) => mapTarget(r.value ?? ""));
  if (!maps.length || maps.some((m) => m === null)) return undefined;
  const all = maps as NonNullable<ReturnType<typeof mapTarget>>[];
  const kindAll = (input: string) => ({ input, path: [kind] });
  return all.some((m) => !m.negative && (m.path.length === 0 || m.path[0] === kind) && !all.some((n) => n.negative && mapCovers(n, m.path.length ? m : kindAll(m.input))));
}

/** The encoder the command uses for a kind of track: the last -c:v (or -c) wins; "none" after -vn/-an/-sn. */
export function encoderOf(rows: CommandRow[], kind: "video" | "audio" | "subtitle"): string | undefined {
  const off = { video: "-vn", audio: "-an", subtitle: "-sn" }[kind];
  if (rows.some((r) => r.kind === "flag" && r.option === off)) return "none";
  let found: string | undefined;
  for (const r of rows) {
    if (r.kind !== "option" || r.scope !== "output" || !r.option) continue;
    const info = r.info;
    if (info?.option === "-c") found = r.value;
    else if (info && info.group === "codecs" && info.kind === kind) found = r.value;
  }
  return found;
}

export interface RowControl {
  type: ValueType;
  choices?: { value: string; label: string; notDetected?: boolean; recommended?: boolean }[];
  /** The dropdown also allows typing another value. */
  custom?: boolean;
  /** Typical range for a number, for the command's encoder. */
  hint?: string;
}

/**
 * How a row's value is edited. Unknown options, filters, and options whose choices depend on an
 * encoder the list doesn't know get a plain text box.
 */
export function rowControl(row: CommandRow, rows: CommandRow[], detected: Detected): RowControl {
  const info = row.info;
  if (row.kind === "flag") return { type: "toggle" };
  if (!info || info.wholeText || WHOLE_TEXT.has(row.option ?? "")) return { type: "text" };
  const withCurrent = (choices: Choice[], recommended = info.recommended) => {
    const list = choices.map(([value, label]) => ({ value, label, ...(value === recommended ? { recommended: true } : {}) }));
    if (row.value !== undefined && !list.some((c) => c.value === row.value)) list.push({ value: row.value, label: row.value });
    return list;
  };
  if (info.group === "codecs" && info.kind) {
    const kind = streamKindOf(row.option ?? "") ?? info.kind;
    // The recommended codec only on the list of its own kind (-c:v / -c:a, not -c:s).
    const rec = kind === info.kind ? info.recommended : undefined;
    return { type: "dropdown", choices: encoderChoices(kind, detected, row.value).map((c) => (c.value === rec ? { ...c, recommended: true } : c)) };
  }
  if (info.byEncoder) {
    const enc = encoderOf(rows, streamKindOf(row.option ?? "") ?? info.kind ?? "video");
    const group = enc ? info.byEncoder.find((g) => g.encoders.includes(enc)) : undefined;
    if (!group) return { type: "text" };
    return { type: "dropdown", choices: withCurrent(group.choices, group.recommended), custom: info.custom };
  }
  if (info.option === "-hwaccel") {
    // Only hardware this PC has passed the test for (rule 5); "auto" is always safe.
    const gpu = detected.gpu ?? {};
    const anyOk = Object.values(gpu).some((g) => g?.ok);
    const ok = ([v]: Choice) => {
      const need = HWACCEL_NEEDS[v];
      return need === null || (need === "any" ? anyOk : !!gpu[need]?.ok);
    };
    return { type: "dropdown", choices: withCurrent(info.choices!.filter(ok)), custom: info.custom };
  }
  if (QUALITY_OPTIONS[info.option]) {
    const enc = encoderOf(rows, "video");
    const hint = QUALITY_HINTS.find((h) => h.option === info.option && !!enc && h.encoders.includes(enc))?.hint ?? info.hint;
    return { type: "number", ...(hint ? { hint } : {}) };
  }
  if (info.type === "dropdown" && info.choices) {
    // Values that don't work with the command's encoder are left out (the current one stays).
    const enc = info.valueFit ? encoderOf(rows, info.group === "audio" ? "audio" : "video") : undefined;
    return { type: "dropdown", choices: withCurrent(info.choices.filter(([v]) => fitsEncoder(info, v, enc))), custom: info.custom };
  }
  return { type: info.type === "dropdown" ? "text" : info.type };
}

// ---------------- notes and warnings ----------------

export interface RowNote {
  /** Index into the rows list. */
  row: number;
  level: "note" | "warning";
  text: string;
}

/** Bitrate text ("192k", "192000", "0.2M") in kb/s; null when it isn't a number. */
export function kbps(v: string | undefined): number | null {
  const m = /^(\d+(?:\.\d+)?)([kKmM]?)$/.exec((v ?? "").trim());
  if (!m) return null;
  const n = parseFloat(m[1]);
  return m[2] === "" ? n / 1000 : /[mM]/.test(m[2]) ? n * 1000 : n;
}

/**
 * Position notes (-ss, -r before or after -i), fixed warnings (maximum file size) and warnings
 * that depend on other rows or on the source file (-t with -to; audio bitrate above the source).
 */
export function rowNotes(rows: CommandRow[], source?: { audioKbps?: number | null }): RowNote[] {
  const notes: RowNote[] = [];
  rows.forEach((r, i) => {
    const info = r.info;
    if (!info || (r.kind !== "option" && r.kind !== "flag")) return;
    const pos = r.scope === "input" ? info.inputNote : info.outputNote;
    if (pos) notes.push({ row: i, level: pos.startsWith("Only works") ? "warning" : "note", text: pos });
    if (info.warning) notes.push({ row: i, level: "warning", text: info.warning });
  });
  // -t and -to together (same scope): FFmpeg uses -t.
  for (const scope of ["input", "output"] as const) {
    const t = rows.findIndex((r) => r.kind === "option" && r.option === "-t" && r.scope === scope);
    const to = rows.findIndex((r) => r.kind === "option" && r.option === "-to" && r.scope === scope);
    if (t >= 0 && to >= 0) {
      const both = "Both Length (-t) and End at (-to) are set; FFmpeg uses Length and ignores End at.";
      notes.push({ row: to, level: "warning", text: both });
      notes.push({ row: t, level: "warning", text: both });
    }
  }
  // An option for another encoder (quality options, AMD -quality, GPU -rc): FFmpeg ignores it
  // (rule 6: warn, never convert).
  const venc = encoderOf(rows, "video");
  const known = !!venc && Object.values(ENCODER_SPECIFIC).some((list) => list.includes(venc));
  if (known) {
    rows.forEach((r, i) => {
      const opt = r.info?.option;
      if (r.kind !== "option" || !opt || !ENCODER_SPECIFIC[opt] || ENCODER_SPECIFIC[opt].includes(venc!)) return;
      const uses = QUALITY_OPTIONS[opt] ? Object.keys(QUALITY_OPTIONS).filter((q) => QUALITY_OPTIONS[q].includes(venc!)) : [];
      notes.push({
        row: i,
        level: "warning",
        text: `${venc} doesn't read ${opt}, so FFmpeg ignores it.${uses.length ? ` Its quality option is ${uses.join(" or ")}.` : ""}`,
      });
    });
  }
  // "copy" keeps a track as it is, so options that change it can't apply.
  for (const kind of ["video", "audio"] as const) {
    if (encoderOf(rows, kind) !== "copy") continue;
    const filters = kind === "video" ? ["-vf"] : ["-af"];
    const changers = kind === "video" ? ["-crf", "-cq", "-qp", "-global_quality", "-preset", "-tune", "-b:v", "-maxrate", "-bufsize", "-pix_fmt", "-profile:v", "-x265-params", "-g"] : ["-b:a", "-q:a", "-ar", "-ac"];
    rows.forEach((r, i) => {
      const opt = r.info?.option;
      if (r.kind !== "option" || !opt || r.scope !== "output") return;
      if (filters.includes(opt)) notes.push({ row: i, level: "warning", text: `The ${kind} is copied unchanged (copy), so it can't be filtered: FFmpeg stops with an error. Choose an encoder or remove this.` });
      else if (changers.includes(opt)) notes.push({ row: i, level: "warning", text: `The ${kind} is copied unchanged (copy), so FFmpeg ignores this.` });
    });
  }
  // Order (never rearranged, only warned): an output option before -i, anything after the output file.
  rows.forEach((r, i) => {
    const opt = r.info?.option;
    if ((r.kind === "option" || r.kind === "flag") && r.scope === "input" && opt && OUTPUT_ONLY.has(opt)) {
      notes.push({ row: i, level: "warning", text: "Before -i this applies to reading the input, not to the new file. Move it after -i." });
    }
  });
  const outAt = rows.findIndex((r) => r.kind === "raw" && (r.value === "{output}" || /\.[A-Za-z0-9]{2,5}"?$/.test(r.value ?? "")));
  if (outAt >= 0) {
    rows.forEach((r, i) => {
      if (i > outAt && (r.kind === "option" || r.kind === "flag")) notes.push({ row: i, level: "warning", text: "After the output file: FFmpeg ignores it. Move it before the output." });
    });
  }
  // A value that doesn't work with the command's encoder (checked with real FFmpeg).
  rows.forEach((r, i) => {
    const info = r.info;
    if (r.kind !== "option" || !info?.valueFit || r.value === undefined) return;
    const e = encoderOf(rows, info.group === "audio" ? "audio" : "video");
    if (!fitsEncoder(info, r.value, e)) notes.push({ row: i, level: "warning", text: `${e} can't use ${r.value}: FFmpeg stops with an error or drops it.` });
  });
  // Two -map rows that take the same track: FFmpeg writes it twice (e.g. "0" and "0:a:0").
  const mapRows = rows.map((r, i) => ({ r, i })).filter(({ r }) => r.kind === "option" && r.option === "-map" && r.scope === "output");
  const targets = mapRows.map(({ r }) => mapTarget(r.value ?? ""));
  const negatives = targets.filter((t) => t?.negative);
  mapRows.forEach(({ i }, j) => {
    const b = targets[j];
    if (!b || b.negative || negatives.some((n) => mapCovers(n!, b) || mapCovers(b, n!))) return;
    if (targets.slice(0, j).some((a) => a && !a.negative && (mapCovers(a, b) || mapCovers(b, a)))) {
      notes.push({ row: i, level: "warning", text: "Already included; the file will have it twice." });
    }
  });
  // A video command whose -map rows take no audio (and no -an saying so on purpose).
  if (mapRows.length && mapsSelect(rows, "v") === true && mapsSelect(rows, "a") === false && !rows.some((r) => r.kind === "flag" && r.option === "-an")) {
    notes.push({ row: mapRows[0].i, level: "note", text: "No audio track is included." });
  }
  // Audio bitrate above the source's.
  const src = source?.audioKbps;
  if (src && encoderOf(rows, "audio") !== "copy") {
    rows.forEach((r, i) => {
      if (r.kind !== "option" || r.info?.option !== "-b:a") return;
      const v = kbps(r.value);
      if (v !== null && v > src * 1.05) notes.push({ row: i, level: "warning", text: `Above your file's ${Math.round(src)} kb/s: a bigger file, and it can't restore quality already lost.` });
    });
  }
  return notes;
}

// ---------------- output type and codecs ----------------

export interface FormatProblem {
  level: "error" | "note";
  text: string;
}

const VP_AV1 = /^(libvpx|libvpx-vp9|libaom-av1|libsvtav1|librav1e|av1_nvenc|av1_amf|av1_qsv|vp8|vp9)$/;
const OPUS_VORBIS = /^(libopus|opus|libvorbis|vorbis)$/;
const PCM = /^pcm_/;

/**
 * Checks that the chosen codecs fit the output file type. Only codecs the command names are
 * checked; "copy" can't be checked without the source, so it gets a note instead.
 */
export function checkFormat(ext: string, rows: CommandRow[]): FormatProblem[] {
  const e = ext.toLowerCase();
  const v = encoderOf(rows, "video");
  const a = encoderOf(rows, "audio");
  const s = encoderOf(rows, "subtitle");
  const p: FormatProblem[] = [];
  const err = (text: string) => p.push({ level: "error", text });
  const note = (text: string) => p.push({ level: "note", text });
  const named = (c: string | undefined) => c !== undefined && c !== "none" && c !== "copy";
  const audioOnly = ["mp3", "m4a", "aac", "wav", "flac", "opus", "ogg"].includes(e);

  if (e === "webm") {
    if (named(v) && !VP_AV1.test(v!)) err(`WebM holds only VP9, VP8 or AV1 video, not ${v}.`);
    if (named(a) && !OPUS_VORBIS.test(a!)) err(`WebM holds only Opus or Vorbis audio, not ${a}.`);
    if (named(s) && s !== "webvtt") err(`WebM holds only WebVTT subtitles, not ${s}.`);
    if (v === "copy" || a === "copy") note("Copy works only if every chosen track is already WebM-ready: VP8, VP9 or AV1 video; Opus or Vorbis audio; WebVTT subtitles.");
  } else if (e === "mp4" || e === "m4v" || e === "mov") {
    const sName = s === "srt" || s === "subrip" ? "SRT" : s === "ass" || s === "ssa" ? "ASS" : null;
    if (named(s) && s !== "mov_text") err(sName ? `${e.toUpperCase()} can't hold ${sName} subtitles as they are; convert them to mov_text.` : `${e.toUpperCase()} holds only MP4 text subtitles (mov_text), not ${s}.`);
    if (s === "copy") note(`Copying subtitles into ${e.toUpperCase()} depends on their type; SRT and ASS need converting to mov_text.`);
    // Checked by muxing with real FFmpeg (scripts/check-options.js, "Format warnings"): PCM and
    // Vorbis do go into MP4 (and Vorbis into MOV), but M4V refuses PCM and MOV refuses Opus.
    if (e === "mp4" && named(a) && PCM.test(a!)) note("WAV (PCM) audio in MP4 works, but many players and editors won't play it; MOV or MKV is safer, or use AAC.");
    if (e === "m4v" && named(a) && PCM.test(a!)) err("M4V can't hold WAV (PCM) audio; use AAC, or save as MOV or MKV.");
    if (e !== "mov" && named(v) && /^prores/.test(v!)) err("ProRes goes in MOV, not MP4.");
    if (named(a) && /^(libvorbis|vorbis)$/.test(a!)) note(`Vorbis audio in ${e.toUpperCase()} works, but few players support it; AAC is safer.`);
    if (e === "mov" && named(a) && /^(libopus|opus)$/.test(a!)) err("MOV can't hold Opus audio; use AAC, or save as MP4 or MKV.");
  } else if (e === "mkv") {
    if (s === "mov_text") err("MKV can't hold MP4 text subtitles (mov_text); use srt or ass.");
  } else if (e === "avi") {
    if (named(s)) err("AVI can't hold SRT/ASS subtitles.");
    if (named(a) && /^(libopus|opus)$/.test(a!)) err("AVI can't hold Opus audio; use AAC or MP3.");
  } else if (e === "gif") {
    if (named(v) && v !== "gif") err(`A GIF file needs the gif encoder, not ${v}.`);
  }
  if (audioOnly) {
    const want: Record<string, RegExp> = {
      mp3: /^libmp3lame$/,
      m4a: /^(aac|alac|libfdk_aac)$/,
      aac: /^(aac|libfdk_aac)$/,
      wav: PCM,
      flac: /^flac$/,
      opus: /^(libopus|opus)$/,
      ogg: /^(libopus|opus|libvorbis|vorbis|flac)$/,
    };
    // WAV takes other codecs too (FFmpeg writes it), but players expect PCM there.
    if (named(a) && !want[e].test(a!)) {
      if (e === "wav") note(`A .wav file normally holds uncompressed audio (pcm_s16le); few players play ${a} in WAV.`);
      else if (e === "m4a" && a === "libmp3lame") err("A .m4a can't hold MP3 audio; use AAC or ALAC, or save as .mp3.");
      else err(`A .${e} file can't hold ${a} audio.`);
    }
    // M4A and FLAC accept a video track (FFmpeg writes it), so they get a note, not an error.
    // -map rows that take no video: nothing to say about video.
    const noVideo = v === "none" || mapsSelect(rows, "v") === false;
    const takesVideo = e === "m4a" || e === "flac";
    if (noVideo) {
      /* audio only already */
    } else if (takesVideo) note(e === "m4a" ? "M4A is meant for audio; add -vn to leave the video out." : "A .flac file is meant for audio; add -vn to leave the video out.");
    else if (e === "mp3" && /^(mjpeg|png)$/.test(v!)) {
      /* a cover picture: FFmpeg writes it (format check) */
    } else if (e === "mp3" && named(v)) err("An .mp3 can't hold a playable video (only cover art): remove the video codec or add -vn.");
    else if (named(v)) err(`A .${e} file holds sound only: remove the video codec or add -vn.`);
    else if (v === undefined) note(`A .${e} file holds sound only; add -vn if your file has video.`);
  }
  return p;
}
