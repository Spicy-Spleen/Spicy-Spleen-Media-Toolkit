// Clip Cutter R4 step A (docs/24 A, owner 2026-12-05): an optional song for the AI's montage plan. Picked in AI Assist
// step 1, measured by the app (beats, strong hits, loudness per bar: beats.ts), with an optional lyrics file (.lrc or
// .srt) and the owner's own timings. Only times go into the AI package, never the song file or its path. Pure.

import type { BarLoudness, Hit } from "./beats";

/** One timed lyric line, seconds from the start of the song. `end` only when the file gives it (.srt). */
export interface SongLyric {
  t: number;
  end?: number;
  text: string;
}

/** The song of a clip folder's montage, saved with the folder's project (on this computer only). */
export interface ProjectSong {
  /** Where the song is on this computer: used by the app only, never written into the package. */
  path: string;
  /** File name, e.g. "Best of Me.mp3" (this is what the package names). */
  name: string;
  durationSec: number;
  bpm: number;
  beats: number[];
  hits: Hit[];
  loudness: BarLoudness[];
  /** From the lyrics file; null = no lyrics file. */
  lyrics: SongLyric[] | null;
  lyricsFile: string | null;
  /** The owner's own timings, free text ("1:10 instrumental break"), passed to the AI as written. */
  timings: string;
}

export const SONG_EXTS = ["mp3", "m4a", "aac", "wav", "flac", "ogg", "opus", "wma"];
export const LYRICS_EXTS = ["lrc", "srt"];
export const TIMINGS_MAX = 4000;
/** Lyric lines kept from a file (a song has a few hundred at most). */
export const LYRICS_MAX_LINES = 2000;
const LYRIC_TEXT_MAX = 200;

/** Shown once, when a song is added (docs/24 item 8). Not a blocker. */
export const MUSIC_RIGHTS = "Using someone else's song can stop a video from earning. Check the song's license.";

const round2 = (t: number) => Math.round(t * 100) / 100;

/** 3:03 */
export function songClock(sec: number): string {
  const s = Math.max(0, Math.round(sec));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}
/** 1:42.40 (for the AI's song positions) */
export function songClockExact(sec: number): string {
  const s = Math.max(0, sec);
  const m = Math.floor(s / 60);
  return `${m}:${(s - m * 60).toFixed(2).padStart(5, "0")}`;
}

/** The file name without its extension: "Best of Me". */
export const songTitle = (name: string) => name.replace(/\.[^.]+$/, "");

/** "Best of Me · 3:03 · 84.8 BPM · lyrics ✓" (the song row in AI Assist step 1). */
export function songSummary(s: ProjectSong): string {
  return [songTitle(s.name), songClock(s.durationSec), s.bpm > 0 ? `${s.bpm} BPM` : "no beat found", ...(s.lyrics ? ["lyrics ✓"] : [])].join(" · ");
}

/** "256 beats · 61 strong hits · 42 lyric lines" (the row's hover text). */
export function songDetails(s: ProjectSong): string {
  const n = (k: number, one: string, many: string) => `${k} ${k === 1 ? one : many}`;
  return [n(s.beats.length, "beat", "beats"), n(s.hits.length, "strong hit", "strong hits"), ...(s.lyrics ? [`${n(s.lyrics.length, "lyric line", "lyric lines")} (${s.lyricsFile ?? "lyrics"})`] : ["no lyrics file"])].join(" · ");
}

// ---------- lyrics files ----------

/** Which kind a lyrics file is, by its extension; null = not a lyrics file. */
export function lyricsKind(file: string): "lrc" | "srt" | null {
  const ext = (file.match(/\.([^.\\/]+)$/)?.[1] ?? "").toLowerCase();
  return ext === "lrc" || ext === "srt" ? ext : null;
}

const cleanLyric = (s: string) =>
  s
    .replace(/<[^>]*>/g, "")
    .replace(/\{[^}]*\}/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, LYRIC_TEXT_MAX);

