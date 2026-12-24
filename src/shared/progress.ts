// Reads FFmpeg's `-progress pipe:1` output: blocks of key=value lines, each ending
// with progress=continue or progress=end.

export interface ProgressUpdate {
  /**
   * FFmpeg's out_time: the furthest point written in ANY output stream. Unreliable when a sparse
   * subtitle track's events are written early (it jumped to 92% on a file whose only "Signs"
   * lines are in the ending credits), so the queue prefers video frames.
   */
  outTimeSec: number | null;
  /** Video frames encoded so far. */
  frame: number | null;
  /** Current encoding frames per second. */
  fps: number | null;
  /** Encoding speed as a multiple of real time (1.5 = 1.5x), or null if unknown. */
  speed: number | null;
  done: boolean;
}

export class ProgressParser {
  private buffer = "";
  private block: Record<string, string> = {};

  /** Feed raw stdout; returns every completed block. */
  push(chunk: string): ProgressUpdate[] {
    this.buffer += chunk;
    const lines = this.buffer.split(/\r?\n/);
    this.buffer = lines.pop() ?? "";
    const updates: ProgressUpdate[] = [];
    for (const line of lines) {
      const eq = line.indexOf("=");
      if (eq < 0) continue;
      const k = line.slice(0, eq).trim();
      const v = line.slice(eq + 1).trim();
      this.block[k] = v;
      if (k === "progress") {
        updates.push(toUpdate(this.block));
        this.block = {};
      }
    }
    return updates;
  }
}

function toUpdate(b: Record<string, string>): ProgressUpdate {
  // out_time_us is microseconds; out_time_ms is (despite its name) also microseconds.
  let outTimeSec: number | null = null;
  for (const k of ["out_time_us", "out_time_ms"]) {
    const n = Number(b[k]);
    if (b[k] !== undefined && Number.isFinite(n) && n >= 0) {
      outTimeSec = n / 1_000_000;
      break;
    }
  }
  if (outTimeSec === null && b.out_time) outTimeSec = parseClock(b.out_time);
  const speedNum = parseFloat((b.speed ?? "").replace(/x$/, ""));
  const frame = Number(b.frame);
  const fps = Number(b.fps);
  return {
    outTimeSec,
    frame: b.frame !== undefined && Number.isFinite(frame) && frame >= 0 ? frame : null,
    fps: b.fps !== undefined && Number.isFinite(fps) && fps >= 0 ? fps : null,
    speed: Number.isFinite(speedNum) && speedNum > 0 ? speedNum : null,
    done: b.progress === "end",
  };
}

/** "01:02:03.500000" → 3723.5 */
export function parseClock(s: string): number | null {
  const m = /^(-)?(\d+):(\d+):(\d+(?:\.\d+)?)$/.exec(s.trim());
  if (!m || m[1]) return null;
  return Number(m[2]) * 3600 + Number(m[3]) * 60 + Number(m[4]);
}

/**
 * Seconds of the source done, measured from video frames when possible (reliable even when
 * subtitle or chapter tracks make out_time jump ahead), otherwise from out_time.
 */
export function positionSec(
  u: { frame: number | null; outTimeSec: number | null },
  video: { fps: number | null; frames: number | null } | null,
  durationSec: number | null,
): number | null {
  if (u.frame !== null && video) {
    if (video.frames && durationSec) return (u.frame / video.frames) * durationSec;
    if (video.fps) return u.frame / video.fps;
  }
  return u.outTimeSec;
}

/** Percent 0-100 against the probed duration, or null if the duration is unknown. */
export function percentDone(outTimeSec: number | null, durationSec: number | null): number | null {
  if (outTimeSec === null || !durationSec || durationSec <= 0) return null;
  return Math.max(0, Math.min(100, (outTimeSec / durationSec) * 100));
}
