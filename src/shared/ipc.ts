// The fixed list of messages between the window and the main process.
// The preload script exposes only these; nothing else crosses the boundary.

import type { OutputSettings } from "./output";
import type { ProbeInfo } from "./probe";
import type { JobState, QueueState, StartRequest, StartResult } from "./queue";
import type { FrameSide, Letter, SampleFrameResult, SampleRequest, SampleStartResult, SampleView } from "./sample";
import type { FolderKind, OptionValues } from "../recipes/types";
import type { InspectReport } from "./inspect";
import type { BatCommand, CustomTool } from "./customTools";
import type { RowChange } from "./commandRows";
import type { DestinationMode } from "./kodiNaming/destination";
import type { OrderChoice } from "./kodiNaming/episodeOrder";
import type { InputFile, Preview } from "./kodiNaming/matcher";
import type { JobSetup, RenameAgainChange } from "./kodiNaming/renameAgain";
import type { OrderSummary } from "./kodiNaming/screen";
import type { EpisodeInfo, ProviderId, ShowMatch } from "./kodiNaming/types";
import type { ClipAnalysis, ClipExportProgress, ClipExportResult, ClipFolder, ClipFrameResult, ClipProcessResult, ClipProject, ClipSettings } from "./clipCutter/ipcTypes";
import type { CutFile, CutPlace, FinishedCut, FinishedMontage } from "./clipCutter/project";
import type { ProjectSong, SongLyric } from "./clipCutter/song";

export type GpuEncoder = "nvenc" | "amf" | "qsv";

/** Result of the GPU hardware test, cached per FFmpeg build. */
export interface HardwareStatus {
  ffmpegPath: string;
  ffmpegVersion: string;
  testedAt: string;
  /** Which test this was (HARDWARE_TEST): a result from an older test is tested again. Absent before docs/34. */
  test?: number;
  /** noBFrames: works, but only without B-frames (older NVIDIA cards), so Shrink leaves them out on this PC. */
  /** driverTooOld: the NVIDIA driver is older than this FFmpeg needs (docs/36 #4). driverNeeded: the number FFmpeg asks for ("610.00", docs/38). */
  encoders: Record<GpuEncoder, { ok: boolean; reason?: string; noBFrames?: true; driverTooOld?: true; driverNeeded?: string }>;
}

export interface UserPreset {
  recipeId: string;
  name: string;
  options: OptionValues;
  /** File name inside the presets folder. */
  file: string;
  /** A colour id from TOOL_COLORS, for its My Tools card. */
  color?: string;
  /** One optional line shown on its Command Builder card (docs/26 E). Absent in older preset files. */
  description?: string;
  /** Set on the ready-made example presets (starterTools.ts): the starter's id. */
  starter?: string;
  /**
   * Advanced changes on top of the tool's settings (stage 5a, cardChanges.ts): applied to the
   * command the tool builds. Absent on every card saved before; such cards load exactly as before.
   */
  changes?: RowChange[];
}

