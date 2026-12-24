// Sample & Compare, stage 1 (Shrink): makes the 10-second samples (docs/11_Sample_and_Compare.md).
// The rules are in src/shared/sample.ts (pure, tested); this file runs FFmpeg/ffprobe for them.
//
// Safety, as for the queue: samples are written only to %TEMP%\SpicySpleen Samples (never beside
// your files), with -n (never overwrite); the folder is ours and is emptied when the app starts and
// when it closes. Your file is only read.

import { spawn, type ChildProcess } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";
import { samePath } from "../shared/output";
import { getRecipe } from "../recipes";
import { compressHevc } from "../recipes/compressHevc";
import { resolveOptions } from "../recipes/options";
import type { EncoderId, FileOptions, OptionValues, Recipe } from "../recipes/types";
import { buildWithChanges } from "../shared/cardChanges";
import type { RowChange } from "../shared/commandRows";
import { TOOL_COLORS } from "../shared/customTools";
import { friendlyError, logTail } from "../shared/errors";
import type { FfmpegFound } from "../shared/ipc";
import type { ProbeInfo } from "../shared/probe";
import { positionSec } from "../shared/progress";
import {
  EMPTY_SAMPLE_VIEW,
  FIRST_AT,
  SECOND_AT,
  addSample,
  addSpot,
  declaredVfr,
  frameArgs,
  cleanPreset,
  frameKey,
  sampleLabel,
  type SamplePreset,
  frameTimes,
  readVideoInfo,
  videoInfoArgs,
  isHdrTransfer,
  lastPosition,
  allPacketsArgs,
  parseStartTime,
  shiftPackets,
  startTimeArgs,
  bytesBetween,
  chipLabels,
  estimate,
  estimateText,
  packetScanArgs,
  parsePackets,
  parseStreamPackets,
  pickSpot,
  planAnotherSpot,
  planNewSample,
  readStillLog,
  removeSample,
  sampleArgs,
  settingsParts,
  soundBytesPerSec,
  spotCandidates,
  spotsText,
  stillCheckArgs,
  totalBytes,
  type FrameSide,
  type Letter,
  type Packet,
  type SampleFrameResult,
  type SampleRequest,
  type SampleSet,
  type SampleStartResult,
  type SampleView,
  type Spot,
  type SpotMeasure,
  type StillCheck,
} from "../shared/sample";
import { runFfmpeg, type RunHandle } from "./engine/runner";

/** Your file, read once per file: packets per stream (for the ratio) and which streams are which. */
interface SourceScan {
  key: string;
  video: Packet[];
  all: Packet[];
  /** Bytes per audio track position (0 = first audio track). */
  audioBytes: number[];
}

/** One sample to make (a new one, or another spot for one). */
interface Job {
  letter: Letter;
  jobArgs: string[];
  ext: string;
  made: MadeWith;
  /** Spots this sample already has (another spot stays off them). */
  taken: Spot[];
}

/** How each sample was made, to make "another spot" with the same settings. */
interface MadeWith {
  /** The user's preset these exact settings came from (named in the caption), or null. */
  preset: SamplePreset | null;
  options: OptionValues;
  changes: RowChange[];
  fileOptions?: FileOptions;
}

class Cancelled extends Error {}

/** What a new sample replaces, kept until it is made. */
interface Pending {
  discard: string[];
  /** Another file: the old samples' settings go too. */
  fresh: boolean;
}

/** Pictures kept for Compare: about 8 timeline steps × 3 sides. */
const FRAME_CACHE = 24;

