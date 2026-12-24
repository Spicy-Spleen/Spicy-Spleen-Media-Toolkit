// File info report (replaces Video_Diagnostics.bat): the same ffprobe fields the BAT printed
// (format, streams with codec, size, pixel format, frame rate, bitrate, channels, language,
// title, disposition) laid out for reading, plus chapters and attachments. Pure, so the window,
// tests and a later command-line / AI connection (doc 04) can all use it.

import { languageName, normalizeLanguage } from "./languages";

const num = (v: unknown) => (v === undefined || v === null || v === "" || v === "N/A" ? null : Number(v));

function duration(sec: number | null): string {
  if (sec === null || !Number.isFinite(sec)) return "unknown";
  const s = Math.round(sec);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  return `${h ? h + ":" : ""}${String(m).padStart(h ? 2 : 1, "0")}:${String(s % 60).padStart(2, "0")} (${sec.toFixed(3)} s)`;
}

function size(bytes: number | null): string {
  if (bytes === null) return "unknown";
  if (bytes >= 1024 ** 3) return `${(bytes / 1024 ** 3).toFixed(2)} GB (${bytes.toLocaleString("en-US")} bytes)`;
  return `${(bytes / 1024 ** 2).toFixed(2)} MB (${bytes.toLocaleString("en-US")} bytes)`;
}

const kbps = (b: number | null) => (b === null ? null : `${Math.round(b / 1000)} kb/s`);

function rate(r: unknown): string | null {
  if (typeof r !== "string" || !r.includes("/")) return null;
  const [a, b] = r.split("/").map(Number);
  if (!a || !b) return null;
  return `${Math.round((a / b) * 1000) / 1000} fps${r !== `${a / b}/1` ? ` (${r})` : ""}`;
}

function tag(tags: Record<string, unknown> | undefined, key: string): string | null {
  if (!tags) return null;
  for (const k of Object.keys(tags)) if (k.toLowerCase() === key.toLowerCase()) return String(tags[k]);
  // mkvmerge statistics tags sometimes carry a language suffix: "BPS-eng", "NUMBER_OF_BYTES-eng".
  for (const k of Object.keys(tags)) if (k.toLowerCase().startsWith(key.toLowerCase() + "-")) return String(tags[k]);
  return null;
}

export interface StaleStatistics {
  /** Bytes the tags claim for all streams together, and the file's real size. */
  taggedBytes: number;
  fileBytes: number;
}

/**
 * mkvmerge writes "statistics tags" (BPS, NUMBER_OF_BYTES, DURATION...) per track. Tools that
 * later re-encode or copy the tracks often keep them unchanged, so they describe an earlier
 * version of the file. Caught when the tags claim more data than the whole file holds.
 */
export function staleStatistics(probe: { format?: any; streams?: any[] }): StaleStatistics | null {
  const fileBytes = num(probe.format?.size);
  if (!fileBytes) return null;
  let taggedBytes = 0;
  for (const s of probe.streams ?? []) taggedBytes += num(tag(s.tags, "NUMBER_OF_BYTES")) ?? 0;
  return taggedBytes > fileBytes * 1.05 ? { taggedBytes, fileBytes } : null;
}

export interface MeasuredRates {
  /** Stream index → measured bits per second (from the packet list). */
  [streamIndex: number]: number;
}

function language(tags: Record<string, unknown> | undefined): string | null {
  const raw = tag(tags, "language");
  if (!raw) return null;
  const code = normalizeLanguage(raw);
  if (!code) return `${raw} (no language)`;
  return code === raw ? `${languageName(code)} (${code})` : `${languageName(code)} (tagged "${raw}")`;
}

/**
 * Plain-text report. `path` is shown at the top (or only the file's name, for the report an AI gets). `measured` (from Inspect's deep scan) replaces
 * bitrates read from tags; tag bitrates that describe an earlier file are labeled as such.
 */
