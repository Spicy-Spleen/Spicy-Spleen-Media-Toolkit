// Job queue: runs jobs one at a time, tracks progress, cancel, pause and retry.
// Safety rules enforced here, not by convention:
//  - outputs are written to name.partial.ext and renamed only after FFmpeg succeeds;
//  - nothing is ever overwritten (FFmpeg gets -n, and every rename checks first);
//  - a job whose output would be its own input is refused;
//  - originals are never touched.

import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { getRecipe } from "../recipes";
import { multiOption, resolveOptions } from "../recipes/options";
import { buildWithChanges } from "../shared/cardChanges";
import { ENCODER_LABEL } from "../recipes/compressHevc";
import type { EncoderId, JobSpec, Recipe } from "../recipes/types";
import { probeFile } from "./engine/probe";
import { writtenFps } from "../shared/probe";
import { withLoopCount } from "./native/webpLoop";
import { friendlyError, logTail } from "../shared/errors";
import { CANT_READ_WEBP } from "../shared/ffmpegVersions";
import { unreadableWebp } from "../shared/webpAnim";
import type { FfmpegFound } from "../shared/ipc";
import { partialPath, plannedOutputs, resolveCollision, samePath } from "../shared/output";
import { percentDone, positionSec } from "../shared/progress";
import { alreadyMade, commandLine, fullArgs, type JobState, type QueueState, type StartRequest, type StartResult } from "../shared/queue";
import { runFfmpeg, type RunHandle, type RunResult } from "./engine/runner";
import { PASSLOG } from "../recipes/publishUpload";
import { nextTryKbps } from "../recipes/sizeFit";
import { MB } from "../shared/sizeLimits";

interface Job {
  state: JobState;
  args: string[];
  log: string;
  handle?: RunHandle;
  /** The source's video stream, for measuring progress by frames (null: measure by time). */
  video: { fps: number | null; frames: number | null } | null;
  measure?: JobSpec["measure"];
  verify?: JobSpec["verify"];
  /** Output is a folder; this is the file pattern inside it. */
  folder?: string;
  /** More outputs of the same run, inside the folder. */
  extra?: { args: string[]; file: string }[];
  sideFiles?: JobSpec["sideFiles"];
  fillFromFile?: JobSpec["fillFromFile"];
  native?: JobSpec["native"];
  /** Fails with this before FFmpeg starts: an animated WebP this FFmpeg can't read. */
  cantRead?: string;
  fitSize?: JobSpec["fitSize"];
  /** What was asked for this one file, for "Try again with …". */
  request?: StartRequest;
  /** Cancel was pressed: a two-pass job doesn't start its next pass. */
  cancelRequested?: boolean;
}

/** Keep at least this much free space on an output drive before starting. */
const MIN_FREE_BYTES = 500 * 1024 * 1024;

export class JobQueue {
  private jobs: Job[] = [];
  private running = false;
  private pauseRequested = false;
  private paused = false;
  private nextId = 1;
  private batch = 0;
  private lastEmit = 0;
  private emitTimer: NodeJS.Timeout | undefined;

  constructor(
    private getFfmpeg: () => FfmpegFound | null,
    /** Encoders that passed the hardware test (cpu is always there). */
    private getEncoders: () => Set<EncoderId>,
    private onChange: (state: QueueState) => void,
    /** Finds a tool by id: the built-in recipes, plus (in the app) the user's confirmed My Tools. */
    private resolveRecipe: (id: string) => Recipe | undefined = getRecipe,
  ) {}

  snapshot(): QueueState {
    return {
      jobs: this.jobs.map((j) => ({ ...j.state })),
      running: this.running,
      pauseRequested: this.pauseRequested,
      paused: this.paused,
    };
  }

  log(jobId: string): string {
    return this.jobs.find((j) => j.state.id === jobId)?.log ?? "";
  }