export class SampleRunner {
  private set: SampleSet | null = null;
  private fileId: string | null = null;
  private probe: ProbeInfo | null = null;
  private madeWith = new Map<Letter, MadeWith>();
  private running: SampleView["running"] = null;
  private message: string | null = null;
  private error: string | null = null;
  private errorTail: string | null = null;
  private handle: RunHandle | null = null;
  private cancelled = false;
  /** Rejects with Cancelled when Cancel is pressed during this run (new per run). */
  private cancelSignal: Promise<never> = new Promise<never>(() => {});
  private triggerCancel: () => void = () => {};
  /** ffprobe runs in flight (Cancel stops them). */
  private probes = new Set<ChildProcess>();
  private scan: { key: string; promise: Promise<SourceScan> } | null = null;
  private counter = 0;
  /** Pictures already pulled (newest last), shared while one is being made. */
  private frames = new Map<string, Promise<SampleFrameResult>>();
  /** Is this file HDR (its first video stream's transfer is PQ or HLG)? */
  /** Each file's video start and transfer (ffprobe, asked once per file). */
  private videoOf = new Map<string, Promise<{ offset: number; transfer: string }>>();
  private lastEmit = 0;
  private emitTimer: NodeJS.Timeout | undefined;

  constructor(
    private dir: () => string,
    private getFfmpeg: () => FfmpegFound | null,
    private getEncoders: () => Set<EncoderId>,
    /** True while the queue has work: a sample would compete with it for the CPU/GPU. */
    private queueBusy: () => boolean,
    /** Tool cards with advanced changes run only once their final command was confirmed. */
    private cardTrusted: (recipe: Recipe, options: OptionValues, changes: RowChange[]) => boolean,
    private onChange: (view: SampleView) => void,
  ) {}

  // ---------- what the window sees ----------

  view(): SampleView {
    if (!this.set && !this.running && !this.error) return { ...EMPTY_SAMPLE_VIEW, message: this.message };
    const recipe = compressHevc;
    const labels = this.set ? chipLabels(recipe, this.set.samples) : ({} as Record<Letter, string>);
    const dur = this.probe?.durationSec ?? null;
    const fileBytes = this.probe?.sizeBytes ?? 0;
    const first = this.set?.samples.find((s) => s.letter === "A") ?? this.set?.samples[0];
    return {
      running: this.running,
      compare: first
        ? { spot: first.spots[0].spot, hdr: this.probe?.video?.hdr === true, vfr: declaredVfr(this.probe), fileBytes, width: this.probe?.video?.width ?? null, height: this.probe?.video?.height ?? null }
        : null,
      fileId: this.fileId,
      fileName: this.set ? path.basename(this.set.filePath) : this.running?.fileName ?? null,
      samples: (this.set?.samples ?? []).map((s) => {
        const another = planAnotherSpot(this.set!, s.letter, dur);
        const e = s.estimate;
        return {
          letter: s.letter,
          label: sampleLabel(labels[s.letter] ?? "", s.preset),
          preset: s.preset ?? null,
          bytes: s.spots.reduce((a, x) => a + x.sampleBytes, 0),
          spots: s.spots.map((x) => x.spot),
          estimate: e ? { ...estimateText(e, fileBytes, "spot" in another), bytes: e.bytes, exact: e.exact } : null,
          spotsText: spotsText(s.spots),
          perSpot: s.spots.map((x) => ({ len: x.spot.len, sourceBytes: x.sourceBytes, sampleBytes: x.sampleBytes })),
          another: "spot" in another ? { ok: true as const } : { ok: false as const, reason: another.reason },
        };
      }),
      message: this.message,
      error: this.error,
      errorTail: this.errorTail,
    };
  }

  private emit(now: boolean): void {
    const send = () => {
      this.lastEmit = Date.now();
      this.emitTimer = undefined;
      this.onChange(this.view());
    };
    if (now) {
      clearTimeout(this.emitTimer);
      send();
    } else if (!this.emitTimer) this.emitTimer = setTimeout(send, Math.max(0, 250 - (Date.now() - this.lastEmit)));
  }

  isRunning(): boolean {
    return this.running !== null;
  }

  // ---------- actions ----------

  cancel(): void {
    if (!this.running) return;
    this.cancelled = true;
    this.handle?.cancel();
    // Measuring: stop the ffprobe runs and wake whatever is waiting for them, at once.
    this.probes.forEach((c) => c.kill());
    this.triggerCancel();
  }

  /** Waits for `p`, but gives up the moment Cancel is pressed. */
  private guard<T>(p: Promise<T>): Promise<T> {
    return Promise.race([p, this.cancelSignal]);
  }

