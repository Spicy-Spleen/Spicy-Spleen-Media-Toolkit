// Output and naming rules (spec section 6). Pure functions, used by both the window
// (name preview) and the queue (real paths). Windows paths only.

import { KNOWN_OUTPUT_PREFIXES } from "../recipes/outputPrefixes";

export type Destination = "same" | "subfolder" | "folder";

export interface OutputSettings {
  /** Same folder as the source (default, as the BATs do), a subfolder beside it, or one fixed folder. */
  destination: Destination;
  subfolder: string;
  folder: string;
  /** Tokens: {prefix} {name} {ext}. */
  pattern: string;
  /** When the output already exists: skip it (so an interrupted batch can be re-run) or add a number. */
  collision: "skip" | "number";
}

export const DEFAULT_PATTERN = "{prefix}_{name}.{ext}";

export const DEFAULT_OUTPUT: OutputSettings = {
  destination: "same",
  subfolder: "Converted",
  folder: "",
  pattern: DEFAULT_PATTERN,
  collision: "skip",
};

// --- tiny Windows path helpers (the window has no Node path module) ---

export function dirname(p: string): string {
  const i = Math.max(p.lastIndexOf("\\"), p.lastIndexOf("/"));
  return i < 0 ? "" : i === 2 && p[1] === ":" ? p.slice(0, 3) : p.slice(0, i);
}

export function basename(p: string): string {
  return p.slice(Math.max(p.lastIndexOf("\\"), p.lastIndexOf("/")) + 1);
}

/** File name without its last extension. */
export function stem(p: string): string {
  const b = basename(p);
  const dot = b.lastIndexOf(".");
  return dot > 0 ? b.slice(0, dot) : b;
}

export function extension(p: string): string {
  const b = basename(p);
  const dot = b.lastIndexOf(".");
  return dot > 0 ? b.slice(dot + 1).toLowerCase() : "";
}

export function join(dir: string, name: string): string {
  if (!dir) return name;
  return /[\\/]$/.test(dir) ? dir + name : `${dir}\\${name}`;
}

