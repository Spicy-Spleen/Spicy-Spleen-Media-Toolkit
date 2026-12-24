// Advanced changes on tool cards (stage 5a, engine only).
//
// A card saved from Shrink (or any tool) keeps the tool's settings, as before, plus an optional
// list of row-level changes: set a value, add an option, remove an option. The tool still builds
// its command exactly as now (source bitrate limits, track choices, GPU encoder...), then the changes are
// applied to that command by position (commandRows.applyToArgs). A card with no changes builds
// exactly the command it always did.
//
// Two checks for the editor:
// - findOverrides: which changes replace something the tool wrote, and which of those the tool
//   chose automatically from the file (so the screen can warn).
// - changesFromEdit: turns an edited command back into row changes, or says the edit needs a
//   custom tool (reordering, rewritten filter text, changed inputs).

import { resolveOptions } from "../recipes/options";
import type { JobSpec, OptionValues, Recipe, RecipeInput } from "../recipes/types";
import type { ProbeInfo } from "./probe";
import { WHOLE_TEXT } from "./commandOptions";
import { applyToArgs, OUTPUT_CHANGE, rowsOfArgs, type CommandRow, type RowChange } from "./commandRows";
import { missingTrack } from "./commandEdit";
import { refitHvc1 } from "./hevcTag";

export type { RowChange } from "./commandRows";

/** What a card stores (UserPreset gains the optional `changes`). */
export interface CardSettings {
  options: OptionValues;
  changes?: RowChange[];
}

/**
 * The tool's jobs for one file with the card's changes applied. Without changes this returns
 * recipe.build's own result untouched. Problems (a change that no longer fits the command the
 * tool wrote for this file) are added to each job's warnings.
 */
export function buildWithChanges(recipe: Recipe, input: RecipeInput, options: OptionValues, probe: ProbeInfo | null, changes?: RowChange[]): JobSpec[] {
  const built = recipe.build(input, options, probe);
  const jobs =
    !changes || changes.length === 0
      ? built
      : built.map((job) => {
          if (job.nothing || job.native) return job;
          const { result, problems } = applyToArgs(job.args, changes);
          return problems.length ? { ...job, args: result, warnings: [...(job.warnings ?? []), ...problems] } : { ...job, args: result };
        });
  // The output file type, when the card changes it.
  const ext = outputExtChange(changes);
  const retyped = ext ? jobs.map((job) => (job.output.folder ? job : { ...job, output: { ...job.output, ext } })) : jobs;
  // HEVC's Apple tag follows a changed encoder or file type (H.264 with it fails).
  const ownTag = !!changes?.some((c) => c.option.startsWith("-tag"));
  const typed = changes?.length ? retyped.map((job) => (job.nothing || job.native ? job : { ...job, args: refitHvc1(job.args, job.output.ext, probe, ownTag) })) : retyped;
  // A file without a track the command needs (e.g. no video for -map 0:v:0) is skipped with a
  // plain reason instead of failing in FFmpeg. Jobs for files that have the tracks are untouched.
  return typed.map((job) => {
    if (job.nothing || job.native || job.needs?.length) return job;
    const missing = missingTrack(job.args, probe);
    return missing ? { ...job, nothing: missing } : job;
  });
}

/** The output file type a card's changes set, if any. */
export function outputExtChange(changes?: RowChange[]): string | undefined {
  const c = changes?.filter((x) => x.option === OUTPUT_CHANGE && x.op === "set").pop();
  return c && c.op === "set" ? c.value : undefined;
}

// ---------------- overrides ----------------

export interface Override {
  change: RowChange;
  /** "automatic": the tool chose this value from the file or the hardware; "tool": a value the tool wrote. */
  kind: "automatic" | "tool";
  /** Plain words for the warning. */
  text: string;
}

export interface AutomaticOption {
  option: string;
  reason: string;
}

const key = (r: CommandRow) => `${r.option}#${r.occurrence}`;