  /** A chip's ×: the sample and its files go. */
  remove(letter: Letter): void {
    if (!this.set || this.running) return;
    const r = removeSample(this.set, letter);
    this.set = r.set;
    this.madeWith.delete(letter);
    r.discard.forEach(removeQuietly);
    if (!this.set) this.fileId = null;
    this.message = null;
    this.emit(true);
  }

  /** Empties the samples folder (app start and close). Only our own folder. */
  clearFolder(): void {
    try {
      fs.rmSync(this.dir(), { recursive: true, force: true });
    } catch {
      /* a file still open: it goes next time */
    }
  }

  async start(req: SampleRequest): Promise<SampleStartResult> {
    if (this.running) return { ok: false, message: "A sample is being made already." };
    const ff = this.getFfmpeg();
    if (!ff) return { ok: false, message: "FFmpeg is not set up. Open Settings to locate ffmpeg.exe." };
    if (this.queueBusy()) return { ok: false, message: "Wait for the batch to finish, then sample." };
    const recipe = getRecipe(req.recipeId);
    if (!recipe || recipe.id !== compressHevc.id) return { ok: false, message: "Sample works in Shrink only for now." };
    const probe = req.file.probe;
    if (!probe?.video) return { ok: false, message: "Sample shows pictures; this file has no video." };

    // "Sample another spot" refines the samples on screen, each with its own settings (decisions
    // 8, 12); a new sample uses the settings on screen.
    const anotherLetters = req.another === undefined ? [] : Array.isArray(req.another) ? req.another : [req.another];
    if (anotherLetters.length && (!this.set || !samePath(this.set.filePath, req.file.path))) return { ok: false, message: "That sample is gone." };
    const want: { letter: Letter | null; made: MadeWith }[] = anotherLetters.length
      ? anotherLetters.map((l) => ({ letter: l, made: this.madeWith.get(l)! }))
      : [{ letter: null, made: { preset: cleanPreset(req.preset, TOOL_COLORS), options: req.options, changes: req.changes ?? [], fileOptions: req.file.fileOptions } }];
    if (want.some((w) => !w.made)) return { ok: false, message: "That sample is gone." };

    const jobs: Job[] = [];
    for (const w of want) {
      const options = resolveOptions(recipe, w.made.options);
      const enc = options.encoder as EncoderId | undefined;
      if (enc && !this.getEncoders().has(enc)) {
        return { ok: false, message: "GPU encoding isn't available on this PC. Use CPU instead, or test the GPU again in Settings.", fix: { label: "Use CPU", set: { encoder: "cpu" } } };
      }
      if (w.made.changes.length && !this.cardTrusted(recipe, options, w.made.changes)) return { ok: false, message: "Confirm the advanced changes first (only run commands you understand or trust)." };
      const spec = buildWithChanges(recipe, { path: req.file.path, fileOptions: w.made.fileOptions }, options, probe, w.made.changes)[0];
      if (!spec || spec.nothing) return { ok: false, message: spec?.nothing ?? "There is nothing to sample in this file." };
      if (spec.needs?.length) return { ok: false, message: `Choose ${spec.needs.join(" and ")} for this file first.` };
      if (w.letter) {
        const plan = planAnotherSpot(this.set!, w.letter, probe.durationSec);
        if (!("spot" in plan)) return { ok: false, message: plan.reason };
      }
      jobs.push({
        letter: w.letter ?? "A",
        jobArgs: spec.args,
        ext: spec.output.ext,
        made: { preset: w.made.preset, options, changes: w.made.changes, fileOptions: w.made.fileOptions },
        taken: w.letter ? this.set!.samples.find((s) => s.letter === w.letter)!.spots.map((s) => s.spot) : [],
      });
    }

    // A new sample: which letter, and where (decisions 3, 7, 9).
    let fixedSpot: Spot | null = null;
    // The samples a new one replaces stay (files, chips, settings) until it is made: a cancelled or
    // failed sample must not cost you the ones you had (review C5).
    const pending: Pending = { discard: [], fresh: false };
    if (!anotherLetters.length) {
      const plan = planNewSample(this.set, req.file.path);
      pending.discard = plan.discard;
      // Another file starts over with a new A (decision 9); a third sample replaces B and A stays
      // the reference (decision 7): addSample does the replacing once the new one is measured.
      pending.fresh = !!this.set && !samePath(this.set.filePath, req.file.path);
      jobs[0].letter = plan.letter;
      fixedSpot = plan.spot;
    } else {
      // A second spot that another sample already has is reused (no check), so every sample's
      // Spot 2 is the same moment and the spot switch can show them side by side.
      fixedSpot = this.set!.samples.find((s) => s.spots.length > 1)?.spots[1].spot ?? null;
    }

    const before = { fileId: this.fileId, probe: this.probe };
    this.fileId = req.file.fileId;
    this.probe = probe;
    this.message = null;
    this.error = null;
    this.errorTail = null;
    this.cancelled = false;
    this.cancelSignal = new Promise<never>((_, reject) => (this.triggerCancel = () => reject(new Cancelled())));
    this.cancelSignal.catch(() => {});
    this.running = {
      fileId: req.file.fileId,
      fileName: path.basename(req.file.path),
      letter: jobs[0].letter,
      another: anotherLetters.length > 0,
      phase: "check",
      spot: fixedSpot,
      settings: settingsParts(recipe, jobs[0].made.options).join(" · "),
      percent: null,
      remainingSec: null,
    };
    this.emit(true);
    // The rest runs in the background; the window follows it through the updates.
    void this.make(ff, req.file.path, probe, jobs, fixedSpot, anotherLetters.length > 0, pending, before);
    return { ok: true };
  }

