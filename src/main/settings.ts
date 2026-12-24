// One human-readable JSON settings file in %APPDATA%\SpicySpleen (spec section 4).
//
// Never lose the file by overwriting it (docs/25 step 2, owner 2026-12-22; the TMDB key that vanished, docs/05):
// - missing file: normal, start with defaults;
// - can't be read at that moment (locked by another program): try again; if it still fails, a save is refused
//   (it throws) instead of writing a file that only holds the change;
// - exists but isn't valid JSON: before the next save it is kept aside as settings.broken-<date>.json, and the user
//   is told once (`brokenNotice`).

import * as fs from "node:fs";
import * as path from "node:path";
import type { HardwareStatus, InspectSettings, UiState } from "../shared/ipc";
import type { DestinationMode } from "../shared/kodiNaming/destination";
import { SETTINGS_VERSION, upgradeSettings } from "./migrate";

export interface Settings {
  /** File-format version, so later app versions can upgrade this file (see migrate.ts). */
  version?: number;
  /** ffmpeg.exe (or its folder) chosen by the user. Empty = search automatically. */
  ffmpegPath?: string;
  /** Remembered choices: output destination and naming, last options per tool. */
  ui?: UiState;
  /** Last GPU hardware test, valid while the FFmpeg path and version stay the same. */
  hardware?: HardwareStatus;
  /** Starter tools (starterTools.ts) already added to Command Builder once, so a deleted one stays deleted. */
  startersAdded?: string[];
  /**
   * Tool-card commands the user confirmed (cardChanges.cardCommandKey): a card with advanced
   * changes runs only once its final command is here (stage 5b). Newest last, at most 200.
   */
  trustedCards?: string[];
  /**
   * Name for Kodi (docs/09): the user's own TMDB key, either the short "API Key" or the long
   * "API Read Access Token". Never logged, never stored anywhere else. Empty = TVmaze only.
   */
  tmdbApiKey?: string;
  /**
   * Name for Kodi choices: layout template, "Add Kodi IDs to folder names" (off by default), and
   * where files go: "organize-here", "library" (with the remembered library folder) or
   * "rename-only". No destination saved = library when a folder is set, otherwise organize here.
   */
  /** Inspect: "Always save Inspect reports" (off by default: a report is saved only on "Save report"). */
  inspect?: InspectSettings;
  nameForKodi?: { template?: string; addKodiIds?: boolean; destination?: DestinationMode; libraryFolder?: string; hideDvdReminder?: boolean };
}

/** What reading the file found. */
type ReadResult = { kind: "ok"; data: Settings } | { kind: "missing" } | { kind: "locked"; error: unknown } | { kind: "broken" };

/** The file operations the store uses (tests swap in failing ones). */
export interface SettingsIo {
  readFileSync(file: string, enc: "utf8"): string;
  /** Wait between read attempts, in ms (tests pass a no-op). */
  wait(ms: number): void;
}

const realIo: SettingsIo = {
  readFileSync: (f, enc) => fs.readFileSync(f, enc),
  wait: (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms),
};

/** Read attempts before a locked file counts as unreadable (about half a second in all). */
const READ_TRIES = 6;

/** "2026-12-22 10:15:03" → "2026-12-22_101503", for the kept-aside file's name. */
const stamp = (d: Date) => {
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}_${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
};

const SAVE_REFUSED = "The settings file can't be read right now, so it was not changed";
/** What the user sees when a save was refused (the file is never written over then). */
export const SAVE_REFUSED_TEXT =
  "Your settings couldn't be saved: the settings file is in use by another program right now. Nothing was changed. Try again in a moment.";
/** What the user sees when writing the settings file failed. */
export const SAVE_FAILED_TEXT = "Your settings couldn't be saved: the settings file can't be written. Nothing was changed. Try again in a moment.";

export class SettingsStore {
  readonly file: string;
  /** Set when a broken file was kept aside: the message to show once, then cleared by takeBrokenNotice(). */
  private brokenNotice: string | null = null;

  constructor(
    dir: string,
    private io: SettingsIo = realIo,
    private now: () => Date = () => new Date(),
    /** Called when a broken file was kept aside (the app then tells the window). */
    private onKeptAside: () => void = () => {},
  ) {
    this.file = path.join(dir, "settings.json");
  }

  private read(): ReadResult {
    let lastError: unknown = null;
    for (let i = 0; i < READ_TRIES; i++) {
      let text: string;
      try {
        text = this.io.readFileSync(this.file, "utf8");
      } catch (e) {
        if ((e as NodeJS.ErrnoException)?.code === "ENOENT") return { kind: "missing" };
        lastError = e;
        if (i < READ_TRIES - 1) this.io.wait(100);
        continue;
      }
      try {
        // A byte-order mark (Notepad's "UTF-8 with BOM") is not a broken file.
        const data = JSON.parse(text.replace(/^﻿/, ""));
        return typeof data === "object" && data !== null && !Array.isArray(data) ? { kind: "ok", data: upgradeSettings(data) as Settings } : { kind: "broken" };
      } catch {
        return { kind: "broken" };
      }
    }
    return { kind: "locked", error: lastError };
  }

  /** The settings, or defaults when the file is missing, broken or can't be read right now. */
  load(): Settings {
    const r = this.read();
    return r.kind === "ok" ? r.data : {};
  }

  /** Saves the patch; throws when the file couldn't be read (never written over) or written. */
  save(patch: Partial<Settings>): Settings {
    const r = this.read();
    // Never write over a file we couldn't read: it may hold the TMDB key and everything else.
    if (r.kind === "locked") throw new Error(`${SAVE_REFUSED} (${(r.error as Error)?.message ?? r.error})`);
    if (r.kind === "broken") this.keepAside();
    const loaded = r.kind === "ok" ? r.data : {};
    // Never lower the version of a file written by a newer app.
    const next = { ...loaded, ...patch, version: Math.max(loaded.version ?? 0, SETTINGS_VERSION) };
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    // Write to a temp file and rename, so a crash never leaves half a settings file.
    const tmp = `${this.file}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(next, null, 2) + "\n", "utf8");
    fs.renameSync(tmp, this.file);
    return next;
  }

  /**
   * save() for the window (docs/25 step 3): never throws. Returns null when saved, or a plain message: the screen
   * shows it when the user pressed something and stays quiet for remembered choices.
   */
  trySave(patch: Partial<Settings>): string | null {
    try {
      this.save(patch);
      return null;
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      return msg.startsWith(SAVE_REFUSED) ? SAVE_REFUSED_TEXT : SAVE_FAILED_TEXT;
    }
  }

  /** Moves a settings.json that isn't valid JSON to settings.broken-<date>.json (never deletes it). */
  private keepAside(): void {
    const dir = path.dirname(this.file);
    let target = path.join(dir, `settings.broken-${stamp(this.now())}.json`);
    for (let n = 2; fs.existsSync(target); n++) target = path.join(dir, `settings.broken-${stamp(this.now())}-${n}.json`);
    fs.renameSync(this.file, target);
    this.brokenNotice =
      `Your settings file couldn't be read, so the app started with its default settings. ` +
      `The old file was kept as ${path.basename(target)} in ${dir}.`;
    this.onKeptAside();
  }

  /** The "kept aside" message, once: later calls return null. */
  takeBrokenNotice(): string | null {
    const n = this.brokenNotice;
    this.brokenNotice = null;
    return n;
  }
}
