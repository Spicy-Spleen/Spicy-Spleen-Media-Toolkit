// Main process: owns the window, settings, the engine and the job queue.
// The window itself has no Node access; it can only send the messages listed in shared/ipc.ts.

import { app, BrowserWindow, clipboard, dialog, ipcMain, powerSaveBlocker, protocol, shell } from "electron";
import { execFile } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";
import { EVENTS, IPC, type InspectResult, type FfmpegFound, type FfmpegMissing, type FfmpegStatus, type GpuEncoder, type HardwareStatus, type UiState } from "../shared/ipc";
import type { EncoderId, OptionValues } from "../recipes/types";
import { stillValid, testHardware } from "./engine/hardware";
import { setPcLimits } from "../recipes/pcLimits";
import { PresetStore } from "./presets";
import { summarize, type QueueState, type StartRequest } from "../shared/queue";
import { findDownloadedFfmpeg } from "./engine/ffmpegFinder";
import { locateFfmpeg } from "./engine/ffmpegLocator";
import { probeFile, probeWebpItself, thumbnail } from "./engine/probe";
import { expandFolderItems, expandPaths, expandTree, isFrameProject, isFramesFolder, pngFiles, readFrameProject } from "./files";
import type { FolderKind } from "../recipes/types";
import { JobQueue } from "./queue";
import { SampleRunner } from "./sample";
import type { SampleRequest } from "../shared/sample";
import { deepInspect, quickInspect, reportBase, saveReport } from "./inspect";
import { aiReportText, reportText, type InspectReport } from "../shared/inspect";
import { buildFileReport } from "../shared/fileReport";
import { SettingsStore } from "./settings";
import { inspectSrtBytes } from "../shared/subtitleFiles";
import { ToolStore } from "./toolStore";
import { STARTER_PRESETS, STARTER_TOOLS } from "../shared/starterTools";
import { getRecipe } from "../recipes";
import { cardCommandKey } from "../shared/cardChanges";
import type { RowChange } from "../shared/commandRows";
import type { Recipe } from "../recipes/types";
import {
  commandsFromBat,
  CUSTOM_PREFIX,
  customRecipe,
  isCustomRecipeId,
  isTrusted,
  TEST_CLIP_NAME,
  testArgs,
  testFolderLeftovers,
  testStart,
  TOOL_COLORS,
  toolPrefix,
  type CustomTool,
} from "../shared/customTools";
import { runFfmpeg, type RunHandle } from "./engine/runner";
import { KodiService } from "./kodiNaming/service";
import { KODI_VIDEO, KODI_VIDEO_EXTS } from "./kodiNaming/gather";
import { pruneUndoHistory } from "./kodiNaming/rename";
import { maskKey } from "../shared/kodiNaming/screen";
import type { DestinationMode } from "../shared/kodiNaming/destination";
import type { OrderChoice } from "../shared/kodiNaming/episodeOrder";
import type { InputFile } from "../shared/kodiNaming/matcher";
import type { ShowMatch } from "../shared/kodiNaming/types";
import { friendlyError, logTail } from "../shared/errors";
import { CANT_READ_WEBP } from "../shared/ffmpegVersions";
import { unreadableWebp } from "../shared/webpAnim";
import { commandLine } from "../shared/queue";
import { openSupportPage } from "./support";
import { ClipCutterService, CLIP_RECIPE_PREFIX } from "./clipCutter";
import { FOLDER_GONE } from "../shared/clipCutter/ipcTypes";
import { lyricsKind, LYRICS_EXTS, SONG_EXTS } from "../shared/clipCutter/song";

const ANSWER_MAX = 2 * 1024 * 1024;
import { openSheetCanvas } from "./clipSheets";
import { CLIP_MEDIA_SCHEME, INSPECT_MEDIA_HOST } from "../shared/clipCutter/ipcTypes";
import { PLAYER_EXTS, stillArgs } from "../shared/inspectMoment";

// Clip Cutter's player reads clips through spicy-media:// (byte ranges, so seeking works).
// Must be declared before the app is ready.
// The release build never opens a debugging door, even if someone starts SpicySpleen.exe with
// --remote-debugging-port (owner 2026-12-03). The developer build (npm start / npx electron .)
// keeps it, for the screenshot and check scripts.
if (app.isPackaged) {
  for (const sw of ["remote-debugging-port", "remote-debugging-pipe", "remote-debugging-address", "remote-allow-origins", "inspect", "inspect-brk", "inspect-port"]) {
    app.commandLine.removeSwitch(sw);
  }
}
protocol.registerSchemesAsPrivileged([{ scheme: CLIP_MEDIA_SCHEME, privileges: { standard: true, secure: true, stream: true, supportFetchAPI: true } }]);

const settingsDir = path.join(app.getPath("appData"), "SpicySpleen");
const settings = new SettingsStore(settingsDir, undefined, undefined, () => mainWindow?.webContents.send(EVENTS.settingsNotice));
const presets = new PresetStore(path.join(settingsDir, "presets"));
const tools = new ToolStore(path.join(settingsDir, "tools"));
let ffmpegStatus: FfmpegStatus | null = null;
/** Name for Kodi: rename undo records (kept 20 jobs / 30 days). */
const kodiUndoDir = path.join(settingsDir, "rename-undo");
const kodi = new KodiService({
  tmdbKey: () => settings.load().tmdbApiKey?.trim() || undefined,
  ffprobe: async () => (ffmpegStatus?.ok ? ffmpegStatus.ffprobePath : undefined),
  undoDir: kodiUndoDir,
});
let mainWindow: BrowserWindow | null = null;
let sleepBlocker: number | null = null;

/** Folders where a "bin" folder holding FFmpeg may sit beside the app. */
function appDirs(): string[] {
  const dirs: string[] = [];
  // electron-builder's portable .exe unpacks to a temp folder; this points at the real .exe's folder.
  if (process.env.PORTABLE_EXECUTABLE_DIR) dirs.push(process.env.PORTABLE_EXECUTABLE_DIR);
  if (app.isPackaged) dirs.push(path.dirname(process.execPath));
  else dirs.push(app.getAppPath()); // development: the project folder
  return dirs;
}

function runVersion(exe: string): Promise<string> {
  return new Promise((resolve, reject) => {
    // Arguments as an array, no shell: spaces and symbols in paths are safe.
    execFile(exe, ["-hide_banner", "-version"], { timeout: 15000, windowsHide: true }, (err, stdout) => {
      if (err) reject(new Error(err.message.split("\n")[0]));
      else resolve(stdout);
    });
  });
}

function runEncoders(exe: string): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(exe, ["-hide_banner", "-encoders"], { timeout: 15000, windowsHide: true, maxBuffer: 4 * 1024 * 1024 }, (err, stdout) => {
      if (err) reject(new Error(err.message.split("\n")[0]));
      else resolve(stdout);
    });
  });
}

async function detectFfmpeg(): Promise<FfmpegStatus> {
  ffmpegStatus = await locateFfmpeg(
    { settingsPath: settings.load().ffmpegPath, appDirs: appDirs(), pathEnv: process.env.PATH },
    { fileExists: (p) => fs.existsSync(p), runVersion, runEncoders },
  );
  hardwareRun = null; // the GPU test result belongs to one FFmpeg build
  return ffmpegStatus;
}