/**
 * Options the tool chose automatically for this file: those that come out differently when the
 * tool can't see the file (no scan), plus the tracks it picked by a rule (JobSpec.choices).
 * The caller may add others it knows about (e.g. a GPU encoder picked by the hardware test).
 */
export function automaticOptions(recipe: Recipe, input: RecipeInput, options: OptionValues, probe: ProbeInfo | null, extra: AutomaticOption[] = []): AutomaticOption[] {
  const out: AutomaticOption[] = [...extra];
  const add = (option: string, reason: string) => {
    if (!out.some((o) => o.option === option)) out.push({ option, reason });
  };
  const withFile = recipe.build(input, options, probe)[0];
  if (!withFile) return out;
  if (withFile.choices?.audio || withFile.choices?.subtitles) add("-map", "The tool picked the tracks by a rule for this file.");
  if (!probe) return out;
  let blind: JobSpec | undefined;
  try {
    blind = recipe.build(input, options, null)[0];
  } catch {
    blind = undefined;
  }
  if (!blind) return out;
  const a = rowsOfArgs(withFile.args).filter((r) => r.kind === "option" || r.kind === "flag");
  const b = new Map(rowsOfArgs(blind.args).filter((r) => r.kind === "option" || r.kind === "flag").map((r) => [key(r), r.value ?? ""]));
  for (const r of a) {
    if (!r.option) continue;
    if (!b.has(key(r)) || b.get(key(r)) !== (r.value ?? "")) add(r.option, "The tool chose this from your file (for example capped at your file's own value).");
  }
  return out;
}

/** Which changes replace a value the tool wrote, and which of those it chose automatically. */
export function findOverrides(baseArgs: string[], changes: RowChange[], automatic: AutomaticOption[] = []): Override[] {
  const rows = rowsOfArgs(baseArgs);
  const out: Override[] = [];
  for (const c of changes) {
    if (c.option === OUTPUT_CHANGE) continue;
    const auto = automatic.find((a) => a.option === c.option || c.option.startsWith(a.option + ":"));
    const present = rows.some((r) => r.option === c.option && (r.kind === "option" || r.kind === "flag"));
    if (c.op === "add") {
      // Adding a second value for a single-value option replaces the tool's (FFmpeg uses the last one).
      if (present && c.option !== "-map" && c.option !== "-metadata" && !c.option.startsWith("-metadata:") && !c.option.startsWith("-disposition")) {
        out.push({ change: c, kind: auto ? "automatic" : "tool", text: auto ? `${c.option} is chosen automatically by the tool. ${auto.reason} Adding another one overrides it.` : `The tool already sets ${c.option}; adding another one overrides it.` });
      }
      continue;
    }
    if (!present) continue;
    if (auto) out.push({ change: c, kind: "automatic", text: `${c.option} is chosen automatically by the tool. ${auto.reason} Your change overrides it for every file.` });
    else out.push({ change: c, kind: "tool", text: `${c.option} replaces the value the tool's settings wrote.` });
  }
  return out;
}

// ---------------- an edited command back into changes ----------------

export type EditResult = { ok: true; changes: RowChange[] } | { ok: false; needsCustomTool: string };

const rowKey = (r: CommandRow) => `${r.kind}\u0000${r.option ?? ""}\u0000${r.value ?? ""}`;

/** Longest common subsequence of two key lists: index pairs. */
function lcs(a: string[], b: string[]): [number, number][] {
  const n = a.length;
  const m = b.length;
  const t: number[][] = Array.from({ length: n + 1 }, () => new Array<number>(m + 1).fill(0));
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) t[i][j] = a[i] === b[j] ? t[i + 1][j + 1] + 1 : Math.max(t[i + 1][j], t[i][j + 1]);
  const pairs: [number, number][] = [];
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (a[i] === b[j]) {
      pairs.push([i, j]);
      i++;
      j++;
    } else if (t[i + 1][j] >= t[i][j + 1]) i++;
    else j++;
  }
  return pairs;
}

