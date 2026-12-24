// docs/36 #2: finds the FFmpeg the user just downloaded and unzipped. Looks only in the folders it is given (Downloads,
// Documents, Desktop): in each folder there, and up to two levels inside it ("Extract All" makes a folder in a folder,
// with bin inside). Never the whole disk: it stops at a number of folders and a time. It only reads folder lists; the
// caller runs what it found, with -version only.

import * as fs from "node:fs";
import * as path from "node:path";
import { RECOMMENDED_FFMPEG } from "../../shared/ffmpegVersions";

export interface Found {
  /** ffmpeg.exe files with ffprobe.exe beside them, best first: the recommended version, then the newest. */
  exes: string[];
  /** ffmpeg.exe is there without ffprobe.exe: probably still being unzipped. */
  incomplete: boolean;
  /** An FFmpeg zip lies directly in one of the folders. */
  zip: boolean;
}

const LEVELS_INSIDE = 2;
export const LIMITS = { folders: 3000, ms: 2000 };
/** Folders that never hold the download but can hold thousands of others. */
const SKIP = /^(\.|\$|node_modules$)/i;

const list = async (dir: string): Promise<fs.Dirent[]> => {
  try {
    return await fs.promises.readdir(dir, { withFileTypes: true });
  } catch {
    return []; // not there, or not allowed
  }
};

export async function findDownloadedFfmpeg(roots: string[], limits = LIMITS): Promise<Found> {
  const until = Date.now() + limits.ms;
  let left = limits.folders;
  const found: Found = { exes: [], incomplete: false, zip: false };

  /** Looks at one folder's files; returns its subfolders (links and junctions are not followed). */
  const look = async (dir: string): Promise<string[]> => {
    if (left-- <= 0 || Date.now() > until) return [];
    const entries = await list(dir);
    const files = new Set(entries.filter((e) => e.isFile()).map((e) => e.name.toLowerCase()));
    if (files.has("ffmpeg.exe")) {
      if (files.has("ffprobe.exe")) found.exes.push(path.join(dir, "ffmpeg.exe"));
      else found.incomplete = true;
    }
    return entries.filter((e) => e.isDirectory() && !SKIP.test(e.name)).map((e) => path.join(dir, e.name));
  };
  const lookInside = async (folders: string[]) => {
    let level = folders;
    for (let depth = 0; depth <= LEVELS_INSIDE && level.length; depth++) {
      const next: string[] = [];
      for (const dir of level) next.push(...(await look(dir)));
      level = next;
    }
  };

  const others: string[] = [];
  for (const root of [...new Set(roots)]) {
    const folders = await look(root);
    // The zip itself: complete (browsers keep unfinished downloads under another name, Firefox with .part beside it).
    const entries = await list(root);
    const names = new Set(entries.map((e) => e.name.toLowerCase()));
    for (const e of entries) {
      if (!e.isFile() || !/^ffmpeg.*\.zip$/i.test(e.name) || names.has(`${e.name.toLowerCase()}.part`)) continue;
      const size = await fs.promises.stat(path.join(root, e.name)).then((s) => s.size, () => 0);
      if (size > 0) found.zip = true;
    }
    const named = folders.filter((f) => /ffmpeg/i.test(path.basename(f)));
    others.push(...folders.filter((f) => !named.includes(f)));
    await lookInside(named);
  }
  // Only when no folder named FFmpeg had it: the other folders ("New folder", "Programs"...).
  if (!found.exes.length) await lookInside(others);

  const made = new Map<string, number>();
  for (const f of found.exes) made.set(f, await fs.promises.stat(f).then((s) => s.mtimeMs, () => 0));
  const recommended = (f: string) => (f.includes(`ffmpeg-${RECOMMENDED_FFMPEG}`) ? 1 : 0);
  found.exes.sort((a, b) => recommended(b) - recommended(a) || made.get(b)! - made.get(a)!);
  return found;
}