/** Nothing works yet: is it in Downloads, Documents or on the Desktop? Found files are run with -version only. */
async function findDownload(missing: FfmpegMissing): Promise<FfmpegStatus> {
  const found = await findDownloadedFfmpeg((["downloads", "documents", "desktop"] as const).map((n) => app.getPath(n)));
  for (const exe of found.exes.slice(0, 4)) {
    const picked = await locateFfmpeg({ settingsPath: exe, appDirs: [] }, { fileExists: (p) => fs.existsSync(p), runVersion });
    if (!picked.ok) continue;
    settings.trySave({ ffmpegPath: picked.ffmpegPath }); // if it can't be saved, it still works until the app closes
    const st = await detectFfmpeg();
    return st.ok ? st : (ffmpegStatus = picked);
  }
  const download = found.exes.length || found.incomplete ? "incomplete" : found.zip ? "zip" : undefined;
  return { ...missing, ...(download ? { download } : {}) };
}

async function ffmpeg(): Promise<FfmpegFound> {
  const st = ffmpegStatus ?? (await detectFfmpeg());
  if (!st.ok) throw new Error("FFmpeg is not set up. Open Settings to locate ffmpeg.exe.");
  return st;
}

// ---------- GPU hardware test ----------

let hardwareRun: Promise<HardwareStatus | null> | null = null;

/** Cached result for the current FFmpeg build; runs the test the first time (or when forced). */
function hardware(force = false): Promise<HardwareStatus | null> {
  if (!force && hardwareRun) return hardwareRun;
  hardwareRun = (async () => {
    const ff = ffmpegStatus ?? (await detectFfmpeg());
    if (!ff.ok) return null;
    const cached = settings.load().hardware;
    if (!force && stillValid(cached, ff.ffmpegPath, ff.version)) {
      setPcLimits(cached);
      return cached;
    }
    const result = await testHardware(ff.ffmpegPath, ff.version);
    setPcLimits(result);
    settings.trySave({ hardware: result }); // a cache: quiet when it can't be saved
    return result;
  })();
  return hardwareRun;
}

/** Encoders usable right now. Read synchronously by the queue from the last known result. */
let lastHardware: HardwareStatus | null = null;
function availableEncoders(): Set<EncoderId> {
  const set = new Set<EncoderId>(["cpu"]);
  for (const [id, r] of Object.entries(lastHardware?.encoders ?? {})) if (r.ok) set.add(id as GpuEncoder);
  return set;
}

// ---------- queue ----------

function onQueueChange(state: QueueState): void {
  mainWindow?.webContents.send(EVENTS.queueUpdate, state);
  clips.onQueueChange(state);

  // CPU encodes are often left overnight: block system sleep while a job runs.
  if (state.running && sleepBlocker === null) sleepBlocker = powerSaveBlocker.start("prevent-app-suspension");
  if (!state.running && sleepBlocker !== null) {
    powerSaveBlocker.stop(sleepBlocker);
    sleepBlocker = null;
  }

  // Progress on the taskbar icon.
  const sum = summarize(state);
  if (!mainWindow) return;
  if (state.running || state.paused) {
    mainWindow.setProgressBar(Math.max(0.01, sum.fraction), { mode: state.paused ? "paused" : "normal" });
  } else {
    mainWindow.setProgressBar(-1);
  }
}

/** My Tools run only once the user has confirmed their exact command. */
function resolveRecipe(id: string): Recipe | undefined {
  const builtIn = getRecipe(id);
  if (builtIn) return builtIn;
  if (id.startsWith(CLIP_RECIPE_PREFIX)) return clips.recipe(id);
  if (!isCustomRecipeId(id)) return undefined;
  const tool = tools.get(id.slice(CUSTOM_PREFIX.length));
  return tool && isTrusted(tool) ? customRecipe(tool) : undefined;
}

const queue = new JobQueue(() => (ffmpegStatus?.ok ? ffmpegStatus : null), availableEncoders, onQueueChange, resolveRecipe);

const SAMPLE_BUSY = "A sample is being made. Wait for it (or cancel it), then press Start.";

/** Clip Cutter (docs/17): projects in %APPDATA%\SpicySpleen\clip-cutter, watch-only previews in %TEMP%. */
const clips = new ClipCutterService({
  ffmpeg,
  storeDir: path.join(settingsDir, "clip-cutter"),
  previewDir: path.join(app.getPath("temp"), "SpicySpleen Clip Previews"),
  startQueue: (req) => queue.start(req),
  trash: (file) => shell.trashItem(file),
  sheetCanvas: openSheetCanvas,
  // Clip Cutter waits for a Shrink sample, as the queue's Start does (review #8).
  otherWork: () => (samples.isRunning() ? SAMPLE_BUSY : null),
});

/** Sample & Compare (Shrink): samples live in %TEMP%\SpicySpleen Samples, emptied at start and on close. */
const sampleDir = () => path.join(app.getPath("temp"), "SpicySpleen Samples");
const samples = new SampleRunner(
  sampleDir,
  () => (ffmpegStatus?.ok ? ffmpegStatus : null),
  availableEncoders,
  () => {
    const s = queue.snapshot();
    // Clip Cutter's cuts are queue jobs; its Export for AI runs FFmpeg outside the queue (review #8), and Process reads clips before queueing them (round 2 review #6).
    return s.running || s.paused || s.jobs.some((j) => j.status === "waiting") || clips.isBusy();
  },
  (recipe, options, changes) => cardTrusted(recipe, options, changes),
  (view) => mainWindow?.webContents.send(EVENTS.sampleUpdate, view),
);

// ---------- window ----------

