// Reads a video's own title tag (ffprobe format tags) for Name for Kodi: strong evidence of which
// episode a file is (docs/09 decision 23). Only the container header is read: no deep scans.

import { execFile } from "node:child_process";

/** The title from ffprobe's `-show_entries format_tags=title -of json` answer; undefined when empty. */
export function parseFormatTitle(json: string): string | undefined {
  try {
    const tags = (JSON.parse(json)?.format?.tags ?? {}) as Record<string, unknown>;
    for (const k of Object.keys(tags)) {
      if (k.toLowerCase() === "title" && typeof tags[k] === "string") {
        const t = (tags[k] as string).trim();
        return t || undefined;
      }
    }
  } catch {
    /* unreadable answer: no title */
  }
  return undefined;
}

/** Reads one file's title tag. Never throws: any problem means "no title". */
export function readEmbeddedTitle(ffprobePath: string, file: string): Promise<string | undefined> {
  return new Promise((resolve) => {
    execFile(
      ffprobePath,
      ["-v", "error", "-show_entries", "format_tags=title", "-of", "json", file],
      { windowsHide: true, maxBuffer: 1024 * 1024, timeout: 15000 },
      (err, stdout) => resolve(err ? undefined : parseFormatTitle(stdout)),
    );
  });
}

/**
 * Reads the title tags of many files, three at a time. `onProgress(done, total)` after each file;
 * a cancelled `signal` starts no more files (the ones read so far are kept).
 */
export async function readEmbeddedTitles(
  ffprobePath: string,
  files: string[],
  opts: { signal?: AbortSignal; onProgress?: (done: number, total: number) => void } = {},
): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  let next = 0;
  let done = 0;
  const worker = async () => {
    while (next < files.length && !opts.signal?.aborted) {
      const f = files[next++];
      const t = await readEmbeddedTitle(ffprobePath, f);
      if (t) out.set(f, t);
      opts.onProgress?.(++done, files.length);
    }
  };
  await Promise.all([worker(), worker(), worker()]);
  return out;
}