/** Requests from the window (answered by the main process). */
export const IPC = {
  ffmpegStatus: "ffmpeg:status",
  ffmpegRecheck: "ffmpeg:recheck",
  ffmpegLocate: "ffmpeg:locate",
  pickFiles: "files:pick",
  pickFolder: "files:pickFolder",
  expandPaths: "files:expand",
  probe: "files:probe",
  thumbnail: "files:thumbnail",
  pickOutputFolder: "output:pickFolder",
  showInFolder: "shell:showInFolder",
  openSupportPage: "shell:openSupportPage",
  uiLoad: "ui:load",
  uiSave: "ui:save",
  queueState: "queue:state",
  queueStart: "queue:start",
  queuePause: "queue:pause",
  queueResume: "queue:resume",
  queueCancelJob: "queue:cancelJob",
  queueCancelAll: "queue:cancelAll",
  queueRetryFailed: "queue:retryFailed",
  queueClearFinished: "queue:clearFinished",
  queueLog: "queue:log",
  queueTryAgain: "queue:tryAgain",
  sampleState: "sample:state",
  sampleStart: "sample:start",
  sampleCancel: "sample:cancel",
  sampleRemove: "sample:remove",
  sampleFrame: "sample:frame",
  hardwareStatus: "hardware:status",
  hardwareRetest: "hardware:retest",
  presetsList: "presets:list",
  presetSave: "presets:save",
  presetDelete: "presets:delete",
  presetsAll: "presets:all",
  presetUpdate: "presets:update",
  cardTrusted: "cards:trusted",
  cardTrust: "cards:trust",
  pickSecondFile: "files:pickSecond",
  pickSubtitleFiles: "files:pickSubtitles",
  subtitleFilesInfo: "files:subtitleInfo",
  inspectQuick: "inspect:quick",
  inspectDeep: "inspect:deep",
  inspectCancel: "inspect:cancel",
  inspectOpenReports: "inspect:openReports",
  inspectSave: "inspect:save",
  inspectFrame: "inspect:frame",
  inspectSettingsLoad: "inspect:settingsLoad",
  inspectSettingsSave: "inspect:settingsSave",
  toolsList: "tools:list",
  toolSave: "tools:save",
  toolDelete: "tools:delete",
  toolTrust: "tools:trust",
  toolExport: "tools:export",
  toolImport: "tools:import",
  toolTest: "tools:test",
  commandTest: "tools:commandTest",
  toolTestCancel: "tools:testCancel",
  toolOpenResult: "tools:openResult",
  kodiPick: "kodi:pick",
  kodiGather: "kodi:gather",
  kodiSearch: "kodi:search",
  kodiPoster: "kodi:poster",
  kodiPrepare: "kodi:prepare",
  kodiPreview: "kodi:preview",
  kodiSpace: "kodi:space",
  kodiRun: "kodi:run",
  kodiHistory: "kodi:history",
  kodiUndo: "kodi:undo",
  kodiClearHistory: "kodi:clearHistory",
  kodiRenameAgain: "kodi:renameAgain",
  kodiSettingsLoad: "kodi:settingsLoad",
  kodiSettingsSave: "kodi:settingsSave",
  kodiPickLibrary: "kodi:pickLibrary",
  kodiPlay: "kodi:play",
  kodiCancel: "kodi:cancel",
  tmdbKeyStatus: "tmdb:keyStatus",
  tmdbKeySave: "tmdb:keySave",
  tmdbKeyTest: "tmdb:keyTest",
  settingsNotice: "settings:notice",
  clipPickFolder: "clips:pickFolder",
  clipOpenFolder: "clips:open",
  clipAnalyze: "clips:analyze",
  clipFilmstrip: "clips:filmstrip",
  clipPreview: "clips:preview",
  clipSaveFrame: "clips:saveFrame",
  clipSaveProject: "clips:saveProject",
  clipSettingsLoad: "clips:settingsLoad",
  clipSettingsSave: "clips:settingsSave",
  clipProcess: "clips:process",
  clipSaveProjectNow: "clips:saveProjectNow",
  clipFinished: "clips:finished",
  clipCheckCuts: "clips:checkCuts",
  clipForgetFolder: "clips:forgetFolder",
  clipClearHistory: "clips:clearHistory",
  clipExport: "clips:export",
  clipExportCancel: "clips:exportCancel",
  clipReadAnswer: "clips:readAnswer",
  clipTrashRejects: "clips:trashRejects",
  clipPickSong: "clips:pickSong",
  clipPickLyrics: "clips:pickLyrics",
} as const;

/** Events pushed from the main process to the window. */
export const EVENTS = {
  queueUpdate: "queue:update",
  sampleUpdate: "sample:update",
  inspectProgress: "inspect:progress",
  kodiProgress: "kodi:progress",
  kodiStatus: "kodi:status",
  tmdbKeyChanged: "tmdb:keyChanged",
  settingsNotice: "settings:noticeReady",
  clipExportProgress: "clips:exportProgress",
} as const;

/**
 * An Inspect result: the report, its text, the raw details (the container and streams report that
 * File info used to show) and ffprobe's own JSON, where it was saved (null = not saved: reports
 * are saved only on "Save report" unless "Always save" is on), and the spectrum picture.
 */
/** `text`: the full report. `aiText`: what "Copy report for AI" copies, without folder paths (docs/30 #11). */
export type InspectResult =
  | { ok: true; report: InspectReport; text: string; aiText: string; details: string; probeJson: string; savedTo: string | null; saveError?: string; spectrum: string | null }
  | { ok: false; message: string; cancelled?: boolean };

