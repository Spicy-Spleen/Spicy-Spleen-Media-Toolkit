// Clip Cutter: the autosaved project (one per clip folder), the tool's settings, and the plan for
// processing one clip. Pure; the main process reads and writes the files.

import { INCLUDE_CLIPS, readBoxes, type Box, type IncludeClips, type SheetSize } from "./aiExport";
import { audioToConvert, exactArgs, instantArgs, type ClipMeta } from "./args";
import { clampMarks, defaultMarks, instantCut, PROPOSE_AFTER_SEC, PROPOSE_BEFORE_SEC, type Marks } from "./marks";
import { buildClipName, cleanPart, DEFAULT_NAME_PATTERN, montageComment, montagePrefix, tagText } from "./naming";
import { readMoments, type Moment } from "./moments";
import { readSong, songClockExact, type ProjectSong } from "./song";
import { hasCopySuffix, type ClipIdentity } from "./xboxName";

export const PROJECT_SCHEMA = 1;
export type ClipStatus = "unreviewed" | "keep" | "maybe" | "reject";
export const CLIP_STATUSES: ClipStatus[] = ["unreviewed", "keep", "maybe", "reject"];

/** Number keys 1-9; the owner's defaults for 1-6 (prompt 2026-12-03), 7-9 empty. User-editable. */
export const DEFAULT_TAGS = ["Kill", "Multi-Kill", "Funny", "Fail", "Clutch", "Reaction", "", "", ""];
export const CLIP_EXTS = ["mp4", "mov", "mkv", "m4v"];

export interface ClipEntry {
  /** File name inside the project's folder. */
  file: string;
  /** Fingerprint: a clip whose size or modified time changed starts over. */
  size: number;
  modified: number;
  status: ClipStatus;
  /** null until the clip has been opened (then: whole clip, ACTION at the guessed moment). */
  marks: Marks | null;
  label: string;
  tags: string[];
  note: string;
  /** This one clip is cut Exact even when the batch is Instant ("E"). */
  exact: boolean;
  /**
   * The last finished cut, kept after the clip changes so a new cut can replace it (owner 2026-12-04:
   * one source clip, one finished file). Size and modified time are the cut's fingerprint when it was
   * made: only a cut that still matches is moved to the Recycle Bin. `outputRev`: the revision it was cut from.
   */
  output: string | null;
  outputSize: number | null;
  outputModified: number | null;
  outputRev: number | null;
  /**
   * What the last cut was made from (marks, label, tags, E: see cutSig). The cut counts as current when the
   * clip is back to exactly this, even if it was touched in between (owner 2026-12-04: a click on a mark
   * without moving it must not make a fresh cut "changed").
   */
  outputSig: string | null;
  /** Where the last cut really starts in the original (Fast: the keyframe; Precise: IN minus extra time), seconds. */
  outputStart: number | null;
  /** How long the last cut is, seconds (as planned). */
  outputDuration: number | null;
  /** The last cut went into the Maybe\ subfolder ("Also cut the Maybes", docs/20 C). */
  outputMaybe: boolean;
  /** The clip's cut in Montage\ ("01 – …", docs/20 B), separate from its normal cut. */
  montageCut: MontageCut | null;
  /**
   * Goes up by one with every change that changes the output (marks, label, tags, E). A finished job
   * only counts as "done" when the clip still has the revision it was planned with (docs/19 #1).
   */
  rev: number;
  /** "Review anyway" on a clip that was set aside as an exact copy of another one. */
  keepCopy: boolean;
  /** Stable number for the AI export (CLIP_003), given at the first export, never reused. */
  clipId: number | null;
  /** ACTION was put there by a person (Shift+A, dragged), not only the loudness guess. */
  actionSet: boolean;
  /** The AI's suggestion for this clip (R2b), shown as ghost marks until accepted or rejected. */
  suggestion: AiSuggestion | null;
  /** Extra moments besides ACTION (R4 B1, key K), anywhere in the recording; they don't change the cut. */
  moments: Moment[];
}

/** A montage cut as made (docs/20 B): the file, its fingerprint, and what it was made from (montageSig). */
export interface MontageCut {
  output: string;
  size: number | null;
  modified: number | null;
  sig: string;
  /** When it was finished (ms): a newer record replaces an older one. */
  at: number;
  /** Where the cut starts in the original, seconds (for Montage list.txt). null: cut before this was kept. */
  start: number | null;
}

/** Where a cut goes (docs/20): the output folder, its Maybe\ subfolder, or its Montage\ subfolder. */
export type CutPlace = "main" | "maybe" | "montage";
export const MAYBE_FOLDER = "Maybe";
export const MONTAGE_FOLDER = "Montage";
/** Save frame's pictures go in this folder inside the clip folder's Save to folder (docs/25 step 3). */
export const FRAMES_FOLDER = "Frames";

