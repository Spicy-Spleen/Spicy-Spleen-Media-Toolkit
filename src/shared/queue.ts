// Job queue state, sent from the main process to the window whenever it changes.

import type { RowChange } from "./commandRows";
import type { FileOptions, JobSpec, OptionValues, SubtitleFile } from "../recipes/types";
import { extension, type OutputSettings } from "./output";
import type { ProbeInfo } from "./probe";

export type JobStatus = "waiting" | "running" | "done" | "failed" | "cancelled" | "skipped";

export interface JobState {
  id: string;
  /** The file-list row this job came from. */
  fileId: string;
  recipeId: string;
  /** Which press of Start created this job. Progress covers only the latest batch. */
  batch: number;
  inputPath: string;
  outputPath: string;
  status: JobStatus;
  /** 0-100, or null when the length is unknown (indeterminate bar). */
  percent: number | null;
  /** Seconds of media done so far in this job. */
  doneSec: number;
  durationSec: number | null;
  speed: number | null;
  /** Live details while running: FFmpeg's own report (time, fps, frame) and its last output lines. */
  live: { ffmpegTimeSec: number | null; fps: number | null; frame: number | null; totalFrames: number | null; lines: string[] } | null;
  inputSize: number | null;
  outputSize: number | null;
  /** Plain-language reason for failed / skipped / cancelled. */
  message: string | null;
  /** Last lines of FFmpeg's log, shown in plain view for failed jobs. */
  errorTail: string | null;
  /** The exact command, for "Show command". */
  command: string;
  warnings: string[];
  /** Tools making several files per input: this job's short name, and a note for the file. */
  label: string | null;
  note: string | null;
  /** Shown on the finished row when the new file is bigger than the original (Shrink). */
  ifBigger?: string;
  /** …and its button, "Try again with Balanced"; only when a smaller step would really change the file. */
  tryAgain?: { label: string; set: Record<string, string> };
  /** After-encode check (e.g. Marketplace rules): overall pass/fail and each check. */
  verify: { ok: boolean; checks: { label: string; want: string; got: string; ok: boolean }[]; passText?: string; failText?: string } | null;
  /** Skipped because its output file already exists ("already done"); other skips (e.g. no sound to remove) are not. */
  alreadyDone?: boolean;
}

export interface QueueState {
  jobs: JobState[];
  /** A job is encoding right now. */
  running: boolean;
  /** Stop after the current job finishes. */
  pauseRequested: boolean;
  /** Stopped with jobs still waiting. */
  paused: boolean;
}

export interface StartRequest {
  recipeId: string;
  options: OptionValues;
  output: OutputSettings;
  files: { fileId: string; path: string; probe: ProbeInfo | null; fileOptions?: FileOptions; second?: string; subtitles?: SubtitleFile[]; root?: string }[];
  /**
   * Advanced changes from a tool card (stage 5b), applied to each job's command. The main
   * process refuses them unless the user confirmed this final command (cardCommandKey).
   */
  changes?: RowChange[];
}

export type StartResult =
  | { ok: true; added: number; skipped: number }
  /** `fix`: a "Use …" button for the message (e.g. Use CPU), applied to the tool's settings. */
  | { ok: false; message: string; fix?: { label: string; set: Record<string, string> } };

export interface BatchSummary {
  /** Jobs that needed work (skipped ones excluded). */
  total: number;
  finished: number; // done + failed + cancelled
  done: number;
  failed: number;
  waiting: number;
  /** Skipped, for any reason (not counted in total). */
  skipped: number;
  /** Of those, already done before this run (the output file exists). The rest were skipped for another reason. */
  alreadyDone: number;
  cancelled: number;
  current: JobState | null;
  /** 0-1 across the whole batch, weighted by video length when known. */
  fraction: number;
  /** Seconds left, from the current encoding speed; null until there is a speed. */
  remainingSec: number | null;
  /** Bytes in and out for finished jobs, and what that saved. */
  inBytes: number;
  outBytes: number;
  savedBytes: number;
  /** Estimated total output size of this batch, from the ratio of finished files; null until one is done. */
  projectedOutBytes: number | null;
  /** Total input size of this batch's files that need work. */
  batchInBytes: number;
}