function createWindow(): void {
  const win = new BrowserWindow({
    width: 1400,
    height: 900,
    minWidth: 1100,
    minHeight: 700,
    title: "Spicy Spleen Media Toolkit",
    backgroundColor: "#0b1424",
    icon: path.join(app.getAppPath(), "assets", "icon.ico"),
    autoHideMenuBar: true,
    show: false,
    webPreferences: {
      preload: path.join(__dirname, "..", "preload", "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  mainWindow = win;
  win.removeMenu();
  win.once("ready-to-show", () => win.show());
  win.on("closed", () => (mainWindow = null));

  // Never navigate the app window away, and open outside links in the browser.
  win.webContents.on("will-navigate", (e) => e.preventDefault());
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith("https://")) void shell.openExternal(url);
    return { action: "deny" };
  });

  // Closing while encoding: ask first, and cancel cleanly (no partial file left).
  win.on("close", (e) => {
    if (!queue.isRunning()) return;
    const choice = dialog.showMessageBoxSync(win, {
      type: "warning",
      buttons: ["Keep converting", "Stop and quit"],
      defaultId: 0,
      cancelId: 0,
      title: "Conversion in progress",
      message: "A file is still converting.",
      detail: "If you quit now, the current file is canceled and its unfinished copy is deleted. Finished files are kept.",
    });
    if (choice === 0) {
      e.preventDefault();
      return;
    }
    e.preventDefault();
    queue.cancelAll();
    // At least half a second, so the window's pending autosave (Clip Cutter, 0.3 s) still runs.
    const started = Date.now();
    const wait = setInterval(() => {
      if (!queue.isRunning() && Date.now() - started >= 500) {
        clearInterval(wait);
        win.destroy();
      }
    }, 200);
  });

  void win.loadFile(path.join(app.getAppPath(), "dist", "renderer", "index.html"));
}

// ---------- messages from the window ----------

const str = (v: unknown): string => {
  if (typeof v !== "string") throw new Error("Expected text");
  return v;
};
const strList = (v: unknown): string[] => {
  if (!Array.isArray(v) || !v.every((x) => typeof x === "string")) throw new Error("Expected a list of text");
  return v;
};

ipcMain.handle(IPC.ffmpegStatus, () => ffmpegStatus ?? detectFfmpeg());
ipcMain.handle(IPC.ffmpegRecheck, async () => {
  const st = await detectFfmpeg();
  return st.ok ? st : findDownload(st);
});
ipcMain.handle(IPC.ffmpegLocate, async (event) => {
  const win = BrowserWindow.fromWebContents(event.sender)!;
  const result = await dialog.showOpenDialog(win, {
    title: "Locate ffmpeg.exe",
    properties: ["openFile"],
    filters: [{ name: "ffmpeg.exe", extensions: ["exe"] }],
  });
  if (result.canceled || result.filePaths.length === 0) return null;
  // Test the chosen file on its own first. Only a working pick is saved,
  // so choosing the wrong file never breaks a setup that already works.
  const picked = await locateFfmpeg(
    { settingsPath: result.filePaths[0], appDirs: [] },
    { fileExists: (p) => fs.existsSync(p), runVersion, runEncoders },
  );
  const saveError = picked.ok ? settings.trySave({ ffmpegPath: picked.ffmpegPath }) : null;
  return { picked, current: await detectFfmpeg(), ...(saveError ? { saveError } : {}) };
});

ipcMain.handle(IPC.pickFiles, async (event, accepts: unknown) => {
  const exts = strList(accepts);
  const win = BrowserWindow.fromWebContents(event.sender)!;
  const result = await dialog.showOpenDialog(win, {
    title: "Add files",
    properties: ["openFile", "multiSelections"],
    filters: [
      { name: "Videos", extensions: exts },
      { name: "All files", extensions: ["*"] },
    ],
  });
  return result.canceled ? null : expandPaths(result.filePaths, exts);
});

const FOLDER_KINDS: FolderKind[] = ["frames-folder", "frame-project", "image-folder"];
const folderKind = (v: unknown): FolderKind | null => (FOLDER_KINDS.includes(v as FolderKind) ? (v as FolderKind) : null);
/** "tree": whole folder trees with their roots (Convert images); a folder kind; or the BATs' top-level files. */
const expandFor = (paths: string[], exts: string[], kind: unknown) => {
  if (kind === "tree") return expandTree(paths, exts);
  const k = folderKind(kind);
  return k ? expandFolderItems(k, paths) : expandPaths(paths, exts);
};

ipcMain.handle(IPC.pickFolder, async (event, accepts: unknown, kind: unknown) => {
  const exts = strList(accepts);
  const win = BrowserWindow.fromWebContents(event.sender)!;
  const result = await dialog.showOpenDialog(win, { title: "Add folder", properties: ["openDirectory", "multiSelections"] });
  if (result.canceled) return null;
  return expandFor(result.filePaths, exts, kind);
});

ipcMain.handle(IPC.expandPaths, (_e, paths: unknown, accepts: unknown, kind: unknown) => expandFor(strList(paths), strList(accepts), kind));

/** Total size of the files directly in a folder. */
function framesSize(dir: string): number | null {
  try {
    return fs.readdirSync(dir).reduce((sum, f) => sum + fs.statSync(path.join(dir, f)).size, 0);
  } catch {
    return null;
  }
}

/** The picture shown for a folder item: its first frame or image. */
function folderPreviewImage(p: string): string | null {
  if (isFramesFolder(p)) return path.join(p, "frame_000001.png");
  if (isFrameProject(p)) return path.join(p, "Frames", "00001.png");
  try {
    if (fs.statSync(p).isDirectory()) {
      const first = pngFiles(p, 1)[0];
      return first ? path.join(p, first) : null;
    }
  } catch {
    /* not a folder */
  }
  return null;
}

ipcMain.handle(IPC.probe, async (_e, file: unknown, itself: unknown) => {
  try {
    const p = str(file);
    if (isFramesFolder(p)) {
      const first = await probeFile((await ffmpeg()).ffprobePath, path.join(p, "frame_000001.png"));
      const frames = fs.readdirSync(p).filter((f) => /^frame_\d{6}\.png$/i.test(f)).length;
      let fps = 15;
      try {
        const [a, b] = fs.readFileSync(path.join(p, "_animation_fps.txt"), "utf8").trim().split("/").map(Number);
        if (a > 0) fps = a / (b > 0 ? b : 1);
      } catch {
        /* no note: 15 fps, as the BAT */
      }
      const sizeBytes = fs.readdirSync(p).reduce((s, f) => s + fs.statSync(path.join(p, f)).size, 0);
      return {
        ok: true,
        probe: { ...first, durationSec: frames / fps, sizeBytes, video: first.video ? { ...first.video, frames, fps } : null },
      };
    }
    if (isFrameProject(p)) {
      const project = readFrameProject(p);
      const first = await probeFile((await ffmpeg()).ffprobePath, path.join(p, "Frames", "00001.png"));
      const [a, b] = project.fps.split("/").map(Number);
      const fps = a > 0 ? a / (b > 0 ? b : 1) : 30;
      return {
        ok: true,
        probe: { ...first, durationSec: project.frames / fps, sizeBytes: framesSize(path.join(p, "Frames")), video: first.video ? { ...first.video, frames: project.frames, fps } : null, folder: { project } },
      };
    }
    if (fs.statSync(p).isDirectory()) {
      const files = pngFiles(p);
      const sizeBytes = files.reduce((s, f) => s + fs.statSync(path.join(p, f)).size, 0);
      const first = files[0] ? await probeFile((await ffmpeg()).ffprobePath, path.join(p, files[0])) : null;
      return {
        ok: true,
        probe: { durationSec: null, sizeBytes, bitRate: null, formatName: null, video: first?.video ?? null, audio: [], subtitles: [], attachments: [], chapters: 0, title: null, folder: { files } },
      };
    }
    if (itself === true) return { ok: true, probe: probeWebpItself(p) };
    return { ok: true, probe: await probeFile((await ffmpeg()).ffprobePath, p) };
  } catch (err) {
    return { ok: false, message: (err as Error).message };
  }
});

ipcMain.handle(IPC.thumbnail, async (_e, file: unknown, durationSec: unknown) => {
  try {
    const p = str(file);
    const image = folderPreviewImage(p);
    if (image) return await thumbnail((await ffmpeg()).ffmpegPath, image, null);
    return await thumbnail((await ffmpeg()).ffmpegPath, p, typeof durationSec === "number" ? durationSec : null);
  } catch {
    return null;
  }
});

ipcMain.handle(IPC.pickOutputFolder, async (event, startIn?: unknown) => {
  const win = BrowserWindow.fromWebContents(event.sender)!;
  const defaultPath = typeof startIn === "string" && startIn && fs.existsSync(startIn) ? startIn : undefined;
  const result = await dialog.showOpenDialog(win, { title: "Save converted files to", properties: ["openDirectory", "createDirectory"], ...(defaultPath ? { defaultPath } : {}) });
  return result.canceled ? null : result.filePaths[0];
});

// ---------- Clip Cutter ----------

ipcMain.handle(IPC.clipPickFolder, async (event) => {
  const win = BrowserWindow.fromWebContents(event.sender)!;
  const result = await dialog.showOpenDialog(win, { title: "Choose a folder of clips", properties: ["openDirectory"] });
  return result.canceled ? null : result.filePaths[0];
});
ipcMain.handle(IPC.clipOpenFolder, (_e, folder: unknown) => {
  try {
    return { ok: true, value: clips.openFolder(str(folder)) };
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    if (code === "ENOENT" || code === "ENOTDIR") return { ok: false, gone: true, message: FOLDER_GONE };
    return { ok: false, message: `Couldn't open that folder: ${(err as Error).message}` };
  }
});
ipcMain.handle(IPC.clipAnalyze, async (_e, file: unknown) => {
  try {
    return { ok: true, value: await clips.analyze(str(file)) };
  } catch (err) {
    return { ok: false, message: (err as Error).message };
  }
});
ipcMain.handle(IPC.clipFilmstrip, (_e, file: unknown, durationSec: unknown) =>
  clips.filmstrip(str(file), typeof durationSec === "number" && Number.isFinite(durationSec) ? durationSec : 60),
);
ipcMain.handle(IPC.clipPreview, (_e, file: unknown) => clips.previewCopy(str(file)));
ipcMain.handle(IPC.clipSaveFrame, (_e, file: unknown, mediaTime: unknown, outputFolder: unknown) =>
  clips.saveFrame(str(file), typeof mediaTime === "number" ? mediaTime : NaN, str(outputFolder)),
);
ipcMain.handle(IPC.clipSaveProject, (_e, project: unknown) => clips.saveProject(project));
ipcMain.on(IPC.clipSaveProjectNow, (e, project: unknown) => {
  try {
    e.returnValue = clips.saveProject(project);
  } catch {
    e.returnValue = false;
  }
});
ipcMain.handle(IPC.clipSettingsLoad, () => clips.loadSettings());
ipcMain.handle(IPC.clipSettingsSave, (_e, s: unknown) => clips.saveSettings(s));
ipcMain.handle(IPC.clipProcess, (_e, project: unknown, files: unknown, place: unknown, oldMontage: unknown) =>
  clips.process(project, strList(files), place === "maybe" || place === "montage" ? place : "main", place === "montage" ? strList(oldMontage) : []),
);
ipcMain.handle(IPC.clipTrashRejects, (_e, project: unknown, files: unknown) => clips.trashRejects(project, strList(files)));
ipcMain.handle(IPC.clipFinished, (_e, folder: unknown) => clips.finishedFor(str(folder)));
ipcMain.handle(IPC.clipCheckCuts, (_e, list: unknown) =>
  clips.checkCuts(
    (Array.isArray(list) ? list : []).map((c) => {
      const o = (c ?? {}) as { output?: unknown; size?: unknown; modified?: unknown };
      const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : null);
      return { output: str(o.output), size: num(o.size), modified: num(o.modified) };
    }),
  ),
);
ipcMain.handle(IPC.clipForgetFolder, (_e, folder: unknown) => clips.forgetFolder(str(folder)));
ipcMain.handle(IPC.clipClearHistory, () => clips.clearHistory());
ipcMain.handle(IPC.clipExport, (_e, project: unknown, files: unknown) =>
  clips.exportForAI(project, strList(files), (p) => mainWindow?.webContents.send(EVENTS.clipExportProgress, p)),
);
ipcMain.handle(IPC.clipExportCancel, () => clips.cancelExport());
// Import AI Suggestions: the reply is only read (never run); at most 2 MB.
ipcMain.handle(IPC.clipReadAnswer, async (event, from: unknown) => {
  if (from === "clipboard") {
    const text = await clipboard.readText();
    return text.trim() ? { text: text.slice(0, ANSWER_MAX), from: "the clipboard" } : { error: "The clipboard has no text. Copy the AI's reply first." };
  }
  const win = BrowserWindow.fromWebContents(event.sender);
  if (!win) return null;
  const result = await dialog.showOpenDialog(win, {
    title: "Open the AI plan",
    properties: ["openFile"],
    filters: [
      { name: "AI plan (JSON or text)", extensions: ["json", "txt", "md"] },
      { name: "All files", extensions: ["*"] },
    ],
  });
  if (result.canceled || !result.filePaths[0]) return null;
  const file = result.filePaths[0];
  try {
    if (fs.statSync(file).size > ANSWER_MAX) return { error: "That file is too big to be an AI plan (over 2 MB)." };
    return { text: fs.readFileSync(file, "utf8"), from: path.basename(file) };
  } catch (err) {
    return { error: `Couldn't read that file (${(err as NodeJS.ErrnoException).code ?? (err as Error).message}).` };
  }
});