  /** Builds jobs for the files (the list is taken once, now) and starts the queue. */
  start(req: StartRequest): StartResult {
    const recipe = this.resolveRecipe(req.recipeId);
    if (!recipe?.noFfmpeg && !this.getFfmpeg()) return { ok: false, message: "FFmpeg is not set up. Open Settings to locate ffmpeg.exe." };
    if (!recipe) return { ok: false, message: `Unknown tool "${req.recipeId}".` };
    const options = resolveOptions(recipe, req.options);
    const enc = options.encoder as EncoderId | undefined;
    if (enc && !this.getEncoders().has(enc)) {
      return {
        ok: false,
        message: "GPU encoding isn't available on this PC. Use CPU instead, or test the GPU again in Settings.",
        fix: { label: "Use CPU", set: { encoder: "cpu" } },
      };
    }
    // Files added while a batch runs join it; pressing Start when idle begins a new batch.
    const busy = this.running || this.jobs.some((j) => j.state.status === "waiting");
    const batch = busy ? this.batch : this.batch + 1;

    // Outputs already planned by jobs that are still waiting or running count as taken.
    const taken = new Set(
      this.jobs
        .filter((j) => j.state.status === "waiting" || j.state.status === "running")
        .map((j) => j.state.outputPath.toLowerCase()),
    );

    const perChoice = !!multiOption(recipe);
    const newJobs: Job[] = [];
    let skipped = 0;
    for (const f of req.files) {
      // A file already waiting or running is not queued twice.
      if (this.jobs.some((j) => j.state.fileId === f.fileId && (j.state.status === "waiting" || j.state.status === "running"))) continue;
      // Replace this row's old finished/failed job, if any. Tools with tick boxes keep what this row already made
      // (docs/28 #5): ticking another effect makes only the new one.
      const made = perChoice ? this.jobs.filter((j) => j.state.fileId === f.fileId && (j.state.status === "done" || j.state.status === "skipped")) : [];
      this.jobs = this.jobs.filter((j) => j.state.fileId !== f.fileId || made.includes(j));

      // A tool card's advanced changes (if any) are applied to the command the tool built.
      const specs = buildWithChanges(recipe, { path: f.path, fileOptions: f.fileOptions, second: f.second, subtitles: f.subtitles, root: f.root }, options, f.probe, req.changes);
      const planned = plannedOutputs(f.path, specs.map((s) => s.output), req.output, perChoice);
      for (const [i, spec] of specs.entries()) {
        if (alreadyMade(made.map((j) => j.state), spec)) continue;
        const collision = resolveCollision(planned[i], req.output.collision, (p) => fs.existsSync(p), taken);
        const outputPath = collision.path;
        const job: Job = {
          args: spec.args,
          log: "",
          video:
            spec.progress?.by === "time" || !f.probe?.video
              ? null
              : spec.progress?.by === "frames"
                ? { fps: spec.progress.fps, frames: null }
                : { fps: f.probe.video.fps, frames: f.probe.video.frames },
          measure: spec.measure,
          verify: spec.verify,
          folder: spec.output.folder,
          extra: spec.output.extra,
          sideFiles: spec.sideFiles,
          fillFromFile: spec.fillFromFile,
          native: spec.native,
          cantRead: !spec.native && unreadableWebp(f.probe) ? CANT_READ_WEBP : undefined,
          fitSize: spec.fitSize,
          request: spec.tryAgain ? { ...req, files: [f] } : undefined,
          state: {
            id: `job${this.nextId++}`,
            fileId: f.fileId,
            recipeId: recipe.id,
            batch,
            inputPath: f.path,
            outputPath,
            status: "waiting",
            percent: 0,
            doneSec: 0,
            durationSec: f.probe?.durationSec ?? null,
            speed: null,
            live: null,
            inputSize: f.probe?.sizeBytes ?? fileSize(f.path),
            outputSize: null,
            message: null,
            errorTail: null,
            command: spec.native
              ? `(no FFmpeg) ${spec.native.kind}: loop count ${spec.native.count}`
              : spec.fitSize
                ? `${commandLine("ffmpeg", passOneArgs(spec.fitSize.pass1))}\n${commandLine("ffmpeg", fullArgs(spec.args, partialPath(outputPath)))}`
                : commandLine("ffmpeg", fullArgs(spec.args, partialPath(outputPath))),
            warnings: spec.warnings ?? [],
            label: spec.label ?? null,
            note: spec.note ?? null,
            ...(spec.ifBigger ? { ifBigger: spec.ifBigger } : {}),
            // A card's own changes to the command may set the quality themselves: no button there.
            ...(spec.tryAgain && !req.changes?.length ? { tryAgain: spec.tryAgain } : {}),
            verify: null,
          },
        };
        if (spec.nothing) {
          job.state.status = "skipped";
          job.state.percent = 100;
          job.state.message = spec.nothing;
        } else if (spec.needs?.length) {
          job.state.status = "failed";
          job.state.message = `Choose ${spec.needs.join(" and ")} for this file first.`;
        } else if (samePath(outputPath, f.path)) {
          job.state.status = "failed";
          job.state.message = "The output would replace the original file, so this file was not converted. Change File name under More options.";
        } else if (collision.skip) {
          job.state.status = "skipped";
          job.state.percent = 100;
          job.state.message = "Already done: the output file exists.";
          job.state.alreadyDone = true;
          job.state.outputSize = fileSize(outputPath);
          skipped++;
        }
        newJobs.push(job);
      }
    }

    const lowSpace = this.checkFreeSpace(newJobs.filter((j) => j.state.status === "waiting"));
    if (lowSpace) return { ok: false, message: lowSpace };

    this.batch = batch;
    this.jobs.push(...newJobs);
    this.paused = false;
    this.emit(true);
    this.pump();
    return { ok: true, added: newJobs.length - skipped, skipped };
  }

