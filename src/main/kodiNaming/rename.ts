// Rename / move / copy + undo for Name for Kodi (engine only; docs/09 section 2, steps 6-7).
//
// Safety rules:
// - Only rows the user ticked, with a target, that are not blocked. Every target is checked again
//   right before the move; nothing is ever overwritten.
// - Same drive: a move is a rename, never copy + delete.
// - Other drive (library folder elsewhere): the file is COPIED to "<target>.partial", the copy is
//   checked (same size, and read back and compared with the original), then given its real name.
//   The original is never touched; the user deletes it after checking Kodi.
// - No-overwrite guarantee: Windows' rename REPLACES an existing file, so the new name is made as
//   a hard link first (which fails if the name is taken) and only then is the old name removed.
//   Drives without hard links (FAT32/exFAT) fall back to "check, then rename".
// - The undo record is written BEFORE the first move and updated after each one, so even a crash
//   mid-way leaves a record of what moved.
// - One undo record per rename job, each undone on its own (owner decision 2026-11-24). Undo first
//   checks each file is still where the job left it (same place, same size, same last-modified
//   time); files that aren't
//   are listed, never guessed. Undo of a copy deletes the copy only when the original is still
//   there. Undo removes only folders the job created, and only when they are empty.
// - Records survive closing the app: the newest 20 jobs, none older than 30 days. Pruning and
//   "Clear rename history" delete only our own undo records in the undo folder, never videos.

import { createHash } from "node:crypto";
import * as fs from "node:fs";
import * as path from "node:path";
import { copiedMessage, formatBytes, jobLabel, leftoversMessage } from "../../shared/kodiNaming/destination";
import { parseEpisodeName } from "../../shared/kodiNaming/parseFilename";
import { KODI_VIDEO } from "./gather";
import type { PreviewRow } from "../../shared/kodiNaming/matcher";
import type { JobSetup, RenameAgainChange } from "../../shared/kodiNaming/renameAgain";

export const UNDO_VERSION = 2;

export interface UndoMove {
  from: string;
  to: string;
  done: boolean;
  /** "copy" = the original stayed at `from` (version 1 records only had moves). */
  op?: "move" | "copy";
  /** File size when the job finished with it (undo checks the file is still the same). */
  size?: number;
  /** Last-modified time (ms) of the renamed file or the copy when the job finished with it. */
  mtimeMs?: number;
  /** For a copy: the original's last-modified time (undo deletes the copy only if it still matches). */
  fromMtimeMs?: number;
  /** True for the video itself (false for subtitles travelling with it). */
  video?: boolean;
}
export interface JobInfo {
  show: string;
  seasons: number[];
  /** Video files the job renamed, moved or copied. */
  files: number;
  copied: number;
}
export interface UndoRecord {
  version: number;
  createdAt: string;
  job?: JobInfo;
  moves: UndoMove[];
  /** Folders the job created, parents first. */
  createdDirs: string[];
  undoneAt?: string;
  /** The page's choices for this job, for "Rename again" (records written before it have none). */
  setup?: JobSetup;
}
export interface RenameResult {
  /** The undo record for this job ("" when nothing was done, so no record was written). */
  undoFile: string;
  /** Files moved (`video` false for subtitles travelling with a video). */
  renamed: { from: string; to: string; video?: boolean }[];
  /** Files copied to another drive (originals kept). */
  copied: { from: string; to: string; video?: boolean }[];
  skipped: { from: string; to?: string; reason: string }[];
  /** "Copied 26 files. The originals are still in …; delete them yourself after checking Kodi." */
  message?: string;
  /** Set when the job did not start at all (not enough space). */
  error?: string;
  /** Folders files were moved out of, and what is left in them (nothing is ever deleted). */
  leftovers: Leftovers[];
}
export interface Leftovers {
  folder: string;
  movies: number;
  otherVideos: number;
  otherFiles: number;
  /** "The original folder now holds only the movie and extras." (undefined while episodes remain). */
  message?: string;
}
export interface UndoResult {
  restored: { from: string; to: string }[];
  /** Copies deleted (their originals were still there). */
  removedCopies: string[];
  skipped: { from: string; to: string; reason: string }[];
  removedDirs: string[];
}

