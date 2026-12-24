import { languageName } from "../../shared/languages";
import { formatBytes } from "../../shared/bytes";

export { languageName, formatBytes };

// Display helpers: sizes, durations, percentages. (formatBytes lives in shared/bytes.ts so the
// main process's Sample estimates use the same numbers as the file rows.)

/** 2592.4 → "43:12", 3725 → "1:02:05" */
export function formatDuration(sec: number | null | undefined): string {
  if (!sec || !Number.isFinite(sec)) return "";
  const s = Math.round(sec);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = s % 60;
  const mm = h ? String(m).padStart(2, "0") : String(m);
  return `${h ? h + ":" : ""}${mm}:${String(r).padStart(2, "0")}`;
}

/** "About 4 min remaining" style. */
export function formatRemaining(sec: number | null): string {
  if (sec === null || !Number.isFinite(sec)) return "Estimating time…";
  if (sec < 60) return "Less than a minute remaining";
  const min = Math.round(sec / 60);
  if (min < 90) return `About ${min} min remaining`;
  const h = Math.floor(min / 60);
  return `About ${h} h ${min % 60} min remaining`;
}

function channelLayout(ch: number | null): string {
  if (ch === 1) return "mono";
  if (ch === 2) return "2.0";
  if (ch === 6) return "5.1";
  if (ch === 8) return "7.1";
  return ch ? `${ch} ch` : "";
}

export interface TrackLike {
  index: number;
  codec: string;
  language: string | null;
  title: string | null;
  channels?: number | null;
  channelLayout?: string | null;
  bitRate?: number | null;
  bitRateMeasured?: boolean;
  lines?: number | null;
  signsOnly?: boolean;
  imageBased?: boolean;
}

/**
 * Title and language shown separately and labelled, since they can disagree (a track titled
 * "Subtitles" may be tagged Japanese because it goes with the Japanese audio):
 * "Track 2 · title “Subtitles [OZC]” · tagged Japanese · ASS · 224 lines"
 * "Track 1 · title “English 5.1 Surround (Opus 192kbps)” · tagged English · OPUS 5.1 · 192 kb/s"
 */
export function trackLabel(t: TrackLike): string {
  const codec = t.codec.toUpperCase().replace("HDMV_PGS_SUBTITLE", "PGS").replace("DVD_SUBTITLE", "DVD").replace("PCM_", "PCM ");
  const layout = t.channelLayout ?? channelLayout(t.channels ?? null);
  const lang = languageName(t.language);
  return [
    `Track ${t.index + 1}`,
    t.title ? `title “${t.title}”` : "no title",
    lang ? `tagged ${lang}` : "no language tag",
    [codec, layout].filter(Boolean).join(" "),
    t.bitRate ? `${t.bitRateMeasured ? "~" : ""}${Math.round(t.bitRate / 1000)} kb/s` : "",
    t.lines != null ? `${t.lines} lines` : "",
    t.signsOnly ? "signs only" : "",
    t.imageBased ? "picture subtitles" : "",
  ]
    .filter(Boolean)
    .join(" · ");
}

/** A finished Shrink file that came out bigger than its original (docs/35 #4), or null. */
export function biggerText(input: number | null, output: number | null): string | null {
  if (!input || output === null || output <= input) return null;
  const pct = Math.round(((output - input) / input) * 100);
  return pct < 1 ? "The new file is a little bigger than your original." : `The new file is ${pct}% bigger than your original.`;
}

/** Size change as "−76%". */
export function formatSaving(input: number | null, output: number | null): string {
  if (!input || output === null) return "";
  const pct = Math.round(((output - input) / input) * 100);
  return pct <= 0 ? `−${Math.abs(pct)}%` : `+${pct}%`;
}

/**
 * A long file name shortened in the middle, keeping its start and its end (with the file type):
 * "[YakuboEncodes] Cowboy Bebo…Audio 5.1].mkv". Names up to `max` characters stay whole.
 */
export function shortFileName(name: string, max = 40): string {
  const chars = [...name];
  if (chars.length <= max) return name;
  const tail = Math.min(14, Math.floor((max - 1) / 3));
  return `${chars.slice(0, max - 1 - tail).join("").trimEnd()}…${chars.slice(-tail).join("")}`;
}

/** The Sample and compare button's tip (owner's wording, 2026-11-26). */
export function sampleTip(fileName: string): string {
  return `Sample and compare: try these settings on 10 seconds of ${shortFileName(fileName)} and see the result next to the original, with a size estimate.\n\nYour files aren't changed. Another file? Use ⋮ on its row.`;
}

/** The app's own results in an added folder (docs/30 #2). */
export const ownOutputsText = (n: number): string => (n === 1 ? "1 file skipped: this app made it" : `${n} files skipped: this app made them`);
/** Files left out when adding: this tool can't use their type (docs/28 #6; it may be a sound or picture tool). */
export const skippedText = (n: number): string => (n === 1 ? "1 file skipped: this tool can't use it" : `${n} files skipped: this tool can't use them`);

const SOUND_EXTS = ["mp3", "wav", "m4a", "aac", "flac", "ogg", "opus", "wma", "mka", "aif", "aiff", "ac3"];
/** Sound only: known once the file is read, guessed from its type until then. */
export const isSoundFile = (path: string, probe: { video: unknown; audio: unknown[] } | null): boolean =>
  probe ? !probe.video && probe.audio.length > 0 : SOUND_EXTS.includes(path.toLowerCase().split(".").pop() ?? "");