/** One clip's suggestion from an imported AI answer (R2b). Times are seconds in the original clip. */
export interface AiSuggestion {
  in: number | null;
  action: number | null;
  out: number | null;
  /** 0-10, or null when the AI gave none. */
  score: number | null;
  /** 1 = first in the montage. */
  position: number | null;
  role: string;
  reason: string;
  /** A short name the AI gave the clip (docs/20 item 20): used in montage file names when the clip has no label. */
  label: string;
  /**
   * Why the AI cut part of the owner's IN-OUT away (R4 docs/24 item 19): the frame that shows nothing worth keeping
   * there. Missing when it didn't shorten (or when it did without a reason: then the owner's IN/OUT were kept).
   */
  shortenReason?: string;
  /** Where the clip starts in the song, seconds (R4 A: answers to a package with a song). */
  songIn?: number;
  /** The strong hit (song time) the AI put the clip's ACTION on. */
  payoffOn?: number;
  /** The export it answers ("_AI_Package 2026-12-04 21-05-33"). */
  package: string;
  /** "new": still to decide; "accepted": its marks were used; "rejected": put aside by the person. */
  state: "new" | "accepted" | "rejected";
}

export interface ClipProject {
  schema: number;
  folder: string;
  /** Project-level brief for the AI export (R2). */
  brief: string;
  /** The clip shown last. */
  current: string | null;
  clips: ClipEntry[];
  /**
   * Reviewed clips that weren't in the folder when it was last opened (renamed, moved away for a
   * while, a copy not finished). Kept, not shown; they come back when the file does (docs/19 #3).
   */
  missing: ClipEntry[];
  /** The next clip number for the AI export. */
  nextClipId: number;
  /** The AI packages exported from this folder, newest last: the import checks an answer against these. */
  aiPackages: AiPackageRecord[];
  /**
   * The package whose answer is the montage plan (the one imported last; docs/20). null: none yet, or imported
   * before R3 (then the suggestions' own package is used).
   */
  plan: string | null;
  /** The montage's song (R4 A, AI Assist step 1); null = none. On this computer only: the package gets times only. */
  song: ProjectSong | null;
}

/** What an export sent, so an answer can be checked against the clips as they were then. */
export interface AiPackageRecord {
  /** The package folder's name, also written into manifest.json and README.md as package_id. */
  id: string;
  /** Clip ID → the source clip's file name, size and modified time at export. */
  clips: Record<string, { file: string; size: number; modified: number; durationSec: number }>;
}
export const MAX_PACKAGES = 20;

export interface ClipSettings {
  mode: "instant" | "exact";
  namePattern: string;
  /**
   * "Save to", per clip folder (polish pass 2, owner 2026-12-05): folder key → the folder chosen with Change. A clip
   * folder without an entry uses the default, a "Clip Cutter" folder beside its clips.
   */
  outputFolders: Record<string, string>;
  /** One subfolder per game (off by default, owner's prompt 2026-12-03). */
  perGameFolders: boolean;
  /** "Clip cushion" on screen: extra seconds kept on both sides of IN and OUT, in case the marks are tight (0 = None, the default). */
  extraSec: number;
  tags: string[];
  /** The folder open last time; reopened when the app starts ("" = none). */
  lastFolder: string;
  /** Folders opened before, newest first (reopen to adjust old cuts). */
  recentFolders: string[];
  /** "Around": IN this many seconds before ACTION, OUT this many after (owner: 8 / 4 by default). */
  aroundBefore: number;
  aroundAfter: number;
  /**
   * "AI Preview" over the player: the centre crop and the game's kill-feed box. Starts Off on every app start
   * (owner 2026-12-05); its switch shows only with the other AI items (see aiItemsShown in moments.ts).
   */
  aiView: boolean;
  /** Kill-feed box per game (by game name, lower case), in fractions of the frame. */
  killFeedBoxes: Record<string, Box>;
  /** Export for AI: the only image setting (docs/17). */
  aiSheetSize: SheetSize;
  aiIncludeUnreviewed: boolean;
  aiPdf: boolean;
  /** What goes into the package's clips/: nothing, or the finished cuts (never re-encoded). */
  aiInclude: IncludeClips;
  /** Notes per game (by game key), for the AI; saved like the kill-feed box. */
  gameNotes: Record<string, string>;
  /** Games marked "This game has no kill feed" (by game key): the export form doesn't remind about a box. */
  noKillFeed: string[];
}