const same = (a: string, b: string) => path.resolve(a).toLowerCase() === path.resolve(b).toLowerCase();
const driveOf = (p: string) => path.parse(path.resolve(p)).root.toLowerCase();
const sizeOf = (p: string): number | undefined => statOf(p)?.size;
function statOf(p: string): { size: number; mtimeMs: number } | undefined {
  try {
    const st = fs.statSync(p);
    return { size: st.size, mtimeMs: st.mtimeMs };
  } catch {
    return undefined;
  }
}
/** Same last-modified time (2 s leeway: FAT32 drives and some network shares round the time). */
const sameTime = (a: number | undefined, b: number) => a === undefined || Math.abs(a - b) <= 2000;

export class MoveError extends Error {
  constructor(
    readonly reason: "exists" | "missing" | "other-drive" | "failed" | "changed" | "copy-check",
    message: string,
  ) {
    super(message);
  }
}

/** Moves one file without ever replacing an existing one. */
export function moveNoOverwrite(from: string, to: string): void {
  if (!fs.existsSync(from)) throw new MoveError("missing", "The file is no longer there");
  if (driveOf(from) !== driveOf(to)) throw new MoveError("other-drive", "The new place is on a different drive");
  if (same(from, to)) {
    fs.renameSync(from, to); // only the letter case changes
    return;
  }
  if (fs.existsSync(to)) throw new MoveError("exists", "A file with the new name already exists");
  try {
    fs.linkSync(from, to);
  } catch (e) {
    const code = (e as NodeJS.ErrnoException).code;
    if (code === "EEXIST") throw new MoveError("exists", "A file with the new name already exists");
    if (code === "EXDEV") throw new MoveError("other-drive", "The new place is on a different drive");
    // No hard links on this drive (FAT32/exFAT): check, then rename.
    if (fs.existsSync(to)) throw new MoveError("exists", "A file with the new name already exists");
    try {
      fs.renameSync(from, to);
      return;
    } catch (e2) {
      throw new MoveError("failed", `Windows refused the rename (${(e2 as NodeJS.ErrnoException).code ?? "error"})`);
    }
  }
  try {
    fs.unlinkSync(from);
  } catch (e) {
    // The old name is in use (file open in a player?): take the new name away again, so the
    // file stays exactly as it was. Only the link we just made is removed; the data is untouched.
    try {
      fs.unlinkSync(to);
    } catch {
      /* leave both names; the undo file still lists this move as not done */
    }
    throw new MoveError("failed", `The file is in use (${(e as NodeJS.ErrnoException).code ?? "error"}); close it and try again`);
  }
}

function hashFile(p: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const h = createHash("sha256");
    fs.createReadStream(p)
      .on("data", (d) => h.update(d))
      .on("error", reject)
      .on("end", () => resolve(h.digest("hex")));
  });
}

/**
 * Copies one file to another drive and checks the copy: same size, then both read back and
 * compared. The copy is made as "<to>.partial" and only gets its real name once it checks out;
 * a failed copy is removed. The original is never changed. Returns the size.
 */
export async function copyVerified(from: string, to: string): Promise<number> {
  if (!fs.existsSync(from)) throw new MoveError("missing", "The file is no longer there");
  if (fs.existsSync(to)) throw new MoveError("exists", "A file with the new name already exists");
  const partial = `${to}.partial`;
  if (fs.existsSync(partial)) throw new MoveError("exists", `An unfinished copy ("${path.basename(partial)}") is in the way; delete it and try again`);
  try {
    await fs.promises.copyFile(from, partial, fs.constants.COPYFILE_EXCL);
  } catch (e) {
    try {
      fs.unlinkSync(partial);
    } catch {
      /* nothing was written */
    }
    const code = (e as NodeJS.ErrnoException).code;
    throw new MoveError("failed", code === "ENOSPC" ? "The library drive is full" : `The copy failed (${code ?? "error"})`);
  }
  try {
    const size = fs.statSync(from).size;
    if (fs.statSync(partial).size !== size) throw new MoveError("copy-check", "The copy is not the same size as the original");
    const [a, b] = await Promise.all([hashFile(from), hashFile(partial)]);
    if (a !== b) throw new MoveError("copy-check", "The copy doesn't match the original when read back");
    moveNoOverwrite(partial, to);
    return size;
  } catch (e) {
    try {
      fs.unlinkSync(partial); // our own unfinished copy
    } catch {
      /* already gone */
    }
    if (e instanceof MoveError) throw e;
    throw new MoveError("copy-check", `The copy couldn't be checked (${(e as NodeJS.ErrnoException).code ?? "error"})`);
  }
}

