// The FFmpeg the app recommends (docs/36: one tested version for everyone) and the newer one for the one thing it can't do.

/** Tested with this app, also on a real GTX 970. Asks for NVIDIA driver 570; 8.1.2 and 9.1 ask for 610, which GTX 900 and 10 cards never get (docs/38). */
export const RECOMMENDED_FFMPEG = "8.1.1";
const release = (v: string) => `https://github.com/GyanD/codexffmpeg/releases/download/${v}/ffmpeg-${v}-full_build.zip`;
export const RECOMMENDED_FFMPEG_ZIP = release(RECOMMENDED_FFMPEG);
/** Reads animated WebP (checked in docs/36 with the slow tests). */
export const NEWER_FFMPEG = "9.1";
export const NEWER_FFMPEG_ZIP = release(NEWER_FFMPEG);

export const CANT_READ_WEBP = "This FFmpeg can't read animated WebP. Your file is fine. To use it, pick a newer FFmpeg in Settings.";
export const GET_NEWER = "Get a newer FFmpeg";
export const GET_NEWER_NOTE = "After unzipping, choose it in Settings. Older NVIDIA cards may lose GPU encoding with it.";

/** Said after looking in Downloads, Documents and on the Desktop without finding an FFmpeg that works. */
export const DOWNLOAD_TEXT = {
  zip: "Found the download. Right-click it and choose Extract All.",
  incomplete: "Found an unzipped FFmpeg, but it isn't complete yet. When Windows has finished extracting, press Check again.",
};

/**
 * Newer than 8.1.1? Only for a driver error without a number (docs/38): "8.1.1-full_build…" no, "8.1.2-…" yes. Daily builds
 * are named by date ("2026-07-27-git-…"): newer when made after 8.1.1 came out (2026-05-04). Any other name counts as newer.
 */
export function newerThan811(version: string): boolean {
  const day = /^(\d{4}-\d{2}-\d{2})/.exec(version);
  if (day) return day[1] > "2026-05-04";
  const m = /^n?(\d+)\.(\d+)(?:\.(\d+))?/.exec(version);
  if (!m) return true;
  const [major, minor, patch] = [Number(m[1]), Number(m[2]), Number(m[3] ?? 0)];
  return major !== 8 ? major > 8 : minor !== 1 ? minor > 1 : patch > 1;
}