/** Settings → Inspect. */
export interface InspectSettings {
  /** Save every Inspect report automatically (off by default). */
  alwaysSave?: boolean;
}

/** Where a working FFmpeg was found, in the order the engine checks. */
export type FfmpegSource = "settings" | "beside-app" | "path";

export interface FfmpegFound {
  ok: true;
  ffmpegPath: string;
  ffprobePath: string;
  source: FfmpegSource;
  /** e.g. "2026-07-27-git-a757b708ae-full_build-www.gyan.dev" */
  version: string;
  ffprobeVersion: string;
  /** True when the build was configured with --enable-gpl (normal for x264/x265 builds). */
  gpl: boolean;
  /** Encoder names this build has (ffmpeg -encoders); missing if the list could not be read. */
  encoders?: string[];
  /** The build's "configuration:" line, shown on the About screen. */
  configuration?: string;
}

export interface FfmpegMissing {
  ok: false;
  /** Plain-language reason shown to the user. */
  reason: string;
  /** Every place that was checked, with what went wrong there. */
  checked: { path: string; source: FfmpegSource; problem: string }[];
  /** After looking in Downloads, Documents and the Desktop: the zip is there, or an FFmpeg that isn't complete yet. */
  download?: "zip" | "incomplete";
}

export type FfmpegStatus = FfmpegFound | FfmpegMissing;

/** Files found from a pick, drop or folder, with what was left out and why. */
export interface ExpandResult {
  files: string[];
  /** Earlier outputs of the app / BATs and .partial files found in added folders. */
  skippedOwnOutputs: number;
  /** Files whose type this tool does not accept. */
  skippedOtherTypes: number;
  /** Whole folder trees (Convert images): for each file found in an added folder, that folder. */
  roots?: Record<string, string>;
}

export type ProbeResult = { ok: true; probe: ProbeInfo } | { ok: false; message: string };

/** Choices remembered between runs (spec: destination is chosen per run and remembered). */
export interface UiState {
  /** Shrink's output settings from before Milestone 3 (read once, then kept per tool in outputs). */
  output?: OutputSettings;
  /** Output settings per tool. */
  outputs?: Record<string, OutputSettings>;
  recipeOptions?: Record<string, OptionValues>;
  /** Sample & Compare: the last view used (docs/11 decision 2; Side by side by default). */
  compareView?: "side" | "flip" | "wipe";
  /** Stream Deck stencil: the folder it was last saved to (docs/27 #7). */
  stencilFolder?: string;
}

// ---------- Name for Kodi (docs/09) ----------

export interface KodiGathered {
  /** Cancel was pressed while the files were read. */
  cancelled?: boolean;
  files: InputFile[];
  /** The folder "Organize here" starts from ("" = each file's own folder). */
  root: string;
  skipped: number;
  /** Folders below the depth limit and videos past the video limit that were not searched / taken. */
  tooDeep: number;
  overLimit: number;
  groups: { name: string; year?: number; paths: string[] }[];
  movies: string[];
}

export interface KodiSearchAnswer {
  matches: ShowMatch[];
  source: ProviderId | null;
  notes: string[];
  error?: { kind: string; message: string };
}

export interface KodiPrepared {
  show: ShowMatch;
  episodes: EpisodeInfo[];
  order: OrderSummary;
}

export interface KodiPreviewRequest {
  files: InputFile[];
  movies: InputFile[];
  show: ShowMatch;
  root: string;
  choice?: OrderChoice;
  destination: { mode?: DestinationMode; libraryFolder?: string };
  template: string;
  addKodiIds: boolean;
  picked: Record<string, { season: number; episode: number }>;
}

export type KodiPreviewAnswer =
  | { ok: true; preview: Preview; episodes: EpisodeInfo[]; namesFrom: ShowMatch; kodiOrder: boolean }
  | { ok: false; message: string };

export interface KodiSpace {
  drives: { drive: string; folder: string; needed: number; free?: number; enough: boolean }[];
  needed: number;
  warnings: string[];
  ok: boolean;
}

