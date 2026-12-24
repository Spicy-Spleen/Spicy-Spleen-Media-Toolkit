// Turns picked or dropped files and folders into a list of inputs for a tool.

import * as fs from "node:fs";
import * as path from "node:path";
import type { ExpandResult } from "../shared/ipc";
import type { FrameProject } from "../shared/probe";
import type { FolderKind } from "../recipes/types";
import { extension, isOwnOutput, stem } from "../shared/output";
import { OWN_OUTPUT_FOLDERS } from "../recipes/outputPrefixes";

/** A folder made by Extract frames: holds frame_000001.png. */
export function isFramesFolder(p: string): boolean {
  return fs.existsSync(path.join(p, "frame_000001.png"));
}

/** A Frame slice project: project_info.txt plus Frames\00001.png. */
export function isFrameProject(p: string): boolean {
  return fs.existsSync(path.join(p, "project_info.txt")) && fs.existsSync(path.join(p, "Frames", "00001.png"));
}

/** Any folder holding PNGs somewhere inside (Icon previews). */
export function hasPngs(p: string): boolean {
  return pngFiles(p, 1).length > 0;
}

/** Whether a folder is an item for this kind of tool. */
export function isFolderItem(kind: FolderKind, p: string): boolean {
  try {
    if (!fs.statSync(p).isDirectory()) return false;
  } catch {
    return false;
  }
  return kind === "frames-folder" ? isFramesFolder(p) : kind === "frame-project" ? isFrameProject(p) : hasPngs(p);
}

/** PNG files in a folder tree, as relative paths, sorted like the PowerShell script (by full name). */
export function pngFiles(dir: string, limit = Infinity): string[] {
  const out: string[] = [];
  const walk = (d: string, rel: string) => {
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(d, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries) {
      if (out.length >= limit) return;
      const r = rel ? `${rel}\\${e.name}` : e.name;
      if (e.isDirectory()) walk(path.join(d, e.name), r);
      else if (/\.png$/i.test(e.name) && !/\.partial$/i.test(e.name)) out.push(r);
    }
  };
  walk(dir, "");
  return out.sort((a, b) => a.toLowerCase().localeCompare(b.toLowerCase()));
}

/** Reads a Frame slice project as FrameStitcher.bat does (it stops at the first missing frame). */
export function readFrameProject(p: string): FrameProject {
  const info: Record<string, string> = {};
  try {
    for (const line of fs.readFileSync(path.join(p, "project_info.txt"), "utf8").split(/\r?\n/)) {
      const i = line.indexOf("=");
      if (i > 0) info[line.slice(0, i).trim().toUpperCase()] = line.slice(i + 1).trim();
    }
  } catch {
    /* defaults below, as the BAT */
  }
  const names = new Set(fs.readdirSync(path.join(p, "Frames")).filter((f) => /^\d{5}\.png$/i.test(f)).map((f) => f.toLowerCase()));
  const pad = (n: number) => `${String(n).padStart(5, "0")}.png`;
  let frames = 0;
  while (names.has(pad(frames + 1))) frames++;
  const after = [...names].some((f) => parseInt(f, 10) > frames + 1);
  return {
    sourceName: info.SOURCE_NAME || "StitchedVideo",
    fps: info.FPS || "30",
    hasAudio: info.HAS_AUDIO === "1",
    audioFile: fs.existsSync(path.join(p, "Audio", "audio.wav")),
    frames,
    gapAt: after ? frames + 1 : null,
  };
}

/**
 * Tools whose inputs are folders: each folder given that is an item (or each item folder
 * directly inside it) is one item.
 */
export function expandFolderItems(kind: FolderKind, paths: string[]): ExpandResult {
  const files: string[] = [];
  let skippedOtherTypes = 0;
  for (const p of paths) {
    let st: fs.Stats;
    try {
      st = fs.statSync(p);
    } catch {
      continue;
    }
    if (!st.isDirectory()) {
      skippedOtherTypes++;
      continue;
    }
    // Icon previews take the folder given as a whole (its subfolders are part of it).
    if (isFolderItem(kind, p)) files.push(p);
    else {
      const inside = fs
        .readdirSync(p, { withFileTypes: true })
        .filter((e) => e.isDirectory() && isFolderItem(kind, path.join(p, e.name)))
        .map((e) => path.join(p, e.name));
      if (inside.length) files.push(...inside);
      else skippedOtherTypes++;
    }
  }
  return { files, skippedOwnOutputs: 0, skippedOtherTypes };
}

