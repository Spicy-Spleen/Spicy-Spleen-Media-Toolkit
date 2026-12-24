// Clip Cutter (docs/17, R1): folders of game clips, analysis for the review screen, the autosaved
// project, the player's media protocol, and processing through the normal job queue.
// Originals are only ever read. Projects and settings live in %APPDATA%\SpicySpleen\clip-cutter.

import { execFile, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import * as fs from "node:fs";
import * as path from "node:path";
import { Readable } from "node:stream";
import {
  actionChecked,
  assignClipIds,
  boxFor,
  buildManifest,
  buildReadme,
  clipIdText,
  clockText,
  exportable,
  notReviewedClips,
  type ListedRecording,
  frameArgs,
  frameGeometry,
  gameKey,
  sheetPages,
  notIncludedReason,
  packageName,
  PDF_BATCH,
  sheetLayout,
  sheetTimes,
  type ExportClip,
} from "../shared/clipCutter/aiExport";
import { filmstripArgs, frameFileName, keyframeProbeArgs, previewCopyArgs, saveFirstFrameArgs, saveFrameArgs, waveformArgs } from "../shared/clipCutter/args";
import {
  CLIP_JOB_PREFIX,
  CLIP_MONTAGE_TAG,
  type ClipAnalysis,
  type ClipExportProgress,
  type ClipExportResult,
  type ClipFolder,
  type ClipFrameResult,
  type ClipProcessResult,
} from "../shared/clipCutter/ipcTypes";
import type { SheetCanvas } from "./clipSheets";
import { analyzeSound, parseKeyframes, WAVE_RATE } from "../shared/clipCutter/marks";
import { lyricsKind, LYRICS_EXTS, parseLyrics, songSummary, type ProjectSong, type SongLyric } from "../shared/clipCutter/song";
import { measureSong } from "./beats";
import { afterMontageTrash, montage, montageListText, montagePart, montageSig, montageState, MONTAGE_LIST_FILE, type MontageListPiece, type MontageTrashResult } from "../shared/clipCutter/montage";
import {
  applyFinished,
  applyMontageFinished,
  CLIP_EXTS,
  MAYBE_FOLDER,
  MONTAGE_FOLDER,
  FRAMES_FOLDER,
  type CutPlace,
  type FinishedMontage,
  cutSig,
  cutState,
  marksOf,
  DEFAULT_OUTPUT_SUBFOLDER,
  chosenOutput,
  withOutput,
  matchCount,
  mergeFolder,
  planClip,
  readProject,
  readSettings,
  type ClipProject,
  type ClipSettings,
  type CutFile,
  type FinishedCut,
} from "../shared/clipCutter/project";
import { clipIdentity } from "../shared/clipCutter/xboxName";
import type { FfmpegFound } from "../shared/ipc";
import { isPartialFile } from "../shared/output";
import type { QueueState, StartRequest, StartResult } from "../shared/queue";
import type { Recipe } from "../recipes/types";
import { probeFile } from "./engine/probe";

export const CLIP_RECIPE_PREFIX = "clip-cut:";

interface Deps {
  ffmpeg: () => Promise<FfmpegFound>;
  /** %APPDATA%\SpicySpleen\clip-cutter */
  storeDir: string;
  /** Preview copies for clips the player can't play (temp, emptied on quit). */
  previewDir: string;
  startQueue: (req: StartRequest) => StartResult;
  /** Moves a file to the Recycle Bin (never a permanent delete). */
  trash: (file: string) => Promise<void>;
  /** A hidden page that draws sheets and prints PDFs (Electron); closed after each export. */
  sheetCanvas?: () => Promise<SheetCanvas>;
  /**
   * Other heavy work that Clip Cutter must wait for (review #8: Shrink's Sample), as a message to show; null when
   * there's none. The queue's own Start refuses the same way.
   */
  otherWork?: () => string | null;
}

/** An old cut that a new one replaces, as it was when the tool made it. */
interface OldCut {
  path: string;
  size: number;
  modified: number;
}

/** A Clip Cutter job in the queue: its clip, the revision and signature planned, and where the cut starts. */
interface Pending {
  folder: string;
  file: string;
  rev: number;
  sig: string;
  name: string;
  replace: OldCut | null;
  start: number;
  duration: number;
  /** The source clip as it was when planned (review #5: a new recording with the same name isn't this one). */
  source: { size: number; modified: number };
  /** Where it goes (docs/20): the output folder, Maybe\ or Montage\. */
  place: CutPlace;
  /** Montage: the folder of its Montage list.txt (rewritten when the job ends in any way: round 2 review #5). */
  listDir?: string;
}

const key = (p: string) => path.resolve(p).toLowerCase();

/** A clip's file name as the window sends it: a plain name in the folder, never a path (review #9). */
export const plainName = (name: string) => !!name && name === path.basename(name) && name !== "." && name !== "..";

export class ClipCutterService {
  /** Folders opened in Clip Cutter: the media protocol serves files inside these only. */
  private folders = new Set<string>();
  private analysisCache = new Map<string, Promise<ClipAnalysis>>();
  private stripCache = new Map<string, Promise<string | null>>();
  private previews = new Map<string, Promise<string | null>>();
  /** One recipe per clip being processed, looked up by the queue (resolveRecipe). */
  private recipes = new Map<string, Recipe>();
  private nextRecipe = 1;
  /**
   * Queue jobs of Clip Cutter not finished yet: which project and clip, and the revision planned (docs/19 #1, #2).
   * Kept while a job is failed or cancelled too, so "Retry failed" in the queue still counts the cut (review #1).
   */
  private pending = new Map<string, Pending>();
  /** The last status the queue reported per job (fileId): only waiting / running count as "in the queue". */
  private jobStatus = new Map<string, string>();
  /** Handed to the queue, but not in a queue report yet (counts as queued until the queue says otherwise). */
  private unseen = new Set<string>();
  /** Process / Cut montage calls still reading clips before handing them to the queue. */
  private preparing = 0;
  /** Finished outputs, per folder|file, so a window save that hasn't heard of them yet can't wipe them. */
  private finished = new Map<string, FinishedCut>();
  /** Finished montage cuts (docs/20 B), per folder|file, the same way. */
  private finishedMontage = new Map<string, FinishedMontage>();
  /** Finished jobs still being wrapped up (old cut to the Recycle Bin, rename, project file). */
  private wrapping = new Set<Promise<void>>();

  constructor(private deps: Deps) {}

  // ---------- settings and projects ----------

  private settingsFile = () => path.join(this.deps.storeDir, "settings.json");
  private projectFile = (folder: string) =>
    path.join(this.deps.storeDir, "projects", `${createHash("sha1").update(key(folder)).digest("hex").slice(0, 16)}.json`);

  loadSettings(): ClipSettings {
    return readSettings(readJson(this.settingsFile()));
  }

  saveSettings(s: unknown): ClipSettings {
    const clean = readSettings(s);
    writeJson(this.settingsFile(), clean);
    return clean;
  }

  saveProject(p: unknown): boolean {
    const folder = (p as ClipProject | null)?.folder;
    if (typeof folder !== "string" || !this.folders.has(key(folder))) return false;
    writeJson(this.projectFile(folder), this.withFinished(readProject(p, folder)));
    return true;
  }

  /** Puts outputs the queue finished into the project, for clips still on the revision that was planned. */
  private withFinished(project: ClipProject): ClipProject {
    const fill = (e: ClipProject["clips"][number]) => {
      const k = `${key(project.folder)}|${e.file.toLowerCase()}`;
      return applyMontageFinished(applyFinished(e, this.finished.get(k)), this.finishedMontage.get(k));
    };
    return { ...project, clips: project.clips.map(fill), missing: project.missing.map(fill) };
  }

  /**
   * Called on every queue change. A finished Clip Cutter job is written into its project file here, in
   * the main process, so it counts even if another folder is on screen or the app quits next.
   */
  onQueueChange(state: QueueState): void {
    const before = this.jobStatus;
    this.jobStatus = new Map(state.jobs.filter((j) => j.fileId.startsWith(CLIP_JOB_PREFIX)).map((j) => [j.fileId, j.status]));
    for (const id of this.jobStatus.keys()) this.unseen.delete(id);
    // Round 2 review #5: a montage job that failed, was cancelled or skipped, was cleared from the queue (gone from
    // it), or was put back by "Retry failed": its Montage list.txt is written again, so "(being cut)" is never left
    // behind. A finished one is written by wrapUp, once it is recorded.
    const lists = new Map<string, { folder: string; dir: string }>();
    for (const [id, p] of this.pending) {
      if (!p.listDir || this.unseen.has(id)) continue;
      const now = this.jobStatus.get(id);
      if (now !== before.get(id) && now !== "done") lists.set(key(p.listDir), { folder: p.folder, dir: p.listDir });
    }
    for (const j of state.jobs) {
      const p = this.pending.get(j.fileId);
      // Failed or cancelled: kept, because "Retry failed" runs the same job again (review #1).
      if (!p || !["done", "skipped"].includes(j.status)) continue;
      this.pending.delete(j.fileId);
      if (j.status !== "done" || !j.outputPath) continue;
      const work = this.wrapUp(p, j.outputPath);
      this.wrapping.add(work);
      void work.finally(() => this.wrapping.delete(work));
    }
    for (const { folder, dir } of lists.values()) {
      try {
        const read = readProjectJson(this.projectFile(folder));
        if (read.json !== undefined) this.writeMontageList(this.withFinished(readProject(read.json, folder)), dir);
      } catch {
        /* written again with the next montage change */
      }
    }
  }

  /** Is this clip's job waiting or running in the queue? (A failed or cancelled one isn't: review #2.) */
  private inQueue(fileId: string): boolean {
    const st = this.jobStatus.get(fileId);
    return st === "waiting" || st === "running";
  }

  /**
   * Hands one clip to the queue. Its record is in place BEFORE the queue starts: a job can fail while the queue
   * is still starting it (an output folder on an unplugged drive), and that failure must reach the record, or the
   * clip would say "Already in the queue" until a restart (review #2).
   */
  handOver(fileId: string, p: Pending, req: StartRequest): StartResult | { ok: false; busy: true; message: string } {
    if (this.inQueue(fileId)) return { ok: false, busy: true, message: "Already in the queue. Cut it again once that one has finished." };
    const before = this.pending.get(fileId);
    this.pending.set(fileId, p);
    this.unseen.add(fileId);
    let r: StartResult;
    try {
      r = this.deps.startQueue(req);
    } catch (err) {
      r = { ok: false, message: (err as Error).message };
    }
    if (!(r.ok && r.added > 0)) {
      this.unseen.delete(fileId);
      if (before) this.pending.set(fileId, before);
      else this.pending.delete(fileId);
    }
    return r;
  }

  /**
   * Is Clip Cutter running FFmpeg outside the queue, or about to hand clips to it? An Export for AI (review #8), or
   * Process / Cut montage still reading its clips (round 2 review #6). Shrink's Sample waits for it.
   */
  isBusy(): boolean {
    return this.exporting !== null || this.preparing > 0;
  }

  /**
   * A cut path the window sent back (review #9): trusted when this tool made it this session; when it is a video
   * file in the output folder (or one of its per-game folders); or (round 2 review #1) when the project file saved on
   * disk, read here and not taken from the window, records it, with the same size and time it was made with. The
   * last one finds cuts after "Save to" changed and the app restarted. Never a file directly inside any known clip
   * folder (open, recent, or with a saved review): that is how an original recording can never reach the Recycle
   * Bin. Anything else is never sent to the Recycle Bin or copied into a package.
   */
  ownCut(folder: string, outputFolder: string, cut: string): boolean {
    return this.cutTrust(folder, outputFolder)(cut);
  }

  /** ownCut for many paths: the known clip folders and the saved records are read once. */
  cutTrust(folder: string, outputFolder: string): (cut: string) => boolean {
    const madeNow = new Set([...this.finished.values(), ...this.finishedMontage.values()].map((f) => key(f.output)));
    let known: Set<string> | null = null;
    let recorded: Map<string, { size: number; modified: number }> | null = null;
    const out = key(outputFolder);
    return (cut: string) => {
      if (!cut || !path.isAbsolute(cut)) return false;
      const k = key(cut);
      if (madeNow.has(k)) return true;
      if (!CLIP_EXTS.includes(path.extname(cut).slice(1).toLowerCase())) return false;
      const dir = key(path.dirname(cut));
      known ??= this.knownClipFolders(folder);
      if (known.has(dir)) return false;
      // The output folder, one folder in it (a game, Maybe, Montage), or a game folder inside Maybe (docs/20).
      const up = path.dirname(path.dirname(cut));
      if (dir === out || key(up) === out || (key(path.dirname(up)) === out && path.basename(up).toLowerCase() === MAYBE_FOLDER.toLowerCase())) return true;
      recorded ??= this.savedCuts(folder);
      const r = recorded.get(k);
      return !!r && cutFileState(cut, r.size, r.modified) === "same";
    };
  }

  /** Every clip folder this tool knows: open now, in the recent list, or with a saved review (keys). */
  private knownClipFolders(folder: string): Set<string> {
    const set = new Set<string>([key(folder), ...this.folders]);
    try {
      const s = this.loadSettings();
      for (const f of [s.lastFolder, ...s.recentFolders]) if (f) set.add(key(f));
    } catch {
      /* no settings yet */
    }
    const projDir = path.join(this.deps.storeDir, "projects");
    let names: string[] = [];
    try {
      names = fs.readdirSync(projDir).filter((n) => /^[0-9a-f]{16}\.json$/.test(n));
    } catch {
      return set;
    }
    for (const n of names) {
      const json = readProjectJson(path.join(projDir, n), false).json as { folder?: unknown } | undefined;
      if (json && typeof json.folder === "string" && json.folder) set.add(key(json.folder));
    }
    return set;
  }

  /** The cuts (normal and montage) recorded in this folder's project file on disk, with their size and time. */
  private savedCuts(folder: string): Map<string, { size: number; modified: number }> {
    const map = new Map<string, { size: number; modified: number }>();
    let json: unknown;
    try {
      json = readProjectJson(this.projectFile(folder), false).json;
    } catch {
      return map;
    }
    if (json === undefined) return map;
    const project = readProject(json, folder);
    for (const e of [...project.clips, ...project.missing]) {
      if (e.output && e.outputSize !== null && e.outputModified !== null) map.set(key(e.output), { size: e.outputSize, modified: e.outputModified });
      const m = e.montageCut;
      if (m && m.size !== null && m.modified !== null) map.set(key(m.output), { size: m.size, modified: m.modified });
    }
    return map;
  }

  /**
   * A new cut is finished (already renamed from .partial by the queue). If it replaces an old cut
   * (owner 2026-12-04): the old one goes to the Recycle Bin, but only if it's still exactly the file
   * the tool made (same path, size, time); otherwise it stays and the new one is kept beside it. If the
   * new cut got " (2)" only because the old one was in the way, it then takes the old name.
   */
  /**
   * Does the saved review of another folder that still exists record this file as one of its cuts (normal or
   * montage)? Then it is that folder's cut, never this one's to send to the Recycle Bin.
   */
  private recordedElsewhere(folder: string, file: string): boolean {
    const projDir = path.dirname(this.projectFile(folder));
    const k = key(file);
    let names: string[] = [];
    try {
      names = fs.readdirSync(projDir).filter((n) => /^[0-9a-f]{16}\.json$/.test(n));
    } catch {
      return false;
    }
    for (const n of names) {
      const json = readProjectJson(path.join(projDir, n), false).json as { folder?: unknown } | undefined;
      if (!json || typeof json.folder !== "string" || key(json.folder) === key(folder) || !fs.existsSync(json.folder)) continue;
      const p = readProject(json, json.folder);
      if ([...p.clips, ...p.missing].some((e) => (e.output && key(e.output) === k) || (e.montageCut && key(e.montageCut.output) === k))) return true;
    }
    return false;
  }

  private async wrapUp(p: Pending, made: string): Promise<void> {
    let output = made;
    const old = p.replace;
    // Round 2 follow-up: never an old cut that another folder's saved review records (a review continued from a copy
    // may still hold the original's cut): it stays, and the new cut is kept beside it.
    if (old && key(old.path) !== key(made) && cutFileState(old.path, old.size, old.modified) === "same" && !this.recordedElsewhere(p.folder, old.path)) {
      try {
        await this.deps.trash(old.path);
        const wanted = path.join(path.dirname(made), p.name);
        if (key(wanted) === key(old.path) && key(wanted) !== key(made) && !fs.existsSync(wanted)) {
          fs.renameSync(made, wanted);
          output = wanted;
        }
      } catch {
        /* the old cut stays where it was; the new one is kept beside it */
      }
    }
    // Montage (round 2 review #4): the old plan's cuts now leave after the new ones are queued, so a new cut can get
    // " (2)" from an old one that has since gone to the Recycle Bin: it takes the name it was planned with.
    if (p.place === "montage" && output === made) {
      const wanted = path.join(path.dirname(made), p.name);
      const ext = path.extname(p.name);
      const numbered = path.basename(made).toLowerCase().startsWith(`${path.basename(p.name, ext)} (`.toLowerCase()) && /^ \(\d+\)$/.test(path.basename(made, ext).slice(path.basename(p.name, ext).length));
      if (numbered && !fs.existsSync(wanted)) {
        try {
          fs.renameSync(made, wanted);
          output = wanted;
        } catch {
          /* keeps the " (2)" name */
        }
      }
    }
    let size: number | null = null;
    let modified: number | null = null;
    try {
      const st = fs.statSync(output);
      size = st.size;
      modified = Math.round(st.mtimeMs);
    } catch {
      /* recorded without a fingerprint: never replaced automatically */
    }
    const k = `${key(p.folder)}|${p.file.toLowerCase()}`;
    if (p.place === "montage") this.finishedMontage.set(k, { output, size, modified, sig: p.sig, at: Date.now(), start: p.start, source: p.source });
    else this.finished.set(k, { rev: p.rev, output, size, modified, sig: p.sig, start: p.start, duration: p.duration, source: p.source, maybe: p.place === "maybe" });
    try {
      const file = this.projectFile(p.folder);
      const read = readProjectJson(file);
      if (read.json === undefined) return;
      const project = this.withFinished(readProject(read.json, p.folder));
      writeJson(file, project);
      if (p.place === "montage") this.writeMontageList(project, path.dirname(output));
    } catch {
      /* the window's next save includes it (withFinished) */
    }
  }

  /**
   * Montage list.txt (R4 C, owner 2026-12-05) in the Montage folder: every piece of the montage, cut or not, with its
   * original and IN / OUT / ACTION. Written when Cut montage runs and again when each montage cut finishes, so the
   * file names in it are the ones really in the folder. Throws when it can't be written.
   */
  private writeMontageList(project: ClipProject, montageFolder: string): void {
    const pieces: MontageListPiece[] = montage(project).map((m) => {
      const fileId = CLIP_JOB_PREFIX + CLIP_MONTAGE_TAG + path.join(project.folder, m.file);
      const sig = montageSig(m.entry, m.rank, m.total, m.role);
      const p = this.pending.get(fileId);
      const st = this.jobStatus.get(fileId);
      const base = { rank: m.rank, total: m.total, role: m.role, original: m.file, marks: m.entry.marks, songIn: m.entry.suggestion?.songIn ?? null, payoffOn: m.entry.suggestion?.payoffOn ?? null, moments: m.entry.moments };
      // In the queue (or just handed to it, before the queue reports it): the name and start it was planned with.
      // A job the queue reported once and no longer lists (cleared) is not queued (round 2 review #5).
      if (p && p.sig === sig && (st === "waiting" || st === "running" || (st === undefined && this.unseen.has(fileId)))) {
        return { ...base, cut: { state: "queued" as const, name: p.name, start: p.start } };
      }
      const c = m.entry.montageCut;
      const state = montageState(m, c && fs.existsSync(c.output) ? undefined : "gone");
      return { ...base, cut: { state, name: c && state !== "none" ? path.basename(c.output) : null, start: c?.start ?? null } };
    });
    fs.mkdirSync(montageFolder, { recursive: true });
    const file = path.join(montageFolder, MONTAGE_LIST_FILE);
    fs.writeFileSync(`${file}.partial`, montageListText({ folder: project.folder, when: new Date(), pieces, song: project.song ? songSummary(project.song) : null }), "utf8");
    fs.renameSync(`${file}.partial`, file);
  }

  /** The cuts finished for this folder (after any replacing is done), by clip file name: normal cuts and montage cuts. */
  async finishedFor(folder: string): Promise<{ cuts: Record<string, FinishedCut>; montage: Record<string, FinishedMontage> }> {
    await Promise.all([...this.wrapping]);
    const prefix = `${key(folder)}|`;
    const cuts: Record<string, FinishedCut> = {};
    const montageCuts: Record<string, FinishedMontage> = {};
    for (const [k, v] of this.finished) if (k.startsWith(prefix)) cuts[k.slice(prefix.length)] = v;
    for (const [k, v] of this.finishedMontage) if (k.startsWith(prefix)) montageCuts[k.slice(prefix.length)] = v;
    return { cuts, montage: montageCuts };
  }

  /**
   * "15 rejected" → Move to the Recycle Bin (polish pass 2, #29). Only clips directly in an open folder, marked Reject
   * in the saved review and in the project sent; never a permanent delete. Their review entries stay (as missing), so a
   * clip restored from the Recycle Bin comes back still marked Reject.
   */
  async trashRejects(projectIn: unknown, files: string[]): Promise<{ file: string; result: "trashed" | "left" | "gone" }[]> {
    const folder = (projectIn as ClipProject | null)?.folder;
    if (typeof folder !== "string" || !this.folders.has(key(folder))) return [];
    const project = readProject(projectIn, folder);
    // Round 2 review 1d: Reject in the review saved on disk too (read here, not sent by the window). The window
    // saves just before it asks, so a clip marked a moment ago is in it.
    let savedRejects = new Set<string>();
    try {
      const json = readProjectJson(this.projectFile(folder), false).json;
      if (json !== undefined) savedRejects = new Set(readProject(json, folder).clips.filter((c) => c.status === "reject").map((c) => c.file));
    } catch {
      /* can't be read: nothing is moved */
    }
    const out: { file: string; result: "trashed" | "left" | "gone" }[] = [];
    for (const name of files) {
      const e = project.clips.find((c) => c.file === name);
      const p = path.join(folder, name);
      // A plain file name only (no folders), marked Reject in both, a clip type.
      if (!e || e.status !== "reject" || !savedRejects.has(name) || path.basename(name) !== name || !CLIP_EXTS.includes(path.extname(name).slice(1).toLowerCase())) {
        out.push({ file: name, result: "left" });
        continue;
      }
      if (!fs.existsSync(p)) {
        out.push({ file: name, result: "gone" });
        continue;
      }
      try {
        await this.deps.trash(p);
        out.push({ file: name, result: "trashed" });
      } catch {
        out.push({ file: name, result: "left" });
      }
    }
    return out;
  }

  /**
   * A new montage plan replaces the old plan's cuts (docs/20 item 10): the montage cuts of these clips go to the
   * Recycle Bin, but only a cut that is this tool's own and still exactly as it was made. Per clip (round 2 review
   * 1b, each reason kept apart): "trashed"; "gone" (not there any more); "changed" (not as the tool made it);
   * "unknown" (can't be confirmed as the tool's own); "failed" (the Recycle Bin refused it, e.g. in use). Only
   * trashed and gone are forgotten; the others are still on disk.
   */
  async trashMontageCuts(projectIn: unknown, files: string[]): Promise<{ file: string; result: MontageTrashResult }[]> {
    const folder = (projectIn as ClipProject | null)?.folder;
    if (typeof folder !== "string" || !this.folders.has(key(folder))) return [];
    const project = this.withFinished(readProject(projectIn, folder));
    const s = this.loadSettings();
    const outputFolder = chosenOutput(s, folder) || path.join(folder, DEFAULT_OUTPUT_SUBFOLDER);
    const trust = this.cutTrust(folder, outputFolder);
    const out: { file: string; result: MontageTrashResult }[] = [];
    for (const name of files) {
      const e = project.clips.find((c) => c.file === name);
      const c = e?.montageCut;
      if (!e || !c) continue;
      const forget = () => this.finishedMontage.delete(`${key(folder)}|${name.toLowerCase()}`);
      if (!fs.existsSync(c.output)) {
        forget();
        out.push({ file: name, result: "gone" });
      } else if (!trust(c.output)) out.push({ file: name, result: "unknown" });
      else if (this.recordedElsewhere(folder, c.output)) {
        // Another folder's review records this file (round 2 follow-up): it stays; this clip forgets it.
        forget();
        out.push({ file: name, result: "shared" });
      }
      else if (cutFileState(c.output, c.size, c.modified) !== "same") out.push({ file: name, result: "changed" });
      else {
        try {
          await this.deps.trash(c.output);
          forget();
          out.push({ file: name, result: "trashed" });
        } catch {
          out.push({ file: name, result: "failed" });
        }
      }
    }
    return out;
  }

  /** Whether each clip's last cut is still there as it was made (only looks; any path is fine to stat). */
  checkCuts(list: { output: string; size: number | null; modified: number | null }[]): CutFile[] {
    // Only video files are looked at (review #9): the window can't use this to ask about any other file.
    return list.map((c) => (path.isAbsolute(c.output) && CLIP_EXTS.includes(path.extname(c.output).slice(1).toLowerCase()) ? cutFileState(c.output, c.size, c.modified) : "gone"));
  }

  /** Forgets a folder's saved review (marks, labels, tags). Clips and cuts are never touched. */
  forgetFolder(folder: string): void {
    const file = this.projectFile(folder);
    removeProjectFiles(path.dirname(file), path.basename(file, ".json"));
    this.folders.delete(key(folder));
    const prefix = `${key(folder)}|`;
    for (const k of [...this.finished.keys()]) if (k.startsWith(prefix)) this.finished.delete(k);
    for (const k of [...this.finishedMontage.keys()]) if (k.startsWith(prefix)) this.finishedMontage.delete(k);
    // Its "Save to" goes too (polish pass 2: remembered per clip folder).
    const s = this.loadSettings();
    if (chosenOutput(s, folder)) this.saveSettings(withOutput(s, folder, ""));
  }

  /** Settings → "Clear Clip Cutter history": every saved review and the recent list. Clips and cuts stay. */
  clearHistory(): ClipSettings {
    removeProjectFiles(path.join(this.deps.storeDir, "projects"), null);
    this.folders.clear();
    this.finished.clear();
    this.finishedMontage.clear();
    return this.saveSettings({ ...this.loadSettings(), lastFolder: "", recentFolders: [], outputFolders: {} });
  }

  /** Lists the clips directly in the folder (not subfolders: that's where outputs go) and merges the saved project. */
  openFolder(folder: string): ClipFolder {
    const dir = path.resolve(folder);
    const files = fs
      .readdirSync(dir, { withFileTypes: true })
      .filter((e) => e.isFile() && CLIP_EXTS.includes(path.extname(e.name).slice(1).toLowerCase()) && !isPartialFile(e.name))
      .map((e) => {
        const p = path.join(dir, e.name);
        const st = fs.statSync(p);
        return { file: e.name, path: p, size: st.size, modified: Math.round(st.mtimeMs), identity: clipIdentity(e.name, st.mtime) };
      })
      .sort((a, b) => a.identity.sortTime - b.identity.sortTime || a.file.localeCompare(b.file));
    // Throws (and nothing is saved over it) when the saved review exists but can't be read right now.
    const read = readProjectJson(this.projectFile(dir));
    let warning = read.warning;
    let saved = readProject(read.json, dir);
    if (read.json === undefined && files.length) {
      // No review saved for this path: maybe the same clips were reviewed under another drive letter or path.
      const moved = this.findMovedProject(dir, files);
      if (moved) {
        // Round 2 review 1c: the cuts move with the folder (same relative path, same size and time), and so does
        // its Save to choice; otherwise every clip would show as not cut and cutting again would make " (2)" copies.
        // A copy beside the original (both still there, owner 2026-12-22): marks, labels, tags, notes and the AI plan
        // come along, but only the cuts found in the copy itself; the original's cuts stay the original's.
        const copy = fs.existsSync(moved.folder);
        const { dropped, ...rebased } = rebaseCuts(moved, moved.folder, dir, copy);
        saved = { ...rebased, folder: dir };
        warning = `Continued the review saved for ${moved.folder} (the same clips).${dropped ? ` Marks, labels, tags and notes came along; that folder's cuts stay with it, so ${dropped === 1 ? "1 clip shows" : `${dropped} clips show`} as not cut here.` : ""}`;
        // Save to only follows a folder that is really gone (renamed or moved). A copy beside the original (both
        // still there) keeps its own, so the two never share one cut folder.
        const s = this.loadSettings();
        const oldOut = chosenOutput(s, moved.folder);
        if (oldOut && !chosenOutput(s, dir) && !copy) this.saveSettings(withOutput(s, dir, underFolder(oldOut, moved.folder) !== null ? path.join(dir, underFolder(oldOut, moved.folder)!) : oldOut));
      }
    }
    this.folders.add(key(dir));
    const project = this.withFinished(mergeFolder(saved, files));
    return { folder: dir, files, project, defaultOutput: path.join(dir, DEFAULT_OUTPUT_SUBFOLDER), warning, copies: findCopies(files) };
  }

  /** The saved project (for another path) that knows most of these clips, if at least half of them. */
  private findMovedProject(dir: string, files: { file: string; size: number; modified: number }[]): ClipProject | null {
    const projDir = path.dirname(this.projectFile(dir));
    let best: { p: ClipProject; n: number } | null = null;
    let names: string[] = [];
    try {
      names = fs.readdirSync(projDir).filter((n) => /^[0-9a-f]{16}\.json$/.test(n));
    } catch {
      return null;
    }
    for (const n of names) {
      const json = readProjectJson(path.join(projDir, n), false).json as { folder?: unknown } | undefined;
      if (!json || typeof json.folder !== "string" || key(json.folder) === key(dir)) continue;
      const p = readProject(json, json.folder);
      const count = matchCount(p, files);
      if (count > 0 && count * 2 >= files.length && (!best || count > best.n)) best = { p, n: count };
    }
    return best?.p ?? null;
  }

  /** Files the player may load: clips (by extension) in opened folders, and the preview copies. */
  private playable(file: string): boolean {
    const ext = path.extname(file).slice(1).toLowerCase();
    return this.allowed(file) && (CLIP_EXTS.includes(ext) || ext === "webm");
  }

  private allowed(file: string): boolean {
    const k = key(file);
    if (k.startsWith(key(this.deps.previewDir) + path.sep)) return true;
    return this.folders.has(key(path.dirname(file)));
  }

  // ---------- analysis ----------

  analyze(file: string): Promise<ClipAnalysis> {
    if (!this.allowed(file)) return Promise.reject(new Error("Not a clip in an opened folder."));
    const k = fingerprint(file);
    let hit = this.analysisCache.get(k);
    if (!hit) {
      hit = this.runAnalysis(file);
      this.analysisCache.set(k, hit);
      hit.catch(() => this.analysisCache.delete(k));
    }
    return hit;
  }

  private async runAnalysis(file: string): Promise<ClipAnalysis> {
    const ff = await this.deps.ffmpeg();
    const probe = await probeFile(ff.ffprobePath, file);
    const [kfText, pcm] = await Promise.all([
      execText(ff.ffprobePath, keyframeProbeArgs(file)).catch(() => null),
      probe.audio.length ? execBuffer(ff.ffmpegPath, waveformArgs(file)).catch(() => null) : Promise.resolve(null),
    ]);
    const keyframes = kfText === null ? null : parseKeyframes(kfText);
    const samples = pcm ? new Int16Array(pcm.buffer, pcm.byteOffset, Math.floor(pcm.length / 2)) : new Int16Array(0);
    const durationSec = probe.durationSec ?? samples.length / WAVE_RATE;
    // A clip with no readable length would be cut to nothing (docs/19 #7): say so instead.
    if (!(durationSec > 0)) throw new Error("Couldn't read this clip's length.");
    const sound = analyzeSound(samples, WAVE_RATE, 0, durationSec);
    return {
      durationSec,
      width: probe.video?.width ?? null,
      height: probe.video?.height ?? null,
      fps: probe.video?.fps ?? null,
      codec: probe.video?.codec ?? null,
      hdr: probe.video?.hdr === true,
      hasAudio: probe.audio.length > 0,
      keyframes: keyframes && keyframes.length ? keyframes : null,
      ...sound,
    };
  }

  /**
   * Save frame (docs/25 step 3): the frame the player shows (its own time, `mediaTime`) as a full-size PNG, always from
   * the original clip (also when a preview copy plays), in <Save to>\Frames, named after the clip and the time. Never
   * overwrites: a second picture of the same moment gets " (2)". Marks, status and cuts are not touched.
   */
  async saveFrame(file: string, mediaTime: number, outputFolder: string): Promise<ClipFrameResult> {
    if (!this.allowed(file) || key(file).startsWith(key(this.deps.previewDir) + path.sep)) return { ok: false, message: "This isn't a clip in an opened folder." };
    if (!Number.isFinite(mediaTime) || mediaTime < 0) return { ok: false, message: "The player's time isn't known yet. Try again in a moment." };
    if (!outputFolder) return { ok: false, message: "There's no Save to folder for this clip folder." };
    const ff = await this.deps.ffmpeg();
    let startTime = 0;
    let hdr = false;
    try {
      const j = JSON.parse(await execText(ff.ffprobePath, ["-v", "error", "-select_streams", "V:0", "-show_entries", "format=start_time:stream=color_transfer", "-of", "json", file]));
      startTime = Number(j.format?.start_time) || 0;
      hdr = ["smpte2084", "arib-std-b67"].includes(String(j.streams?.[0]?.color_transfer ?? ""));
    } catch {
      /* unreadable: count from 0; the frame below still says when it fails */
    }
    const dir = path.join(outputFolder, FRAMES_FOLDER);
    const name = frameFileName(file, mediaTime);
    let target = path.join(dir, name);
    for (let n = 2; fs.existsSync(target); n++) target = path.join(dir, name.replace(/\.png$/, ` (${n}).png`));
    const partial = target.replace(/\.png$/, ".partial.png");
    try {
      fs.mkdirSync(dir, { recursive: true });
      if (fs.existsSync(partial)) fs.rmSync(partial, { force: true });
      await execBuffer(ff.ffmpegPath, [...saveFrameArgs(file, startTime, mediaTime), "-n", partial]);
      // Nothing at or before that time (a video that starts after its sound): the player shows its first frame.
      if (!fs.existsSync(partial)) await execBuffer(ff.ffmpegPath, [...saveFirstFrameArgs(file), "-n", partial]);
      if (!fs.existsSync(partial)) return { ok: false, message: "FFmpeg gave no picture for this moment." };
      if (fs.existsSync(target)) throw new Error("A picture with this name appeared meanwhile; nothing was overwritten.");
      fs.renameSync(partial, target);
      return { ok: true, path: target, hdr };
    } catch (err) {
      try {
        fs.rmSync(partial, { force: true });
      } catch {
        /* nothing to clean up */
      }
      return { ok: false, message: (err as Error).message };
    }
  }

  /** The thumbnail strip as a JPEG data URL (null when the picture can't be read). */
  filmstrip(file: string, durationSec: number): Promise<string | null> {
    if (!this.allowed(file)) return Promise.resolve(null);
    const k = fingerprint(file);
    let hit = this.stripCache.get(k);
    if (!hit) {
      hit = (async () => {
        const ff = await this.deps.ffmpeg();
        let buf = await execBuffer(ff.ffmpegPath, filmstripArgs(file, durationSec)).catch(() => null);
        // A clip with one keyframe (very short) gives nothing from keyframes only: decode every frame.
        if (!buf?.length) buf = await execBuffer(ff.ffmpegPath, filmstripArgs(file, durationSec, 12, 192, false)).catch(() => null);
        return buf && buf.length ? `data:image/jpeg;base64,${buf.toString("base64")}` : null;
      })();
      this.stripCache.set(k, hit);
      // A failure (drive pulled for a moment) is tried again next time.
      void hit.then((v) => v === null && this.stripCache.delete(k));
    }
    return hit;
  }

  /** A small H.264 copy for watching only, made once per clip (docs/17 4.6). Returns its path. */
  previewCopy(file: string): Promise<string | null> {
    if (!this.allowed(file) || !fs.existsSync(file)) return Promise.resolve(null);
    const k = fingerprint(file);
    let hit = this.previews.get(k);
    if (!hit) {
      hit = (async () => {
        // No FFmpeg yet: "couldn't make it" (null, not cached), so it works once FFmpeg is set up (review #4).
        const ff = await this.deps.ffmpeg().catch(() => null);
        if (!ff) return null;
        fs.mkdirSync(this.deps.previewDir, { recursive: true });
        const out = path.join(this.deps.previewDir, `${createHash("sha1").update(k).digest("hex").slice(0, 16)}.mp4`);
        if (fs.existsSync(out)) return out;
        const partial = out.replace(/\.mp4$/, ".partial.mp4");
        try {
          await execBuffer(ff.ffmpegPath, [...previewCopyArgs(file), "-y", partial], 600000);
          fs.renameSync(partial, out);
          return out;
        } catch {
          fs.rmSync(partial, { force: true });
          return null;
        }
      })();
      this.previews.set(k, hit);
      void hit.then(
        (v) => v === null && this.previews.delete(k),
        () => this.previews.delete(k),
      );
    }
    return hit;
  }

  clearPreviews(): void {
    try {
      for (const f of fs.readdirSync(this.deps.previewDir)) if (/\.mp4$/i.test(f)) fs.rmSync(path.join(this.deps.previewDir, f), { force: true });
    } catch {
      /* no folder */
    }
  }

  // ---------- the player's media protocol (with byte ranges, so seeking works) ----------

  async serveMedia(request: Request): Promise<Response> {
    const url = new URL(request.url);
    const file = decodeURIComponent(url.pathname.replace(/^\//, ""));
    if (!this.playable(file)) return new Response("Not found", { status: 404 });
    return ClipCutterService.serveFile(request, file);
  }

  /**
   * One file with byte ranges, so the player can seek. Only after the caller has checked that this file may be served
   * (Clip Cutter: a clip in an opened folder; Inspect, docs/27 #10: only the file open in Inspect).
   */
  static async serveFile(request: Request, file: string): Promise<Response> {
    let size: number;
    try {
      size = fs.statSync(file).size;
    } catch {
      return new Response("Not found", { status: 404 });
    }
    const type = /\.webm$/i.test(file) ? "video/webm" : /\.mkv$/i.test(file) ? "video/x-matroska" : "video/mp4";
    const range = /bytes=(\d*)-(\d*)/.exec(request.headers.get("range") ?? "");
    if (!range) {
      return new Response(Readable.toWeb(fs.createReadStream(file)) as ReadableStream, {
        status: 200,
        headers: { "Content-Type": type, "Content-Length": String(size), "Accept-Ranges": "bytes" },
      });
    }
    let start = range[1] ? Number(range[1]) : size - Number(range[2]);
    let end = range[1] && range[2] ? Number(range[2]) : size - 1;
    start = Math.max(0, start);
    end = Math.min(end, size - 1);
    if (!range[1] && !range[2]) start = size; // "bytes=-": nothing asked for
    if (size === 0 || start > end) {
      return new Response(null, { status: 416, headers: { "Content-Range": `bytes */${size}` } });
    }
    return new Response(Readable.toWeb(fs.createReadStream(file, { start, end })) as ReadableStream, {
      status: 206,
      headers: {
        "Content-Type": type,
        "Content-Length": String(end - start + 1),
        "Content-Range": `bytes ${start}-${end}/${size}`,
        "Accept-Ranges": "bytes",
      },
    });
  }

  // ---------- Export for AI (R2a) ----------

  private exporting: { cancel: boolean } | null = null;

  cancelExport(): void {
    if (this.exporting) this.exporting.cancel = true;
  }

  /**
   * Sheets, manifest.json and README.md for the chosen clips, in a new "_AI_Package <date time>" folder in
   * the output folder (built as "….partial", renamed when complete; an older package is never touched).
   */
  async exportForAI(projectIn: unknown, files: string[], onProgress: (p: ClipExportProgress) => void): Promise<ClipExportResult> {
    const none = (message: string, cancelled = false): ClipExportResult => ({ ok: false, cancelled, message, folder: null, exported: 0, problems: [], notIncluded: [], ids: {}, nextClipId: 1, record: null });
    const folder = (projectIn as ClipProject | null)?.folder;
    if (typeof folder !== "string" || !this.folders.has(key(folder))) return none("Open the clip folder again.");
    if (this.exporting) return none("An export is already running.");
    const other = this.deps.otherWork?.();
    if (other) return none(other);
    if (!this.deps.sheetCanvas) return none("Sheets can't be drawn here.");
    const project = readProject(projectIn, folder);
    const s = this.loadSettings();
    const outputFolder = chosenOutput(s, folder) || path.join(folder, DEFAULT_OUTPUT_SUBFOLDER);
    if (key(outputFolder) === key(folder)) return none(CLIP_FOLDER_AS_OUTPUT);
    const chosen = files
      .map((f) => project.clips.find((c) => c.file === f))
      .filter((e): e is ClipProject["clips"][number] => !!e && plainName(e.file) && exportable(e.status, s.aiIncludeUnreviewed) && fs.existsSync(path.join(folder, e.file)));
    if (!chosen.length) return none("No clips to export: mark some Keep or Maybe first.");
    // Sheets are always Detailed (polish pass 1: no choice on screen; the setting stays).
    const SHEET_SIZE = "detailed" as const;
    // Clips not reviewed and not sent: listed in the manifest, no sheets (R4 step 2, polish pass 1).
    const unmarkedEntries = notReviewedClips(
      project.clips.filter((c) => plainName(c.file) && fs.existsSync(path.join(folder, c.file))),
      chosen.map((c) => c.file),
    );
    // Round 2 review #6: marked as exporting before the first await, so a Sample can't start in between.
    const job = { cancel: false };
    this.exporting = job;
    let ff: FfmpegFound;
    try {
      ff = await this.deps.ffmpeg();
    } catch (err) {
      this.exporting = null;
      return none((err as Error).message);
    }
    const { ids, next } = assignClipIds(project.clips, chosen.map((c) => c.file), project.nextClipId);
    const now = new Date();
    let name = packageName(now);
    for (let n = 2; fs.existsSync(path.join(outputFolder, name)) || fs.existsSync(path.join(outputFolder, `${name}.partial`)); n++) name = `${packageName(now)} (${n})`;
    const final = path.join(outputFolder, name);
    const partial = `${final}.partial`;
    const trust = this.cutTrust(folder, outputFolder);
    let canvas: SheetCanvas | null = null;
    const problems: ClipExportResult["problems"] = [];
    const out: ExportClip[] = [];
    const include = s.aiInclude;
    const steps = chosen.length + (s.aiPdf ? Math.ceil(chosen.length / PDF_BATCH) : 0) + (include === "cuts" ? 1 : 0) + (unmarkedEntries.length ? 1 : 0) + 1;
    const stopIfCancelled = () => {
      if (job.cancel) throw new ExportCancelled();
    };
    try {
      fs.mkdirSync(path.join(partial, "sheets"), { recursive: true });
      canvas = await this.deps.sheetCanvas();
      const sheetFiles: Buffer[] = [];
      for (const [i, e] of chosen.entries()) {
        stopIfCancelled();
        onProgress({ done: i, total: steps, stage: `Sheet ${i + 1} of ${chosen.length}` });
        const src = path.join(folder, e.file);
        const st = fs.statSync(src);
        const ident = clipIdentity(e.file, st.mtime);
        const id = clipIdText(ids[e.file]);
        // A cut path that isn't this tool's own is treated as no cut: never copied into the package (review #9).
        const fileState = e.output ? (trust(e.output) ? cutFileState(e.output, e.outputSize, e.outputModified) : "gone") : undefined;
        const state = cutState(e, fileState);
        const base = {
          id,
          file: e.file,
          path: src,
          size: st.size,
          modified: Math.round(st.mtimeMs),
          game: ident.game,
          recorded: `${ident.date} ${ident.time.replace(/-/g, ":")}`,
          fromXbox: ident.fromXbox,
          status: e.status,
          label: e.label,
          tags: e.tags,
          note: e.note,
          cut: {
            state,
            file: state === "none" ? null : e.output,
            includedAs: null as string | null,
            notIncluded: include === "none" ? null : notIncludedReason(state, e.output !== null, fileState),
            start: state === "done" ? e.outputStart : null,
            duration: state === "done" ? e.outputDuration : null,
            estimated: false,
          },
          pdf: null as string | null,
        };
        try {
          const a = await this.analyze(src);
          const marks = marksOf(e, a.durationSec, a.action);
          const frames = sheetTimes(marks, a.durationSec, e.moments);
          const geom = frameGeometry(a.width, a.height, SHEET_SIZE, boxFor(s.killFeedBoxes, ident.game));
          const imgs: Buffer[] = [];
          for (const f of frames) {
            stopIfCancelled();
            imgs.push(await execBuffer(ff.ffmpegPath, frameArgs(src, f.t, geom), 60000));
          }
          const checked = actionChecked(e, a.action, a.loudest);
          // A current cut made before its start was recorded: work it out as Process would have (same settings).
          if (state === "done" && base.cut.start === null) {
            const plan = planClip({ path: src, durationSec: a.durationSec, hdr: a.hdr, keyframes: a.keyframes }, e, ident, s, a.action);
            if (plan.ok) Object.assign(base.cut, { start: r3(plan.realStart), duration: r3(plan.marks.out - plan.realStart), estimated: true });
          }
          const statusWord = { keep: "Keep", maybe: "Maybe", unreviewed: "Not reviewed", reject: "Reject" }[e.status];
          const note = [
            marks.action === null ? "No ACTION" : `ACTION ${clockText(marks.action)}${checked ? "" : " (loudest moment, not checked)"}`,
            `kept ${clockText(marks.in)} → ${clockText(marks.out)}`,
            statusWord,
            e.label.trim() ? `“${e.label.trim()}”` : "",
            e.moments.length ? `${e.moments.length} moment${e.moments.length === 1 ? "" : "s"} (★)` : "",
          ]
            .filter(Boolean)
            .join(" · ");
          // A sheet bigger than an AI takes without shrinking is split (CLIP_001a / CLIP_001b), never shrunk.
          const pages = sheetPages({ geom, title: `${id} · ${ident.game} · ${base.recorded}`, note, frames, marks, durationSec: a.durationSec, moments: e.moments }, id);
          const onSheet: string[] = [];
          for (const pg of pages) {
            const jpg = await canvas.draw(sheetLayout(pg.spec), imgs.slice(pg.from, pg.from + pg.spec.frames.length));
            fs.writeFileSync(path.join(partial, "sheets", pg.file), jpg);
            sheetFiles.push(jpg);
            for (let k = 0; k < pg.spec.frames.length; k++) onSheet[pg.from + k] = `sheets/${pg.file}`;
          }
          out.push({
            ...base,
            marks,
            actionChecked: checked,
            durationSec: a.durationSec,
            fps: a.fps,
            width: a.width,
            height: a.height,
            codec: a.codec,
            hdr: a.hdr,
            audio: a.hasAudio,
            loudMoments: a.loudMoments,
            moments: e.moments,
            sheets: pages.map((pg) => `sheets/${pg.file}`),
            frames: frames.map((f, k) => ({ ...f, sheet: onSheet[k] })),
            problem: null,
          });
        } catch (err) {
          if (err instanceof ExportCancelled) throw err;
          const reason = (err as Error).message || "The clip couldn't be read.";
          problems.push({ file: e.file, reason });
          out.push({
            ...base,
            marks: e.marks ?? { in: 0, action: null, out: 0 },
            actionChecked: e.actionSet,
            durationSec: 0,
            fps: null,
            width: null,
            height: null,
            codec: null,
            hdr: false,
            audio: false,
            loudMoments: [],
            moments: e.moments,
            sheets: [],
            frames: [],
            problem: reason,
          });
        }
      }
      let step = chosen.length;
      const pdfs: string[] = [];
      if (s.aiPdf) {
        const withSheet = out.filter((c) => c.sheets.length);
        for (let b = 0; b * PDF_BATCH < withSheet.length; b++) {
          stopIfCancelled();
          onProgress({ done: step++, total: steps, stage: `PDF ${b + 1}` });
          const batch = withSheet.slice(b * PDF_BATCH, (b + 1) * PDF_BATCH);
          const pdfName = `sheets_batch_${String(b + 1).padStart(2, "0")}.pdf`;
          const pdf = await canvas.pdf(batch.flatMap((c) => c.sheets.map((f) => fs.readFileSync(path.join(partial, f)))));
          fs.writeFileSync(path.join(partial, pdfName), pdf);
          for (const c of batch) c.pdf = pdfName;
          pdfs.push(pdfName);
        }
      }
      if (include === "cuts") {
        onProgress({ done: step++, total: steps, stage: "Copying the cuts" });
        for (const c of out) {
          stopIfCancelled();
          // Only current cuts (owner 2026-12-04): a missing or out-of-date cut is named in the form and the manifest.
          if (c.cut.state !== "done" || !c.cut.file) continue;
          const rel = `clips/${c.id} ${path.basename(c.cut.file)}`;
          const dest = path.join(partial, rel);
          try {
            fs.mkdirSync(path.join(partial, "clips"), { recursive: true });
            const want = fs.statSync(c.cut.file).size;
            await fs.promises.copyFile(c.cut.file, dest, fs.constants.COPYFILE_EXCL);
            if (fs.statSync(dest).size !== want) throw new Error("the copy came out a different size");
            c.cut.includedAs = rel;
          } catch (err) {
            fs.rmSync(dest, { force: true });
            c.cut.notIncluded = `Couldn't copy it (${(err as NodeJS.ErrnoException).code ?? (err as Error).message}).`;
          }
        }
      }
      // Clips not reviewed and not sent: name, game, date and length only (a quick probe each; no sheets, nothing copied).
      const unmarked: ListedRecording[] = [];
      if (unmarkedEntries.length) {
        onProgress({ done: step++, total: steps, stage: `Listing ${unmarkedEntries.length} clip${unmarkedEntries.length === 1 ? "" : "s"} not reviewed` });
        for (const e of unmarkedEntries) {
          stopIfCancelled();
          const src = path.join(folder, e.file);
          const ident = clipIdentity(e.file, fs.statSync(src).mtime);
          let durationSec: number | null = null;
          try {
            durationSec = (await probeFile(ff.ffprobePath, src)).durationSec ?? null;
          } catch {
            /* listed without a length */
          }
          unmarked.push({ file: e.file, game: ident.game, recorded: `${ident.date} ${ident.time.replace(/-/g, ":")}`, durationSec });
        }
      }
      stopIfCancelled();
      onProgress({ done: step, total: steps, stage: "manifest.json and README.md" });
      // Never list a file that isn't there (owner 2026-12-04): every included cut is checked once more.
      for (const c of out) {
        if (c.cut.includedAs && !fs.existsSync(path.join(partial, c.cut.includedAs))) {
          c.cut.includedAs = null;
          c.cut.notIncluded = "Its copy was missing when the package was finished.";
        }
      }
      const boxGames = [...new Set(out.filter((c) => boxFor(s.killFeedBoxes, c.game)).map((c) => c.game))];
      // Game notes for the games in this export (written once per game, like the kill-feed box).
      const gameNotes = Object.fromEntries([...new Set(out.map((c) => c.game))].flatMap((g) => (s.gameNotes[gameKey(g)]?.trim() ? [[g, s.gameNotes[gameKey(g)].trim()]] : [])));
      const info = { packageId: name, exportedAt: now, folder, brief: project.brief, size: SHEET_SIZE, boxGames, include, gameNotes, pdfs, notReviewed: unmarked, song: project.song };
      fs.writeFileSync(path.join(partial, "manifest.json"), JSON.stringify(buildManifest(info, out), null, 2), "utf8");
      fs.writeFileSync(path.join(partial, "README.md"), buildReadme(info, out), "utf8");
      fs.renameSync(partial, final);
      onProgress({ done: steps, total: steps, stage: "Done" });
      const record = {
        id: name,
        clips: Object.fromEntries(out.map((c) => [c.id, { file: c.file, size: c.size, modified: c.modified, durationSec: c.durationSec }])),
      };
      const notIncluded = out.filter((c) => c.cut.notIncluded).map((c) => ({ file: c.file, reason: `${c.id}: ${c.cut.notIncluded}` }));
      return { ok: true, folder: final, exported: out.length - problems.length, problems, notIncluded, ids, nextClipId: next, record };
    } catch (err) {
      // Only the unfinished package this export made is removed; nothing else is touched.
      try {
        fs.rmSync(partial, { recursive: true, force: true });
      } catch {
        /* left as ".partial": never mistaken for a finished package */
      }
      if (err instanceof ExportCancelled) return { ...none("Export canceled.", true), ids, nextClipId: next };
      return { ...none(`Export failed: ${(err as Error).message}`), ids, nextClipId: next };
    } finally {
      canvas?.close();
      this.exporting = null;
    }
  }

  // ---------- the song (R4 A, AI Assist step 1) ----------

  /**
   * Measures a song the person picked (beats, strong hits, loudness per bar) and reads its lyrics file: the one
   * picked with it, else one with the same name beside it (.lrc first, then .srt). Lyrics that can't be read don't
   * stop the song: it comes back without them and `note` says why.
   */
  async readSong(songPath: string, lyricsPath: string | null): Promise<{ song: ProjectSong; note: string | null } | { error: string }> {
    let ff: FfmpegFound;
    try {
      ff = await this.deps.ffmpeg();
    } catch (err) {
      return { error: (err as Error).message };
    }
    let measured: Awaited<ReturnType<typeof measureSong>>;
    try {
      measured = await measureSong(ff.ffmpegPath, songPath);
    } catch (err) {
      return { error: `Couldn't measure that song: ${(err as Error).message}` };
    }
    const b = measured.beats;
    const stem = path.join(path.dirname(songPath), path.parse(songPath).name);
    const beside = lyricsPath ?? LYRICS_EXTS.map((ext) => `${stem}.${ext}`).find((f) => fs.existsSync(f)) ?? null;
    const lyrics = beside ? this.readLyrics(beside) : null;
    const song: ProjectSong = {
      path: songPath,
      name: path.basename(songPath),
      durationSec: b.durationSec,
      bpm: b.bpm,
      beats: b.beats,
      hits: b.hits,
      loudness: measured.loudness,
      lyrics: lyrics && "lyrics" in lyrics ? lyrics.lyrics : null,
      lyricsFile: lyrics && "lyrics" in lyrics ? lyrics.file : null,
      timings: "",
    };
    return { song, note: lyrics && "error" in lyrics ? lyrics.error : null };
  }

  /** The timed lines of an .lrc or .srt file (at most 1 MB). */
  readLyrics(file: string): { lyrics: SongLyric[]; file: string } | { error: string } {
    const kind = lyricsKind(file);
    if (!kind) return { error: "Lyrics need to be an .lrc or .srt file (lines with their times)." };
    try {
      if (fs.statSync(file).size > 1024 * 1024) return { error: `${path.basename(file)} is too big for a lyrics file (over 1 MB).` };
      const lyrics = parseLyrics(fs.readFileSync(file, "utf8"), kind);
      if (!lyrics.length) return { error: `No timed lines found in ${path.basename(file)}, so the song has no lyrics.` };
      return { lyrics, file: path.basename(file) };
    } catch (err) {
      return { error: `Couldn't read ${path.basename(file)} (${(err as NodeJS.ErrnoException).code ?? (err as Error).message}).` };
    }
  }

  // ---------- processing ----------

  recipe(id: string): Recipe | undefined {
    return this.recipes.get(id);
  }

  /**
   * Hands clips to the queue, each with its own one-job recipe. `place` (docs/20): "main" = the output folder (the
   * Keeps), "maybe" = its Maybe\ subfolder ("Also cut the Maybes"), "montage" = its Montage\ subfolder, numbered in
   * the plan's order ("07 – …"); a montage cut is separate from the clip's normal cut.
   *
   * `oldMontage` (montage only): clips whose old-plan montage cuts this montage replaces. They go to the Recycle Bin
   * only after at least one new cut is in the queue (round 2 review #4), so a job that is refused (Sample running,
   * no FFmpeg, disk full…) never costs the old montage. The results come back in `oldCuts`.
   */
  async process(projectIn: unknown, files: string[], place: CutPlace = "main", oldMontage: string[] = []): Promise<ClipProcessResult> {
    const folder = (projectIn as ClipProject | null)?.folder;
    if (typeof folder !== "string" || !this.folders.has(key(folder))) {
      return { ok: false, added: 0, problems: [], message: "Open the clip folder again.", outputFolder: "", planned: [] };
    }
    const project = readProject(projectIn, folder);
    const s = this.loadSettings();
    const baseFolder = chosenOutput(s, folder) || path.join(folder, DEFAULT_OUTPUT_SUBFOLDER);
    if (key(baseFolder) === key(folder)) {
      return { ok: false, added: 0, problems: [], message: CLIP_FOLDER_AS_OUTPUT, outputFolder: baseFolder, planned: [] };
    }
    const outputFolder = place === "montage" ? path.join(baseFolder, MONTAGE_FOLDER) : place === "maybe" ? path.join(baseFolder, MAYBE_FOLDER) : baseFolder;
    // The montage as the project says (the window only names the clips): place, total, role.
    const plan = place === "montage" ? new Map(montage(project).map((m) => [m.file, m])) : null;
    const other = this.deps.otherWork?.();
    if (other) return { ok: false, added: 0, problems: [], message: other, outputFolder, planned: [] };
    // Round 2 review #6: while clips are being prepared, Shrink's Sample sees Clip Cutter as busy (isBusy).
    this.preparing++;
    try {
      const problems: ClipProcessResult["problems"] = [];
      const planned: ClipProcessResult["planned"] = [];
      const trust = this.cutTrust(folder, baseFolder);
      let added = 0;
      let stopped: string | null = null;
      let ff: FfmpegFound;
      try {
        ff = await this.deps.ffmpeg();
      } catch (err) {
        return { ok: false, added: 0, problems: [], message: (err as Error).message, outputFolder, planned };
      }
      for (const name of files) {
        const entry = project.clips.find((c) => c.file === name);
        const src = path.join(folder, name);
        if (!plainName(name)) {
          problems.push({ file: name, reason: "Not a clip in this folder." });
          continue;
        }
        if (!entry || !fs.existsSync(src)) {
          problems.push({ file: name, reason: "The clip is no longer in the folder." });
          continue;
        }
        const m = plan?.get(name) ?? null;
        if (plan && !m) {
          problems.push({ file: name, reason: "Not in the accepted montage plan." });
          continue;
        }
        try {
          const st = fs.statSync(src);
          const a = await this.analyze(src);
          const probe = await probeFile(ff.ffprobePath, src);
          const plan = planClip(
            { path: src, durationSec: a.durationSec, hdr: a.hdr, keyframes: a.keyframes, video: probe.video, audio: probe.audio.map((t) => ({ codec: t.codec, channels: t.channels ?? null })) },
            entry,
            clipIdentity(name, st.mtime),
            s,
            a.action,
            m ? montagePart(m) : null,
          );
          if (!plan.ok) {
            problems.push({ file: name, reason: plan.reason });
            continue;
          }
          const id = `${CLIP_RECIPE_PREFIX}${this.nextRecipe++}`;
          this.recipes.set(id, {
            id,
            section: "utilities",
            name: "Clip Cutter",
            shortName: plan.mode === "exact" ? "Clip Cutter · Precise" : "Clip Cutter · Fast",
            summary: "",
            help: "",
            accepts: CLIP_EXTS,
            inputMode: "single",
            options: [],
            build: () => [{ args: plan.args, output: { prefix: "", ext: plan.ext, subfolder: plan.subfolder ?? undefined }, progress: { by: "time" }, ...(plan.audioNote ? { note: plan.audioNote } : {}) }],
          });
          // A montage cut is its own job (the clip may be cut normally at the same time).
          const fileId = CLIP_JOB_PREFIX + (m ? CLIP_MONTAGE_TAG : "") + src;
          // A changed clip that was cut before: its old cut is replaced once the new one is finished. Only a cut
          // that is this tool's own goes to the Recycle Bin (review #9). A cut moving between the output folder and
          // Maybe\ (a Maybe became Keep) is replaced the same way. Montage: its old montage cut.
          const old = m ? entry.montageCut : entry.output !== null ? { output: entry.output, size: entry.outputSize, modified: entry.outputModified, sig: entry.outputSig } : null;
          const moving = !m && entry.output !== null && entry.outputMaybe !== (place === "maybe");
          const stale = m ? old !== null && old.sig !== montageSig(entry, m.rank, m.total, m.role) : cutState(entry) === "changed" || moving;
          const replace =
            old && stale && old.size !== null && old.modified !== null && trust(old.output) ? { path: old.output, size: old.size, modified: old.modified } : null;
          const start = Math.round(plan.realStart * 1000) / 1000;
          const pend: Pending = {
            folder,
            file: name,
            rev: entry.rev,
            sig: m ? montageSig(entry, m.rank, m.total, m.role) : cutSig(entry),
            name: `${plan.name}.${plan.ext}`,
            place,
            replace,
            start,
            duration: Math.round((plan.marks.out - start) * 1000) / 1000,
            source: { size: st.size, modified: Math.round(st.mtimeMs) },
            ...(m ? { listDir: outputFolder } : {}),
          };
          // Round 2 review #6: a Shrink sample may have started while the clips were being read: stop, say it once.
          const busyNow = this.deps.otherWork?.();
          if (busyNow) {
            stopped = busyNow;
            break;
          }
          const r = this.handOver(fileId, pend, {
            recipeId: id,
            options: {},
            // The plan's name becomes the whole pattern; {ext} is filled by the queue. " (2)" on a clash.
            output: { destination: "folder", folder: outputFolder, subfolder: "", pattern: `${plan.name}.{ext}`, collision: "number" },
            files: [{ fileId, path: src, probe: { ...probe, durationSec: Math.max(0.1, plan.marks.out - plan.realStart) } }],
          });
          if (r.ok && r.added > 0) {
            added += r.added;
            planned.push({ file: name, rev: entry.rev });
          } else if (r.ok) problems.push({ file: name, reason: "Already in the queue." });
          else problems.push({ file: name, reason: r.message });
        } catch (err) {
          problems.push({ file: name, reason: (err as Error).message });
        }
      }
      let oldCuts: ClipProcessResult["oldCuts"];
      let listed = project;
      if (plan && added > 0 && oldMontage.length) {
        oldCuts = await this.trashMontageCuts(project, oldMontage);
        listed = { ...project, clips: afterMontageTrash(project.clips, oldCuts, MONTAGE_FOLDER).clips };
      }
      if (plan) {
        try {
          // After the old cuts went, so the list names only what is really there.
          this.writeMontageList(this.withFinished(listed), outputFolder);
        } catch (err) {
          problems.push({ file: MONTAGE_LIST_FILE, reason: `Couldn't write it: ${(err as Error).message}` });
        }
      }
      return {
        ok: !stopped && (added > 0 || problems.length === 0),
        added,
        problems,
        outputFolder,
        planned,
        ...(oldCuts ? { oldCuts } : {}),
        ...(stopped ? { message: added ? `${added} clip${added === 1 ? " was" : "s were"} added to the queue, then it stopped: ${stopped}` : stopped } : {}),
      };
    } finally {
      this.preparing--;
    }
  }
}

// ---------- small helpers ----------

/** The path relative to `folder` when it is inside it (not the folder itself), else null. */
function underFolder(p: string, folder: string): string | null {
  const rel = path.relative(folder, p);
  return rel && !rel.startsWith("..") && !path.isAbsolute(rel) ? rel : null;
}

/**
 * A review continued in a renamed or moved clip folder (round 2 review 1c): each cut recorded under the old folder
 * points at the same relative path under the new one, but only when that file is there with the size and time it
 * was made with. Anything else is left as it was (it then shows as gone, which is true).
 */
export function rebaseCuts(p: ClipProject, oldFolder: string, newFolder: string, dropOthers = false): ClipProject & { dropped: number } {
  const moved = (output: string, size: number | null, modified: number | null): string | null => {
    const rel = underFolder(output, oldFolder);
    if (rel === null || size === null || modified === null) return null;
    const cand = path.join(newFolder, rel);
    return cutFileState(cand, size, modified) === "same" ? cand : null;
  };
  // A copy beside the original (`dropOthers`, round 2 follow-up): a cut record it can't find in its own folder is
  // the original folder's cut, never this one's: cleared, so it's never shown as done or sent to the Recycle Bin.
  // `dropped` counts clips (a clip can lose its cut and its montage cut).
  let dropped = 0;
  const fix = (e: ClipProject["clips"][number]) => {
    let out = e;
    let lost = false;
    const o = e.output ? moved(e.output, e.outputSize, e.outputModified) : null;
    if (o) out = { ...out, output: o };
    else if (e.output && dropOthers) {
      lost = true;
      out = { ...out, output: null, outputSize: null, outputModified: null, outputRev: null, outputSig: null, outputStart: null, outputDuration: null, outputMaybe: false };
    }
    const m = e.montageCut ? moved(e.montageCut.output, e.montageCut.size, e.montageCut.modified) : null;
    if (m && e.montageCut) out = { ...out, montageCut: { ...e.montageCut, output: m } };
    else if (e.montageCut && dropOthers) {
      lost = true;
      out = { ...out, montageCut: null };
    }
    if (lost) dropped++;
    return out;
  };
  return { ...p, clips: p.clips.map(fix), missing: p.missing.map(fix), dropped };
}

class ExportCancelled extends Error {}

const r3 = (v: number) => Math.round(v * 1000) / 1000;


/** How much of each end of a clip is compared to find exact copies. */
const COPY_SAMPLE = 4 * 1024 * 1024;

/**
 * Exact copies by content (owner 2026-12-04): only clips with the same size are compared, by a hash of
 * their first and last few MB. A clip that can't be read is never called a copy.
 */
export function findCopies(files: { file: string; path: string; size: number }[]): string[][] {
  const bySize = new Map<number, typeof files>();
  for (const f of files) if (f.size > 0) bySize.set(f.size, [...(bySize.get(f.size) ?? []), f]);
  const groups: string[][] = [];
  for (const same of bySize.values()) {
    if (same.length < 2) continue;
    const byHash = new Map<string, string[]>();
    for (const f of same) {
      const h = sampleHash(f.path, f.size);
      if (h) byHash.set(h, [...(byHash.get(h) ?? []), f.file]);
    }
    for (const g of byHash.values()) if (g.length > 1) groups.push(g);
  }
  const order = new Map(files.map((f, i) => [f.file, i]));
  return groups.map((g) => g.sort((a, b) => order.get(a)! - order.get(b)!)).sort((a, b) => order.get(a[0])! - order.get(b[0])!);
}

function sampleHash(file: string, size: number): string | null {
  let fd: number | null = null;
  try {
    fd = fs.openSync(file, "r");
    const h = createHash("sha1");
    const n = Math.min(COPY_SAMPLE, size);
    const buf = Buffer.alloc(n);
    fs.readSync(fd, buf, 0, n, 0);
    h.update(buf);
    if (size > COPY_SAMPLE) {
      const m = Math.min(COPY_SAMPLE, size - COPY_SAMPLE);
      const tail = Buffer.alloc(m);
      fs.readSync(fd, tail, 0, m, size - m);
      h.update(tail);
    }
    return h.digest("hex");
  } catch {
    return null;
  } finally {
    if (fd !== null) fs.closeSync(fd);
  }
}

export const CLIP_FOLDER_AS_OUTPUT = "Cuts can't be saved into the clip folder itself (they'd show up as new clips). Choose another folder, or Reset to use a Clip Cutter folder beside the clips.";

/** A cut on disk compared with how the tool made it. No fingerprint = not known to be the tool's: "different". */
function cutFileState(file: string, size: number | null, modified: number | null): CutFile {
  let st: fs.Stats;
  try {
    st = fs.statSync(file);
  } catch {
    return "gone";
  }
  if (!st.isFile()) return "gone";
  if (size === null || modified === null) return "different";
  return st.size === size && Math.abs(st.mtimeMs - modified) < 2000 ? "same" : "different";
}

/** Removes saved reviews (and their .bak / .bad / .tmp) from the projects folder: one (by name) or all. */
function removeProjectFiles(dir: string, base: string | null): void {
  let names: string[] = [];
  try {
    names = fs.readdirSync(dir);
  } catch {
    return;
  }
  const pattern = base === null ? /^[0-9a-f]{16}(\.|$)/ : new RegExp(`^${base}(\\.|$)`);
  for (const n of names) if (pattern.test(n)) fs.rmSync(path.join(dir, n), { force: true });
}

function fingerprint(file: string): string {
  try {
    const st = fs.statSync(file);
    return `${key(file)}|${st.size}|${st.mtimeMs}`;
  } catch {
    return key(file);
  }
}

function readJson(file: string): unknown {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {
    return undefined;
  }
}

/**
 * A saved review (docs/19 #4). Missing file = a new review. A file that can't be READ right now (held
 * by antivirus, disk error) throws, so the window never saves an empty review over it. A DAMAGED file
 * is kept aside as "<name>.bad-<time>.json" and the previous save (.bak) is used, with a warning.
 */
function readProjectJson(file: string, repair = true): { json: unknown; warning?: string } {
  let text: string;
  try {
    text = fs.readFileSync(file, "utf8");
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return { json: undefined };
    throw new Error(`Couldn't read the saved review for this folder (${(err as NodeJS.ErrnoException).code ?? "error"}). Nothing was changed: try again in a moment.`);
  }
  try {
    return { json: JSON.parse(text) };
  } catch {
    if (!repair) return { json: undefined };
    const backup = readJson(`${file}.bak`);
    try {
      fs.copyFileSync(file, file.replace(/\.json$/, `.bad-${new Date().toISOString().replace(/[:.]/g, "-")}.json`));
    } catch {
      /* keep going: the backup is what matters */
    }
    return {
      json: backup,
      warning:
        backup === undefined
          ? "The saved review for this folder was damaged and couldn't be used (a copy was kept beside it). Starting fresh."
          : "The saved review for this folder was damaged; the save before it was used (a copy of the damaged one was kept).",
    };
  }
}

/** Written to a temp name, then renamed, so a crash never leaves half a project. The previous save stays as .bak. */
function writeJson(file: string, value: unknown): void {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(value, null, 1), "utf8");
  try {
    if (fs.existsSync(file)) fs.copyFileSync(file, `${file}.bak`);
  } catch {
    /* a missing backup isn't a reason to lose the save */
  }
  fs.renameSync(tmp, file);
}

function execText(exe: string, args: string[]): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(exe, args, { windowsHide: true, maxBuffer: 64 * 1024 * 1024, timeout: 60000 }, (err, stdout) => (err ? reject(err) : resolve(stdout)));
  });
}

function execBuffer(exe: string, args: string[], timeout = 120000): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const child = spawn(exe, args, { windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
    const chunks: Buffer[] = [];
    let err = "";
    const timer = setTimeout(() => child.kill(), timeout);
    child.stdout.on("data", (c: Buffer) => chunks.push(c));
    child.stderr.on("data", (c: Buffer) => (err += c.toString()).length > 8000 && (err = err.slice(-4000)));
    child.on("error", (e) => {
      clearTimeout(timer);
      reject(e);
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      if (code === 0) resolve(Buffer.concat(chunks));
      else reject(new Error(err.trim().split(/\r?\n/).pop() || `FFmpeg stopped (code ${code})`));
    });
  });
}
