// Engine: ffprobe details and small preview frames, cached per file.

import { execFile } from "node:child_process";
import * as fs from "node:fs";
import { parseProbe, type ProbeInfo } from "../../shared/probe";
import { webpAnimation, webpProbe, withWebpAnimation, type WebpAnimation } from "../../shared/webpAnim";

/** Lets only `limit` tasks run at once, so adding 200 files does not start 200 processes. */
function limiter(limit: number) {
  let active = 0;
  const waiting: (() => void)[] = [];
  return async function run<T>(task: () => Promise<T>): Promise<T> {
    if (active >= limit) await new Promise<void>((r) => waiting.push(r));
    active++;
    try {
      return await task();
    } finally {
      active--;
      waiting.shift()?.();
    }
  };
}

const probeLimit = limiter(3);
const thumbLimit = limiter(2);

function cacheKey(file: string): string {
  try {
    const st = fs.statSync(file);
    return `${file}|${st.size}|${st.mtimeMs}`;
  } catch {
    return file;
  }
}

const probeCache = new Map<string, ProbeInfo>();
const thumbCache = new Map<string, string | null>();

/**
 * Average bitrate of one audio track, measured from packet sizes in three 20-second stretches
 * (10%, 50%, 80% of the file). Used when the file does not record it (e.g. Opus in MKV), so
 * "Surround, smaller" never encodes above the source. Reads only ~60 s of packets: fast.
 */
function measureAudioBitrate(ffprobePath: string, file: string, audioIndex: number, durationSec: number | null): Promise<number | null> {
  const d = durationSec ?? 0;
  const intervals = d > 90 ? [0.1, 0.5, 0.8].map((f) => `${Math.floor(d * f)}%+20`).join(",") : "%+60";
  return new Promise((resolve) => {
    execFile(
      ffprobePath,
      ["-v", "error", "-select_streams", `a:${audioIndex}`, "-read_intervals", intervals, "-show_entries", "packet=size,duration_time", "-of", "json", file],
      { windowsHide: true, maxBuffer: 32 * 1024 * 1024, timeout: 30000 },
      (err, stdout) => {
        if (err) return resolve(null);
        try {
          const packets: { size?: string; duration_time?: string }[] = JSON.parse(stdout).packets ?? [];
          const bytes = packets.reduce((s, p) => s + Number(p.size ?? 0), 0);
          const secs = packets.reduce((s, p) => s + Number(p.duration_time ?? 0), 0);
          resolve(secs > 5 && bytes > 0 ? (bytes * 8) / secs : null);
        } catch {
          resolve(null);
        }
      },
    );
  });
}

/** An animated WebP according to the file itself; null for anything else, a still WebP or a damaged one. */
export function animatedWebp(file: string): WebpAnimation | null {
  if (!/\.webp$/i.test(file)) return null;
  try {
    return webpAnimation(fs.readFileSync(file));
  } catch {
    return null;
  }
}

/** Change loop count needs no FFmpeg (docs/36): a WebP described from its own bytes. Throws when it is damaged. */
export function probeWebpItself(file: string): ProbeInfo {
  const b = fs.readFileSync(file);
  let animated: WebpAnimation | null;
  try {
    animated = webpAnimation(b);
  } catch {
    throw new Error("it looks damaged or incomplete.");
  }
  return webpProbe(b.length, animated);
}

export function probeFile(ffprobePath: string, file: string): Promise<ProbeInfo> {
  const key = `${ffprobePath}|${cacheKey(file)}`; // another FFmpeg may read more (docs/36)
  const hit = probeCache.get(key);
  if (hit) return Promise.resolve(hit);
  return probeLimit(
    () =>
      new Promise<ProbeInfo>((resolve, reject) => {
        execFile(
          ffprobePath,
          ["-v", "error", "-show_format", "-show_streams", "-show_chapters", "-of", "json", file],
          { windowsHide: true, maxBuffer: 32 * 1024 * 1024, timeout: 60000 },
          (err, stdout, stderr) => {
            const webp = animatedWebp(file);
            if (err && webp) return resolve(probeWebpItself(file));
            if (err) return reject(new Error((stderr || err.message).trim().split(/\r?\n/).pop() || "ffprobe failed"));
            let info: ProbeInfo;
            try {
              info = parseProbe(JSON.parse(stdout));
              if (webp) info = withWebpAnimation(info, webp);
            } catch {
              return reject(new Error("ffprobe gave output the app could not read"));
            }
            void (async () => {
              for (const t of info.audio) {
                if ((t.channels ?? 0) > 2 && t.bitRate === null) {
                  t.bitRate = await measureAudioBitrate(ffprobePath, file, t.index, info.durationSec);
                  t.bitRateMeasured = t.bitRate !== null;
                }
              }
              probeCache.set(key, info);
              resolve(info);
            })();
          },
        );
      }),
  );
}

export function thumbnail(ffmpegPath: string, file: string, durationSec: number | null): Promise<string | null> {
  const key = `${ffmpegPath}|${cacheKey(file)}`;
  if (thumbCache.has(key)) return Promise.resolve(thumbCache.get(key)!);
  // A frame a little way in, so it is not a black opening frame.
  const at = durationSec && durationSec > 2 ? Math.min(durationSec * 0.15, 120) : 0;
  return thumbLimit(
    () =>
      new Promise<string | null>((resolve) => {
        execFile(
          ffmpegPath,
          [
            "-hide_banner", "-v", "error", "-nostdin",
            // No -ss at all for 0: a single picture (JPEG) gives no frame at all with "-ss 0.00".
            ...(at > 0 ? ["-ss", at.toFixed(2)] : []), "-i", file,
            "-map", "0:v:0", "-frames:v", "1",
            "-vf", "scale=240:-2", "-f", "image2pipe", "-c:v", "mjpeg", "-q:v", "5", "pipe:1",
          ],
          { windowsHide: true, encoding: "buffer", maxBuffer: 4 * 1024 * 1024, timeout: 30000 },
          (err, stdout) => {
            const url = !err && stdout.length > 0 ? `data:image/jpeg;base64,${stdout.toString("base64")}` : null;
            thumbCache.set(key, url);
            resolve(url);
          },
        );
      }),
  );
}
