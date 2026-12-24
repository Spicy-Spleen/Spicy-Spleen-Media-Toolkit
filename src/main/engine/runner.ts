// Engine: runs one ffmpeg.exe process with an argument array (never a shell string),
// reads progress, and cancels the way the spec asks: send "q", wait two seconds, then kill.

import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { ProgressParser, type ProgressUpdate } from "../../shared/progress";

export interface RunResult {
  code: number | null;
  cancelled: boolean;
  /** FFmpeg's stderr (tail, capped). */
  log: string;
  /** Set when ffmpeg.exe could not be started at all. */
  spawnError?: string;
}

export interface RunHandle {
  cancel(): void;
  done: Promise<RunResult>;
}

const LOG_CAP = 512 * 1024;
const KILL_AFTER_MS = 2000;

export function runFfmpeg(
  ffmpegPath: string,
  args: string[],
  onProgress: (u: ProgressUpdate) => void,
  onLog?: (chunk: string) => void,
): RunHandle {
  let child: ChildProcessWithoutNullStreams;
  try {
    child = spawn(ffmpegPath, args, { windowsHide: true, stdio: ["pipe", "pipe", "pipe"] }) as ChildProcessWithoutNullStreams;
  } catch (e) {
    // Windows can refuse on the spot (a command line over its length limit, a damaged ffmpeg.exe).
    return { cancel() {}, done: Promise.resolve({ code: null, cancelled: false, log: "", spawnError: (e as Error).message }) };
  }
  const parser = new ProgressParser();
  let log = "";
  let cancelled = false;
  let exited = false;
  let killTimer: NodeJS.Timeout | undefined;

  child.stdout.setEncoding("utf8");
  child.stderr.setEncoding("utf8");
  child.stdout.on("data", (chunk: string) => parser.push(chunk).forEach(onProgress));
  child.stderr.on("data", (chunk: string) => {
    log += chunk;
    onLog?.(chunk);
    if (log.length > LOG_CAP) log = "[…earlier log lines trimmed…]\n" + log.slice(-LOG_CAP);
  });
  child.stdin.on("error", () => {}); // FFmpeg may close stdin first; that is fine.

  const done = new Promise<RunResult>((resolve) => {
    child.on("error", (err) => {
      exited = true;
      clearTimeout(killTimer);
      resolve({ code: null, cancelled, log, spawnError: err.message });
    });
    child.on("close", (code) => {
      exited = true;
      clearTimeout(killTimer);
      resolve({ code, cancelled, log });
    });
  });

  return {
    done,
    cancel() {
      if (exited || cancelled) return;
      cancelled = true;
      try {
        child.stdin.write("q");
      } catch {
        /* already closing */
      }
      killTimer = setTimeout(() => {
        if (!exited) child.kill();
      }, KILL_AFTER_MS);
    },
  };
}