/** Creates the folder (and any missing parents); returns the ones it created, parents first. */
function makeDirs(dir: string): string[] {
  const missing: string[] = [];
  let d = path.resolve(dir);
  while (!fs.existsSync(d)) {
    missing.unshift(d);
    const parent = path.dirname(d);
    if (parent === d) break;
    d = parent;
  }
  for (const m of missing) fs.mkdirSync(m);
  return missing;
}

function uniqueUndoPath(undoDir: string, now: Date): string {
  const stamp = now.toISOString().replace(/[-:]/g, "").replace("T", "-").replace(/\..*/, "");
  let p = path.join(undoDir, `rename-${stamp}.json`);
  for (let n = 2; fs.existsSync(p); n++) p = path.join(undoDir, `rename-${stamp}-${n}.json`);
  return p;
}

/** How hard the undo record write tries again (antivirus and the indexer hold files for a moment). Tests shorten it. */
export const recordRetry = { attempts: 6, delayMs: 20 };

/** The two file operations the record write uses (a swappable object so tests can make them fail like antivirus does). */
export const recordIo = {
  write: (file: string, text: string): void => fs.writeFileSync(file, text, "utf8"),
  replace: (from: string, to: string): void => fs.renameSync(from, to),
};

const pause = (ms: number) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

/**
 * Saves the undo record: write a .tmp file, then replace the record with it. On Windows the replace
 * can fail for a moment (antivirus, the search indexer), so it is tried again a few times; as a last
 * resort the record file is written in place. Returns false when none of it worked: the caller carries
 * on and reports it, instead of dropping a job whose files have already moved (docs/14, R3).
 */
function writeRecord(file: string, rec: UndoRecord): boolean {
  const tmp = `${file}.tmp`;
  const text = JSON.stringify(rec, null, 2) + "\n";
  for (let attempt = 1; attempt <= recordRetry.attempts; attempt++) {
    try {
      recordIo.write(tmp, text);
      recordIo.replace(tmp, file); // our own file in our own folder
      return true;
    } catch {
      if (attempt < recordRetry.attempts) pause(recordRetry.delayMs * attempt);
    }
  }
  try {
    recordIo.write(file, text);
    try {
      fs.unlinkSync(tmp);
    } catch {
      /* the leftover .tmp is harmless */
    }
    return true;
  } catch {
    return false;
  }
}

const RECORD_WARNING =
  "Couldn't save the undo list (another program may have it open), so Undo may not work for this job. The files were still moved; the list above shows where they are now.";

// ---------------------------------------------------------------------------------------------
// Space check (shown before a job that copies)

export interface SpaceCheck {
  drives: { drive: string; folder: string; needed: number; free?: number; enough: boolean }[];
  /** Bytes all copies need together. */
  needed: number;
  /** "Copying needs 12.3 GB on E:\, but only 8.1 GB is free." */
  warnings: string[];
  /** False when a drive is too full: the job won't start. */
  ok: boolean;
}

const LOW_SPACE_MARGIN = 1024 ** 3; // warn when under 1 GB would be left

/** Free space where a folder is (or would be): the nearest folder that exists. */
export function freeSpaceAt(dir: string): number | undefined {
  let d = path.resolve(dir);
  while (!fs.existsSync(d) && path.dirname(d) !== d) d = path.dirname(d);
  try {
    const s = fs.statfsSync(d);
    return s.bavail * s.bsize;
  } catch {
    return undefined;
  }
}

const copyRows = (rows: PreviewRow[]) => rows.filter((r) => r.include && r.target && r.operation === "copy" && r.status !== "blocked" && r.status !== "no-match" && r.status !== "unchanged");

