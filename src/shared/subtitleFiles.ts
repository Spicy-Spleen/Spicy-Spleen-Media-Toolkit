// SRT files for Subtitles → Add to a video (docs/25 step 2, owner 2026-12-22). Pure, so it can be tested:
// - what a file's name says (language, "forced", "sdh"), read only from the part after the video's name;
// - whether its bytes are UTF-8 / UTF-16 or an older Windows code page, and whether it is an SRT at all;
// - which video in the list an SRT dropped on the page belongs to (isSidecarName: "Movie.en.srt" → "Movie.mkv").

import type { SubtitleFile } from "../recipes/types";
import { isSidecarName } from "./kodiNaming/matcher";
import { knownLanguage } from "./languages";

/** The Windows code pages an older SRT may use, as [FFmpeg/iconv name, what people call it]. */
export const CODE_PAGES: [string, string][] = [
  ["CP1252", "Western European (Windows-1252)"],
  ["CP1250", "Central European (Windows-1250)"],
  ["CP1251", "Cyrillic (Windows-1251)"],
  ["CP1253", "Greek (Windows-1253)"],
  ["CP1254", "Turkish (Windows-1254)"],
  ["CP1255", "Hebrew (Windows-1255)"],
  ["CP1256", "Arabic (Windows-1256)"],
  ["CP1257", "Baltic (Windows-1257)"],
  ["CP1258", "Vietnamese (Windows-1258)"],
  ["CP874", "Thai (Windows-874)"],
  ["CP932", "Japanese (Shift-JIS)"],
  ["CP936", "Chinese Simplified (GBK)"],
  ["CP950", "Chinese Traditional (Big5)"],
  ["CP949", "Korean (Windows-949)"],
];

const BY_LANGUAGE: Record<string, string> = {
  pol: "CP1250", cze: "CP1250", hun: "CP1250", rum: "CP1250",
  rus: "CP1251", ukr: "CP1251",
  gre: "CP1253", tur: "CP1254", heb: "CP1255", ara: "CP1256", per: "CP1256", vie: "CP1258", tha: "CP874",
  jpn: "CP932", chi: "CP936", yue: "CP950", kor: "CP949",
};

/** The code page an older SRT in this language most likely uses; Western European when unknown. */
export function codePageFor(language: string | null): string {
  return (language && BY_LANGUAGE[language]) || "CP1252";
}

export const codePageName = (cp: string | null) => CODE_PAGES.find(([id]) => id === cp)?.[1] ?? cp ?? "";

/**
 * What an SRT's name says, from the part after the video's name only ("Movie.en.forced.srt" for "Movie.mkv"):
 * a language the app knows, and "forced" / "sdh" (they go in the label; "forced" also sets the flag). A name that
 * doesn't start with the video's name tells nothing.
 */
export function srtNameInfo(videoStem: string, fileName: string): { language: string | null; label: string; forced: boolean } {
  const name = fileName.replace(/\.srt$/i, "");
  if (!isSidecarName(videoStem, `${name}.`) || name.length <= videoStem.length) return { language: null, label: "", forced: false };
  const words = name
    .slice(videoStem.length + 1)
    .split(/[.\s_()[\]]+/)
    .map((w) => w.trim())
    .filter(Boolean);
  let language: string | null = null;
  let forced = false;
  let sdh = false;
  for (const w of words) {
    const lw = w.toLowerCase();
    if (lw === "forced") forced = true;
    else if (lw === "sdh") sdh = true;
    else if (!language) language = knownLanguage(lw);
  }
  return { language, label: [forced ? "Forced" : "", sdh ? "SDH" : ""].filter(Boolean).join(" "), forced };
}

/** A subtitle time line: "00:00:01,500 --> 00:00:03,000". */
const CUE = /\d{1,2}:\d{2}:\d{2}[,.]\d{1,3}\s*-->\s*\d{1,2}:\d{2}:\d{2}[,.]\d{1,3}/g;

/**
 * What an SRT's bytes are: "utf-8" (plain ASCII included, with or without BOM), "utf-16" (with a BOM: FFmpeg reads
 * those itself), or "other" (an older code page: needs -sub_charenc). `problem` = a plain message when it can't be used.
 */
export function inspectSrtBytes(bytes: Uint8Array): { encoding: "utf-8" | "utf-16" | "other"; cues: number; problem: string | null } {
  let encoding: "utf-8" | "utf-16" | "other";
  let text: string;
  if ((bytes[0] === 0xff && bytes[1] === 0xfe) || (bytes[0] === 0xfe && bytes[1] === 0xff)) {
    encoding = "utf-16";
    text = new TextDecoder(bytes[0] === 0xff ? "utf-16le" : "utf-16be").decode(bytes);
  } else {
    try {
      text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
      encoding = "utf-8";
    } catch {
      encoding = "other";
      text = new TextDecoder("latin1").decode(bytes); // the time lines are plain ASCII in every code page
    }
  }
  const cues = (text.match(CUE) ?? []).length;
  const problem = !text.replace(/^﻿/, "").trim()
    ? "This SRT file is empty."
    : cues === 0
      ? "This doesn't look like an SRT file: no subtitle times were found in it."
      : null;
  return { encoding, cues, problem };
}

/** A new SRT entry for a video's list: guesses from its name, and its code page from the language when not UTF-8. */
export function newSubtitleFile(videoStem: string, path: string, info: { encoding: "utf-8" | "utf-16" | "other"; problem: string | null }): SubtitleFile {
  const name = path.split(/[\\/]/).pop() ?? path;
  const guess = srtNameInfo(videoStem, name);
  return { path, ...guess, charset: info.encoding === "other" ? codePageFor(guess.language) : null, problem: info.problem };
}

/** A changed language also changes the code page, unless the user picked that themselves. */
export function withLanguage(s: SubtitleFile, language: string | null): SubtitleFile {
  return { ...s, language, charset: s.charset && !s.charsetPicked ? codePageFor(language) : s.charset };
}

/**
 * SRTs dropped on the page: each goes to the video whose name it starts with ("Movie.en.srt" → "Movie.mkv"); the
 * longest matching name wins ("Movie.Extended.mkv" over "Movie.mkv"). The rest are `unmatched` (never searched for).
 */
export function matchSubtitlesToVideos(videos: string[], srts: string[]): { matched: Map<string, string[]>; unmatched: string[] } {
  const stemOf = (p: string) => (p.split(/[\\/]/).pop() ?? p).replace(/\.[^.]+$/, "");
  const matched = new Map<string, string[]>();
  const unmatched: string[] = [];
  for (const s of srts) {
    const name = s.split(/[\\/]/).pop() ?? s;
    const best = videos.filter((v) => isSidecarName(stemOf(v), name)).sort((a, b) => stemOf(b).length - stemOf(a).length)[0];
    if (best) matched.set(best, [...(matched.get(best) ?? []), s]);
    else unmatched.push(s);
  }
  return { matched, unmatched };
}