export function samePath(a: string, b: string): boolean {
  const norm = (p: string) => p.replace(/\//g, "\\").replace(/\\+$/, "").toLowerCase();
  return norm(a) === norm(b);
}

// --- naming ---

const INVALID = /[<>:"/\\|?*\u0000-\u001f]/g;

function cleanName(s: string): string {
  return s.replace(INVALID, "_").replace(/[. ]+$/, "");
}

/** Builds the file name from the pattern, e.g. "CPU_Cartoon_Episode 03.mp4". */
export interface NameParts {
  prefix: string;
  name: string;
  ext: string;
  /** Fills {n}, e.g. a subtitle track number. */
  n?: string;
}

/**
 * Builds the file name from the pattern, e.g. "CPU_Cartoon_Episode 03.mp4".
 * An empty prefix removes "{prefix}_" / "{prefix} " too (the MP3 extractor writes "name.mp3"),
 * and an empty {n} removes its separator.
 */
export function outputFileName(pattern: string, parts: NameParts): string {
  let p = pattern.trim() || DEFAULT_PATTERN;
  if (!p.includes("{ext}")) p += ".{ext}";
  if (!parts.prefix) p = p.replace(/\{prefix\}[_\- ]/g, "").replace(/[_\- ]\{prefix\}/g, "").replace(/\{prefix\}/g, "");
  if (!parts.n) p = p.replace(/[_\- ]?\{n\}/g, "");
  const filled = p
    .replace(/\{prefix\}/g, parts.prefix)
    .replace(/\{name\}/g, parts.name)
    .replace(/\{n\}/g, parts.n ?? "")
    .replace(/\{ext\}/g, parts.ext);
  const cleaned = cleanName(filled);
  // A pattern that leaves nothing useful falls back to the default.
  return cleaned && cleaned !== `.${parts.ext}` ? cleaned : outputFileName(DEFAULT_PATTERN, parts);
}

export function outputDir(inputPath: string, s: OutputSettings): string {
  const src = dirname(inputPath);
  if (s.destination === "subfolder") return join(src, cleanName(s.subfolder.trim()) || "Converted");
  if (s.destination === "folder" && s.folder.trim()) return s.folder.trim();
  return src;
}

export function plannedOutput(
  inputPath: string,
  out: { prefix: string; ext: string; n?: string; subfolder?: string; from?: string },
  s: OutputSettings,
): string {
  // A subfolder may be nested ("SPS_Loop_Outputs\LoopForever"): clean each part, keep the levels.
  const sub = (out.subfolder ?? "")
    .split(/[\\/]+/)
    .map(cleanName)
    .filter(Boolean)
    .join("\\");
  // `from`: the output folder is worked out from that folder (the one added) as if the file were in it.
  const base = out.from ? outputDir(join(out.from, basename(inputPath)), s) : outputDir(inputPath, s);
  const dir = sub ? join(base, sub) : base;
  return join(dir, outputFileName(s.pattern, { prefix: out.prefix, name: stem(inputPath), ext: out.ext, n: out.n }));
}

/** Adds "_{prefix}" (or "_{n}") at the end of a pattern that doesn't have it, before the file type. */
function withPart(pattern: string, part: "{prefix}" | "{n}"): string {
  const p = pattern.trim() || DEFAULT_PATTERN;
  if (p.includes(part)) return p;
  return p.endsWith(".{ext}") ? `${p.slice(0, -".{ext}".length)}_${part}.{ext}` : `${p}_${part}`;
}

/**
 * The outputs of all the files made from one input (docs/29 #1): never two with the same name. `everyPrefix`: tools with
 * tick boxes (Voice effects) always show the effect's name, also with one ticked, so the next effect ticked later is
 * never taken for one already made. Other tools add their number only when the names would be the same.
 */
export function plannedOutputs(inputPath: string, outs: Parameters<typeof plannedOutput>[1][], s: OutputSettings, everyPrefix = false): string[] {
  const settings = everyPrefix ? { ...s, pattern: withPart(s.pattern, "{prefix}") } : s;
  const paths = outs.map((o) => plannedOutput(inputPath, o, settings));
  const same = new Set(paths.map((p) => p.toLowerCase())).size < paths.length;
  return same && outs.every((o) => o.n) ? outs.map((o) => plannedOutput(inputPath, o, { ...settings, pattern: withPart(settings.pattern, "{n}") })) : paths;
}

/** "dir\name.mp4" → "dir\name.partial.mp4". Encodes go here and are renamed on success. */
export function partialPath(finalPath: string): string {
  const ext = extension(finalPath);
  const base = ext ? finalPath.slice(0, -(ext.length + 1)) : finalPath;
  return `${base}.partial${ext ? "." + ext : ""}`;
}

export function isPartialFile(p: string): boolean {
  return /\.partial(\.[^.\\/]+)?$/i.test(basename(p));
}

/**
 * True for files the app or the old BATs made, so adding a folder does not convert them again. `stems`: the names (no
 * file type) in the same folder; with the word at the end ("Ep 1_CPU_Cartoon", docs/29 #1) it only counts when the file
 * it was made from ("Ep 1") is there too, so a file of the user's own that happens to end that way is still added.
 */
export function isOwnOutput(p: string, stems?: Set<string>): boolean {
  const name = basename(p).toLowerCase();
  if (isPartialFile(p) || KNOWN_OUTPUT_PREFIXES.some((pre) => name.startsWith(pre.toLowerCase()))) return true;
  if (!stems) return false;
  const own = stem(p).replace(/ \(\d+\)$/, "");
  return KNOWN_OUTPUT_PREFIXES.some((pre) => {
    const end = `_${pre.slice(0, -1)}`;
    return own.endsWith(end) && stems.has(own.slice(0, -end.length));
  });
}

export type CollisionResult = { path: string; skip: false } | { path: string; skip: true };

/**
 * Never overwrite. If the file exists on disk: skip, or add " (2)", " (3)"...
 * Two files in the same batch that would get the same name always get a number,
 * because neither exists yet. `taken` holds outputs already planned in this batch.
 */
export function resolveCollision(
  desired: string,
  mode: "skip" | "number",
  exists: (p: string) => boolean,
  taken: Set<string>,
): CollisionResult {
  const key = (p: string) => p.toLowerCase();
  const free = (p: string) => !exists(p) && !taken.has(key(p));
  if (exists(desired) && mode === "skip") return { path: desired, skip: true };

  const ext = extension(desired);
  const base = ext ? desired.slice(0, -(ext.length + 1)) : desired;
  let candidate = desired;
  for (let n = 2; !free(candidate); n++) candidate = `${base} (${n})${ext ? "." + ext : ""}`;
  taken.add(key(candidate));
  return { path: candidate, skip: false };
}
