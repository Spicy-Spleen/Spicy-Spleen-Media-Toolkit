// Inspect, the part that touches the disk and runs FFmpeg: file dates, the start of the file,
// the deep scan (one FFmpeg pass with analysis filters, output to null) and saving reports.
// The reading of all that is in src/shared/inspect.ts.

import { execFile } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import {
  buildFindings,
  buildSuggestions,
  dateClues,
  deepScanArgs,
  findEncoderSettings,
  mp4Layout,
  packetArgs,
  packetStats,
  parseDeepLog,
  reportText,
  SPECTRUM,
  spectrumArgs,
  spectrumCeiling,
  type DeepResult,
  type FsDates,
  type InspectReport,
} from "../shared/inspect";
import { runFfmpeg, type RunHandle } from "./engine/runner";

export interface Tools {
  ffmpegPath: string;
  ffprobePath: string;
}

const HEAD_BYTES = 8 * 1024 * 1024;

/** Like Python's datetime.fromtimestamp(t).astimezone().isoformat(): local time with its offset. */
export function localIso(d: Date): string {
  const off = -d.getTimezoneOffset();
  const pad = (n: number, w = 2) => String(Math.trunc(Math.abs(n))).padStart(w, "0");
  const local = new Date(d.getTime() + off * 60000).toISOString().replace("Z", "");
  return `${local.slice(0, 23)}${off >= 0 ? "+" : "-"}${pad(off / 60)}:${pad(off % 60)}`;
}

function ffprobeJson(ffprobe: string, args: string[], maxBuffer = 64 * 1024 * 1024): Promise<string> {
  return new Promise((resolve, reject) =>
    execFile(ffprobe, args, { windowsHide: true, maxBuffer, timeout: 10 * 60000 }, (err, stdout, stderr) =>
      err ? reject(new Error(String(stderr || err.message).trim())) : resolve(stdout),
    ),
  );
}

/** The quick part: ffprobe, file dates, the start of the file. Takes a second or two. */
export async function quickInspect(t: Tools, file: string): Promise<{ report: InspectReport; probeJson: string }> {
  const probeJson = await ffprobeJson(t.ffprobePath, ["-v", "error", "-show_format", "-show_streams", "-show_chapters", "-of", "json", file]);
  const probe = JSON.parse(probeJson);
  const st = fs.statSync(file);
  const dates: FsDates = { created: localIso(st.birthtime), modified: localIso(st.mtime), accessed: localIso(st.atime) };

  const fd = fs.openSync(file, "r");
  let head: Uint8Array;
  let layout: "faststart" | "end" | null;
  try {
    const buf = Buffer.alloc(Math.min(HEAD_BYTES, st.size));
    fs.readSync(fd, buf, 0, buf.length, 0);
    head = buf;
    layout = mp4Layout(st.size, (offset, length) => {
      const b = Buffer.alloc(length);
      const n = fs.readSync(fd, b, 0, length, offset);
      return b.subarray(0, n);
    });
  } finally {
    fs.closeSync(fd);
  }

  const base = {
    version: 1 as const,
    generated: localIso(new Date()),
    file: { name: path.basename(file), path: path.resolve(file), sizeBytes: st.size, dates },
    probe,
    head: { encoderSettings: findEncoderSettings(head), mp4Layout: layout },
    dateClues: dateClues(probe),
    deep: null,
  };
  return { report: finish(base), probeJson };
}

function finish(base: Omit<InspectReport, "findings" | "suggestions">): InspectReport {
  const findings = buildFindings(base);
  return { ...base, findings, suggestions: buildSuggestions({ ...base, findings }) };
}

export interface DeepProgress {
  percent: number | null;
  stage: string;
}

/**
 * The deep scan: reads the whole file once with the analysis filters, then the video packet
 * list (bitrate graph, keyframes). The spectrum picture is saved as `spectrumPng`.
 */