export const DEFAULT_CLIP_SETTINGS: ClipSettings = {
  mode: "instant",
  namePattern: DEFAULT_NAME_PATTERN,
  outputFolders: {},
  perGameFolders: false,
  extraSec: 0,
  tags: DEFAULT_TAGS,
  lastFolder: "",
  recentFolders: [],
  aroundBefore: PROPOSE_BEFORE_SEC,
  aroundAfter: PROPOSE_AFTER_SEC,
  aiView: false,
  killFeedBoxes: {},
  aiSheetSize: "detailed",
  aiIncludeUnreviewed: false,
  aiPdf: false,
  aiInclude: "none",
  gameNotes: {},
  noKillFeed: [],
};

export const MAX_RECENT = 12;
const folderKey = (f: string) => f.replace(/\//g, "\\").replace(/\\+$/, "").toLowerCase();
const sameFolder = (a: string, b: string) => folderKey(a) === folderKey(b);

/** "Save to" chosen for this clip folder, or "" (= the default, a Clip Cutter folder beside its clips). */
export function chosenOutput(s: Pick<ClipSettings, "outputFolders">, folder: string): string {
  return (s.outputFolders[folderKey(folder)] ?? "").trim();
}
/** The settings with this clip folder's "Save to" set ("" = back to the default). */
export function withOutput<T extends Pick<ClipSettings, "outputFolders">>(s: T, folder: string, output: string): T {
  const outputFolders = { ...s.outputFolders };
  delete outputFolders[folderKey(folder)];
  if (output.trim()) outputFolders[folderKey(folder)] = output.trim();
  return { ...s, outputFolders };
}
function readOutputs(json: unknown): Record<string, string> {
  const out: Record<string, string> = {};
  if (json && typeof json === "object" && !Array.isArray(json))
    for (const [k, v] of Object.entries(json)) if (typeof v === "string" && v.trim() && k.trim()) out[folderKey(k)] = v.trim();
  return out;
}

/** The recent list with `folder` first (no duplicates, at most MAX_RECENT). */
export function addRecent(list: string[], folder: string): string[] {
  return [folder, ...list.filter((f) => !sameFolder(f, folder))].slice(0, MAX_RECENT);
}
export function removeRecent(list: string[], folder: string): string[] {
  return list.filter((f) => !sameFolder(f, folder));
}
export function inRecent(list: string[], folder: string): boolean {
  return list.some((f) => sameFolder(f, folder));
}

export const DEFAULT_OUTPUT_SUBFOLDER = "Clip Cutter";

export function newEntry(file: string, size: number, modified: number): ClipEntry {
  return { file, size, modified, status: "unreviewed", marks: null, label: "", tags: [], note: "", exact: false, output: null, outputSize: null, outputModified: null, outputRev: null, outputSig: null, outputStart: null, outputDuration: null, outputMaybe: false, montageCut: null, rev: 0, keepCopy: false, clipId: null, actionSet: false, suggestion: null, moments: [] };
}

const isNum = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
const isStr = (v: unknown): v is string => typeof v === "string";

function readMarks(v: unknown): Marks | null {
  const m = v as Partial<Marks> | null;
  if (!m || !isNum(m.in) || !isNum(m.out)) return null;
  return { in: m.in, out: m.out, action: isNum(m.action) ? m.action : null };
}

/** A project read from disk, checked field by field; anything odd is dropped, never trusted. */
export function readProject(json: unknown, folder: string): ClipProject {
  const p = (json ?? {}) as Partial<ClipProject>;
  return {
    schema: PROJECT_SCHEMA,
    folder,
    brief: isStr(p.brief) ? p.brief : "",
    current: isStr(p.current) ? p.current : null,
    clips: readEntries(p.clips),
    missing: readEntries(p.missing).slice(-MAX_MISSING),
    nextClipId: isNum(p.nextClipId) && p.nextClipId > 0 ? Math.floor(p.nextClipId) : 1,
    // "targetSec" (Target length, removed 2026-12-04: the AI asks the owner instead): an old saved value is dropped.
    aiPackages: readPackages(p.aiPackages),
    plan: isStr(p.plan) ? p.plan : null,
    song: readSong(p.song),
  };
}

function readPackages(v: unknown): AiPackageRecord[] {
  const out: AiPackageRecord[] = [];
  for (const r of Array.isArray(v) ? v : []) {
    const x = r as Partial<AiPackageRecord>;
    if (!isStr(x.id) || !x.clips || typeof x.clips !== "object") continue;
    const clips: AiPackageRecord["clips"] = {};
    for (const [id, c] of Object.entries(x.clips as Record<string, Partial<AiPackageRecord["clips"][string]>>)) {
      if (c && isStr(c.file) && isNum(c.size) && isNum(c.modified)) clips[id] = { file: c.file, size: c.size, modified: c.modified, durationSec: isNum(c.durationSec) ? c.durationSec : 0 };
    }
    out.push({ id: x.id, clips });
  }
  return out.slice(-MAX_PACKAGES);
}

const SUGGESTION_STATES: AiSuggestion["state"][] = ["new", "accepted", "rejected"];
const numOrNull = (v: unknown) => (isNum(v) ? v : null);
function readSuggestion(v: unknown): AiSuggestion | null {
  const s = v as Partial<AiSuggestion> | null;
  if (!s || typeof s !== "object" || !isStr(s.package)) return null;
  return {
    in: numOrNull(s.in),
    action: numOrNull(s.action),
    out: numOrNull(s.out),
    score: numOrNull(s.score),
    position: numOrNull(s.position),
    role: isStr(s.role) ? s.role : "",
    reason: isStr(s.reason) ? s.reason : "",
    label: isStr(s.label) ? s.label : "",
    ...(isStr(s.shortenReason) && s.shortenReason ? { shortenReason: s.shortenReason } : {}),
    ...(isNum(s.songIn) && s.songIn >= 0 ? { songIn: s.songIn } : {}),
    ...(isNum(s.payoffOn) && s.payoffOn >= 0 ? { payoffOn: s.payoffOn } : {}),
    package: s.package,
    state: SUGGESTION_STATES.includes(s.state as AiSuggestion["state"]) ? (s.state as AiSuggestion["state"]) : "new",
  };
}

function readMontageCut(v: unknown): MontageCut | null {
  const m = v as Partial<MontageCut> | null;
  if (!m || typeof m !== "object" || !isStr(m.output) || !isStr(m.sig)) return null;
  return { output: m.output, size: numOrNull(m.size), modified: numOrNull(m.modified), sig: m.sig, at: isNum(m.at) ? m.at : 0, start: isNum(m.start) ? m.start : null };
}

/** Reviewed clips remembered while they're away from the folder (oldest forgotten first). */
export const MAX_MISSING = 1000;

function readEntries(list: unknown): ClipEntry[] {
  const clips: ClipEntry[] = [];
  for (const c of Array.isArray(list) ? list : []) {
    const e = c as Partial<ClipEntry>;
    if (!isStr(e.file) || !isNum(e.size) || !isNum(e.modified)) continue;
    clips.push({
      file: e.file,
      size: e.size,
      modified: e.modified,
      status: CLIP_STATUSES.includes(e.status as ClipStatus) ? (e.status as ClipStatus) : "unreviewed",
      marks: readMarks(e.marks),
      label: isStr(e.label) ? e.label : "",
      tags: Array.isArray(e.tags) ? e.tags.filter(isStr) : [],
      note: isStr(e.note) ? e.note : "",
      exact: e.exact === true,
      output: isStr(e.output) ? e.output : null,
      outputSize: isNum(e.outputSize) ? e.outputSize : null,
      outputModified: isNum(e.outputModified) ? e.outputModified : null,
      // Saves from before 2026-12-04 cleared the output on every change, so an output there is current.
      outputRev: isStr(e.output) ? (isNum(e.outputRev) ? e.outputRev : isNum(e.rev) ? e.rev : 0) : null,
      outputSig: isStr(e.output) && isStr(e.outputSig) ? e.outputSig : null,
      outputStart: isStr(e.output) ? numOrNull(e.outputStart) : null,
      outputDuration: isStr(e.output) ? numOrNull(e.outputDuration) : null,
      outputMaybe: isStr(e.output) && e.outputMaybe === true,
      montageCut: readMontageCut(e.montageCut),
      moments: readMoments(e.moments),
      rev: isNum(e.rev) ? e.rev : 0,
      keepCopy: e.keepCopy === true,
      clipId: isNum(e.clipId) && e.clipId > 0 ? Math.floor(e.clipId) : null,
      actionSet: e.actionSet === true,
      suggestion: readSuggestion(e.suggestion),
    });
  }
  return clips;
}

export function readSettings(json: unknown): ClipSettings {
  const s = (json ?? {}) as Partial<ClipSettings>;
  const d = DEFAULT_CLIP_SETTINGS;
  const tags = Array.isArray(s.tags) ? [...s.tags.filter(isStr).map((t) => t.trim()).slice(0, 9)] : [...d.tags];
  while (tags.length < 9) tags.push("");
  return {
    mode: s.mode === "exact" ? "exact" : "instant",
    namePattern: isStr(s.namePattern) && s.namePattern.trim() ? s.namePattern : d.namePattern,
    // Before polish pass 2 one "Save to" was shared by every clip folder ("outputFolder"): it stays with the folder
    // open last, the one it was most likely chosen for.
    outputFolders: (() => {
      const o = readOutputs(s.outputFolders);
      const old = (s as { outputFolder?: unknown }).outputFolder;
      if (isStr(old) && old.trim() && isStr(s.lastFolder) && s.lastFolder.trim() && !o[folderKey(s.lastFolder)]) o[folderKey(s.lastFolder)] = old.trim();
      return o;
    })(),
    perGameFolders: s.perGameFolders === true,
    extraSec: isNum(s.extraSec) && s.extraSec >= 0 && s.extraSec <= 5 ? s.extraSec : 0,
    tags,
    lastFolder: isStr(s.lastFolder) ? s.lastFolder : "",
    recentFolders: Array.isArray(s.recentFolders)
      ? s.recentFolders.filter((f): f is string => isStr(f) && f.trim() !== "").reduceRight<string[]>((l, f) => addRecent(l, f), [])
      : isStr(s.lastFolder) && s.lastFolder
        ? [s.lastFolder]
        : [],
    aroundBefore: isNum(s.aroundBefore) && s.aroundBefore >= 0 && s.aroundBefore <= 60 ? s.aroundBefore : d.aroundBefore,
    aroundAfter: isNum(s.aroundAfter) && s.aroundAfter >= 0 && s.aroundAfter <= 60 ? s.aroundAfter : d.aroundAfter,
    // Owner 2026-12-05: AI Preview starts Off on every app start (the old "aiPreviewUsed" is ignored).
    aiView: false,
    killFeedBoxes: readBoxes(s.killFeedBoxes),
    aiSheetSize: s.aiSheetSize === "standard" ? "standard" : "detailed",
    aiIncludeUnreviewed: s.aiIncludeUnreviewed === true,
    aiPdf: s.aiPdf === true,
    // Before 2026-12-04 (late) this was a checkbox, "aiIncludeClips"; "small" (small copies) was removed again: it
    // asked for clips in the package, so it becomes the finished cuts.
    aiInclude: (s as { aiInclude?: unknown }).aiInclude === "small"
      ? "cuts"
      : INCLUDE_CLIPS.includes((s as { aiInclude?: IncludeClips }).aiInclude as IncludeClips)
        ? (s as { aiInclude: IncludeClips }).aiInclude
        : (s as { aiIncludeClips?: unknown }).aiIncludeClips === true
          ? "cuts"
          : "none",
    gameNotes: readNotes(s.gameNotes),
    noKillFeed: Array.isArray(s.noKillFeed) ? [...new Set(s.noKillFeed.filter(isStr).map((g) => g.trim().toLowerCase()).filter(Boolean))] : [],
  };
}

/** Game notes, by game key; empty ones dropped, each at most GAME_NOTE_MAX characters. */
export const GAME_NOTE_MAX = 300;
function readNotes(v: unknown): Record<string, string> {
  const out: Record<string, string> = {};
  if (!v || typeof v !== "object") return out;
  for (const [k, t] of Object.entries(v as Record<string, unknown>)) {
    if (isStr(t) && t.trim() && k.trim()) out[k.trim().toLowerCase()] = t.slice(0, GAME_NOTE_MAX);
  }
  return out;
}

/** Has the user done anything with this clip? (Untouched clips aren't worth remembering when away.) */
export function hasWork(e: ClipEntry): boolean {
  return e.status !== "unreviewed" || e.marks !== null || !!e.label.trim() || e.tags.length > 0 || !!e.note.trim() || e.exact || e.output !== null || e.montageCut !== null || e.moments.length > 0;
}

const sameFile = (e: ClipEntry, f: { size: number; modified: number }) => e.size === f.size && Math.abs(e.modified - f.modified) < 2000;

/**
 * The folder as it is now, merged with the saved project. A clip keeps its work when name, size and
 * modified time still match, or, if it was renamed, when size and modified time match a clip that
 * went missing. New clips are added. Reviewed clips no longer there move to `missing` (never lost).
 */
export function mergeFolder(project: ClipProject, files: { file: string; size: number; modified: number }[]): ClipProject {
  const pool = [...project.clips, ...project.missing];
  const used = new Set<ClipEntry>();
  const byName = new Map<string, ClipEntry>();
  for (const e of pool) if (!byName.has(e.file.toLowerCase())) byName.set(e.file.toLowerCase(), e);
  // Same name first (so a renamed twin can't steal it), then renamed ones by size + time.
  const matched = files.map((f) => {
    const old = byName.get(f.file.toLowerCase());
    if (old && sameFile(old, f) && !used.has(old)) {
      used.add(old);
      return old;
    }
    return null;
  });
  // A rename is only trusted when it's unambiguous: exactly one away clip with work and exactly one
  // unmatched file share that size + time. Two identical copies (Explorer keeps the modified time) would
  // otherwise let the marks land on the copy instead of the clip (owner 2026-12-04, review #3).
  const away = (e: ClipEntry) => !used.has(e) && hasWork(e) && !files.some((x) => x.file.toLowerCase() === e.file.toLowerCase());
  const unmatched = files.filter((_, i) => !matched[i]);
  const clips = files.map((f, i) => {
    let old = matched[i];
    if (!old) {
      const entries = pool.filter((e) => away(e) && sameFile(e, f));
      if (entries.length === 1 && unmatched.filter((x) => sameFile(entries[0], x)).length === 1) {
        old = entries[0];
        used.add(old);
      }
    }
    return old ? { ...old, file: f.file } : newEntry(f.file, f.size, f.modified);
  });
  const missing = pool.filter((e) => !used.has(e) && hasWork(e)).slice(-MAX_MISSING);
  const current = clips.some((c) => c.file === project.current) ? project.current : (clips[0]?.file ?? null);
  return { ...project, clips, missing, current };
}

/** How many of these files a saved project already knows (name + size + time): finds a folder that moved. */
export function matchCount(project: ClipProject, files: { file: string; size: number; modified: number }[]): number {
  const pool = [...project.clips, ...project.missing];
  return files.filter((f) => pool.some((e) => e.file.toLowerCase() === f.file.toLowerCase() && sameFile(e, f))).length;
}

/** What the main process found at a clip's last cut: still as it was made, gone, or changed since. */
export type CutFile = "same" | "gone" | "different";

/**
 * Where a clip stands with its cut. none: never cut, or the cut was deleted (to do again).
 * done: cut from the clip as it is now. changed: cut, then changed (to do; the new cut replaces the old one
 * when `file` is "same", otherwise it's saved beside it).
 */
export type CutState = "none" | "done" | "changed";
export function cutState(e: ClipEntry, file?: CutFile): CutState {
  if (e.output === null || file === "gone") return "none";
  return e.outputRev === e.rev || (e.outputSig !== null && e.outputSig === cutSig(e)) ? "done" : "changed";
}

/**
 * What a cut is made from, as text: marks (to the millisecond), label, tags, E. Two entries with the same
 * signature give the same cut (with the same settings). A clip never opened (no marks yet) has "auto" marks.
 */
export function cutSig(e: Pick<ClipEntry, "marks" | "label" | "tags" | "exact">): string {
  const ms = (v: number | null) => (v === null ? null : Math.round(v * 1000));
  const m = e.marks ? [ms(e.marks.in), ms(e.marks.action), ms(e.marks.out)] : "auto";
  return JSON.stringify([m, e.label.trim(), [...e.tags].sort(), e.exact]);
}
/**
 * Marked Keep and not cut as it is now. A Keep whose cut is in Maybe\ (it was a Maybe when cut) is cut again into
 * the output folder; the one in Maybe\ is replaced (docs/20 C).
 */
export function needsCut(e: ClipEntry, file?: CutFile): boolean {
  return e.status === "keep" && (cutState(e, file) !== "done" || e.outputMaybe);
}

/** A Maybe clip that "Also cut the Maybes" would cut: not cut as it is now (wherever its cut is). */
export function needsMaybeCut(e: ClipEntry, file?: CutFile): boolean {
  return e.status === "maybe" && cutState(e, file) !== "done";
}

/**
 * The Maybe clips, for the question on Process (docs/20 items 13-14): how many there are, which can be cut, and why
 * the others can't (already cut, or in the queue right now). Clips set aside as exact copies aren't counted.
 */
export function maybeBreakdown(clips: ClipEntry[], fileOf: (e: ClipEntry) => CutFile | undefined, queued: (file: string) => boolean): { total: number; canCut: ClipEntry[]; done: number; queued: number } {
  const maybes = clips.filter((c) => c.status === "maybe");
  const isQueued = (c: ClipEntry) => queued(c.file);
  return {
    total: maybes.length,
    canCut: maybes.filter((c) => needsMaybeCut(c, fileOf(c)) && !isQueued(c)),
    done: maybes.filter((c) => !needsMaybeCut(c, fileOf(c)) && !isQueued(c)).length,
    queued: maybes.filter(isQueued).length,
  };
}

/** "22 of 25 Maybe clips can be cut; 3 are already cut." (or "25 clips are still Maybe.") */
export function maybeText(b: { total: number; canCut: unknown[]; done: number; queued: number }): string {
  const n = b.canCut.length;
  if (n === b.total) return `${n} clip${n === 1 ? " is" : "s are"} still Maybe.`;
  const why = [b.done ? `${b.done} ${b.done === 1 ? "is" : "are"} already cut` : "", b.queued ? `${b.queued} ${b.queued === 1 ? "is" : "are"} in the queue` : ""].filter(Boolean).join(", ");
  return `${n} of ${b.total} Maybe clips can be cut${why ? `; ${why}` : ""}.`;
}

/** A finished cut as the main process records it. */
export interface FinishedCut {
  rev: number;
  output: string;
  size: number | null;
  modified: number | null;
  /** cutSig of the entry as planned. */
  sig: string | null;
  /** Where the cut starts in the original, and how long it is (seconds). */
  start: number | null;
  duration: number | null;
  /**
   * The source clip (size, modified time) it was cut from (review #5). A new recording saved under the same name
   * is a different clip: it never gets this cut. Absent on records made before (then not checked).
   */
  source?: { size: number; modified: number } | null;
  /** It went into the Maybe\ subfolder (docs/20 C). Absent = the output folder itself. */
  maybe?: boolean;
}

/** A finished montage cut as the main process records it (docs/20 B). */
export interface FinishedMontage extends MontageCut {
  source: { size: number; modified: number };
}

/** Puts a finished montage cut on the entry when it's newer than the one it knows (and from this very clip). */
export function applyMontageFinished(e: ClipEntry, f: FinishedMontage | undefined): ClipEntry {
  if (!f) return e;
  if (f.source.size !== e.size || Math.abs(f.source.modified - e.modified) >= 2000) return e;
  if (e.montageCut && e.montageCut.at >= f.at) return e;
  const { source: _s, ...cut } = f;
  return { ...e, montageCut: cut };
}
/**
 * Puts a finished cut on the entry when it's newer than the one the entry knows (and not from a
 * revision the entry hasn't reached: the clip file was replaced and started over).
 */
export function applyFinished(e: ClipEntry, f: FinishedCut | undefined): ClipEntry {
  if (!f || f.rev > e.rev) return e;
  if (f.source && (f.source.size !== e.size || Math.abs(f.source.modified - e.modified) >= 2000)) return e;
  const newer = e.outputRev === null || f.rev > e.outputRev || (f.rev === e.outputRev && e.output !== f.output);
  return newer ? { ...e, output: f.output, outputSize: f.size, outputModified: f.modified, outputRev: f.rev, outputSig: f.sig, outputStart: f.start, outputDuration: f.duration, outputMaybe: f.maybe === true } : e;
}

/** A clip set aside because it's an exact copy of another clip in the folder. */
export interface SetAside {
  file: string;
  /** The clip it's a copy of (the one that is reviewed). */
  sameAs: string;
}

/**
 * Exact copies (owner 2026-12-04, docs/19 F): `groups` are sets of files with the same content, in list
 * order. In each set one clip is reviewed; the others are set aside (never deleted). A clip that already has
 * work (marks, label, status, …) or "Review anyway" is never set aside; the reviewed one is the first with
 * work, else the one without a copy suffix ("X - Copy", "X (2)"), else the first.
 */
export function setAsideCopies(groups: string[][], clips: ClipEntry[]): SetAside[] {
  const byFile = new Map(clips.map((c) => [c.file, c]));
  const out: SetAside[] = [];
  for (const g of groups) {
    const stays = g.filter((f) => {
      const e = byFile.get(f);
      return !!e && (hasWork(e) || e.keepCopy);
    });
    const main = stays[0] ?? g.find((f) => !hasCopySuffix(f)) ?? g[0];
    for (const f of g) if (f !== main && !stays.includes(f)) out.push({ file: f, sameAs: main });
  }
  return out;
}

/** A real change? Deep equality for plain data (JSON-like), key order ignored (marks read from a file come as in/out/action). */
export function sameValue(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== "object" || typeof b !== "object" || a === null || b === null) return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const ka = Object.keys(a);
  const kb = Object.keys(b);
  return ka.length === kb.length && ka.every((k) => sameValue((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]));
}