  // ---------- pictures for Compare (1c) ----------

  /**
   * One picture at `pos` seconds into the spot, from your file or a sample, as a PNG data URL. The
   * same moment on every side (your file at the spot's start + pos); an HDR side is tone-mapped with
   * the same chain. Pulled on demand and kept (the newest FRAME_CACHE).
   */
  frame(side: FrameSide, pos: number, spotIndex = 0): Promise<SampleFrameResult> {
    const ff = this.getFfmpeg();
    const set = this.set;
    if (!ff) return Promise.resolve({ ok: false, message: "FFmpeg is not set up." });
    if (!set || !set.samples.length) return Promise.resolve({ ok: false, message: "There is no sample." });
    // The spot switch (owner, 2026-11-26): Spot 1 is the one every sample was made at; Spot 2 is
    // shared too (another spot reuses an existing second spot).
    const entry = side === "file" ? null : set.samples.find((s) => s.letter === side);
    if (side !== "file" && !entry) return Promise.resolve({ ok: false, message: `Sample ${side} is gone.` });
    const owner = entry ?? set.samples.find((s) => s.letter === "A" && s.spots[spotIndex]) ?? set.samples.find((s) => s.spots[spotIndex]);
    if (!owner?.spots[spotIndex]) return Promise.resolve({ ok: false, message: `${entry ? `Sample ${side}` : "No sample"} has no spot ${spotIndex + 1}.` });
    const spot = owner.spots[spotIndex].spot;
    const at = Math.min(Math.max(0, pos), lastPosition(spot.len));
    const file = entry ? entry.files[spotIndex] : set.filePath;
    return (async (): Promise<SampleFrameResult> => {
      // The same moment on both sides, even when the sample's video starts later in its own file
      // (Keep original sound: the copied audio starts at the keyframe before the spot).
      const [fileVideo, sampleVideo] = await Promise.all([
        this.videoInfo(ff.ffprobePath, set.filePath),
        entry ? this.videoInfo(ff.ffprobePath, file) : null,
      ]);
      const t = frameTimes(spot, at, { file: fileVideo.offset, sample: sampleVideo?.offset ?? 0 });
      const atSec = entry ? t.sampleAt : t.fileAt;
      // Keyed by the sample's own run, file, spot and settings: never by its letter.
      const key = frameKey(set.filePath, entry ? { run: entry.run, file, spot, options: entry.options } : null, atSec);
      return this.cachedFrame(key, async () => {
        const tonemap = entry ? isHdrTransfer(sampleVideo!.transfer) : this.probe?.video?.hdr === true;
        const png = await this.binaryOut(ff.ffmpegPath, frameArgs(file, atSec, tonemap));
        if (!png.length) return { ok: false, message: "FFmpeg gave no picture at this moment." };
        return { ok: true, dataUrl: `data:image/png;base64,${png.toString("base64")}`, atSec, tonemapped: tonemap };
      });
    })().catch((err: Error): SampleFrameResult => ({ ok: false, message: err.message }));
  }