export function buildFileReport(json: string, path: string, measured: MeasuredRates = {}): string {
  const d = JSON.parse(json) as { format?: any; streams?: any[]; chapters?: any[] };
  const f = d.format ?? {};
  const streams = d.streams ?? [];
  const stale = staleStatistics(d);
  const lines: string[] = [];
  const row = (label: string, value: string | null | undefined) => {
    if (value !== null && value !== undefined && value !== "") lines.push(`  ${label.padEnd(16)} ${value}`);
  };

  lines.push("FILE");
  row(/[\\/]/.test(path) ? "Path" : "Name", path);
  row("Container", f.format_long_name ? `${f.format_long_name} (${f.format_name})` : f.format_name);
  row("Duration", duration(num(f.duration)));
  row("Size", size(num(f.size)));
  row("Overall bitrate", kbps(num(f.bit_rate)));
  row("Title", tag(f.tags, "title"));
  row("Streams", String(streams.length));

  const groups: [string, string][] = [["video", "VIDEO"], ["audio", "AUDIO"], ["subtitle", "SUBTITLES"], ["data", "DATA"], ["attachment", "ATTACHMENTS"]];
  for (const [type, heading] of groups) {
    const list = streams.filter((s) => s.codec_type === type);
    if (!list.length) continue;
    lines.push("", heading);
    list.forEach((s, i) => {
      const flags = Object.entries(s.disposition ?? {})
        .filter(([, v]) => v === 1)
        .map(([k]) => k.replace(/_/g, " "))
        .join(", ");
      const t = s.tags ?? {};
      if (type === "attachment") {
        lines.push(`  ${i + 1}. ${tag(t, "filename") ?? "(no name)"}  [${tag(t, "mimetype") ?? "unknown type"}]`);
        return;
      }
      lines.push(`  ${heading.charAt(0)}${heading.slice(1).toLowerCase().replace(/s$/, "")} ${i + 1} (stream #${s.index})`);
      row("Codec", s.codec_long_name ? `${s.codec_name} – ${s.codec_long_name}` : s.codec_name);
      if (type === "video") {
        row("Frame size", s.width && s.height ? `${s.width}×${s.height}` : null);
        row("Pixel format", s.pix_fmt);
        row("Frame rate", rate(s.avg_frame_rate) ?? rate(s.r_frame_rate));
        row("Frames", tag(t, "NUMBER_OF_FRAMES") ?? s.nb_frames);
      }
      if (type === "audio") {
        row("Channels", s.channels ? `${s.channels}${s.channel_layout ? ` (${s.channel_layout})` : ""}` : null);
        row("Sample rate", s.sample_rate ? `${s.sample_rate} Hz` : null);
      }
      if (type === "subtitle") row("Lines", tag(t, "NUMBER_OF_FRAMES"));
      const own = num(s.bit_rate);
      const tagged = num(tag(t, "BPS"));
      const real = measured[s.index];
      if (real !== undefined && own === null) {
        row("Bitrate", `${kbps(real)} measured${tagged !== null && Math.abs(tagged - real) > real * 0.25 ? ` (tags say ${kbps(tagged)}${stale ? ", from an earlier version of the file" : ""})` : ""}`);
      } else if (own !== null) row("Bitrate", kbps(own));
      else if (tagged !== null) row("Bitrate", stale ? `${kbps(tagged)} per old statistics tags (they describe an earlier version of this file)` : kbps(tagged));
      row("Language", language(t));
      row("Title", tag(t, "title"));
      row("Flags", flags || null);
    });
  }

  const chapters = d.chapters ?? [];
  if (chapters.length) {
    lines.push("", "CHAPTERS");
    chapters.forEach((c, i) => {
      const start = num(c.start_time);
      const at = start === null ? "?" : `${Math.floor(start / 60)}:${String(Math.floor(start % 60)).padStart(2, "0")}`;
      lines.push(`  ${String(i + 1).padStart(2)}. ${at.padStart(6)}  ${tag(c.tags, "title") ?? ""}`);
    });
  }
  return lines.join("\n");
}