/**
 * The latest batch's numbers. `include` keeps only some jobs (docs/27 #1: one tool's own jobs), and "latest" is then
 * the latest batch those jobs were in, so a tool's finished line never counts another tool's files.
 */
export function summarize(state: QueueState, include?: (j: JobState) => boolean): BatchSummary {
  // Files skipped because they were already done are not work: they do not count
  // toward progress or "File 2 of 5".
  const mine = include ? state.jobs.filter(include) : state.jobs;
  const latest = Math.max(0, ...mine.map((j) => j.batch));
  const inBatch = mine.filter((j) => j.batch === latest);
  const skipped = inBatch.filter((j) => j.status === "skipped").length;
  const alreadyDone = inBatch.filter((j) => j.status === "skipped" && j.alreadyDone).length;
  const cancelled = inBatch.filter((j) => j.status === "cancelled").length;
  const jobs = inBatch.filter((j) => j.status !== "skipped");
  const finishedStatuses: JobStatus[] = ["done", "failed", "cancelled"];
  const current = jobs.find((j) => j.status === "running") ?? null;
  const known = jobs.every((j) => j.durationSec && j.durationSec > 0);

  let total = 0;
  let progressed = 0;
  for (const j of jobs) {
    const weight = known ? j.durationSec! : 1;
    total += weight;
    if (finishedStatuses.includes(j.status)) progressed += weight;
    else if (j.status === "running" && j.percent !== null) progressed += (weight * j.percent) / 100;
  }

  let remainingSec: number | null = null;
  if (current?.speed) {
    const leftMedia = jobs
      .filter((j) => j.status === "waiting" || j.status === "running")
      .reduce((s, j) => s + Math.max(0, (j.durationSec ?? 0) - (j.status === "running" ? j.doneSec : 0)), 0);
    remainingSec = leftMedia / current.speed;
  }

  const done = jobs.filter((j) => j.status === "done");
  const inBytes = done.reduce((s, j) => s + (j.inputSize ?? 0), 0);
  const outBytes = done.reduce((s, j) => s + (j.outputSize ?? 0), 0);
  return {
    total: jobs.length,
    finished: jobs.filter((j) => finishedStatuses.includes(j.status)).length,
    done: done.length,
    failed: jobs.filter((j) => j.status === "failed").length,
    waiting: jobs.filter((j) => j.status === "waiting").length,
    skipped,
    alreadyDone,
    cancelled,
    current,
    fraction: total > 0 ? progressed / total : 0,
    remainingSec,
    inBytes,
    outBytes,
    savedBytes: inBytes - outBytes,
    projectedOutBytes:
      done.length > 0 && inBytes > 0
        ? outBytes +
          (outBytes / inBytes) * jobs.filter((j) => j.status === "waiting" || j.status === "running").reduce((s, j) => s + (j.inputSize ?? 0), 0)
        : null,
    batchInBytes: jobs.filter((j) => j.status !== "cancelled" && j.status !== "failed").reduce((s, j) => s + (j.inputSize ?? 0), 0),
  };
}

/**
 * Tools with tick boxes (docs/28 #5): did one of this file's jobs already make what `spec` would make (the same effect
 * and file type)? Then a later Start leaves it alone and makes only the rest.
 */
export const alreadyMade = (jobs: Pick<JobState, "status" | "label" | "outputPath">[], spec: JobSpec): boolean =>
  jobs.some((j) => (j.status === "done" || j.status === "skipped") && j.label === (spec.label ?? null) && extension(j.outputPath) === spec.output.ext.toLowerCase());

/** Global options the engine adds around every recipe's arguments. */
export function fullArgs(recipeArgs: string[], outputPath: string): string[] {
  // -n: FFmpeg itself refuses to overwrite, as a second safety net.
  return ["-hide_banner", "-n", "-progress", "pipe:1", "-nostats", ...recipeArgs, outputPath];
}

/** Turns an argument list into a copy-pasteable command line for "Show command". */
export function commandLine(exe: string, args: string[]): string {
  const q = (a: string) => (a === "" || /[\s&|<>^%!()"'\[\];,=]/.test(a) ? `"${a.replace(/"/g, '\\"')}"` : a);
  return [exe, ...args].map(q).join(" ");
}