// R4 A: the montage's song, picked here (never a path from the window), measured by Clip Cutter.
ipcMain.handle(IPC.clipPickSong, async (event) => {
  const win = BrowserWindow.fromWebContents(event.sender);
  if (!win) return null;
  const result = await dialog.showOpenDialog(win, {
    title: "Add a song (you can pick its .lrc or .srt lyrics file too)",
    properties: ["openFile", "multiSelections"],
    filters: [
      { name: "Song and lyrics", extensions: [...SONG_EXTS, ...LYRICS_EXTS] },
      { name: "All files", extensions: ["*"] },
    ],
  });
  if (result.canceled || !result.filePaths.length) return null;
  const song = result.filePaths.find((f) => !lyricsKind(f));
  if (!song) return { error: "Pick the song itself (a sound file such as .mp3). The lyrics file is optional." };
  return clips.readSong(song, result.filePaths.find((f) => lyricsKind(f)) ?? null);
});
ipcMain.handle(IPC.clipPickLyrics, async (event) => {
  const win = BrowserWindow.fromWebContents(event.sender);
  if (!win) return null;
  const result = await dialog.showOpenDialog(win, {
    title: "Add lyrics with their times (.lrc or .srt)",
    properties: ["openFile"],
    filters: [{ name: "Lyrics (.lrc, .srt)", extensions: LYRICS_EXTS }],
  });
  if (result.canceled || !result.filePaths[0]) return null;
  return clips.readLyrics(result.filePaths[0]);
});

// The About page's "Support on Ko-fi": no URL comes from the window; only SUPPORT_URL is ever opened.
ipcMain.handle(IPC.openSupportPage, () => openSupportPage(shell.openExternal));

ipcMain.handle(IPC.showInFolder, (_e, p: unknown) => {
  const target = str(p);
  if (fs.existsSync(target)) shell.showItemInFolder(target);
  else void shell.openPath(path.dirname(target));
});

ipcMain.handle(IPC.uiLoad, () => settings.load().ui ?? {});
// Each tool sends only its own entries; merge them so open tools never overwrite each other.
ipcMain.handle(IPC.uiSave, (_e, patch: unknown) => {
  if (typeof patch !== "object" || patch === null) return;
  const p = patch as UiState;
  const ui = settings.load().ui ?? {};
  // Remembered window choices: quiet when they can't be saved (docs/25 step 3).
  settings.trySave({
    ui: {
      ...ui,
      ...(p.output ? { output: p.output } : {}),
      outputs: { ...ui.outputs, ...p.outputs },
      recipeOptions: { ...ui.recipeOptions, ...p.recipeOptions },
      ...(p.compareView === "side" || p.compareView === "flip" || p.compareView === "wipe" ? { compareView: p.compareView } : {}),
      ...(typeof p.stencilFolder === "string" && p.stencilFolder ? { stencilFolder: p.stencilFolder } : {}),
    },
  });
});

ipcMain.handle(IPC.pickSecondFile, async (event, accepts: unknown) => {
  const exts = strList(accepts);
  const win = BrowserWindow.fromWebContents(event.sender)!;
  const result = await dialog.showOpenDialog(win, {
    title: "Choose the file",
    properties: ["openFile"],
    filters: [
      { name: "Audio", extensions: exts },
      { name: "All files", extensions: ["*"] },
    ],
  });
  return result.canceled ? null : result.filePaths[0];
});

ipcMain.handle(IPC.pickSubtitleFiles, async (event) => {
  const win = BrowserWindow.fromWebContents(event.sender)!;
  const result = await dialog.showOpenDialog(win, {
    title: "Add SRT files",
    properties: ["openFile", "multiSelections"],
    filters: [
      { name: "SRT subtitles", extensions: ["srt"] },
      { name: "All files", extensions: ["*"] },
    ],
  });
  return result.canceled ? null : result.filePaths;
});

/** Subtitles → Add to a video: each SRT's text encoding and whether it can be used, read when it is added (docs/25 step 2). */
ipcMain.handle(IPC.subtitleFilesInfo, (_e, paths: unknown) =>
  strList(paths).map((p) => {
    try {
      const st = fs.statSync(p);
      if (st.size > 20 * 1024 * 1024) return { path: p, encoding: "utf-8" as const, problem: "This file is too big to be an SRT file." };
      return { path: p, ...inspectSrtBytes(new Uint8Array(fs.readFileSync(p))) };
    } catch {
      return { path: p, encoding: "utf-8" as const, problem: "This file can't be read." };
    }
  }),
);