/**
 * Whole folder trees (Convert images, docs/25 step 2): an added folder gives every accepted file in it and in its
 * subfolders, each remembering that folder (`roots`) so the layout below it can be kept. The app's own output folders
 * (Converted_Images) are never entered, and its earlier outputs and .partial files are skipped, so a second run doesn't
 * pick up the first one's pictures. Files given one by one have no root.
 */
export function expandTree(paths: string[], accepts: string[]): ExpandResult {
  const ok = new Set(accepts.map((a) => a.toLowerCase()));
  const skipDirs = new Set(OWN_OUTPUT_FOLDERS.map((d) => d.toLowerCase()));
  const files: string[] = [];
  const roots: Record<string, string> = {};
  let skippedOwnOutputs = 0;
  let skippedOtherTypes = 0;
  /** The pictures in one of the app's own output folders, only counted: "3 files skipped: this app made them". */
  const countInside = (dir: string): number => {
    try {
      return fs.readdirSync(dir, { withFileTypes: true }).reduce((n, e) => n + (e.isDirectory() ? countInside(path.join(dir, e.name)) : e.isFile() && ok.has(extension(e.name)) ? 1 : 0), 0);
    } catch {
      return 0;
    }
  };
  const walk = (dir: string, root: string) => {
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    entries.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: "base" }));
    const stems = new Set(entries.filter((e) => e.isFile()).map((e) => stem(e.name)));
    for (const e of entries) {
      const full = path.join(dir, e.name);
      if (e.isDirectory()) {
        if (skipDirs.has(e.name.toLowerCase())) skippedOwnOutputs += countInside(full);
        else walk(full, root);
      } else if (e.isFile()) {
        if (!ok.has(extension(full))) skippedOtherTypes++;
        else if (isOwnOutput(full, stems)) skippedOwnOutputs++;
        else {
          files.push(full);
          roots[full] = root;
        }
      }
    }
  };
  for (const p of paths) {
    let st: fs.Stats;
    try {
      st = fs.statSync(p);
    } catch {
      continue;
    }
    if (st.isDirectory()) walk(p, p);
    else if (st.isFile()) {
      if (ok.has(extension(p))) files.push(p);
      else skippedOtherTypes++;
    }
  }
  return { files, skippedOwnOutputs, skippedOtherTypes, roots };
}

/**
 * Folders contribute their top-level files only, like the BATs (whole-library mode with
 * subfolders comes later). Inside folders, the app's own earlier outputs and .partial
 * files are skipped so converted files are not converted again.
 */
export function expandPaths(paths: string[], accepts: string[]): ExpandResult {
  const ok = new Set(accepts.map((a) => a.toLowerCase()));
  const files: string[] = [];
  let skippedOwnOutputs = 0;
  let skippedOtherTypes = 0;

  /** `stems`: the names in the folder it came from; none for a file added by itself. */
  const consider = (file: string, stems?: Set<string>) => {
    if (!ok.has(extension(file))) {
      skippedOtherTypes++;
      return;
    }
    if (stems && isOwnOutput(file, stems)) {
      skippedOwnOutputs++;
      return;
    }
    files.push(file);
  };

  for (const p of paths) {
    let st: fs.Stats;
    try {
      st = fs.statSync(p);
    } catch {
      continue;
    }
    if (st.isDirectory()) {
      let entries: fs.Dirent[] = [];
      try {
        entries = fs.readdirSync(p, { withFileTypes: true });
      } catch {
        continue;
      }
      const inside = entries.filter((e) => e.isFile());
      const stems = new Set(inside.map((e) => stem(e.name)));
      inside
        .map((e) => path.join(p, e.name))
        .sort((a, b) => a.localeCompare(b, undefined, { numeric: true, sensitivity: "base" }))
        .forEach((f) => consider(f, stems));
    } else if (st.isFile()) {
      consider(p);
    }
  }
  return { files, skippedOwnOutputs, skippedOtherTypes };
}