export function deepInspect(
  t: Tools,
  report: InspectReport,
  spectrumPng: string,
  onProgress: (p: DeepProgress) => void,
): { cancel: () => void; done: Promise<InspectReport | null> } {
  const file = report.file.path;
  const streams: any[] = report.probe?.streams ?? [];
  const video = streams.find((s) => s.codec_type === "video" && !s.disposition?.attached_pic);
  const audio = streams.find((s) => s.codec_type === "audio");
  const duration = Number(report.probe?.format?.duration) || null;
  const gray = path.join(os.tmpdir(), `spicyspleen-spectrum-${process.pid}-${Date.now()}.gray`);
  let handle: RunHandle | null = null;
  let cancelled = false;

  const done = (async (): Promise<InspectReport | null> => {
    if (!video && !audio) throw new Error("Nothing to analyze: no picture or sound in this file.");
    let analysed: number | null = null;
    let kept: number | null = null;
    // Keep what the parser needs; cropdetect writes a line every 30th frame, only the last matters.
    let log = "";
    let lastCrop = "";
    let partial = "";
    onProgress({ percent: 0, stage: "Watching and listening to the whole file" });
    handle = runFfmpeg(
      t.ffmpegPath,
      ["-hide_banner", "-nostats", "-progress", "pipe:1", ...deepScanArgs(file, !!video, !!audio)],
      (u) => {
        // Never backwards: FFmpeg's last report can count a different stream.
        if (u.outTimeSec !== null) analysed = Math.max(analysed ?? 0, u.outTimeSec);
        if (u.frame !== null) kept = u.frame;
        onProgress({ percent: duration && analysed !== null ? Math.min(90, (analysed / duration) * 90) : null, stage: "Watching and listening to the whole file" });
      },
      (chunk) => {
        const lines = (partial + chunk).split(/\r?\n/);
        partial = lines.pop() ?? "";
        for (const l of lines) {
          if (/Parsed_cropdetect/.test(l)) lastCrop = l;
          else if (!/Parsed_ebur128.* t: /.test(l)) log += l + "\n";
        }
      },
    );
    const result = await handle.done;
    handle = null;
    if (cancelled || result.cancelled) {
      cleanup();
      return null;
    }
    if (result.code !== 0) {
      cleanup();
      throw new Error(`The deep scan stopped: ${result.log.trim().split(/\r?\n/).slice(-3).join(" ")}`);
    }
    log += partial + "\n" + lastCrop + "\n";
    const parsed = parseDeepLog(log, audio?.channel_layout ?? null, Number(audio?.channels) || null);

    let ceilingHz: number | null = null;
    const sampleRate = Number(audio?.sample_rate) || null;
    if (audio && sampleRate) {
      onProgress({ percent: 91, stage: "Drawing the sound spectrum" });
      handle = runFfmpeg(t.ffmpegPath, ["-hide_banner", "-nostats", "-n", ...spectrumArgs(file, spectrumPng, gray)], () => {});
      const spec = await handle.done;
      handle = null;
      if (cancelled || spec.cancelled) {
        cleanup();
        return null;
      }
      try {
        if (spec.code === 0) ceilingHz = spectrumCeiling(fs.readFileSync(gray), SPECTRUM.w, SPECTRUM.h, sampleRate);
      } catch {
        /* no spectrum: leave it out */
      }
    }
    cleanup();

    let stats: ReturnType<typeof packetStats> = { bitrate: [], keyframes: null, timing: null, streamRates: {} };
    if (!cancelled) {
      onProgress({ percent: 96, stage: "Reading the bitrate, keyframes and frame timing" });
      try {
        const tb = String(video?.time_base ?? "").split("/").map(Number);
        stats = packetStats(await ffprobeJson(t.ffprobePath, packetArgs(file), 1024 * 1024 * 1024), {
          videoIndex: video ? Number(video.index) : null,
          tickSec: tb.length === 2 && tb[0] > 0 && tb[1] > 0 ? tb[0] / tb[1] : null,
          durationSec: duration,
        });
      } catch {
        /* leave the graph out */
      }
    }
    if (cancelled) return null;
    const idetTotal = parsed.idet ? parsed.idet.tff + parsed.idet.bff + parsed.idet.progressive + parsed.idet.undetermined : null;
    const deep: DeepResult = {
      ...parsed,
      analysedSec: analysed,
      frames: video ? idetTotal : null,
      keptFrames: video ? kept : null,
      ceilingHz,
      sampleRate,
      bitrate: stats.bitrate,
      keyframes: stats.keyframes,
      timing: stats.timing,
      streamRates: stats.streamRates,
      spectrumPng: audio && fs.existsSync(spectrumPng) ? spectrumPng : null,
    };
    const { findings: _f, suggestions: _s, ...base } = report;
    return finish({ ...base, generated: base.generated, deep });
  })();

  function cleanup() {
    try {
      fs.rmSync(gray, { force: true });
    } catch {
      /* our own temp file; harmless if it stays */
    }
  }

  return {
    done,
    cancel() {
      cancelled = true;
      handle?.cancel();
    },
  };
}

/** A name in the Reports folder that isn't taken yet: <stem>_Full_Report, then _2, _3... */
export function reportBase(dir: string, file: string): string {
  const stem = path.basename(file, path.extname(file));
  for (let i = 1; ; i++) {
    const base = path.join(dir, `${stem}_Full_Report${i === 1 ? "" : `_${i}`}`);
    if (![".txt", ".json", "_Spectrum.png"].some((e) => fs.existsSync(base + e))) return base;
  }
}

/**
 * Writes <base>.txt and <base>.json (the app's own report files). Since 2026-11-24 this happens
 * only when the user presses "Save report" (or turned on Settings → "Always save Inspect
 * reports"). A deep scan's spectrum picture is first made in a temporary folder; saving copies it
 * beside the report as <base>_Spectrum.png and the saved report points at that copy.
 */
export function saveReport(base: string, report: InspectReport, probeJson: string): { txt: string; json: string; report: InspectReport } {
  fs.mkdirSync(path.dirname(base), { recursive: true });
  const txt = `${base}.txt`;
  const json = `${base}.json`;
  let saved = report;
  const png = report.deep?.spectrumPng;
  const target = `${base}_Spectrum.png`;
  if (report.deep && png && path.resolve(png) !== path.resolve(target) && fs.existsSync(png)) {
    fs.copyFileSync(png, target);
    saved = { ...report, deep: { ...report.deep, spectrumPng: target } };
  }
  fs.writeFileSync(txt, reportText(saved, probeJson), "utf8");
  fs.writeFileSync(json, JSON.stringify(saved, null, 4), "utf8");
  return { txt, json, report: saved };
}