// ---------- Inspect ----------

/** Reports go to Documents\SpicySpleen Reports (the script wrote a Reports folder beside itself). */
const reportsDir = () => path.join(app.getPath("documents"), "SpicySpleen Reports");
/** The file being inspected: its report, raw ffprobe JSON and where its report files go. */
let inspected: { path: string; report: InspectReport; probeJson: string; base: string; savedTo: string | null } | null = null;
let deepRun: { cancel: () => void } | null = null;
/** Settings → "Always save Inspect reports" (off by default, owner 2026-11-24). */
const alwaysSaveInspect = () => settings.load().inspect?.alwaysSave === true;
/** A deep scan's spectrum picture waits here until the report is saved. */
const inspectTempDir = () => path.join(app.getPath("temp"), "SpicySpleen Inspect");

/** Saves the current report (.txt + .json, + spectrum) to Documents\SpicySpleen Reports. */
function saveInspected(): { savedTo: string | null; saveError?: string } {
  try {
    const r = saveReport(inspected!.base, inspected!.report, inspected!.probeJson);
    inspected!.report = r.report;
    inspected!.savedTo = r.txt;
    return { savedTo: r.txt };
  } catch (err) {
    return { savedTo: null, saveError: `The report could not be saved: ${(err as Error).message}` };
  }
}

function inspectResult(spectrum: string | null): InspectResult {
  // Saved only when asked ("Save report") or when "Always save Inspect reports" is on.
  // A report saved before a deep scan is saved again with the deep scan in it.
  const saved = alwaysSaveInspect() || inspected!.savedTo ? saveInspected() : { savedTo: null };
  const { report, probeJson, path: file } = inspected!;
  return {
    ok: true,
    report,
    text: reportText(report, probeJson),
    aiText: aiReportText(report, probeJson),
    details: buildFileReport(probeJson, file, report.deep?.streamRates ?? {}),
    probeJson,
    ...saved,
    spectrum,
  };
}

ipcMain.handle(IPC.inspectQuick, async (_e, file: unknown) => {
  try {
    deepRun?.cancel();
    const p = str(file);
    if (unreadableWebp(await probeFile((await ffmpeg()).ffprobePath, p).catch(() => null))) return { ok: false, message: CANT_READ_WEBP };
    const { report, probeJson } = await quickInspect(await ffmpeg(), p);
    inspected = { path: p, report, probeJson, base: reportBase(reportsDir(), p), savedTo: null };
    return inspectResult(null);
  } catch (err) {
    return { ok: false, message: (err as Error).message };
  }
});

ipcMain.handle(IPC.inspectDeep, async (_e, file: unknown) => {
  const p = str(file);
  if (!inspected || inspected.path !== p) return { ok: false, message: "Inspect the file first." };
  try {
    deepRun?.cancel();
    fs.mkdirSync(inspectTempDir(), { recursive: true });
    const png = path.join(inspectTempDir(), `${path.basename(inspected.base)}_Spectrum.png`);
    fs.rmSync(png, { force: true }); // the scan never overwrites (-n): clear an old picture of the same name
    const run = deepInspect(await ffmpeg(), inspected.report, png, (prog) => mainWindow?.webContents.send(EVENTS.inspectProgress, prog));
    deepRun = run;
    const report = await run.done;
    if (deepRun === run) deepRun = null;
    if (!report) return { ok: false, message: "Deep scan canceled.", cancelled: true };
    if (inspected?.path !== p) return { ok: false, message: "Another file was opened.", cancelled: true };
    inspected.report = report;
    const pic = report.deep?.spectrumPng;
    const spectrum = pic && fs.existsSync(pic) ? `data:image/png;base64,${fs.readFileSync(pic).toString("base64")}` : null;
    return inspectResult(spectrum);
  } catch (err) {
    return { ok: false, message: (err as Error).message };
  }
});

ipcMain.handle(IPC.inspectSave, (_e, file: unknown) => {
  if (!inspected || inspected.path !== str(file)) return { savedTo: null, saveError: "Inspect the file first." };
  return saveInspected();
});
ipcMain.handle(IPC.inspectSettingsLoad, () => settings.load().inspect ?? {});
ipcMain.handle(IPC.inspectSettingsSave, (_e, raw: unknown) => {
  const patch = obj<Record<string, unknown>>(raw);
  const next = { ...(settings.load().inspect ?? {}) };
  if (typeof patch.alwaysSave === "boolean") next.alwaysSave = patch.alwaysSave;
  return settings.trySave({ inspect: next });
});
ipcMain.handle(IPC.inspectCancel, () => deepRun?.cancel());
/** docs/27 #10: a still at the line's time, when the window's player can't show the video. Only the inspected file. */
ipcMain.handle(IPC.inspectFrame, async (_e, file: unknown, t: unknown) => {
  if (!inspected || inspected.path !== str(file) || typeof t !== "number" || !Number.isFinite(t)) return null;
  const exe = (await ffmpeg()).ffmpegPath;
  const grab = (at: number) =>
    new Promise<Buffer | null>((resolve) => {
      execFile(exe, stillArgs(inspected!.path, Math.max(0, at)), { encoding: "buffer", timeout: 20000, windowsHide: true, maxBuffer: 16 * 1024 * 1024 }, (err, stdout) =>
        resolve(!err && stdout.length > 0 ? stdout : null),
      );
    });
  try {
    // Past the last frame (the very end) FFmpeg gives nothing: step back a little.
    const jpg = (await grab(t)) ?? (await grab(t - 0.5)) ?? (await grab(t - 2));
    return jpg ? `data:image/jpeg;base64,${jpg.toString("base64")}` : null;
  } catch {
    return null;
  }
});
ipcMain.handle(IPC.inspectOpenReports, async () => {
  fs.mkdirSync(reportsDir(), { recursive: true });
  await shell.openPath(reportsDir());
});

ipcMain.handle(IPC.queueState, () => queue.snapshot());
ipcMain.handle(IPC.queueStart, async (_e, req: unknown) => {
  if (samples.isRunning()) return { ok: false, message: SAMPLE_BUSY };
  await ffmpeg().catch(() => null);
  lastHardware = await hardware();
  const id = (req as StartRequest)?.recipeId ?? "";
  if (isCustomRecipeId(id)) {
    const tool = tools.get(id.slice(CUSTOM_PREFIX.length));
    if (!tool) return { ok: false, message: "That tool no longer exists." };
    if (!isTrusted(tool)) return { ok: false, message: "Confirm this tool's command before its first run (only run commands you understand or trust)." };
  }
  const changes = (req as StartRequest)?.changes;
  if (changes?.length) {
    const recipe = getRecipe(id);
    if (!recipe || !cardTrusted(recipe, (req as StartRequest).options, changes)) {
      return { ok: false, message: "Confirm the advanced changes first (only run commands you understand or trust)." };
    }
  }
  return queue.start(req as StartRequest);
});
ipcMain.handle(IPC.sampleState, () => samples.view());
ipcMain.handle(IPC.sampleStart, async (_e, req: unknown) => {
  await ffmpeg().catch(() => null);
  lastHardware = await hardware();
  const r = req as SampleRequest;
  if (!r || typeof r !== "object" || typeof r.recipeId !== "string" || !r.file || typeof r.file.path !== "string") return { ok: false, message: "Nothing to sample." };
  return samples.start(r);
});
ipcMain.handle(IPC.sampleCancel, () => samples.cancel());
ipcMain.handle(IPC.sampleFrame, (_e, side: unknown, pos: unknown, spot: unknown) =>
  side === "file" || side === "A" || side === "B"
    ? samples.frame(side, typeof pos === "number" && Number.isFinite(pos) ? pos : 0, spot === 1 ? 1 : 0)
    : { ok: false, message: "Unknown picture." },
);
ipcMain.handle(IPC.sampleRemove, (_e, letter: unknown) => {
  if (letter === "A" || letter === "B") samples.remove(letter);
});
ipcMain.handle(IPC.queuePause, () => queue.pause());
ipcMain.handle(IPC.queueResume, () => queue.resume());
ipcMain.handle(IPC.queueCancelJob, (_e, id: unknown) => queue.cancelJob(str(id)));
ipcMain.handle(IPC.queueCancelAll, () => queue.cancelAll());
ipcMain.handle(IPC.queueRetryFailed, (_e, recipeIds?: unknown) =>
  queue.retryFailed(Array.isArray(recipeIds) ? recipeIds.filter((x): x is string => typeof x === "string") : undefined),
);
ipcMain.handle(IPC.queueClearFinished, (_e, ids: unknown) => queue.clearFinished(ids === undefined ? undefined : strList(ids)));
ipcMain.handle(IPC.queueTryAgain, async (_e, id: unknown) => {
  if (samples.isRunning()) return { ok: false, message: SAMPLE_BUSY };
  return queue.tryAgain(str(id));
});
ipcMain.handle(IPC.queueLog, (_e, id: unknown) => queue.log(str(id)));

