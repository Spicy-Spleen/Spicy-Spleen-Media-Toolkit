// Gathers the files for Name for Kodi from what the user dropped or picked (docs/09, step 1):
// videos from each folder (the dropped folder + up to MAX_FOLDER_DEPTH levels of subfolders),
// videos given directly, and subtitle files with the same start of name travelling with each video.
// Reads only; never writes.

import * as fs from "node:fs";
import * as path from "node:path";
import { isSidecarName, type InputFile } from "../../shared/kodiNaming/matcher";
import { MAX_FOLDER_DEPTH, MAX_VIDEOS } from "../../shared/kodiNaming/limits";
import { parseEpisodeName } from "../../shared/kodiNaming/parseFilename";

/** The one list of video file types the Media Organizer works with (gatherer, leftovers, file dialog). */
export const KODI_VIDEO_EXTS = ["mkv", "mp4", "m4v", "avi", "mov", "ts", "m2ts", "webm", "wmv", "mpg", "mpeg"];
export const KODI_VIDEO = new RegExp(`\\.(${KODI_VIDEO_EXTS.join("|")})$`, "i");
export const KODI_SUBTITLE = /\.(srt|ass|ssa|sub|idx|sup|vtt)$/i;


export interface GatherResult {
  files: InputFile[];
  /**
   * The folder "Organize here" starts from: the folder the user added when exactly one folder
   * was added, otherwise "" (each file's own folder).
   */
  root: string;
  /** Unfinished copies (".partial") and other non-video files that were left out. */
  skipped: number;
  /** Folders just below the depth limit that were not searched (never skipped silently). */
  tooDeep: number;
  /** Videos found past the MAX_VIDEOS limit that were left out. */
  overLimit: number;
}

function listDir(dir: string): fs.Dirent[] {
  try {
    return fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return [];
  }
}

/** Subtitles beside a video: its name, then "." and the rest ("Ep 04.en.srt" for "Ep 04.mkv"; never "Ep 10.srt"). */
function sidecarsOf(dir: string, videoName: string, names: string[]): string[] {
  const stem = videoName.replace(/\.[^.]+$/, "");
  return names.filter((n) => KODI_SUBTITLE.test(n) && isSidecarName(stem, n)).map((n) => path.join(dir, n));
}

export function gatherKodiFiles(paths: string[]): GatherResult {
  const files: InputFile[] = [];
  const seen = new Set<string>();
  let skipped = 0;
  let tooDeep = 0;
  let overLimit = 0;
  const add = (dir: string, name: string, names: string[], folders: string[]) => {
    const full = path.join(dir, name);
    if (seen.has(full.toLowerCase())) return;
    seen.add(full.toLowerCase());
    if (files.length >= MAX_VIDEOS) {
      overLimit++;
      return;
    }
    files.push({ path: full, parsed: parseEpisodeName(name, folders), sidecars: sidecarsOf(dir, name, names) });
  };

  const folderPaths: string[] = [];
  for (const raw of paths) {
    const p = path.resolve(raw);
    let st: fs.Stats;
    try {
      st = fs.statSync(p);
    } catch {
      continue;
    }
    if (st.isDirectory()) {
      folderPaths.push(p);
      const scan = (dir: string, folders: string[], depth: number) => {
        const entries = listDir(dir);
        const names = entries.filter((e) => e.isFile()).map((e) => e.name);
        for (const n of names) {
          if (KODI_VIDEO.test(n)) add(dir, n, names, folders);
          else if (!KODI_SUBTITLE.test(n)) skipped++;
        }
        const subs = entries.filter((x) => x.isDirectory());
        if (depth < MAX_FOLDER_DEPTH) for (const e of subs) scan(path.join(dir, e.name), [e.name, ...folders], depth + 1);
        else tooDeep += subs.length;
      };
      scan(p, [path.basename(p)], 0);
    } else if (st.isFile()) {
      const dir = path.dirname(p);
      const name = path.basename(p);
      if (!KODI_VIDEO.test(name)) {
        skipped++;
        continue;
      }
      const names = listDir(dir).filter((e) => e.isFile()).map((e) => e.name);
      add(dir, name, names, [path.basename(dir), path.basename(path.dirname(dir))].filter(Boolean));
    }
  }
  files.sort((a, b) => a.path.localeCompare(b.path, undefined, { numeric: true, sensitivity: "base" }));
  return { files, root: folderPaths.length === 1 && files.every((f) => f.path.toLowerCase().startsWith(folderPaths[0].toLowerCase() + path.sep)) ? folderPaths[0] : "", skipped, tooDeep, overLimit };
}