/** How much space the copies in a preview need on each drive, and whether it fits. */
export function checkSpace(rows: PreviewRow[], opts: { freeSpace?: (dir: string) => number | undefined } = {}): SpaceCheck {
  const free = opts.freeSpace ?? freeSpaceAt;
  const byDrive = new Map<string, { folder: string; needed: number }>();
  for (const r of copyRows(rows)) {
    const files = [r.source, ...r.sidecars.filter((s) => s.target).map((s) => s.source)];
    const bytes = files.reduce((n, f) => n + (sizeOf(f) ?? 0), 0);
    const d = driveOf(r.target!);
    const e = byDrive.get(d) ?? { folder: path.dirname(r.target!), needed: 0 };
    e.needed += bytes;
    byDrive.set(d, e);
  }
  const drives = [...byDrive.entries()].map(([drive, e]) => {
    const f = free(e.folder);
    return { drive, folder: e.folder, needed: e.needed, free: f, enough: f === undefined || f >= e.needed };
  });
  const warnings: string[] = [];
  for (const d of drives) {
    const name = d.drive.toUpperCase();
    if (!d.enough) warnings.push(`Copying needs ${formatBytes(d.needed)} on ${name}, but only ${formatBytes(d.free!)} is available.`);
    else if (d.free !== undefined && d.free - d.needed < LOW_SPACE_MARGIN) warnings.push(`${name} will have less than 1 GB available after copying.`);
    else if (d.free === undefined) warnings.push(`Couldn't read the available space on ${name}.`);
  }
  return { drives, needed: drives.reduce((n, d) => n + d.needed, 0), warnings, ok: drives.every((d) => d.enough) };
}

/** The folder the originals are in (their shared parent), for the "Copied N files" message. */
function commonFolder(files: string[]): string {
  const dirs = files.map((f) => path.dirname(path.resolve(f)));
  let common = dirs[0] ?? "";
  for (const d of dirs) {
    while (common && !(d.toLowerCase() === common.toLowerCase() || d.toLowerCase().startsWith(common.toLowerCase().replace(/[\\/]+$/, "") + path.sep))) {
      const up = path.dirname(common);
      if (up === common) return common;
      common = up;
    }
  }
  return common;
}

// ---------------------------------------------------------------------------------------------
// Running a job

/**
 * Renames, moves or copies the ticked rows of a preview as one job (one undo-history entry).
 * Writes the undo record first, then trims the history. A job that needs more space than the
 * library drive has does not start at all.
 */