  /**
   * Shrink made a file bigger: the same file with the same settings, one step smaller (docs/36 #8). It always gets a
   * name of its own ("name (2).mp4"), so neither the original nor the first new file is touched.
   */
  tryAgain(jobId: string): StartResult {
    const job = this.jobs.find((j) => j.state.id === jobId);
    if (!job?.request || !job.state.tryAgain || job.state.status !== "done") return { ok: false, message: "This file can't be tried again. Add it to the list again." };
    const { quality_number: _own, ...options } = job.request.options;
    return this.start({ ...job.request, options: { ...options, ...job.state.tryAgain.set }, output: { ...job.request.output, collision: "number" } });
  }

  pause(): void {
    if (this.running) this.pauseRequested = true;
    else if (this.jobs.some((j) => j.state.status === "waiting")) this.paused = true;
    this.emit(true);
  }

  resume(): void {
    this.pauseRequested = false;
    this.paused = false;
    this.emit(true);
    this.pump();
  }

  cancelJob(jobId: string): void {
    const job = this.jobs.find((j) => j.state.id === jobId);
    if (!job) return;
    if (job.state.status === "waiting") {
      job.state.status = "cancelled";
      job.state.message = "Canceled before it started.";
      this.emit(true);
    } else if (job.state.status === "running") {
      job.state.message = "Canceling…";
      job.cancelRequested = true;
      job.handle?.cancel();
      this.emit(true);
    }
  }

  cancelAll(): void {
    for (const j of this.jobs) {
      if (j.state.status === "waiting") {
        j.state.status = "cancelled";
        j.state.message = "Canceled before it started.";
      }
    }
    const running = this.jobs.find((j) => j.state.status === "running");
    if (running) {
      running.state.message = "Canceling…";
      running.cancelRequested = true;
      running.handle?.cancel();
    }
    this.pauseRequested = false;
    this.paused = false;
    this.emit(true);
  }

  /** `recipeIds`: only those tools' files (docs/27 #1: Retry failed on a tool retries that tool's files only). */
  retryFailed(recipeIds?: string[]): void {
    for (const j of this.jobs) {
      if (recipeIds && !recipeIds.includes(j.state.recipeId)) continue;
      if ((j.state.status === "failed" || j.state.status === "cancelled") && !samePath(j.state.outputPath, j.state.inputPath)) {
        // batch: a retried job from an older Start joins the current batch, so it counts in the
        // progress bar and "File x of y" (review C6).
        Object.assign(j.state, { status: "waiting", batch: this.batch, percent: 0, doneSec: 0, speed: null, message: null, errorTail: null });
        j.log = "";
        j.cancelRequested = false;
      }
    }
    this.paused = false;
    this.emit(true);
    this.pump();
  }