export interface KodiRunResult {
  undoFile: string;
  renamed: { from: string; to: string; video?: boolean }[];
  copied: { from: string; to: string; video?: boolean }[];
  skipped: { from: string; to?: string; reason: string }[];
  message?: string;
  error?: string;
  leftovers: { folder: string; movies: number; otherVideos: number; otherFiles: number; message?: string }[];
  /** Every file of the preview that is not in its new place after the job, with the reason. */
  notMoved: { from: string; reason: string; video: boolean }[];
}

export interface KodiJob {
  file: string;
  createdAt: string;
  label: string;
  moved: number;
  undone: boolean;
  canUndo: boolean;
  canRenameAgain: boolean;
}

/** "Rename again": an undone job's choices and its files as they are now. */
export type KodiRenameAgainAnswer =
  | { ok: true; setup: JobSetup; gathered: KodiGathered; changes: RenameAgainChange[] }
  | { ok: false; message: string };

export interface KodiUndoResult {
  restored: { from: string; to: string }[];
  removedCopies: string[];
  skipped: { from: string; to: string; reason: string }[];
  removedDirs: string[];
}

/** Remembered Name for Kodi choices (settings.json "nameForKodi"). */
export interface KodiSettings {
  template?: string;
  addKodiIds?: boolean;
  destination?: DestinationMode;
  libraryFolder?: string;
  /** "Don't show this reminder again" on the Done screen (DVD order); Settings turns it back on. */
  hideDvdReminder?: boolean;
}

/** Whether a TMDB key is saved, and its masked form (the key itself never reaches the window). */
export interface TmdbKeyStatus {
  hasKey: boolean;
  masked: string;
}

/** The API the preload script puts on window.spicy. */
export interface SpicyApi {
  ffmpegStatus(): Promise<FfmpegStatus>;
  /** Looks again; when nothing works, also in Downloads, Documents and on the Desktop (docs/36 #2). */
  ffmpegRecheck(): Promise<FfmpegStatus>;
  /**
   * Opens a file picker and tests the chosen file. `picked` says whether that file works
   * (it is saved only if it does); `current` is what the app now uses. Null if cancelled.
   */
  /** saveError: the pick worked but couldn't be saved (settings file in use), in plain words. */
  ffmpegLocate(): Promise<{ picked: FfmpegStatus; current: FfmpegStatus; saveError?: string } | null>;

  pickFiles(accepts: string[]): Promise<ExpandResult | null>;
  /** folderKind: the tool takes folders as items (Rebuild, Frame stitch, Icon previews). */
  /** folderKind "tree": subfolders too, each file remembering the folder added (Convert images). */
  pickFolder(accepts: string[], folderKind?: FolderKind | "tree"): Promise<ExpandResult | null>;
  /** Expands dropped files and folders (top level of each folder, like the BATs). */
  expandPaths(paths: string[], accepts: string[], folderKind?: FolderKind | "tree"): Promise<ExpandResult>;
  /** Path of a file dropped onto the window. */
  pathForFile(file: File): string;
  /** `itself`: a WebP read from its own bytes, without FFmpeg (Change loop count). */
  probe(path: string, itself?: boolean): Promise<ProbeResult>;
  /** A small JPEG frame as a data: URL, or null. */
  thumbnail(path: string, durationSec: number | null): Promise<string | null>;
  /** `startIn`: the folder the dialog opens in (e.g. the last one used). */
  pickOutputFolder(startIn?: string): Promise<string | null>;
  showInFolder(path: string): Promise<void>;
  /** Opens the Ko-fi support page (one fixed address, chosen in the main process) in the default browser. */
  openSupportPage(): Promise<void>;

  uiLoad(): Promise<UiState>;
  uiSave(state: UiState): Promise<void>;