export async function applyRenames(
  rows: PreviewRow[],
  opts: {
    undoDir: string;
    now?: () => Date;
    /** For the history entry: "Cowboy Bebop, Season 01: 26 files, today 9:52". */
    show?: string;
    /** Saved in the record so an undone job can be opened again ("Rename again"). */
    setup?: JobSetup;
    freeSpace?: (dir: string) => number | undefined;
    onProgress?: (done: number, total: number, file: string) => void;
  },
): Promise<RenameResult> {
  const skipped: RenameResult["skipped"] = [];
  const planned: { row: PreviewRow; moves: { from: string; to: string; op: "move" | "copy"; video: boolean }[] }[] = [];
  const claimed = new Set<string>();

  for (const r of rows) {
    if (!r.include) continue;
    if (!r.target || r.status === "blocked" || r.status === "no-match" || r.status === "unchanged" || r.status === "movie") {
      skipped.push({ from: r.source, to: r.target, reason: r.status === "unchanged" ? "Already named this way" : "Not renamable (see the row's reasons)" });
      continue;
    }
    // Another drive is always a copy (never copy + delete); the preview can also ask for a copy.
    const op = r.operation === "copy" || driveOf(r.source) !== driveOf(r.target) ? "copy" : "move";
    const moves = [
      { from: r.source, to: r.target, op, video: true },
      ...r.sidecars.filter((s) => s.target).map((s) => ({ from: s.source, to: s.target!, op, video: false })),
    ] as { from: string; to: string; op: "move" | "copy"; video: boolean }[];
    const clash = moves.find((m) => claimed.has(m.to.toLowerCase()));
    if (clash) {
      skipped.push({ from: r.source, to: r.target, reason: `Another ticked file would also be called "${path.basename(clash.to)}"` });
      continue;
    }
    if (moves.some((m) => driveOf(m.from) !== driveOf(r.source))) {
      skipped.push({ from: r.source, to: r.target, reason: "Its subtitle files are on a different drive" });
      continue;
    }
    for (const m of moves) claimed.add(m.to.toLowerCase());
    planned.push({ row: r, moves });
  }
  if (!planned.length) return { undoFile: "", renamed: [], copied: [], skipped, leftovers: [] };

  const space = checkSpace(planned.map((p) => ({ ...p.row, operation: p.moves[0].op })), { freeSpace: opts.freeSpace });
  if (!space.ok) {
    const error = space.warnings.find((w) => w.startsWith("Copying needs")) ?? "Not enough free space.";
    for (const p of planned) skipped.push({ from: p.row.source, to: p.row.target, reason: error });
    return { undoFile: "", renamed: [], copied: [], skipped, error, leftovers: [] };
  }

  fs.mkdirSync(opts.undoDir, { recursive: true });
  const now = (opts.now ?? (() => new Date()))();
  const undoFile = uniqueUndoPath(opts.undoDir, now);
  const seasons = [...new Set(planned.flatMap((p) => p.row.episodes.map((e) => e.season)))].sort((a, b) => a - b);
  const rec: UndoRecord = {
    version: UNDO_VERSION,
    createdAt: now.toISOString(),
    job: { show: opts.show ?? "", seasons, files: 0, copied: 0 },
    moves: planned.flatMap((p) => p.moves.map((m) => ({ ...m, done: false }))),
    createdDirs: [],
    ...(opts.setup ? { setup: opts.setup } : {}),
  };
  if (!writeRecord(undoFile, rec)) {
    // Not even the first record: no file has been touched yet, so stop here and change nothing.
    const error = "Couldn't save the undo list (another program may have it open), so nothing was changed. Try again in a moment.";
    for (const p of planned) skipped.push({ from: p.row.source, to: p.row.target, reason: error });
    return { undoFile: "", renamed: [], copied: [], skipped, error, leftovers: [] };
  }

  const renamed: RenameResult["renamed"] = [];
  const copied: RenameResult["copied"] = [];
  /** Each file's size before it was moved or copied (for the check against the disk). */
  const sizes = new Map<string, number | undefined>();
  const total = rec.moves.length;
  let step = 0;
  let recordFailed = false;
  for (const p of planned) {
    let videoFailed = false;
    for (const m of p.moves) {
      const entry = rec.moves.find((x) => x.from === m.from && x.to === m.to)!;
      opts.onProgress?.(step++, total, m.from);
      // The video didn't move (open in a player, copy check failed, ...): its subtitles stay beside it
      // instead of being separated from it (docs/14, R2).
      if (!m.video && videoFailed) {
        skipped.push({ from: m.from, to: m.to, reason: "Its video wasn't moved, so this file stays beside it" });
        continue;
      }
      const before = statOf(m.from)?.size;
      try {
        rec.createdDirs.push(...makeDirs(path.dirname(m.to)));
        if (m.op === "copy") {
          entry.size = await copyVerified(m.from, m.to);
          entry.fromMtimeMs = statOf(m.from)?.mtimeMs;
          copied.push({ from: m.from, to: m.to, video: m.video });
        } else {
          moveNoOverwrite(m.from, m.to);
          entry.size = sizeOf(m.to);
          renamed.push({ from: m.from, to: m.to, video: m.video });
        }
        sizes.set(m.to.toLowerCase(), before);
        entry.mtimeMs = statOf(m.to)?.mtimeMs;
        entry.done = true;
        if (m.video) {
          rec.job!.files++;
          if (m.op === "copy") rec.job!.copied++;
        }
      } catch (e) {
        if (m.video) videoFailed = true;
        skipped.push({ from: m.from, to: m.to, reason: e instanceof MoveError ? e.message : `Unexpected problem: ${(e as Error).message}` });
      }
      if (!writeRecord(undoFile, rec)) recordFailed = true;
    }
  }
  if (recordFailed && writeRecord(undoFile, rec)) recordFailed = false; // one more try with everything known
  opts.onProgress?.(total, total, "");
  // Checked against the disk, not the plan (owner, 2026-11-24): a file that isn't really there
  // goes to the "not moved" list with the reason.
  for (const list of [renamed, copied]) {
    for (let i = list.length - 1; i >= 0; i--) {
      const m = list[i];
      const problem = checkOnDisk(m.from, m.to, list === copied ? "copy" : "move", sizes.get(m.to.toLowerCase()));
      if (!problem) continue;
      list.splice(i, 1);
      skipped.push({ from: m.from, to: m.to, reason: `Checked after the job: ${problem}` });
    }
  }
  pruneUndoHistory(opts.undoDir, { now });
  const copiedVideos = rec.moves.filter((m) => m.op === "copy" && m.video && m.done).map((m) => m.from);
  // Folders videos were moved out of: say what is left (never delete anything).
  const emptied = [...new Set(rec.moves.filter((m) => m.op !== "copy" && m.video && m.done).map((m) => path.dirname(m.from)))];
  // The job's own target folders inside a source folder (e.g. a show folder from an earlier run) are not "extras".
  const targetDirs = (d: string): string[] => {
    const out: string[] = [];
    const root = path.resolve(d).toLowerCase() + path.sep;
    for (const m of rec.moves.filter((x) => x.done)) {
      for (let p = path.dirname(m.to); path.resolve(p).toLowerCase().startsWith(root); p = path.dirname(p)) out.push(p);
    }
    return out;
  };
  const leftovers = emptied
    .filter((d) => !emptied.some((o) => o !== d && rec.createdDirs.includes(o)))
    .map((d) => describeLeftovers(d, { ignore: [...rec.createdDirs, ...targetDirs(d)] }));
  return {
    undoFile,
    renamed,
    copied,
    skipped,
    message: [copiedVideos.length ? copiedMessage(copiedVideos.length, commonFolder(copiedVideos)) : "", recordFailed ? RECORD_WARNING : ""].filter(Boolean).join(" ") || undefined,
    leftovers,
  };
}