/**
 * Timed lines of an .lrc ("[01:42.40]show me what you got"; several times on one line; [offset:+500] in ms, as the
 * format says: positive = lyrics come earlier) or .srt file (blocks with "00:01:42,400 --> 00:01:45,000"). Tags and
 * word timings are dropped; empty lines (instrumental gaps in .lrc) are left out. In time order.
 */
export function parseLyrics(text: string, kind: "lrc" | "srt"): SongLyric[] {
  const body = text.replace(/^﻿/, "");
  const out: SongLyric[] = [];
  if (kind === "lrc") {
    const offset = Number(body.match(/^\s*\[offset:\s*([+-]?\d+)\s*\]/im)?.[1] ?? 0) / 1000;
    for (const line of body.split(/\r?\n/)) {
      const times: number[] = [];
      let rest = line.trim();
      for (let m = rest.match(/^\[(\d{1,3}):(\d{1,2}(?:[.:]\d{1,3})?)\]/); m; m = rest.match(/^\[(\d{1,3}):(\d{1,2}(?:[.:]\d{1,3})?)\]/)) {
        times.push(Number(m[1]) * 60 + Number(m[2].replace(":", ".")));
        rest = rest.slice(m[0].length);
      }
      const words = cleanLyric(rest);
      if (!words) continue;
      for (const t of times) out.push({ t: round2(Math.max(0, t - offset)), text: words });
    }
  } else {
    const time = /(\d{1,2}):(\d{2}):(\d{2})[,.](\d{1,3})/;
    const sec = (m: RegExpMatchArray) => Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]) + Number(m[4].padEnd(3, "0")) / 1000;
    for (const block of body.split(/\r?\n\s*\r?\n/)) {
      const lines = block.split(/\r?\n/);
      const at = lines.findIndex((l) => l.includes("-->"));
      if (at < 0) continue;
      const [a, b] = lines[at].split("-->").map((x) => x.match(time));
      if (!a) continue;
      const words = cleanLyric(lines.slice(at + 1).map(cleanLyric).filter(Boolean).join(" / "));
      if (!words) continue;
      out.push({ t: round2(sec(a)), ...(b ? { end: round2(sec(b)) } : {}), text: words });
    }
  }
  return out.sort((x, y) => x.t - y.t).slice(0, LYRICS_MAX_LINES);
}

// ---------- saved with the project ----------

const isNum = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
const isStr = (v: unknown): v is string => typeof v === "string";

/** A song read back from the project file (anything broken: no song). */
export function readSong(v: unknown): ProjectSong | null {
  const s = v as Partial<ProjectSong> | null;
  if (!s || typeof s !== "object" || !isStr(s.path) || !isStr(s.name) || !isNum(s.durationSec) || s.durationSec <= 0) return null;
  const nums = (a: unknown) => (Array.isArray(a) ? a.filter(isNum) : []);
  const hits = (Array.isArray(s.hits) ? s.hits : []).filter((h): h is Hit => !!h && isNum(h.t) && isNum(h.strength));
  const loudness = (Array.isArray(s.loudness) ? s.loudness : []).filter((b): b is BarLoudness => !!b && isNum(b.t) && isNum(b.v));
  const lyrics = Array.isArray(s.lyrics)
    ? s.lyrics.filter((l): l is SongLyric => !!l && isNum(l.t) && isStr(l.text)).map((l) => ({ t: l.t, ...(isNum(l.end) ? { end: l.end } : {}), text: l.text }))
    : null;
  return {
    path: s.path,
    name: s.name,
    durationSec: s.durationSec,
    bpm: isNum(s.bpm) ? s.bpm : 0,
    beats: nums(s.beats),
    hits: hits.map((h) => ({ t: h.t, strength: h.strength })),
    loudness: loudness.map((b) => ({ t: b.t, v: b.v })),
    lyrics,
    lyricsFile: lyrics && isStr(s.lyricsFile) ? s.lyricsFile : null,
    timings: isStr(s.timings) ? s.timings.slice(0, TIMINGS_MAX) : "",
  };
}