  /** The newest FRAME_CACHE pictures; one being made is shared; a failed pull is not kept. */
  private cachedFrame(key: string, make: () => Promise<SampleFrameResult>): Promise<SampleFrameResult> {
    const cached = this.frames.get(key);
    if (cached) {
      this.frames.delete(key); // move to newest
      this.frames.set(key, cached);
      return cached;
    }
    const promise = make().catch((err: Error): SampleFrameResult => ({ ok: false, message: err.message }));
    this.frames.set(key, promise);
    void promise.then((r) => !r.ok && this.frames.get(key) === promise && this.frames.delete(key));
    while (this.frames.size > FRAME_CACHE) this.frames.delete(this.frames.keys().next().value!);
    return promise;
  }

  /** A file's video start (and, for a sample, its transfer: HDR or not), asked once per file. */
  private videoInfo(ffprobePath: string, file: string): Promise<{ offset: number; transfer: string }> {
    let p = this.videoOf.get(file);
    if (!p) {
      p = this.probeOut(ffprobePath, videoInfoArgs(file))
        .then(readVideoInfo)
        .catch(() => ({ offset: 0, transfer: "" }));
      this.videoOf.set(file, p);
    }
    return p;
  }

  /** Runs FFmpeg and returns what it wrote to stdout (a PNG). */
  private binaryOut(ffmpegPath: string, args: string[]): Promise<Buffer> {
    return new Promise((resolve, reject) => {
      const child = spawn(ffmpegPath, args, { windowsHide: true });
      const chunks: Buffer[] = [];
      let err = "";
      child.stdout.on("data", (c: Buffer) => chunks.push(c));
      child.stderr.on("data", (c: Buffer) => (err += c.toString()));
      child.on("error", reject);
      child.on("close", (code) => (code === 0 ? resolve(Buffer.concat(chunks)) : reject(new Error(friendlyError(err, code)))));
    });
  }

  // ---------- the work ----------