/**
 * One file after a job, checked on the disk: the new file is there with the size the original
 * had, and the original is gone (move) or still there (copy). Undefined when all is well.
 */
export function checkOnDisk(from: string, to: string, op: "move" | "copy", sizeBefore: number | undefined): string | undefined {
  const now = statOf(to);
  if (!now) return "the new file is not there";
  if (sizeBefore !== undefined && now.size !== sizeBefore) return `the new file has a different size (${now.size} bytes, the original had ${sizeBefore})`;
  const fromThere = fs.existsSync(from);
  if (op === "move" && fromThere && !same(from, to)) return "the original is still in its old place";
  if (op === "copy" && !fromThere) return "the original is no longer in its old place";
  return undefined;
}

const SYSTEM_FILES = new Set(["desktop.ini", "thumbs.db", ".ds_store"]);

/**
 * What a folder holds apart from what a job took out of it (`gone`) and the folders it made
 * (`ignore`): movie-looking videos, other videos, and other files ("extras"). Reads only.
 */
export function describeLeftovers(folder: string, opts: { gone?: string[]; ignore?: string[] } = {}): Leftovers {
  const gone = new Set((opts.gone ?? []).map((p) => path.resolve(p).toLowerCase()));
  const ignore = new Set((opts.ignore ?? []).map((p) => path.resolve(p).toLowerCase()));
  const left = { folder, movies: 0, otherVideos: 0, otherFiles: 0 };
  let entries: fs.Dirent[] = [];
  try {
    entries = fs.readdirSync(folder, { withFileTypes: true });
  } catch {
    /* folder gone or unreadable: nothing to report */
  }
  for (const e of entries) {
    const full = path.resolve(folder, e.name).toLowerCase();
    if (gone.has(full) || ignore.has(full) || SYSTEM_FILES.has(e.name.toLowerCase())) continue;
    if (e.isFile() && KODI_VIDEO.test(e.name)) {
      if (parseEpisodeName(e.name).movie) left.movies++;
      else left.otherVideos++;
    } else left.otherFiles++;
  }
  return { ...left, message: leftoversMessage(left) };
}