export function toggleTag(tags: string[], tag: string): string[] {
  if (!tag) return tags;
  return tags.includes(tag) ? tags.filter((t) => t !== tag) : [...tags, tag];
}

/** The marks the clip uses: its own, or the defaults (whole clip, ACTION at the guessed moment). */
export function marksOf(entry: ClipEntry, durationSec: number, action: number | null): Marks {
  return clampMarks(entry.marks ?? defaultMarks(durationSec, action), durationSec);
}

export function clipComment(entry: ClipEntry): string {
  return [entry.label.trim(), tagText(entry.tags)].filter(Boolean).join(" · ");
}

/**
 * The new name. A processed clip must never look like an original (owner 2026-12-03): with no label
 * the tags stand in for it ("… – kill, clutch"), and with neither the name ends in "cut".
 */
export function clipName(entry: ClipEntry, id: ClipIdentity, pattern: string): string {
  const p = pattern.trim() || DEFAULT_NAME_PATTERN;
  const hasLabel = p.includes("{label}");
  const hasTags = p.includes("{tags}");
  const tags = tagText(entry.tags);
  let label = entry.label.trim() || (hasTags ? "" : tags.toLowerCase());
  const marked = (hasLabel && cleanPart(label) !== "") || (hasTags && tags !== "");
  if (!marked && hasLabel) label = CUT_WORD;
  const name = buildClipName(p, { game: id.game, date: id.date, time: id.time, label, tags });
  return marked || hasLabel ? name : `${name} – ${CUT_WORD}`;
}
export const CUT_WORD = "cut";

