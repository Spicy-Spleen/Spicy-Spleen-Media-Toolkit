// Clip Cutter round 2 review #12: when a batch of cuts ends, say so ("12 clips cut.") with a way to see them.
// Pure: the window feeds it the queue's jobs for the batch.

import type { JobStatus } from "../queue";

/** A batch job as the queue last reported it; "unseen" = handed over, not reported yet; "gone" = cleared from it. */
export type BatchJob = { status: JobStatus; outputPath?: string | null } | "unseen" | "gone";

export interface BatchResult {
  done: number;
  failed: number;
  /** Cancelled, or cleared from the queue before it ran. */
  cancelled: number;
  /** A finished cut (the last one listed), for Open folder. */
  last: string | null;
}

/** null while any job is still waiting, running or not reported yet. */
export function batchResult(jobs: BatchJob[]): BatchResult | null {
  const r: BatchResult = { done: 0, failed: 0, cancelled: 0, last: null };
  for (const j of jobs) {
    if (j === "unseen") return null;
    if (j === "gone") {
      r.cancelled++;
      continue;
    }
    if (j.status === "waiting" || j.status === "running") return null;
    if (j.status === "done") {
      r.done++;
      if (j.outputPath) r.last = j.outputPath;
    } else if (j.status === "failed") r.failed++;
    else if (j.status === "cancelled") r.cancelled++;
  }
  return r;
}

/** "12 clips cut." / "12 montage clips cut. 2 failed, 1 cancelled." Nothing cut: null (no message). */
export function batchText(r: BatchResult, montage: boolean): string | null {
  if (!r.done) return null;
  const what = `${r.done} ${montage ? "montage " : ""}clip${r.done === 1 ? "" : "s"} cut.`;
  const not = [r.failed ? `${r.failed} failed` : "", r.cancelled ? `${r.cancelled} canceled` : ""].filter(Boolean).join(", ");
  return not ? `${what} ${not} (see the queue).` : what;
}