export function readUndoRecord(file: string): UndoRecord {
  const rec = JSON.parse(fs.readFileSync(file, "utf8")) as UndoRecord;
  if (!rec || !Array.isArray(rec.moves) || typeof rec.version !== "number") throw new Error("Not a rename undo file");
  if (rec.version > UNDO_VERSION) throw new Error("This undo file was written by a newer version of the app");
  return rec;
}

/**
 * Undoes one job. Each file is first checked to be where the job left it (same size); moved
 * files go back to their old names, copies are deleted when their original is still there.
 * Everything else is listed with the reason and left alone.
 */
export function undoRenames(undoFile: string): UndoResult {
  const rec = readUndoRecord(undoFile);
  const restored: UndoResult["restored"] = [];
  const removedCopies: string[] = [];
  const skipped: UndoResult["skipped"] = [];

  for (const m of [...rec.moves].reverse()) {
    if (!m.done) continue;
    try {
      const now = statOf(m.to);
      if (now === undefined) throw new MoveError("missing", "It is no longer where the rename put it");
      if (m.size !== undefined && now.size !== m.size) throw new MoveError("changed", "It has changed since the rename (different size)");
      if (!sameTime(m.mtimeMs, now.mtimeMs)) throw new MoveError("changed", "It has changed since the rename (different last-modified time)");
      if (m.op === "copy") {
        const original = statOf(m.from);
        if (original === undefined) throw new MoveError("missing", "The original is no longer there, so the copy was kept");
        if ((m.size !== undefined && original.size !== m.size) || !sameTime(m.fromMtimeMs, original.mtimeMs)) {
          throw new MoveError("changed", "The original has changed since the copy, so the copy was kept");
        }
        fs.unlinkSync(m.to); // the copy this job made; the original is still there
        removedCopies.push(m.to);
      } else {
        if (fs.existsSync(m.from) && !same(m.from, m.to)) throw new MoveError("exists", "A file is already back at the old name");
        makeDirs(path.dirname(m.from));
        moveNoOverwrite(m.to, m.from);
        restored.push({ from: m.to, to: m.from });
      }
      m.done = false;
    } catch (e) {
      skipped.push({ from: m.to, to: m.from, reason: e instanceof Error ? e.message : String(e) });
    }
    writeRecord(undoFile, rec); // if this fails, the end of the undo tries again
  }

  // Folders the job made, deepest first, only if now empty.
  const removedDirs: string[] = [];
  for (const d of [...rec.createdDirs].reverse()) {
    try {
      if (fs.existsSync(d) && fs.readdirSync(d).length === 0) {
        fs.rmdirSync(d);
        removedDirs.push(d);
      }
    } catch {
      /* in use or not empty: leave it */
    }
  }
  if (!rec.moves.some((m) => m.done)) rec.undoneAt = new Date().toISOString();
  if (!writeRecord(undoFile, rec)) {
    skipped.push({ from: undoFile, to: undoFile, reason: "Couldn't update the undo list (another program may have it open). The files above were put back, but the history may still show them as renamed." });
  }
  return { restored, removedCopies, skipped, removedDirs };
}

// ---------------------------------------------------------------------------------------------
// Undo history (Name for Kodi page only; kept after the app closes)

export const HISTORY_KEEP = 20;
export const HISTORY_MAX_AGE_DAYS = 30;

export interface RenameJob {
  file: string;
  createdAt: string;
  /** "Cowboy Bebop, Season 01: 26 files, today 9:52" */
  label: string;
  /** Files (videos and subtitles) this job can still put back. */
  moved: number;
  undone: boolean;
  canUndo: boolean;
  /** Fully undone and its choices were saved: the history shows "Rename again". */
  canRenameAgain: boolean;
}