export interface ClipSource {
  path: string;
  durationSec: number;
  hdr: boolean;
  /** Keyframe times; null = not read (Instant still works, the snap just isn't shown). */
  keyframes: number[] | null;
  /** The sound tracks in order (codec, channels), for Precise's MP4 (review #6). Absent = copied as before. */
  audio?: { codec: string; channels: number | null }[];
  /** Its video, for the Apple tag of an HEVC clip copied into MP4/MOV (docs/34 C1). */
  video?: { codec: string; dolbyVision?: boolean } | null;
}

export type ClipPlan =
  | {
      ok: true;
      mode: "instant" | "exact";
      /** File name without extension, and the extension. */
      name: string;
      ext: string;
      /** Per-game subfolder, when that setting is on. */
      subfolder: string | null;
      args: string[];
      /** Shown on the clip's row when Precise had to convert sound to AAC (review #6); null otherwise. */
      audioNote: string | null;
      marks: Marks;
      /** Where the kept part really starts (Instant: the keyframe; Exact: IN). */
      realStart: number;
    }
  | { ok: false; reason: string };

/**
 * A montage cut (docs/20 B): its place, the total, the role and the AI's label. The name starts with the place
 * ("07 – "), the label is the AI's when the clip has none of its own (item 20), the comment says "Montage #7 of 27 ·
 * role", and per-game subfolders don't apply (the Montage folder stays in order).
 */