  /**
   * Makes the samples in `jobs`, one after another: a new sample (one job), or "another spot" for
   * each sample on screen. The first job's spot is checked for black/still pictures (unless fixed:
   * B goes at A's spot); the next jobs use the same spot, so A and B stay comparable (decision 12).
   */
  private async make(ff: FfmpegFound, input: string, probe: ProbeInfo, jobs: Job[], fixedSpot: Spot | null, another: boolean, pending: Pending, before: { fileId: string | null; probe: ProbeInfo | null }): Promise<void> {
    let out: string | null = null;
    try {
      const dur = probe.durationSec;
      // Your file's packets are read while the sample encodes (one read of the file).
      const scan = this.sourceScan(ff.ffprobePath, input);
      scan.catch(() => {}); // awaited below; a failure there is reported then
      let spot = fixedSpot;
      for (const job of jobs) {
        const letter = job.letter;
        this.running = { ...this.running!, letter, settings: settingsParts(compressHevc, job.made.options).join(" · "), phase: "check", percent: null, remainingSec: null, spot };

        // 1. Where (first job only): the black/still check, moving on with a message.
        if (!spot) {
          const candidates = spotCandidates(dur, another ? SECOND_AT : FIRST_AT, job.taken);
          if (!candidates.length) throw new Error("There is no room for another spot in this file.");
          const checks: StillCheck[] = [];
          for (;;) {
            const pick = pickSpot(candidates, checks);
            if (pick.done) {
              spot = pick.spot;
              this.message = pick.message;
              break;
            }
            this.running = { ...this.running!, phase: "check", spot: pick.next, percent: null };
            this.emit(true);
            if (pick.next.whole) {
              checks.push({ blackSec: 0, frozenSec: 0, stillSec: 0, mostly: null }); // the whole file: nowhere else to go
              continue;
            }
            checks.push(readStillLog(await this.ffmpegLog(ff.ffmpegPath, stillCheckArgs(input, pick.next)), pick.next));
          }
        }
        const at: Spot = spot!;

        // 2. The sample: the job's exact arguments + -ss before -i and -t before the output.
        const dir = this.dir();
        fs.mkdirSync(dir, { recursive: true });
        const stem = path.basename(input, path.extname(input)).slice(0, 80);
        do out = path.join(dir, `${letter}-${++this.counter} ${stem}.${job.ext}`);
        while (fs.existsSync(out));
        this.running = { ...this.running!, phase: "encode", spot: at, percent: 0 };
        this.emit(true);
        const started = Date.now();
        const video = probe.video ? { fps: probe.video.fps, frames: null } : null;
        this.handle = runFfmpeg(ff.ffmpegPath, sampleArgs(job.jobArgs, at, out), (u) => {
          const pos = positionSec(u, video, at.len);
          if (pos === null || !this.running) return;
          const done = Math.min(at.len, Math.max(0, pos));
          const elapsed = (Date.now() - started) / 1000;
          this.running = { ...this.running, percent: (done / at.len) * 100, remainingSec: elapsed > 2 && done > 0 ? ((at.len - done) * elapsed) / done : null };
          this.emit(false);
        });
        const result = await this.handle.done;
        this.handle = null;
        if (result.cancelled || this.cancelled) throw new Cancelled();
        if (result.spawnError) throw new Error(`ffmpeg.exe could not be started: ${result.spawnError}`);
        if (result.code !== 0 || !fs.existsSync(out)) {
          this.errorTail = logTail(result.log);
          throw new Error(friendlyError(result.log, result.code));
        }

        // 3. Measure the sample and the same stretch of your file.
        this.running = { ...this.running!, phase: "measure", percent: 100, remainingSec: null };
        this.emit(true);
        // Each wait can be cut short by Cancel (guard), and Cancel also stops the ffprobe runs.
        const src = await this.guard(scan);
        if (this.cancelled) throw new Cancelled();
        const sampleVideo = parsePackets(await this.guard(this.probeOut(ff.ffprobePath, packetScanArgs(out, "v:0"))));
        const sampleAudio = parsePackets(await this.guard(this.probeOut(ff.ffprobePath, packetScanArgs(out, "a"))));
        const end = at.start + at.len;
        const measure: SpotMeasure = {
          spot: at,
          sourceVideoBytes: at.whole ? totalBytes(src.video) : bytesBetween(src.video, at.start, end),
          sourceBytes: at.whole ? totalBytes(src.all) : bytesBetween(src.all, at.start, end),
          sampleVideoBytes: totalBytes(sampleVideo),
          sampleAudioBytes: totalBytes(sampleAudio),
          sampleBytes: fs.statSync(out).size,
        };
        if (another && this.set) this.set = addSpot(this.set, letter, measure, out);
        else {
          // Only now do the samples this one replaces go.
          pending.discard.forEach(removeQuietly);
          pending.discard = [];
          if (pending.fresh) {
            this.madeWith.clear();
            pending.fresh = false;
          }
          this.set = addSample(this.set, input, { letter, run: this.counter, preset: job.made.preset, options: job.made.options, spots: [measure], files: [out] });
        }
        this.madeWith.set(letter, job.made);
        out = null; // kept: it belongs to the sample now

        // 4. The estimate, from all of this sample's spots.
        const entry = this.set.samples.find((s) => s.letter === letter)!;
        const sound = dur ? soundBytesPerSec(job.jobArgs, probe.audio.length, (t) => (src.audioBytes[t] !== undefined ? src.audioBytes[t] / dur : null)) : null;
        entry.estimate = estimate({
          durationSec: dur,
          fileBytes: probe.sizeBytes ?? fs.statSync(input).size,
          sourceVideoBytes: totalBytes(src.video),
          soundBytesPerSec: sound,
          spots: entry.spots,
        });
        this.emit(true);
      }
      this.running = null;
      this.emit(true);
    } catch (err) {
      this.handle = null;
      if (out) removeQuietly(out);
      const cancelled = err instanceof Cancelled || this.cancelled;
      this.running = null;
      this.error = cancelled ? null : (err as Error).message;
      if (!this.set) {
        this.fileId = null;
      } else {
        // The samples you had are still on screen: show them for their own file again.
        this.fileId = before.fileId;
        this.probe = before.probe;
      }
      this.emit(true);
    }
  }