const sameArgs = (a: string[], b: string[]) => a.length === b.length && a.every((x, i) => x === b[i]);

/**
 * Turns an edit of a tool's command into row changes that can be stored on its card. Returns
 * needsCustomTool when the edit can't be stored that way: options moved to another place,
 * filter text (-vf, -af, -filter_complex, -x265-params) rewritten, inputs changed, or parts the
 * reader can't place. The changes are checked by applying them: they must give the edit exactly.
 */
export function changesFromEdit(baseArgs: string[], editedArgs: string[]): EditResult {
  if (sameArgs(baseArgs, editedArgs)) return { ok: true, changes: [] };
  const a = rowsOfArgs(baseArgs);
  const b = rowsOfArgs(editedArgs);
  if (b.some((r) => r.kind === "raw")) return { ok: false, needsCustomTool: "Part of the edited command can't be read as options." };
  const pairs = lcs(a.map(rowKey), b.map(rowKey));
  const keptA = new Set(pairs.map(([i]) => i));
  const keptB = new Set(pairs.map(([, j]) => j));
  const removed = a.map((r, i) => ({ r, i })).filter(({ i }) => !keptA.has(i));
  const added = b.map((r, j) => ({ r, j })).filter(({ j }) => !keptB.has(j));

  // The gap (between two kept rows) each unmatched row sits in: a removed and an added row with
  // the same option in the same gap is a changed value.
  const gapA = (i: number) => pairs.filter(([pi]) => pi < i).length;
  const gapB = (j: number) => pairs.filter(([, pj]) => pj < j).length;

  const changes: RowChange[] = [];
  const usedAdded = new Set<number>();
  for (const { r, i } of removed) {
    if (r.kind === "input" || r.kind === "output" || r.kind === "program" || r.kind === "raw") {
      return { ok: false, needsCustomTool: r.kind === "input" ? "The inputs changed." : "A locked part of the command changed." };
    }
    const match = added.find(({ r: x, j }) => !usedAdded.has(j) && x.option === r.option && x.kind === r.kind && gapB(j) === gapA(i));
    if (match && r.kind === "option") {
      usedAdded.add(match.j);
      if (WHOLE_TEXT.has(r.option!)) return { ok: false, needsCustomTool: /^-(vf|filter:v|af|filter:a|filter_complex|lavfi)$/.test(r.option!) ? `The ${r.option} filter text was rewritten. Filters are stored as a whole, so this needs a custom tool.` : `The ${r.option} text was rewritten. It is stored as a whole, so this needs a custom tool.` };
      changes.push({ op: "set", option: r.option!, occurrence: r.occurrence, value: match.r.value ?? "" });
    } else {
      changes.push({ op: "remove", option: r.option!, occurrence: r.occurrence });
    }
  }
  for (const { r, j } of added) {
    if (usedAdded.has(j)) continue;
    if (r.kind === "input" || r.kind === "output" || r.kind === "program") return { ok: false, needsCustomTool: r.kind === "input" ? "An input was added." : "A locked part of the command changed." };
    changes.push({ op: "add", option: r.option!, ...(r.kind === "option" ? { value: r.value ?? "" } : {}), scope: r.scope });
  }
  const check = applyToArgs(baseArgs, changes);
  if (check.problems.length || !sameArgs(check.result, editedArgs)) {
    return { ok: false, needsCustomTool: "Options were moved or reordered. A tool card can only change, add or remove options, so this needs a custom tool." };
  }
  return { ok: true, changes };
}

// ---------------- cards in the editor and the queue (stage 5b) ----------------

/** Stands for each file in a card's command (the editor shows it as the "your file" chip). */
export const CARD_INPUT = "{input}";

/**
 * The command a card's tool writes for a typical file (no scan), without the output: what the
 * My Tools editor shows and edits. Null when the tool writes nothing without a scanned file.
 */