ipcMain.handle(IPC.hardwareStatus, async () => (lastHardware = await hardware()));
ipcMain.handle(IPC.hardwareRetest, async () => (lastHardware = await hardware(true)));

ipcMain.handle(IPC.presetsList, (_e, recipeId: unknown) => presets.list(str(recipeId)));
ipcMain.handle(IPC.presetSave, (_e, recipeId: unknown, name: unknown, options: unknown, changes: unknown) => {
  if (typeof options !== "object" || options === null) throw new Error("Expected option values");
  return presets.save(str(recipeId), str(name), options as OptionValues, rowChanges(changes) ?? undefined);
});
ipcMain.handle(IPC.presetDelete, (_e, recipeId: unknown, name: unknown) => presets.remove(str(recipeId), str(name)));
ipcMain.handle(IPC.presetsAll, () => presets.listAll());
ipcMain.handle(IPC.presetUpdate, (_e, recipeId: unknown, name: unknown, change: unknown) => {
  const c = (typeof change === "object" && change !== null ? change : {}) as Record<string, unknown>;
  const color = c.color === null ? null : typeof c.color === "string" && (TOOL_COLORS as readonly string[]).includes(c.color) ? c.color : undefined;
  const options = typeof c.options === "object" && c.options !== null && !Array.isArray(c.options) ? (c.options as OptionValues) : undefined;
  const changes = c.changes === null ? null : c.changes === undefined ? undefined : rowChanges(c.changes) ?? undefined;
  const description = c.description === null ? null : typeof c.description === "string" ? c.description : undefined;
  return presets.update(str(recipeId), str(name), { name: typeof c.name === "string" ? c.name : undefined, color, description, options, changes });
});

/** Row changes from the window, checked field by field; null when it isn't a list of them. */
function rowChanges(v: unknown): RowChange[] | null {
  if (!Array.isArray(v)) return null;
  const out: RowChange[] = [];
  for (const x of v as Record<string, unknown>[]) {
    if (!x || typeof x.option !== "string") return null;
    // The output file type of a tool card: {output} set to a short extension (stage 5d).
    if (x.option === "{output}") {
      if (x.op !== "set" || typeof x.value !== "string" || !/^[a-z0-9]{1,6}$/i.test(x.value)) return null;
      out.push({ op: "set", option: "{output}", value: x.value.toLowerCase() });
      continue;
    }
    if (!x.option.startsWith("-")) return null;
    const occurrence = typeof x.occurrence === "number" && Number.isInteger(x.occurrence) && x.occurrence >= 0 ? x.occurrence : undefined;
    if (x.op === "set" && typeof x.value === "string") out.push({ op: "set", option: x.option, value: x.value, ...(occurrence !== undefined ? { occurrence } : {}) });
    else if (x.op === "remove") out.push({ op: "remove", option: x.option, ...(occurrence !== undefined ? { occurrence } : {}) });
    else if (x.op === "add") {
      const scope = x.scope === "input" || x.scope === "output" ? x.scope : undefined;
      out.push({ op: "add", option: x.option, ...(typeof x.value === "string" ? { value: x.value } : {}), ...(scope ? { scope } : {}) });
    } else return null;
  }
  return out;
}

/** Tool cards with advanced changes run only once the user confirmed their final command. */
function cardTrusted(recipe: Recipe, options: OptionValues, changes: RowChange[]): boolean {
  return (settings.load().trustedCards ?? []).includes(cardCommandKey(recipe, options, changes));
}
ipcMain.handle(IPC.cardTrusted, (_e, recipeId: unknown, options: unknown, changes: unknown) => {
  const recipe = getRecipe(str(recipeId));
  const list = rowChanges(changes);
  return !!recipe && !!list && typeof options === "object" && options !== null && cardTrusted(recipe, options as OptionValues, list);
});
ipcMain.handle(IPC.cardTrust, (_e, recipeId: unknown, options: unknown, changes: unknown) => {
  const recipe = getRecipe(str(recipeId));
  const list = rowChanges(changes);
  if (!recipe || !list || typeof options !== "object" || options === null) return;
  const key = cardCommandKey(recipe, options as OptionValues, list);
  const now = (settings.load().trustedCards ?? []).filter((k) => k !== key);
  settings.trySave({ trustedCards: [...now, key].slice(-200) }); // quiet: at worst the card asks again
});

// ---------- My Tools ----------

/** A tool sent by the window, reduced to known fields (the window cannot set its confirmation). */
function toolFrom(raw: unknown): CustomTool {
  const t = (raw ?? {}) as Partial<CustomTool>;
  return {
    version: 1,
    id: typeof t.id === "string" ? t.id : "",
    name: typeof t.name === "string" ? t.name : "",
    description: typeof t.description === "string" ? t.description.slice(0, 200) : "",
    notes: typeof t.notes === "string" ? t.notes.slice(0, 5000) : "",
    color: typeof t.color === "string" ? t.color : "orange",
    args: Array.isArray(t.args) ? t.args.filter((a): a is string => typeof a === "string") : [],
    outputExt: typeof t.outputExt === "string" ? t.outputExt.replace(/^\./, "").toLowerCase() : "",
  };
}

ipcMain.handle(IPC.toolsList, () => tools.list());
ipcMain.handle(IPC.toolSave, (_e, raw: unknown) => tools.save(toolFrom(raw)));
ipcMain.handle(IPC.toolDelete, (_e, id: unknown) => tools.remove(str(id)));
ipcMain.handle(IPC.toolTrust, (_e, id: unknown, argsJson: unknown) => tools.trust(str(id), str(argsJson)));

ipcMain.handle(IPC.toolExport, async (event, id: unknown) => {
  const tool = tools.get(str(id));
  if (!tool) return { ok: false, message: "That tool no longer exists." };
  const win = BrowserWindow.fromWebContents(event.sender)!;
  const result = await dialog.showSaveDialog(win, {
    title: "Export tool",
    defaultPath: path.join(app.getPath("documents"), `${tool.name.replace(/[<>:"/\\|?*\u0000-\u001f]/g, "_")}.spicytool.json`),
    filters: [{ name: "Spicy Spleen tool", extensions: ["json"] }],
  });
  if (result.canceled || !result.filePath) return null;
  // The dialog asks before replacing a file the user picked; the confirmation is never exported.
  const { trustedArgs: _t, starter: _s, ...shared } = tool;
  fs.writeFileSync(result.filePath, JSON.stringify(shared, null, 2) + "\n", "utf8");
  return { ok: true, path: result.filePath };
});