// ---------- in the AI package ----------

/** The manifest's `song` block (docs/24 A item 4 + lyrics, owner 2026-12-05). Times only: no song file, no path. */
export function songManifest(s: ProjectSong) {
  return {
    file: s.name,
    duration_sec: round2(s.durationSec),
    bpm: s.bpm,
    times: "seconds from the start of the song",
    beats: s.beats,
    strong_hits: s.hits.map((h) => ({ t: h.t, strength: h.strength })),
    strong_hits_meaning: "claps, drops, big snares; strength 1-10 within this song, 10 = its biggest hits: save the biggest payoffs for them",
    loudness_per_bar: s.loudness,
    loudness_meaning: `one value per bar of 4 beats, counted from the first beat (t = where the bar starts); v 0-1, 1 = the loudest bar`,
    lyrics_file: s.lyricsFile,
    lyrics: s.lyrics,
    owner_timings: s.timings.trim(),
    song_file_included: false,
  };
}

/** The README's song section (docs/24 A item 6). */
export function songReadme(s: ProjectSong): string[] {
  const len = songClock(s.durationSec);
  const L = [
    "## The song",
    "",
    `The owner picked a song: **${songTitle(s.name)}** (${len}, ${s.bpm > 0 ? `${s.bpm} BPM` : "no steady beat found"}). The song file isn't in the`,
    "package; `manifest.json` → `song` has its beats, strong hits (with a strength 1-10), a loudness value per bar",
    `${s.lyrics ? "and the lyrics with their times" : "(no lyrics file: use the owner's timings, if any)"}. Times there are seconds from the start of the song.`,
    "",
    `**The montage is as long as the song (${len}).** Don't ask the owner how long it should be. Work in this order:`,
    "",
    `1. **Map the song**: its sections, from ${s.lyrics ? "the lyrics, " : ""}the owner's timings and the loudness curve (quiet and loud parts).`,
    "2. **Pick clips per section**: one lyric phrase = one fight scene.",
    "3. **Place each payoff** (kill, stun, hit) on a strong hit; the biggest payoffs on the strongest hits.",
    "4. **Trims last.**",
    "",
  ];
  const own = s.timings.trim();
  if (own) L.push("The owner's own timings (as written):", "", "```", own, "```", "");
  return L;
}

/** The README's answer fields for the song. */
export const SONG_ANSWER_FIELDS = [
  "- `song_in_sec`: where this clip starts in the song (seconds from the start of the song). Clips follow each other,",
  "  so each clip's `song_in_sec` + its length (`out_sec` − `in_sec`) is about the next clip's `song_in_sec`.",
  "- `payoff_on_sec` (optional): the strong hit (song time, from `song.strong_hits`) the clip's ACTION lands on.",
];

// ---------- after the import ----------

/** How close the montage must be to the song's length to "fit", seconds. */
export const FIT_SEC = 3;

/**
 * The plan's length against the song (docs/24 A item 7): "Montage 3:03 · 24 clips · fits the song", "2:41 of 3:03:
 * 22 s short", "3:20 of 3:03: 17 s too long". Without a song: "Montage 2:41 · 24 clips".
 */
export function fitText(montageSec: number, clips: number, songSec: number | null): string {
  const c = `${clips} clip${clips === 1 ? "" : "s"}`;
  if (songSec === null) return `Montage ${songClock(montageSec)} · ${c}`;
  // From the shown (rounded) times, so "2:41 of 3:04" says 23 s.
  const diff = Math.round(montageSec) - Math.round(songSec);
  if (Math.abs(montageSec - songSec) <= FIT_SEC) return `Montage ${songClock(montageSec)} · ${c} · fits the song`;
  return `Montage ${songClock(montageSec)} of ${songClock(songSec)} · ${c} · ${Math.abs(diff)} s ${diff < 0 ? "short" : "too long"}`;
}