export function cardBaseArgs(recipe: Recipe, options: OptionValues): { args: string[]; ext: string } | null {
  try {
    const job = recipe.build({ path: CARD_INPUT }, resolveOptions(recipe, options), null)[0];
    if (!job || job.nothing || job.native || !job.args.length) return null;
    return { args: job.args, ext: job.output.ext };
  } catch {
    return null;
  }
}

/**
 * What confirming a card's advanced changes covers: the final command for a typical file. Any
 * change to the changes (or to settings that change that command) asks again, as custom tools do.
 */
export function cardCommandKey(recipe: Recipe, options: OptionValues, changes: RowChange[]): string {
  const base = cardBaseArgs(recipe, options);
  // Without the Apple tag the app adds itself (docs/34 C1): commands confirmed before it stay confirmed.
  const own = base?.args.filter((a, i, all) => !(a === "-tag:v" && all[i + 1] === "hvc1") && !(a === "hvc1" && all[i - 1] === "-tag:v"));
  const final = own ? applyToArgs(own, changes).result : null;
  return JSON.stringify({ recipe: recipe.id, command: final, changes: final ? undefined : changes, options: final ? undefined : options });
}

/**
 * Options a tool may choose by itself for each file, known without a file: track choices,
 * "never above the source" caps, title tags, and the CPU fallback when a graphics card is missing.
 * Used by the editor to warn when a change overrides one of them.
 */
export function staticAutomatic(recipe: Recipe, options: OptionValues): AutomaticOption[] {
  const out: AutomaticOption[] = [];
  const ids = new Set(recipe.options.map((o) => o.id));
  const types = new Set(recipe.options.map((o) => o.type));
  if (types.has("trackList") || ids.has("audio") || ids.has("subtitles")) out.push({ option: "-map", reason: "The tool picks the tracks for each file by a rule." });
  if (ids.has("aboveSource") && options.aboveSource !== true) {
    out.push({ option: "-b:a", reason: "The tool keeps it at or below each file's own bitrate." });
    out.push({ option: "-r", reason: "The tool keeps it at or below each file's own frame rate." });
  }
  if (types.has("encoder")) out.push({ option: "-c:v", reason: "The tool falls back to the CPU encoder when your graphics card isn't available." });
  out.push({ option: "-metadata:s", reason: "The tool names each track from what it finds in the file." });
  return out;
}

/**
 * Which rows of an edited command are new or changed compared with the tool's own command
 * (indexes into rowsOfArgs(editedArgs)), and the tool's rows that were removed.
 */
export function changedRows(baseArgs: string[], editedArgs: string[]): { changed: number[]; removed: CommandRow[] } {
  return matchRows(rowsOfArgs(baseArgs), rowsOfArgs(editedArgs));
}

/** The same for rows already read (e.g. from the editor's text): b's new or changed rows, a's removed ones. */
export function matchRows(a: CommandRow[], b: CommandRow[]): { changed: number[]; removed: CommandRow[] } {
  const pairs = lcs(a.map(rowKey), b.map(rowKey));
  const keptA = new Set(pairs.map(([i]) => i));
  const keptB = new Set(pairs.map(([, j]) => j));
  const changed = b.map((_, j) => j).filter((j) => !keptB.has(j));
  const removed = a.filter((r, i) => !keptA.has(i) && !b.some((x, j) => !keptB.has(j) && x.option === r.option && x.kind === r.kind));
  return { changed, removed };
}

/** Short words for a change list, e.g. "-crf 30", "removed -tune", "added -g 250". */
export function describeChange(c: RowChange): string {
  if (c.option === OUTPUT_CHANGE && c.op === "set") return `output → .${c.value}`;
  if (c.op === "set") return `${c.option} → ${c.value}`;
  if (c.op === "remove") return `removed ${c.option}`;
  return `added ${c.option}${c.value !== undefined ? ` ${c.value}` : ""}`;
}