  clearFinished(fileIds?: string[]): void {
    this.jobs = this.jobs.filter(
      (j) =>
        j.state.status === "waiting" ||
        j.state.status === "running" ||
        (fileIds !== undefined && !fileIds.includes(j.state.fileId)),
    );
    if (!this.jobs.some((j) => j.state.status === "waiting")) this.paused = false;
    this.emit(true);
  }

  isRunning(): boolean {
    return this.running;
  }

  // ---------- internals ----------

  private pump(): void {
    if (this.running || this.paused || this.pauseRequested) return;
    const next = this.jobs.find((j) => j.state.status === "waiting");
    if (!next) return;
    void this.runJob(next);
  }

  /** Whatever goes wrong inside one job fails that job only; the queue never stays "running" forever. */
  private async runJob(job: Job): Promise<void> {
    try {
      await this.runJobSteps(job);
    } catch (err) {
      job.handle = undefined;
      const partial = job.folder ? `${job.state.outputPath}.partial` : partialPath(job.state.outputPath);
      try {
        await removeFile(partial);
      } catch {
        /* nothing to clean up */
      }
      if (job.state.status === "running") this.finish(job, "failed", `ffmpeg.exe could not be started: ${(err as Error).message}`);
    }
  }

  private async runJobSteps(job: Job): Promise<void> {
    const ff = this.getFfmpeg();
    const s = job.state;
    this.running = true;
    s.status = "running";
    s.message = null;
    this.emit(true);

    const partial = job.folder ? `${s.outputPath}.partial` : partialPath(s.outputPath);
    try {
      if (job.cantRead) throw new Error(job.cantRead);
      if (!ff && !job.native) throw new Error("FFmpeg is not set up. Open Settings to locate ffmpeg.exe.");
      fs.mkdirSync(path.dirname(s.outputPath), { recursive: true });
      if (fs.existsSync(s.outputPath)) throw new Error("The output file appeared since the batch started; it was not overwritten.");
      // A .partial left by a crash or power cut is never a finished file; start it over.
      if (fs.existsSync(partial)) fs.rmSync(partial, { recursive: true, force: true });
      if (job.folder) {
        fs.mkdirSync(partial);
        // Patterns and extra outputs may sit in subfolders (Frames\%05d.png, Audio\audio.wav).
        for (const rel of [job.folder, ...(job.extra ?? []).map((e) => e.file)]) fs.mkdirSync(path.dirname(path.join(partial, rel)), { recursive: true });
      }
    } catch (err) {
      this.finish(job, "failed", (err as Error).message);
      return;
    }

    // Work the app does itself (no FFmpeg): e.g. change a WebP's loop count.
    if (job.native) {
      try {
        const out = withLoopCount(fs.readFileSync(s.inputPath), job.native.count);
        fs.writeFileSync(partial, out, { flag: "wx" });
        fs.renameSync(partial, s.outputPath);
        s.outputSize = fileSize(s.outputPath);
        s.percent = 100;
        this.finish(job, "done", null);
      } catch (err) {
        await removeFile(partial);
        this.finish(job, "failed", (err as Error).message);
      }
      return;
    }

    // Two passes that must end under a size (Prepare for Upload, size limit).
    if (job.fitSize) {
      await this.runSizeFit(job, ff!, partial);
      return;
    }

    // Two-pass jobs (accurate loudness): measure first, then put the measured values in.
    let args = job.args;
    if (job.fillFromFile) {
      const f = job.fillFromFile;
      let value = f.fallback;
      try {
        const text = fs.readFileSync(f.path, "utf8").trim();
        if (text) value = text.split(/\r?\n/)[0].trim();
      } catch {
        /* no file: the fallback, as the BAT does */
      }
      args = args.map((a) => a.replace(f.placeholder, value));
    }
    if (job.measure) {
      s.message = "Measuring loudness (pass 1 of 2)";
      this.emit(true);
      job.handle = runFfmpeg(ff!.ffmpegPath, ["-hide_banner", "-progress", "pipe:1", "-nostats", ...job.measure.args], (u) => {
        const pct = percentDone(u.outTimeSec, s.durationSec);
        s.percent = pct === null ? null : pct / 2;
        this.emit(false);
      });
      const m = await job.handle.done;
      job.handle = undefined;
      job.log = m.log;
      if (m.cancelled) {
        this.finish(job, "cancelled", "Canceled. No partial file was kept.");
        return;
      }
      const measured = m.code === 0 ? loudnormMeasured(m.log) : null;
      if (!measured) {
        s.errorTail = logTail(m.log);
        this.finish(job, "failed", "Measuring the loudness failed. Open the log for details.");
        return;
      }
      args = args.map((a) => a.replace(job.measure!.placeholder, measured));
      s.message = "Applying loudness (pass 2 of 2)";
    }
    const scale = job.measure ? 0.5 : 1;
    const offset = job.measure ? 50 : 0;

    // Progress comes from video frames, not FFmpeg's out_time (which jumps ahead when a sparse
    // subtitle or chapter track is written early). Speed is worked out from real elapsed time.
    const started = Date.now();
    s.live = { ffmpegTimeSec: null, fps: null, frame: null, totalFrames: job.video?.frames ?? null, lines: [] };
    let partialLine = "";
    const outArgs = this.outputArgs(job, args, partial);
    job.handle = runFfmpeg(
      ff!.ffmpegPath,
      outArgs,
      (u) => {
        const pos = positionSec(u, job.video, s.durationSec);
        if (pos !== null) s.doneSec = Math.max(s.doneSec, pos);
        const pct = percentDone(s.doneSec, s.durationSec);
        s.percent = pct === null ? null : offset + pct * scale;
        const elapsed = (Date.now() - started) / 1000;
        if (elapsed > 3 && s.doneSec > 0) s.speed = s.doneSec / elapsed;
        s.live = { ...s.live!, ffmpegTimeSec: u.outTimeSec, fps: u.fps, frame: u.frame };
        this.emit(false);
      },
      (chunk) => {
        const lines = (partialLine + chunk).split(/\r?\n|\r/);
        partialLine = lines.pop() ?? "";
        // FFmpeg's start-up listing of every track tag is noise here; keep mapping, encoder
        // messages and warnings.
        const kept = lines.map((l) => l.trimEnd()).filter((l) => l && !/^\s{4,}[^#\s][^:]*:\s/.test(l) && !/^\s*Metadata:$/.test(l));
        if (kept.length) {
          s.live = { ...s.live!, lines: [...s.live!.lines, ...kept].slice(-10) };
          this.emit(false);
        }
      },
    );
    s.command = commandLine(ff!.ffmpegPath, outArgs);
    const result = await job.handle.done;
    job.handle = undefined;
    job.log = result.log;

    if (result.cancelled) {
      await removeFile(partial);
      this.finish(job, "cancelled", "Canceled. No partial file was kept.");
      return;
    }
    if (result.spawnError) {
      await removeFile(partial);
      this.finish(job, "failed", `ffmpeg.exe could not be started: ${result.spawnError}`);
      return;
    }
    if (result.code !== 0 || !fs.existsSync(partial) || (job.folder && fs.readdirSync(partial).length === 0)) {
      await removeFile(partial);
      s.errorTail = logTail(result.log);
      this.finish(job, "failed", friendlyError(result.log, result.code));
      return;
    }

    try {
      // Final never-overwrite check right before the rename.
      if (fs.existsSync(s.outputPath)) {
        s.outputPath = resolveCollision(s.outputPath, "number", (p) => fs.existsSync(p), new Set()).path;
      }
      for (const side of job.sideFiles ?? []) {
        const at = job.folder ? path.join(partial, side.name) : path.join(path.dirname(s.outputPath), side.name);
        fs.writeFileSync(at, side.content, { encoding: "utf8", flag: "wx" });
      }
      fs.renameSync(partial, s.outputPath);
      s.outputSize = job.folder ? folderSize(s.outputPath) : fileSize(s.outputPath);
      s.percent = 100;
      if (job.verify) s.verify = await verifyOutput(ff!.ffprobePath, s.outputPath, job.verify);
      // A one-file tool's note ("1 sound track removed") is shown on its finished row.
      this.finish(job, "done", s.note ?? null);
    } catch (err) {
      this.finish(job, "failed", `Encoded, but the file could not be renamed from .partial: ${(err as Error).message}`);
    }
  }

  /**
   * Size limit (docs/25 step 3): pass 1, then pass 2; the real size is checked and pass 2 runs again lower while it is
   * over (at most fitSize.tries in all, reusing pass 1's log). Progress runs 0–50 % in pass 1 and 50–100 % in pass 2.
   * The two-pass log lives in its own temp folder, removed after finishing, failing or cancelling. A file over the
   * limit is never kept.
   */
  private async runSizeFit(job: Job, ff: FfmpegFound, partial: string): Promise<void> {
    const s = job.state;
    const fit = job.fitSize!;
    let tmp: string | null = null;
    const stop = async (status: JobState["status"], message: string) => {
      await removeFile(partial);
      this.finish(job, status, message);
    };
    try {
      tmp = fs.mkdtempSync(path.join(os.tmpdir(), "SpicySpleen-2pass-"));
      const logPrefix = path.join(tmp, "pass");
      let kbps = fit.videoKbps;
      // The bitrate, its ceiling (-maxrate, the same) and the buffer (-bufsize, twice) follow each try's bitrate.
      const filled = (args: string[]) =>
        args.map((a, i) => (a === PASSLOG ? logPrefix : args[i - 1] === "-b:v" || args[i - 1] === "-maxrate" ? `${kbps}k` : args[i - 1] === "-bufsize" ? `${kbps * 2}k` : a));

      for (let attempt = 1; ; attempt++) {
        // Every try runs both passes: pass 1's log from another bitrate misled x264 badly on a noisy clip
        // (31.7 MB where 9.6 MB was asked; a fresh pass 1 landed on 9.7 MB).
        const again = attempt === 1 ? "" : `It came out over ${fit.limit}: making it a little smaller (try ${attempt} of ${fit.tries}) · `;
        await removeFile(partial);
        const one = passOneArgs(filled(fit.pass1));
        const two = fullArgs(filled(job.args), partial);
        s.command = `${commandLine(ff.ffmpegPath, one)}\n${commandLine(ff.ffmpegPath, two)}`;
        s.message = `${again}Pass 1 of 2: reading the whole video to plan the size`;
        const r1 = await this.runPass(job, ff, one, 0);
        if (await this.passFailed(job, r1, partial)) return;
        s.message = `${again}Pass 2 of 2: making the file`;
        const r2 = await this.runPass(job, ff, two, 50);
        if (await this.passFailed(job, r2, partial)) return;
        const size = fileSize(partial) ?? 0;
        if (size > 0 && size <= fit.maxBytes) {
          // Rounded down, so it never reads as the limit itself ("1.00 MB, under 1 MB").
          // Counted as the limit is (the row's own size uses 1,024-byte KB, so it reads a little smaller).
          s.note = `Under ${fit.limit}: ${(Math.floor((size / MB) * 100) / 100).toFixed(2)} MB, counting 1 MB as 1,000,000 bytes${attempt > 1 ? ` (made ${attempt} times to fit)` : ""}`;
          break;
        }
        const next = attempt < fit.tries ? nextTryKbps(kbps, size, fit.maxBytes) : null;
        if (next === null) {
          return await stop(
            "failed",
            `It still came out at ${(size / MB).toFixed(1)} MB, over the ${fit.limit} limit, so no file was kept. Cut the video shorter in Clip Cutter, or choose a bigger limit.`,
          );
        }
        kbps = next;
      }

      if (fs.existsSync(s.outputPath)) s.outputPath = resolveCollision(s.outputPath, "number", (p) => fs.existsSync(p), new Set()).path;
      fs.renameSync(partial, s.outputPath);
      s.outputSize = fileSize(s.outputPath);
      s.percent = 100;
      this.finish(job, "done", s.note);
    } catch (err) {
      await stop("failed", `The size-limited file couldn't be made: ${(err as Error).message}`);
    } finally {
      if (tmp) await removeFile(tmp);
    }
  }

  /** One FFmpeg pass of a two-pass job, with progress from `offset` over the next 50 %. */
  private async runPass(job: Job, ff: FfmpegFound, args: string[], offset: number): Promise<RunResult> {
    const s = job.state;
    if (job.cancelRequested) return { code: null, cancelled: true, log: "" };
    const started = Date.now();
    s.doneSec = 0;
    s.percent = offset;
    s.live = { ffmpegTimeSec: null, fps: null, frame: null, totalFrames: job.video?.frames ?? null, lines: [] };
    this.emit(true);
    job.handle = runFfmpeg(ff.ffmpegPath, args, (u) => {
      const pos = positionSec(u, job.video, s.durationSec);
      if (pos !== null) s.doneSec = Math.max(s.doneSec, pos);
      const pct = percentDone(s.doneSec, s.durationSec);
      s.percent = pct === null ? null : offset + pct / 2;
      const elapsed = (Date.now() - started) / 1000;
      if (elapsed > 3 && s.doneSec > 0) s.speed = s.doneSec / elapsed;
      s.live = { ...s.live!, ffmpegTimeSec: u.outTimeSec, fps: u.fps, frame: u.frame };
      this.emit(false);
    });
    const r = await job.handle.done;
    job.handle = undefined;
    job.log = r.log;
    return r;
  }

  /** Ends the job when a pass was cancelled or failed (true), removing the partial file. */
  private async passFailed(job: Job, r: RunResult, partial: string): Promise<boolean> {
    if (!r.cancelled && !job.cancelRequested && !r.spawnError && r.code === 0) return false;
    await removeFile(partial);
    if (r.cancelled || job.cancelRequested) this.finish(job, "cancelled", "Canceled. No partial file was kept.");
    else if (r.spawnError) this.finish(job, "failed", `ffmpeg.exe could not be started: ${r.spawnError}`);
    else {
      job.state.errorTail = logTail(r.log);
      this.finish(job, "failed", friendlyError(r.log, r.code));
    }
    return true;
  }

  /** The whole FFmpeg argument list: the recipe's, the output, then any extra outputs. */
  private outputArgs(job: Job, args: string[], partial: string): string[] {
    const main = fullArgs(args, job.folder ? path.join(partial, job.folder) : partial);
    return [...main, ...(job.extra ?? []).flatMap((e) => [...e.args, path.join(partial, e.file)])];
  }

  private finish(job: Job, status: JobState["status"], message: string | null): void {
    job.state.status = status;
    job.state.message = message;
    job.state.speed = null;
    job.state.live = null;
    this.running = false;
    if (this.pauseRequested) {
      this.pauseRequested = false;
      this.paused = this.jobs.some((j) => j.state.status === "waiting");
    }
    this.emit(true);
    this.pump();
  }

  private checkFreeSpace(jobs: Job[]): string | null {
    const roots = new Set(jobs.map((j) => path.parse(j.state.outputPath).root.toUpperCase()));
    for (const root of roots) {
      try {
        const st = fs.statfsSync(root);
        if (st.bavail * st.bsize < MIN_FREE_BYTES) return `The ${root} drive is almost full. Free some space or choose another Save to folder.`;
      } catch {
        /* network paths may not report free space; FFmpeg will report a full disk itself */
      }
    }
    return null;
  }

  /** Progress ticks are throttled to about 4 updates a second; status changes go out at once. */
  private emit(now: boolean): void {
    const send = () => {
      this.lastEmit = Date.now();
      this.emitTimer = undefined;
      this.onChange(this.snapshot());
    };
    if (now) {
      clearTimeout(this.emitTimer);
      send();
    } else if (!this.emitTimer) {
      this.emitTimer = setTimeout(send, Math.max(0, 250 - (Date.now() - this.lastEmit)));
    }
  }
}

/** Pass 1 of a size-limited job: nothing is written (NUL), so -y instead of -n (Windows' NUL always "exists"). */
function passOneArgs(pass1: string[]): string[] {
  return ["-hide_banner", "-y", "-progress", "pipe:1", "-nostats", ...pass1, "NUL"];
}

function fileSize(p: string): number | null {
  try {
    return fs.statSync(p).size;
  } catch {
    return null;
  }
}

function folderSize(dir: string): number | null {
  try {
    // Subfolders count too (Frame slice: Frames and Audio).
    return fs.readdirSync(dir, { withFileTypes: true }).reduce((sum, e) => {
      const p = path.join(dir, e.name);
      return sum + (e.isDirectory() ? (folderSize(p) ?? 0) : fs.statSync(p).size || 0);
    }, 0);
  } catch {
    return null;
  }
}

/** Deletes our own .partial file or folder. FFmpeg may still hold it for a moment after exiting. */
async function removeFile(p: string): Promise<void> {
  for (let i = 0; i < 10; i++) {
    try {
      if (!fs.existsSync(p)) return;
      fs.rmSync(p, { recursive: true, force: true });
      return;
    } catch {
      await new Promise((r) => setTimeout(r, 300));
    }
  }
}

/**
 * Reads loudnorm's measurement (print_format=json) from a first pass and returns the values for
 * the second pass: measured_I=...:measured_TP=...:measured_LRA=...:measured_thresh=...:offset=...
 */
export function loudnormMeasured(log: string): string | null {
  const start = log.lastIndexOf("{");
  const end = log.lastIndexOf("}");
  if (start < 0 || end < start) return null;
  try {
    const j = JSON.parse(log.slice(start, end + 1));
    const nums = [j.input_i, j.input_tp, j.input_lra, j.input_thresh, j.target_offset].map(Number);
    if (nums.some((n) => !Number.isFinite(n))) return null;
    const [i, tp, lra, thresh, off] = nums;
    return `measured_I=${i}:measured_TP=${tp}:measured_LRA=${lra}:measured_thresh=${thresh}:offset=${off}`;
  } catch {
    return null;
  }
}

/** Checks the finished file against what the tool promises (e.g. Elgato Marketplace rules). */
export async function verifyOutput(ffprobePath: string, file: string, want: NonNullable<JobSpec["verify"]>): Promise<NonNullable<JobState["verify"]>> {
  const checks: NonNullable<JobState["verify"]>["checks"] = [];
  if (want.maxBytes) {
    const size = fileSize(file) ?? 0;
    const mb = (n: number) => `${(n / 1024 / 1024).toFixed(2)} MB`;
    checks.push({ label: "File size", want: `at most ${mb(want.maxBytes)}`, got: mb(size), ok: size <= want.maxBytes });
  }
  if (!want.video && !want.audio) return { ok: checks.every((c) => c.ok), checks, passText: want.passText, failText: want.failText };
  try {
    const p = await probeFile(ffprobePath, file);
    if (want.video) {
      const v = p.video;
      checks.push({ label: "Video codec", want: want.video.codec, got: v?.codec ?? "none", ok: v?.codec === want.video.codec });
      checks.push({ label: "Frame size", want: `${want.video.width}×${want.video.height}`, got: v ? `${v.width}×${v.height}` : "none", ok: v?.width === want.video.width && v?.height === want.video.height });
      const outFps = v ? writtenFps(v) : null; // the rate FFmpeg wrote, not the average (O6)
      checks.push({ label: "Frame rate", want: `${Math.round(want.video.fps * 1000) / 1000} fps`, got: outFps ? `${Math.round(outFps * 1000) / 1000} fps` : "unknown", ok: !!outFps && Math.abs(outFps - want.video.fps) < 0.01 });
      checks.push({ label: "Pixel format", want: want.video.pixFmt, got: v?.pixFmt ?? "unknown", ok: v?.pixFmt === want.video.pixFmt });
    }
    if (want.audio) {
      const a = p.audio[0];
      if (!a) checks.push({ label: "Audio", want: "none or AAC", got: "none", ok: true });
      else {
        checks.push({ label: "Audio codec", want: want.audio.codec, got: a.codec, ok: a.codec === want.audio.codec });
        checks.push({ label: "Audio", want: `${want.audio.sampleRate} Hz, ${want.audio.channels} ch`, got: `${a.sampleRate ?? "?"} Hz, ${a.channels ?? "?"} ch`, ok: a.sampleRate === want.audio.sampleRate && a.channels === want.audio.channels });
      }
    }
  } catch (err) {
    checks.push({ label: "Read the result", want: "readable", got: (err as Error).message, ok: false });
  }
  return { ok: checks.every((c) => c.ok), checks, passText: want.passText, failText: want.failText };
}