ipcMain.handle(IPC.toolImport, async (event) => {
  const win = BrowserWindow.fromWebContents(event.sender)!;
  const result = await dialog.showOpenDialog(win, {
    title: "Import a tool or a BAT file",
    properties: ["openFile"],
    filters: [
      { name: "Spicy Spleen tool or BAT file", extensions: ["json", "bat", "cmd"] },
      { name: "All files", extensions: ["*"] },
    ],
  });
  if (result.canceled || !result.filePaths[0]) return null;
  const file = result.filePaths[0];
  try {
    if (fs.statSync(file).size > 2 * 1024 * 1024) return { kind: "error", message: "That file is too big to be a tool or a BAT file." };
    const text = fs.readFileSync(file, "utf8");
    if (/\.(bat|cmd)$/i.test(file)) {
      const commands = commandsFromBat(text);
      return commands.length ? { kind: "bat", file, commands } : { kind: "error", message: "No FFmpeg command was found in that BAT file." };
    }
    const saved = tools.importTool(JSON.parse(text));
    return saved.ok ? { kind: "tool", tool: saved.tool } : { kind: "error", message: saved.message };
  } catch (err) {
    return { kind: "error", message: `That file could not be read: ${(err as Error).message}` };
  }
});

/** Test results go to a temporary folder; only files there can be opened by toolOpenResult. */
const testDir = () => path.join(app.getPath("temp"), "SpicySpleen tool tests");

/**
 * "Test 30 seconds" results are deleted when the app closes and when it starts (after a crash), like
 * the samples (owner, 2026-11-26). Only files directly in the app's own test folder; the 1-second
 * clip "Test command" reuses stays. A file still open is left for next time.
 */
function clearTestResults(): void {
  let names: string[] = [];
  try {
    names = fs.readdirSync(testDir());
  } catch {
    return; // no folder yet
  }
  for (const name of testFolderLeftovers(names)) {
    try {
      const p = path.join(testDir(), name);
      if (fs.statSync(p).isFile()) fs.rmSync(p, { force: true });
    } catch {
      /* still open: next time */
    }
  }
}
let toolTestRun: RunHandle | null = null;

ipcMain.handle(IPC.toolTest, async (_e, raw: unknown, inputPath: unknown, confirmed: unknown) => {
  const tool = toolFrom(raw);
  const input = str(inputPath);
  const ff = await ffmpeg().catch(() => null);
  const fail = (message: string, command = "") => ({ ok: false, message, logTail: "", command });
  if (!ff) return fail("FFmpeg is not set up. Open Settings to locate ffmpeg.exe.");
  if (confirmed !== true) return fail("Confirm the command first.");
  if (!fs.existsSync(input)) return fail("The test file could not be found.");
  if (tool.args[tool.args.length - 1] !== "{output}" || !tool.args.includes("{input}")) return fail("The command needs {input} and must end with {output}.");
  fs.mkdirSync(testDir(), { recursive: true });
  const stem = path.basename(input, path.extname(input));
  let out = path.join(testDir(), `${toolPrefix(tool.name)}_${stem}_test.${tool.outputExt || "mp4"}`);
  for (let n = 2; fs.existsSync(out); n++) out = path.join(testDir(), `${toolPrefix(tool.name)}_${stem}_test (${n}).${tool.outputExt || "mp4"}`);
  // Over 2 minutes: start about a third of the way in (testStart); unreadable length: the start.
  const durationSec = await probeFile(ff.ffprobePath, input).then((p) => p.durationSec).catch(() => null);
  const startSec = testStart(tool, durationSec);
  const args = ["-hide_banner", "-n", "-nostats", ...testArgs(tool, input, startSec), out];
  const command = commandLine(ff.ffmpegPath, args);
  toolTestRun?.cancel();
  toolTestRun = runFfmpeg(ff.ffmpegPath, args, () => {});
  const result = await toolTestRun.done;
  toolTestRun = null;
  if (result.cancelled) {
    fs.rmSync(out, { force: true });
    return { ok: false, message: "Test canceled.", logTail: "", command, cancelled: true };
  }
  if (result.code !== 0 || !fs.existsSync(out)) {
    fs.rmSync(out, { force: true });
    const cantRead = unreadableWebp(await probeFile(ff.ffprobePath, input).catch(() => null));
    return { ok: false, message: cantRead ? CANT_READ_WEBP : friendlyError(result.log, result.code), logTail: logTail(result.log, 12), command };
  }
  return { ok: true, outputPath: out, sizeBytes: fs.statSync(out).size, command, startSec };
});
ipcMain.handle(IPC.toolTestCancel, () => toolTestRun?.cancel());

/** The 1-second clip "Test command" runs on (made once, in the test folder). */
async function testClip(ffmpegPath: string): Promise<string | null> {
  const clip = path.join(testDir(), TEST_CLIP_NAME);
  if (fs.existsSync(clip)) return clip;
  fs.mkdirSync(testDir(), { recursive: true });
  const make = runFfmpeg(
    ffmpegPath,
    [
      "-hide_banner", "-nostats", "-n",
      "-f", "lavfi", "-i", "testsrc2=size=1280x720:rate=30:duration=1",
      "-f", "lavfi", "-i", "sine=frequency=440:duration=1,aformat=channel_layouts=stereo",
      "-map", "0:v", "-map", "1:a", "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac", clip,
    ],
    () => {},
  );
  const r = await make.done;
  return r.code === 0 && fs.existsSync(clip) ? clip : null;
}

ipcMain.handle(IPC.commandTest, async (_e, rawArgs: unknown, confirmed: unknown) => {
  const fail = (message: string, log = "") => ({ ok: false as const, message, logTail: log });
  const ff = await ffmpeg().catch(() => null);
  if (!ff) return fail("FFmpeg is not set up. Open Settings to locate ffmpeg.exe.");
  if (confirmed !== true) return fail("Confirm the command first.");
  const args = strList(rawArgs);
  if (!args.includes("{input}")) return fail("The command needs {input} (after -i).");
  const clip = await testClip(ff.ffmpegPath);
  if (!clip) return fail("The app couldn't make its test clip with this FFmpeg.");
  // {input} becomes the test clip; the output goes nowhere (null), so nothing is written.
  const body = (args[args.length - 1] === "{output}" ? args.slice(0, -1) : args).map((a) => a.split("{input}").join(clip));
  const run = runFfmpeg(ff.ffmpegPath, ["-hide_banner", "-nostats", ...body, "-t", "1", "-f", "null", "-"], () => {});
  const result = await run.done;
  return result.code === 0 ? { ok: true as const } : fail(friendlyError(result.log, result.code), logTail(result.log, 10));
});
ipcMain.handle(IPC.toolOpenResult, (_e, p: unknown) => {
  const target = path.resolve(str(p));
  if (path.dirname(target).toLowerCase() === path.resolve(testDir()).toLowerCase() && fs.existsSync(target)) void shell.openPath(target);
});

// ---------- Name for Kodi (docs/09) ----------

/** Plain data from the window: an object (arrays and nested objects pass through unchanged). */
const obj = <T>(v: unknown): T => {
  if (typeof v !== "object" || v === null) throw new Error("Expected an object");
  return v as T;
};
const DEST_MODES: DestinationMode[] = ["organize-here", "library", "rename-only"];
const tmdbStatus = () => {
  const key = settings.load().tmdbApiKey?.trim() ?? "";
  return { hasKey: !!key, masked: maskKey(key) };
};