  queueState(): Promise<QueueState>;
  queueStart(req: StartRequest): Promise<StartResult>;
  queuePause(): Promise<void>;
  queueResume(): Promise<void>;
  queueCancelJob(jobId: string): Promise<void>;
  queueCancelAll(): Promise<void>;
  /** Retries failed and canceled files; with `recipeIds`, only those tools' files. */
  queueRetryFailed(recipeIds?: string[]): Promise<void>;
  /** Removes finished, skipped, failed and cancelled jobs (and their rows' status). */
  queueClearFinished(fileIds?: string[]): Promise<void>;
  /** Shrink made it bigger: the same file again, one step smaller, into another new file (docs/36 #8). */
  queueTryAgain(jobId: string): Promise<StartResult>;
  queueLog(jobId: string): Promise<string>;
  /** Cached GPU test for the current FFmpeg (runs it the first time); null if FFmpeg is missing. */
  hardwareStatus(): Promise<HardwareStatus | null>;
  hardwareRetest(): Promise<HardwareStatus | null>;
  presetsList(recipeId: string): Promise<UserPreset[]>;
  /** Saves a new preset; `changes` are a card's advanced changes (stage 5b), kept with it. */
  presetSave(recipeId: string, name: string, options: OptionValues, changes?: RowChange[]): Promise<{ ok: true } | { ok: false; message: string }>;
  presetDelete(recipeId: string, name: string): Promise<void>;
  /** Every tool's presets (Start, My Tools). */
  presetsAll(): Promise<UserPreset[]>;
  /** Rename a preset, set its colour (null removes it) and/or replace its settings. */
  presetUpdate(
    recipeId: string,
    name: string,
    change: { name?: string; color?: string | null; description?: string | null; options?: OptionValues; changes?: RowChange[] | null },
  ): Promise<{ ok: true } | { ok: false; message: string }>;
  /** Has the user confirmed this card's final command (tool settings + advanced changes)? */
  cardTrusted(recipeId: string, options: OptionValues, changes: RowChange[]): Promise<boolean>;
  /** Remembers that the user confirmed it ("Only run commands you understand or trust"). */
  cardTrust(recipeId: string, options: OptionValues, changes: RowChange[]): Promise<void>;
  /** One file for a "pair" tool's second input (e.g. replacement audio); null if cancelled. */
  pickSecondFile(accepts: string[]): Promise<string | null>;
  /** SRT files for Subtitles → Add to a video (several at once); null if cancelled. */
  pickSubtitleFiles(): Promise<string[] | null>;
  /** Reads SRT files: UTF-8 / UTF-16 or an older code page, and a plain problem when one can't be used. */
  subtitleFilesInfo(paths: string[]): Promise<{ path: string; encoding: "utf-8" | "utf-16" | "other"; problem: string | null }[]>;
  /** Inspect: the quick report (ffprobe, dates, clues); saved only when "Always save" is on. */
  inspectQuick(path: string): Promise<InspectResult>;
  /** Inspect: the deep scan of the same file (reads it all); updates the report if it was saved. */
  inspectDeep(path: string): Promise<InspectResult>;
  /** Inspect → "Save report": writes the current report to the Reports folder. */
  inspectSave(path: string): Promise<{ savedTo: string | null; saveError?: string }>;
  inspectSettingsLoad(): Promise<InspectSettings>;
  /** null when saved, else a plain message (show it only when the user pressed something). */
  inspectSettingsSave(patch: InspectSettings): Promise<string | null>;
  inspectCancel(): Promise<void>;
  /** docs/27 #10: a still of the inspected video at `t` seconds (a JPEG data URL), or null when FFmpeg can't make one. */
  inspectFrame(path: string, t: number): Promise<string | null>;
  /** Opens the Reports folder in Explorer. */
  inspectOpenReports(): Promise<void>;
  onInspectProgress(cb: (p: { percent: number | null; stage: string }) => void): () => void;

  // My Tools
  toolsList(): Promise<CustomTool[]>;
  /** Saves a new (empty id) or edited tool; a changed command must be confirmed again. */
  toolSave(tool: CustomTool): Promise<{ ok: true; tool: CustomTool } | { ok: false; message: string }>;
  toolDelete(id: string): Promise<void>;
  /** The user confirmed these exact arguments ("Only run commands you understand or trust"). */
  toolTrust(id: string, argsJson: string): Promise<CustomTool | null>;
  /** Save dialog, then writes the tool file (without its confirmation). */
  toolExport(id: string): Promise<{ ok: true; path: string } | { ok: false; message: string } | null>;
  /** Open dialog for a tool file (added as a new tool) or a BAT file (its FFmpeg lines, to pick one). */
  toolImport(): Promise<ToolImportResult | null>;
  /** Runs 30 seconds of a file (see testStart) through a tool the user has confirmed, into a temporary folder. */
  toolTest(tool: CustomTool, inputPath: string, confirmed: boolean): Promise<ToolTestResult>;
  /**
   * "Test command" (stage 5d): runs the arguments ({input} ... {output}) on a 1-second clip the app
   * makes (picture + stereo sound), to a null output. Never reads or writes the user's files.
   */
  commandTest(args: string[], confirmed: boolean): Promise<{ ok: true } | { ok: false; message: string; logTail: string }>;
  toolTestCancel(): Promise<void>;
  /** Opens a test result in the default player (only files in the test folder). */
  toolOpenResult(path: string): Promise<void>;
  /** Subscribe to queue changes; returns an unsubscribe function. */
  onQueueUpdate(cb: (state: QueueState) => void): () => void;

