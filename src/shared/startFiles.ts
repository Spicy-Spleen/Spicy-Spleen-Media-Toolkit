// What the Start screen does with dropped files and folders (fix after docs/26). A dropped folder stays a folder: one
// row in Files, and the folder itself goes to the tool, which opens it exactly as if it was dropped there (Shrink takes
// its top-level files, Convert images the whole tree, Media Organizer the season folders, Clip Cutter the folder).
// The wizard's questions still look at the files inside: their paths (MP4 or not) and a few of them read (tracks).
// Pure, so it can be tested.

import type { ProbeInfo } from "./probe";

/** How many files inside one dropped folder are read for the wizard's track question (a show can have hundreds). */
export const PROBES_PER_FOLDER = 8;

export interface StartItem {
  /** The dropped (or chosen) path: a file or a folder. */
  path: string;
  folder: boolean;
  /** The usable files: the file itself, or every usable file inside the folder and its subfolders. */
  inside: string[];
  /** The files read so far (a file: itself; a folder: up to PROBES_PER_FOLDER of `inside`), null = unreadable. */
  probes: Record<string, ProbeInfo | null>;
  /** How many of those reads are still running. */
  reading: number;
  /** A file's picture for the Files box (a data URL); null when it has none (folders, sound files, unreadable). */
  thumb?: string | null;
}

/** Start's Files heading: "1 file ready", "3 files ready" (every usable file once, folders counted by what they hold). */
export function readyText(items: StartItem[]): string {
  const n = new Set(wizardPaths(items).map((p) => p.toLowerCase())).size;
  return `${n} file${n === 1 ? "" : "s"} ready`;
}

/**
 * One dropped path as a Start item, from what the folder walk found for it (every subfolder, the app's own outputs
 * skipped). Null when nothing in it can be used.
 */
export function startItem(path: string, found: string[]): StartItem | null {
  if (!found.length) return null;
  const folder = !(found.length === 1 && found[0].toLowerCase() === path.toLowerCase());
  return { path, folder, inside: found, probes: {}, reading: 0 };
}

/** The files of an item that are read for the wizard. */
export const toRead = (item: StartItem): string[] => (item.folder ? item.inside.slice(0, PROBES_PER_FOLDER) : item.inside);

/** Every usable file, for the wizard's file-type choice (Change file type: MKV when all are MP4). */
export const wizardPaths = (items: StartItem[]): string[] => items.flatMap((i) => i.inside);

/** The files read so far, for the track question. */
export const wizardProbes = (items: StartItem[]): (ProbeInfo | null)[] => items.flatMap((i) => toRead(i).filter((f) => f in i.probes).map((f) => i.probes[f]));

/** Inspect: the first file that could be read (else the first file at all). */
export function inspectTarget(items: StartItem[]): string | null {
  const read = items.flatMap((i) => toRead(i).filter((f) => i.probes[f]));
  return read[0] ?? items[0]?.inside[0] ?? null;
}

/** Clip Cutter: the first dropped folder; with only files, the folder of the first one. */
export function clipsFolder(items: StartItem[], dirname: (p: string) => string): string | null {
  const folder = items.find((i) => i.folder);
  if (folder) return folder.path;
  return items[0] ? dirname(items[0].path) : null;
}