  /** Your file's packets, read once per file (kept while it is the sampled file). */
  private sourceScan(ffprobePath: string, input: string): Promise<SourceScan> {
    let key = input;
    try {
      const st = fs.statSync(input);
      key = `${input.toLowerCase()}|${st.size}|${st.mtimeMs}`;
    } catch {
      /* the encode will report a missing file */
    }
    if (this.scan?.key === key) return this.scan.promise;
    const promise = (async (): Promise<SourceScan> => {
      const streams = JSON.parse(await this.probeOut(ffprobePath, ["-v", "error", "-show_entries", "stream=index,codec_type:stream_disposition=attached_pic", "-of", "json", input])).streams as {
        index: number;
        codec_type: string;
        disposition?: { attached_pic?: number };
      }[];
      const videoIndex = streams.find((s) => s.codec_type === "video" && !s.disposition?.attached_pic)?.index;
      const audioIndexes = streams.filter((s) => s.codec_type === "audio").map((s) => s.index);
      const byStream = parseStreamPackets(await this.probeOut(ffprobePath, allPacketsArgs(input)));
      // Spots are counted from the start of the file; packets carry the file's own clock (C3).
      const startSec = parseStartTime(await this.probeOut(ffprobePath, startTimeArgs(input)));
      return {
        key,
        video: videoIndex === undefined ? [] : shiftPackets(byStream.get(videoIndex) ?? [], startSec),
        all: shiftPackets([...byStream.values()].flat(), startSec),
        audioBytes: audioIndexes.map((i) => totalBytes(byStream.get(i) ?? [])),
      };
    })();
    this.scan = { key, promise };
    promise.catch(() => {
      if (this.scan?.promise === promise) this.scan = null;
    });
    return promise;
  }

  /** Runs FFmpeg for its log only (the black/still check); cancellable. */
  private async ffmpegLog(ffmpegPath: string, args: string[]): Promise<string> {
    this.handle = runFfmpeg(ffmpegPath, args, () => {});
    const r = await this.handle.done;
    this.handle = null;
    if (r.cancelled || this.cancelled) throw new Cancelled();
    if (r.spawnError) throw new Error(`ffmpeg.exe could not be started: ${r.spawnError}`);
    return r.log;
  }

  /** Runs ffprobe and returns what it printed. */
  private probeOut(ffprobePath: string, args: string[]): Promise<string> {
    return new Promise((resolve, reject) => {
      const child = spawn(ffprobePath, args, { windowsHide: true });
      this.probes.add(child);
      const chunks: Buffer[] = [];
      let err = "";
      child.stdout.on("data", (c: Buffer) => chunks.push(c));
      child.stderr.on("data", (c: Buffer) => (err += c.toString()));
      child.on("error", (e) => {
        this.probes.delete(child);
        reject(e);
      });
      child.on("close", (code) => (this.probes.delete(child), code === 0 ? resolve(Buffer.concat(chunks).toString("utf8")) : reject(new Error(`ffprobe could not read the file: ${err.trim().split(/\r?\n/).pop() ?? code}`))));
    });
  }
}

function removeQuietly(p: string): void {
  try {
    fs.rmSync(p, { force: true });
  } catch {
    /* still open; the folder is emptied when the app closes */
  }
}