export interface MontagePart {
  rank: number;
  total: number;
  role: string;
  aiLabel: string;
  /** Where the piece starts in the song (R4 A), seconds; null/absent = no song. In the comment: "song 1:42.40". */
  songIn?: number | null;
}

/** The label a montage cut's name uses: the clip's own, else the AI's (docs/20 item 20). */
export const montageLabel = (entry: ClipEntry, aiLabel: string) =>
  // Characters a file name can't hold are dropped from the AI's label (not turned into "_": "kill: \"clean\"" → "kill clean").
  entry.label.trim() || cleanPart(aiLabel.replace(/[<>:"/\\|?*\u0000-\u001f]/g, " ").replace(/\s+/g, " ").trim());

/** Everything needed to process one clip. Nothing here touches the disk. */
export function planClip(src: ClipSource, entry: ClipEntry, id: ClipIdentity, s: ClipSettings, action: number | null = null, montage: MontagePart | null = null): ClipPlan {
  const mode = s.mode === "exact" || entry.exact ? "exact" : "instant";
  const base = marksOf(entry, src.durationSec, action);
  // Extra time: both ends in Precise; Fast only at the end, as it already starts a little early (docs/19 B).
  const marks = clampMarks({ ...base, in: base.in - (mode === "exact" ? s.extraSec : 0), out: base.out + s.extraSec }, src.durationSec);
  if (!(src.durationSec > 0)) return { ok: false, reason: "Couldn't read this clip's length, so it can't be cut." };
  if (mode === "exact" && src.hdr) return { ok: false, reason: "This clip is HDR. Precise can't keep HDR colors yet: use Fast for it." };
  const srcExt = (src.path.match(/\.([^.\\/]+)$/)?.[1] ?? "mp4").toLowerCase();
  const ext = mode === "exact" ? "mp4" : srcExt;
  const named = montage ? { ...entry, label: montageLabel(entry, montage.aiLabel) } : entry;
  const name = montage ? `${montagePrefix(montage.rank, montage.total)}${clipName(named, id, s.namePattern)}` : clipName(entry, id, s.namePattern);
  const songAt = montage && montage.songIn !== undefined && montage.songIn !== null ? ` · song ${songClockExact(montage.songIn)}` : "";
  const comment = montage ? [`${montageComment(montage.rank, montage.total, montage.role)}${songAt}`, clipComment(named)].filter(Boolean).join(" · ") : clipComment(entry);
  const meta: ClipMeta = { title: name, comment, original: entry.file };
  const convert = mode === "exact" ? audioToConvert(src.audio ?? [], ext) : [];
  const args = mode === "exact" ? exactArgs(src.path, marks, meta, ext, convert) : instantArgs(src.path, marks, meta, ext, src.video);
  const audioNote = convert.length ? `Sound converted to AAC (${[...new Set(convert.map((c) => c.codec.toUpperCase()))].join(", ")} in an MP4 fails with older FFmpeg and won't play in many players and editors)` : null;
  const realStart = mode === "exact" || !src.keyframes ? marks.in : instantCut(src.keyframes, marks).start;
  const subfolder = s.perGameFolders && !montage ? cleanPart(id.game) || null : null;
  return { ok: true, mode, name, ext, subfolder, args, marks, realStart, audioNote };
}
