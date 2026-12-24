// Clip Cutter: what crosses between the window and the main process.

import type { AiPackageRecord, ClipProject, ClipSettings } from "./project";
import type { ClipIdentity } from "./xboxName";
import type { MontageTrashResult } from "./montage";

export interface ClipFile {
  file: string;
  path: string;
  size: number;
  modified: number;
  identity: ClipIdentity;
}

export interface ClipFolder {
  folder: string;
  files: ClipFile[];
  project: ClipProject;
  /** Where processed clips go when no output folder is chosen. */
  defaultOutput: string;
  /** Something the user should know about the saved review (damaged file, folder moved). */
  warning?: string;
  /** Sets of clips with the same content (same size, same first and last few MB), in list order. */
  copies: string[][];
}

export interface ClipAnalysis {
  durationSec: number;
  width: number | null;
  height: number | null;
  fps: number | null;
  codec: string | null;
  hdr: boolean;
  hasAudio: boolean;
  /** null = could not be read (Instant still works; the real start just isn't shown). */
  keyframes: number[] | null;
  peaks: number[];
  loudest: number | null;
  loudMoments: number[];
  /** First guess for ACTION (loud, and where capture-clip action usually is). */
  action: number | null;
}

export interface ClipProcessResult {
  ok: boolean;
  /** Clips handed to the queue. */
  added: number;
  /** Clips that could not be planned, with the reason. */
  problems: { file: string; reason: string }[];
  message?: string;
  outputFolder: string;
  /** Clips now in the queue, with the revision they were planned with (docs/19 #1). */
  planned: { file: string; rev: number }[];
  /** Montage: what became of the old plan's cuts (only when something was queued; round 2 review #4). */
  oldCuts?: { file: string; result: MontageTrashResult }[];
}

/** Export for AI (R2a): progress while it runs. */
/** Save frame (docs/25 step 3): the picture saved, or why not. */
export type ClipFrameResult = { ok: true; path: string; hdr: boolean } | { ok: false; message: string };

export interface ClipExportProgress {
  done: number;
  total: number;
  stage: string;
}

export interface ClipExportResult {
  ok: boolean;
  cancelled?: boolean;
  message?: string;
  /** The finished "_AI_Package …" folder. */
  folder: string | null;
  exported: number;
  /** Clips whose sheet couldn't be made (they are still listed in the manifest, with the reason). */
  problems: { file: string; reason: string }[];
  /** "Copy the finished cuts" was on, but these cuts aren't in the package (with the reason). */
  notIncluded: { file: string; reason: string }[];
  /** What was sent, saved on the project so the import can check an answer against it. */
  record: AiPackageRecord | null;
  /** Stable clip numbers given in this export (saved in the project), and the next free one. */
  ids: Record<string, number>;
  nextClipId: number;
}

/** A folder that isn't there anymore (owner 2026-12-04: plain words, never "ENOENT"). */
export const FOLDER_GONE = "This folder isn't there anymore (renamed, moved or drive unplugged).";

/** The window's video player loads clips through this scheme (only files in opened clip folders). */
export const CLIP_MEDIA_SCHEME = "spicy-media";
export function clipMediaUrl(path: string): string {
  return `${CLIP_MEDIA_SCHEME}://clip/${encodeURIComponent(path)}`;
}
/** docs/27 #10: Inspect's picture at the line's time, through the same scheme; only the file open in Inspect is served. */
export const INSPECT_MEDIA_HOST = "inspect";
export function inspectMediaUrl(path: string): string {
  return `${CLIP_MEDIA_SCHEME}://${INSPECT_MEDIA_HOST}/${encodeURIComponent(path)}`;
}
/** Queue rows made by Clip Cutter use this fileId prefix + the source path. */
export const CLIP_JOB_PREFIX = "clip:";
/** A montage cut's row (docs/20 B): CLIP_JOB_PREFIX + this + the source path, so it can run beside the clip's own cut. */
export const CLIP_MONTAGE_TAG = "montage|";

/** A window event Settings sends after "Clear Clip Cutter history": Clip Cutter closes its open folder (review #3). */
export const CLIP_HISTORY_CLEARED = "spicy-clip-history-cleared";

export type { ClipProject, ClipSettings };