/** One entry per rename job, newest first. */
export function listUndoRecords(undoDir: string, now: Date = new Date()): RenameJob[] {
  if (!fs.existsSync(undoDir)) return [];
  return fs
    .readdirSync(undoDir)
    .filter((f) => /^rename-.*\.json$/.test(f))
    .flatMap((f) => {
      try {
        const rec = readUndoRecord(path.join(undoDir, f));
        const moved = rec.moves.filter((m) => m.done).length;
        const job: JobInfo = rec.job ?? { show: "", seasons: [], files: rec.moves.filter((m) => m.video !== false).length, copied: 0 };
        return [
          {
            file: path.join(undoDir, f),
            createdAt: rec.createdAt,
            label: jobLabel(job, new Date(rec.createdAt), now),
            moved,
            undone: !!rec.undoneAt,
            canUndo: moved > 0,
            canRenameAgain: !!rec.undoneAt && moved === 0 && !!rec.setup,
          },
        ];
      } catch {
        return [];
      }
    })
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

/** The Undo button of one history entry. */
export const undoJob = undoRenames;

export interface RenameAgainPlan {
  setup: JobSetup;
  /** The job's videos that are back at their old names now (what the page reopens with). */
  files: string[];
  /** Videos missing or changed since the job, and subtitles that no longer travel with them. */
  changes: RenameAgainChange[];
}

/**
 * "Rename again" for an undone job: which of its videos are where the job found them, and what
 * changed since. Reads only. A video counts as changed when its size differs from the job's
 * record or its last-modified time moved (the undo put back the very same file, so both are known).
 */
export function renameAgainPlan(undoFile: string): RenameAgainPlan {
  const rec = readUndoRecord(undoFile);
  if (!rec.setup) throw new Error(RENAME_AGAIN_OLD);
  if (!rec.undoneAt || rec.moves.some((m) => m.done)) throw new Error("Only an undone job can be renamed again.");
  const files: string[] = [];
  const changes: RenameAgainChange[] = [];
  for (const m of rec.moves) {
    const now = statOf(m.from);
    if (m.video === false) {
      if (!now) changes.push({ path: m.from, kind: "subtitle-missing" });
      continue;
    }
    if (!now) {
      changes.push({ path: m.from, kind: "missing" });
      continue;
    }
    const time = m.op === "copy" ? m.fromMtimeMs : m.mtimeMs;
    if ((m.size !== undefined && now.size !== m.size) || !sameTime(time, now.mtimeMs)) changes.push({ path: m.from, kind: "changed" });
    files.push(m.from);
  }
  return { setup: rec.setup, files, changes };
}
const RENAME_AGAIN_OLD = "This job was saved before Rename again existed.";

const isRecordName = (f: string) => /^rename-[\w-]+\.json(\.tmp)?$/.test(f);

/**
 * Keeps the newest 20 jobs and deletes any older than 30 days. Only our own `rename-*.json`
 * files in the undo folder are touched; unreadable ones are left alone. Returns the files deleted.
 */
export function pruneUndoHistory(undoDir: string, opts: { now?: Date; keep?: number; maxAgeDays?: number } = {}): string[] {
  const now = (opts.now ?? new Date()).getTime();
  const keep = opts.keep ?? HISTORY_KEEP;
  const maxAgeMs = (opts.maxAgeDays ?? HISTORY_MAX_AGE_DAYS) * 24 * 60 * 60 * 1000;
  const deleted: string[] = [];
  listUndoRecords(undoDir).forEach((r, i) => {
    const age = now - Date.parse(r.createdAt);
    if (i >= keep || !(age <= maxAgeMs)) {
      try {
        fs.unlinkSync(r.file);
        deleted.push(r.file);
      } catch {
        /* in use: try again next time */
      }
    }
  });
  return deleted;
}

/**
 * "Clear rename history" (after the user confirms CLEAR_HISTORY_CONFIRM): deletes every undo
 * record. Videos are never touched. Returns how many records were removed.
 */
export function clearRenameHistory(undoDir: string): number {
  if (!fs.existsSync(undoDir)) return 0;
  let n = 0;
  for (const f of fs.readdirSync(undoDir)) {
    if (!isRecordName(f)) continue;
    try {
      fs.unlinkSync(path.join(undoDir, f));
      if (f.endsWith(".json")) n++;
    } catch {
      /* in use: leave it */
    }
  }
  return n;
}