  // Sample & Compare (Shrink, docs/11)
  sampleState(): Promise<SampleView>;
  /** Makes a 10-second sample (or "another spot" for one); progress arrives through onSampleUpdate. */
  sampleStart(req: SampleRequest): Promise<SampleStartResult>;
  sampleCancel(): Promise<void>;
  /** A chip's ×: the sample and its files go. */
  sampleRemove(letter: Letter): Promise<void>;
  onSampleUpdate(cb: (view: SampleView) => void): () => void;
  /** One Compare picture: your file or a sample, `pos` seconds into spot 1 (0) or 2 (1) (PNG data URL). */
  sampleFrame(side: FrameSide, pos: number, spot?: 0 | 1): Promise<SampleFrameResult>;

  // Name for Kodi
  /** Folder or file picker for Name for Kodi; the chosen paths, or null if cancelled. */
  kodiPick(kind: "folder" | "files"): Promise<string[] | null>;
  /** Videos (+ subtitles beside them) from dropped/picked paths, title tags read, grouped by show. */
  kodiGather(paths: string[]): Promise<KodiGathered>;
  kodiSearch(name: string, year: number | undefined, onlyTvmaze: boolean): Promise<KodiSearchAnswer>;
  /** A poster as a data: URL (fetched by the app, from TMDB's or TVmaze's image server only). */
  kodiPoster(url: string): Promise<string | null>;
  kodiPrepare(show: ShowMatch, files: InputFile[]): Promise<{ ok: true; prepared: KodiPrepared } | { ok: false; message: string; cancelled?: boolean }>;
  kodiPreview(req: KodiPreviewRequest): Promise<KodiPreviewAnswer>;
  /** Space the copies of the ticked rows (by source path) of the last preview need. */
  kodiSpace(selected: string[]): Promise<KodiSpace>;
  /**
   * Runs one job: the ticked rows (by source path) of the last preview the main process built.
   * Progress arrives through onKodiProgress.
   */
  kodiRun(selected: string[], show: string): Promise<KodiRunResult>;
  onKodiProgress(cb: (p: { done: number; total: number; file: string }) => void): () => void;
  kodiHistory(): Promise<KodiJob[]>;
  kodiUndo(file: string): Promise<{ ok: true; result: KodiUndoResult } | { ok: false; message: string }>;
  kodiClearHistory(): Promise<number>;
  /** "Rename again" on an undone job in the history (reads only). */
  kodiRenameAgain(file: string): Promise<KodiRenameAgainAnswer>;
  kodiSettingsLoad(): Promise<KodiSettings>;
  /** null when saved, else a plain message (show it only when the user pressed something). */
  kodiSettingsSave(patch: KodiSettings): Promise<string | null>;
  kodiPickLibrary(): Promise<string | null>;
  /** Opens a video in the default player (the Play button on rows that need a choice). */
  kodiPlay(path: string): Promise<void>;
  /** Stops the searches and episode-list lookups running now (never a rename job halfway). */
  kodiCancel(): Promise<void>;
  /** What a lookup is doing now ("Getting the episode list from TMDB… season 3 of 5"); "" when nothing runs. */
  onKodiStatus(cb: (text: string) => void): () => void;
  tmdbKeyStatus(): Promise<TmdbKeyStatus>;
  /** Saves (or with "" removes) the TMDB key. */
  tmdbKeySave(key: string): Promise<TmdbKeyStatus & { saveError?: string }>;
  /** Tests a typed key, or the saved one when `key` is empty. */
  tmdbKeyTest(key: string): Promise<{ ok: true } | { ok: false; message: string }>;
  onTmdbKeyChanged(cb: (s: TmdbKeyStatus) => void): () => void;
  /** A broken settings file was kept aside: the message, once (null when there is nothing to say). */
  settingsNotice(): Promise<string | null>;
  /** Pushed when such a message is waiting. */
  onSettingsNotice(cb: () => void): () => void;
  // Clip Cutter (docs/17)
  clipPickFolder(): Promise<string | null>;
  /** `gone`: the folder isn't there anymore (renamed, moved, drive unplugged). */
  clipOpenFolder(folder: string): Promise<{ ok: true; value: ClipFolder } | { ok: false; message: string; gone?: boolean }>;
  clipAnalyze(path: string): Promise<{ ok: true; value: ClipAnalysis } | { ok: false; message: string }>;
  clipFilmstrip(path: string, durationSec: number): Promise<string | null>;
  /** A small copy for watching only, for clips the player can't play. Returns its path or null. */
  clipPreview(path: string): Promise<string | null>;
  /** Save frame: the frame shown (its own time) as a PNG in <outputFolder>\Frames, from the original clip. */
  clipSaveFrame(path: string, mediaTime: number, outputFolder: string): Promise<ClipFrameResult>;
  clipSaveProject(project: ClipProject): Promise<boolean>;
  /** Saves at once (blocking), for the moment the window closes (docs/19 #6). */
  clipSaveProjectNow(project: ClipProject): boolean;
  clipSettingsLoad(): Promise<ClipSettings>;
  clipSettingsSave(settings: ClipSettings): Promise<ClipSettings>;
  /**
   * `place` (docs/20): the output folder (default), its Maybe\ or its Montage\ subfolder. `oldMontage` (montage
   * only): the old plan's cuts, sent to the Recycle Bin once something is queued; what became of them is in `oldCuts`.
   */
  clipProcess(project: ClipProject, files: string[], place?: CutPlace, oldMontage?: string[]): Promise<ClipProcessResult>;
  /** Cuts finished for this folder (after an old cut was replaced), by clip file name (lower case): normal and montage. */
  clipFinished(folder: string): Promise<{ cuts: Record<string, FinishedCut>; montage: Record<string, FinishedMontage> }>;
  /** Polish pass 2 (#29): clips marked Reject → the Recycle Bin (never a permanent delete). "left" = couldn't move it. */
  clipTrashRejects(project: ClipProject, files: string[]): Promise<{ file: string; result: "trashed" | "left" | "gone" }[]>;
  /** Whether each last cut is still on disk as the tool made it. */
  clipCheckCuts(list: { output: string; size: number | null; modified: number | null }[]): Promise<CutFile[]>;
  /** Forgets a folder's saved review. Clips and cuts are never touched. */
  clipForgetFolder(folder: string): Promise<void>;
  /** Forgets every saved review and the recent folders. Returns the settings after. */
  clipClearHistory(): Promise<ClipSettings>;
  /** Export for AI (R2a): sheets, manifest and README for these clips. */
  clipExport(project: ClipProject, files: string[]): Promise<ClipExportResult>;
  clipExportCancel(): Promise<void>;
  /** Import AI Suggestions (R2b): the AI's reply as text, from the clipboard or a file the user picks (null: none / cancelled). */
  clipReadAnswer(from: "clipboard" | "file"): Promise<{ text: string; from: string } | { error: string } | null>;
  onClipExportProgress(cb: (p: ClipExportProgress) => void): () => void;
  /**
   * R4 A: the person picks a song (and, in the same picker, an optional .lrc / .srt lyrics file); the app measures it.
   * null = cancelled. `note`: lyrics that couldn't be read (the song still comes back).
   */
  clipPickSong(): Promise<{ song: ProjectSong; note: string | null } | { error: string } | null>;
  /** Picks a lyrics file (.lrc / .srt) for the song. null = cancelled. */
  clipPickLyrics(): Promise<{ lyrics: SongLyric[]; file: string } | { error: string } | null>;
}

export type { JobState, QueueState };

export type ToolImportResult =
  | { kind: "tool"; tool: CustomTool }
  | { kind: "bat"; file: string; commands: BatCommand[] }
  | { kind: "error"; message: string };

export type ToolTestResult =
  | { ok: true; outputPath: string; sizeBytes: number; command: string; /** Where the test started in the file, in seconds. */ startSec: number }
  | { ok: false; message: string; logTail: string; command: string; cancelled?: boolean };