ipcMain.handle(IPC.kodiPick, async (event, kind: unknown) => {
  const win = BrowserWindow.fromWebContents(event.sender)!;
  const result =
    kind === "files"
      ? await dialog.showOpenDialog(win, {
          title: "Add episodes",
          properties: ["openFile", "multiSelections"],
          filters: [
            { name: "Videos", extensions: KODI_VIDEO_EXTS },
            { name: "All files", extensions: ["*"] },
          ],
        })
      : await dialog.showOpenDialog(win, { title: "Add a folder of episodes", properties: ["openDirectory"] });
  return result.canceled ? null : result.filePaths;
});
ipcMain.handle(IPC.kodiGather, (_e, paths: unknown) => kodi.gather(strList(paths)));
ipcMain.handle(IPC.kodiCancel, () => kodi.cancel());
// Progress lines for long lookups (owner, 2026-11-24: the window must never look frozen).
kodi.onStatus = (text) => mainWindow?.webContents.send(EVENTS.kodiStatus, text);
ipcMain.handle(IPC.kodiSearch, (_e, name: unknown, year: unknown, onlyTvmaze: unknown) =>
  kodi.search(str(name), typeof year === "number" ? year : undefined, onlyTvmaze === true),
);
ipcMain.handle(IPC.kodiPoster, (_e, url: unknown) => kodi.poster(str(url)));
ipcMain.handle(IPC.kodiPrepare, (_e, show: unknown, files: unknown) => kodi.prepare(obj<ShowMatch>(show), obj<InputFile[]>(files)));
ipcMain.handle(IPC.kodiPreview, (_e, raw: unknown) => {
  const r = obj<Record<string, unknown>>(raw);
  const dest = obj<{ mode?: unknown; libraryFolder?: unknown }>(r.destination);
  return kodi.preview({
    files: obj<InputFile[]>(r.files),
    movies: obj<InputFile[]>(r.movies),
    show: obj<ShowMatch>(r.show),
    root: str(r.root),
    choice: r.choice === "kodi" || r.choice === "dvd" ? (r.choice as OrderChoice) : undefined,
    destination: {
      mode: DEST_MODES.includes(dest.mode as DestinationMode) ? (dest.mode as DestinationMode) : undefined,
      libraryFolder: typeof dest.libraryFolder === "string" ? dest.libraryFolder : undefined,
    },
    template: str(r.template),
    addKodiIds: r.addKodiIds === true,
    picked: obj<Record<string, { season: number; episode: number }>>(r.picked),
  });
});
ipcMain.handle(IPC.kodiSpace, (_e, selected: unknown) => kodi.space(strList(selected)));
ipcMain.handle(IPC.kodiRun, async (_e, selected: unknown, show: unknown) => {
  const result = await kodi.run(strList(selected), str(show), (done, total, file) =>
    mainWindow?.webContents.send(EVENTS.kodiProgress, { done, total, file }),
  );
  return result;
});
ipcMain.handle(IPC.kodiHistory, () => kodi.history());
ipcMain.handle(IPC.kodiUndo, (_e, file: unknown) => {
  try {
    return { ok: true as const, result: kodi.undo(str(file)) };
  } catch (e) {
    return { ok: false as const, message: e instanceof Error ? e.message : String(e) };
  }
});
ipcMain.handle(IPC.kodiClearHistory, () => kodi.clearHistory());
ipcMain.handle(IPC.kodiRenameAgain, (_e, file: unknown) => kodi.renameAgain(str(file)));
ipcMain.handle(IPC.kodiSettingsLoad, () => settings.load().nameForKodi ?? {});
ipcMain.handle(IPC.kodiSettingsSave, (_e, raw: unknown) => {
  const patch = obj<Record<string, unknown>>(raw);
  const next = { ...(settings.load().nameForKodi ?? {}) };
  if (typeof patch.template === "string") next.template = patch.template;
  if (typeof patch.addKodiIds === "boolean") next.addKodiIds = patch.addKodiIds;
  if (DEST_MODES.includes(patch.destination as DestinationMode)) next.destination = patch.destination as DestinationMode;
  if (typeof patch.libraryFolder === "string") next.libraryFolder = patch.libraryFolder;
  if (typeof patch.hideDvdReminder === "boolean") next.hideDvdReminder = patch.hideDvdReminder;
  return settings.trySave({ nameForKodi: next });
});
ipcMain.handle(IPC.kodiPickLibrary, async (event) => {
  const win = BrowserWindow.fromWebContents(event.sender)!;
  const result = await dialog.showOpenDialog(win, { title: "Choose the folder for your TV shows", properties: ["openDirectory", "createDirectory"] });
  return result.canceled ? null : result.filePaths[0];
});
ipcMain.handle(IPC.kodiPlay, (_e, p: unknown) => {
  const target = path.resolve(str(p));
  // Only videos that exist; the default player opens them (nothing is run).
  if (KODI_VIDEO.test(target) && fs.existsSync(target)) void shell.openPath(target);
});
ipcMain.handle(IPC.tmdbKeyStatus, () => tmdbStatus());
// A settings.json that wasn't valid JSON was kept aside before a save: tell the user once (docs/25 step 2).
ipcMain.handle(IPC.settingsNotice, () => settings.takeBrokenNotice());
ipcMain.handle(IPC.tmdbKeySave, (_e, key: unknown) => {
  const k = str(key).trim();
  const saveError = settings.trySave({ tmdbApiKey: k || undefined });
  const s = tmdbStatus();
  if (!saveError) mainWindow?.webContents.send(EVENTS.tmdbKeyChanged, s);
  return saveError ? { ...s, saveError } : s;
});
ipcMain.handle(IPC.tmdbKeyTest, (_e, key: unknown) => kodi.testKey(str(key)));

app.whenReady().then(() => {
  protocol.handle(CLIP_MEDIA_SCHEME, (req) => {
    // docs/27 #10: spicy-media://inspect/<path> serves only the file open in Inspect, nothing else.
    const url = new URL(req.url);
    if (url.hostname === INSPECT_MEDIA_HOST) {
      const file = decodeURIComponent(url.pathname.replace(/^\//, ""));
      const ok = inspected !== null && path.resolve(file).toLowerCase() === path.resolve(inspected.path).toLowerCase() && PLAYER_EXTS.includes(path.extname(file).slice(1).toLowerCase());
      return ok ? ClipCutterService.serveFile(req, inspected!.path) : new Response("Not found", { status: 404 });
    }
    return clips.serveMedia(req);
  });
  // Samples and test results from an earlier run (or a crash) are never needed again.
  samples.clearFolder();
  clearTestResults();
  // Starter tools (Elgato Marketplace, Make a WebM) and example presets (docs/26 E): added once; a deleted one is
  // never added again, and nothing of the user's is replaced.
  try {
    const added = settings.load().startersAdded ?? [];
    const next = presets.addStarters(STARTER_PRESETS, tools.addStarters(STARTER_TOOLS, added));
    if (next.length !== added.length) settings.trySave({ startersAdded: next });
  } catch {
    /* a starter that cannot be written is not worth stopping the app for */
  }
  // Name for Kodi: trim the rename history (newest 20 jobs, none older than 30 days).
  try {
    pruneUndoHistory(kodiUndoDir);
  } catch {
    /* an unreadable history folder is not worth stopping the app for */
  }
  createWindow();
  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on("window-all-closed", () => app.quit());
// Samples are deleted when the app closes (docs/11): only our own folder in %TEMP%.
app.on("will-quit", () => {
  samples.cancel();
  samples.clearFolder();
  toolTestRun?.cancel();
  clearTestResults();
  clips.clearPreviews();
});
