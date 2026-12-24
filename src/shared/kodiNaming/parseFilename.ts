// Reads show name, season, episode(s), air date, absolute number and year from a video file
// name, plus a confidence per file (docs/09 section 2, step 2). Pure: no files, no network.
//
// Order of attempts (first hit wins): S01E04 / "Season 1 Episode 4" → 1x04 → air date
// (2024-03-04) → "Episode 4" / "Ep 4" / "E04" → specials (SP1, OVA, Special) → anime " - 04"
// → a bare number at the end. Release junk ([Group], 1080p, x265, WEB-DL, CRC…) is removed first.

import type { Confidence, ParsedName } from "./types";

/** Words that mark the start of release junk: everything from the first one on is dropped. */
const STRONG_JUNK = new Set([
  "360p", "480p", "540p", "576p", "720p", "1080p", "1080i", "2160p", "4320p",
  "x264", "x265", "h264", "h265", "hevc", "avc", "xvid", "divx", "av1", "vp9",
  "10bit", "8bit", "hi10", "hi10p", "hdr", "hdr10", "dovi",
  "bluray", "blu-ray", "bdrip", "brrip", "bdremux", "remux", "webdl", "web-dl", "webrip",
  "hdtv", "pdtv", "dvdrip", "hdrip", "tvrip", "vhsrip", "dvd5", "dvd9",
  "aac", "ac3", "eac3", "dts", "truehd", "atmos", "flac", "opus", "ddp", "ddp5", "dd5",
  "proper", "repack", "rerip", "amzn", "dsnp", "atvp", "hmax", "crunchyroll", "funimation",
]);

/** Weaker tags, only removed at the very end of a name (they can be real words or show names). */
const WEAK_JUNK = new Set([
  "bd", "web", "dvd", "hd", "fhd", "uhd", "sd", "4k", "dv", "nf", "cr", "funi", "max", "hulu",
  "internal", "limited", "uncut", "extended", "dubbed", "subbed", "dual", "audio", "multi",
  "multisub", "eng", "jpn", "jap", "raw", "end", "final", "batch", "complete",
]);

/** Edition tags that can stand between the year and the release tags ("Movie 1999 REMASTERED 1080p"). */
const EDITION_WORDS = /(?<![\w'])(?:director'?s cut|final cut|remastered|extended|unrated|uncut|theatrical|imax|proper|repack|internal|4k|hdr|dv)(?![\w'])/gi;

const VIDEO_EXT = /\.[a-z0-9]{2,4}$/i;
const YEAR = /^(19[2-9]\d|20[0-4]\d)$/;

export function showKey(name: string): string {
  return name
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9À-ɏ぀-ヿ一-鿿]+/g, " ")
    .trim();
}

/** Expands "1-3" style ranges into [1,2,3] (at most 10 apart); otherwise keeps the list. */
function expand(nums: number[], rangeLike: boolean): number[] {
  if (rangeLike && nums.length === 2 && nums[1] > nums[0] && nums[1] - nums[0] <= 10) {
    const out: number[] = [];
    for (let n = nums[0]; n <= nums[1]; n++) out.push(n);
    return out;
  }
  return [...new Set(nums)];
}

interface Cleaned {
  text: string;
  year?: number;
  notes: string[];
}

/** Removes brackets, release junk and separators. Keeps " - " (anime numbering uses it). */
function clean(raw: string): Cleaned {
  const notes: string[] = [];
  let year: number | undefined;
  let s = raw;

  // [Group], [ABCD1234] (CRC), {tags}: dropped; a lone year inside is kept as the year.
  s = s.replace(/[[{]([^\]}]*)[\]}]/g, (_m, inner: string) => {
    const t = inner.trim();
    if (YEAR.test(t)) year = Number(t);
    return " ";
  });
  // (2005) is a year; (1080p x265) is junk; (US) is a country tag; anything else is kept.
  s = s.replace(/\(([^)]*)\)/g, (m, inner: string) => {
    const t = inner.trim();
    if (YEAR.test(t)) {
      year = Number(t);
      return " ";
    }
    const words = t.toLowerCase().split(/[\s._]+/).filter(Boolean);
    if (words.length && words.some((w) => STRONG_JUNK.has(w) || WEAK_JUNK.has(w))) return " ";
    if (/^[A-Z]{2}$/.test(t)) return ` ${t} `;
    return m;
  });

  // Tags with dots or odd spellings, before dots become spaces.
  s = s
    .replace(/\b(?:dd|ddp|dd\+|aac|e?ac3|dts|opus|flac|truehd)?[ .]?[1-7]\.[01](?![\d])/gi, " ")
    .replace(/\bh\.?26([45])\b/gi, " x26$1 ")
    .replace(/\bweb[ .-]?dl\b/gi, " webdl ")
    .replace(/\bblu[ .-]?ray\b/gi, " bluray ")
    .replace(/\b\d{3,4}x\d{3,4}\b/g, " 1080p "); // a resolution, never "1920x1080" as 1920 x 1080

  s = s.replace(/[._]+/g, " ").replace(/\s+/g, " ").trim();

  // Cut at the first strong junk word ("x265-GROUP" counts by its first part).
  const words = s.split(" ");
  const isJunk = (w: string, set: Set<string>) => {
    const lw = w.toLowerCase().replace(/[(),]/g, "");
    return set.has(lw) || set.has(lw.split("-")[0]) || /^\d{3,4}[pi]$/.test(lw);
  };
  let cut = words.findIndex((w, i) => i > 0 && isJunk(w, STRONG_JUNK));
  if (cut === -1) cut = words.length;
  const kept = words.slice(0, cut);
  if (cut < words.length) notes.push("Release tags removed");
  while (kept.length > 1 && isJunk(kept[kept.length - 1], WEAK_JUNK)) kept.pop();
  // Edition words ("REMASTERED", "Director's Cut") are not part of the name; the year before them stays.
  const rest = kept.slice(1).join(" ").replace(EDITION_WORDS, " ").replace(/\s+/g, " ").trim();
  const cleanedKept = rest ? [kept[0], ...rest.split(" ")] : kept.slice(0, 1);
  kept.length = 0;
  kept.push(...cleanedKept);
  // A release-group suffix glued to the last word ("04-GRP") is dropped.
  return { text: kept.join(" ").replace(/\s+-\s*$/, "").trim(), year, notes };
}

/** Tidies a show name: no trailing dashes, season tags or year (which is returned). */
function tidyName(raw: string, yearKnown = false): { name: string; year?: number; season?: number } {
  let name = raw.replace(/\s+/g, " ").trim();
  let year: number | undefined;
  let season: number | undefined;
  for (let changed = true; changed; ) {
    changed = false;
    const before = name;
    name = name.replace(/[\s\-–,:#]+$/g, "").trim();
    const se = name.match(/\s(?:S|Season\s?|Series\s?)(\d{1,2})$/i);
    if (se) {
      season ??= Number(se[1]);
      name = name.slice(0, se.index).trim();
    }
    const yr = name.match(/\s(19[2-9]\d|20[0-4]\d)$/);
    // When the year is already known (from "(2017)"), a number left in the name belongs to the title.
    if (yr && !yearKnown && name.slice(0, yr.index).trim()) {
      year ??= Number(yr[1]);
      name = name.slice(0, yr.index).trim();
    }
    changed = name !== before;
  }
  return { name, year, season };
}

/** Season from a folder name: "Season 2", "S02", "Series 3", "Specials", "Show S02 1080p". */
export function seasonFromFolder(folder: string): number | undefined {
  const f = clean(folder).text;
  if (/^(specials?|extras?|season 0+)$/i.test(f)) return 0;
  const m = f.match(/(?:^|\s)(?:Season|Series|S)\s?(\d{1,2})$/i);
  return m ? Number(m[1]) : undefined;
}

/** Show name (and year) from a folder name, or "" when the folder is only "Season 2" etc. */
export function showFromFolder(folder: string): { name: string; year?: number } {
  const c = clean(folder);
  if (/^(season|series|specials?|extras?|s)\s?\d*$/i.test(c.text)) return { name: "" };
  if (/^\d+$/.test(c.text)) return { name: "" };
  const t = tidyName(c.text);
  return { name: t.name, year: t.year ?? c.year };
}

interface Hit {
  index: number;
  pattern: ParsedName["pattern"];
  season?: number;
  episodes: number[];
  absolute: number[];
  airDate?: string;
  special: boolean;
}

function findEpisode(t: string): Hit | undefined {
  let m: RegExpMatchArray | null;

  // S01E04, S01 E04, S01E01-E02, S01E01E02, S01E01-02, S01E01-E03 (range).
  m = t.match(/(?:^|[\s\-(])S(\d{1,2})\s?E(\d{1,4})((?:\s?-?\s?E\d{1,4}|-\d{1,4}(?!\d))*)(?:v\d)?(?=$|[\s\-)])/i);
  if (m && m.index !== undefined) {
    const extra = [...m[3].matchAll(/\d{1,4}/g)].map((x) => Number(x[0]));
    const nums = [Number(m[2]), ...extra];
    const season = Number(m[1]);
    return {
      index: m.index,
      pattern: "SxE",
      season,
      episodes: expand(nums, nums.length === 2 && m[3].includes("-")),
      absolute: [],
      special: season === 0,
    };
  }
  // Season 1 Episode 4
  m = t.match(/(?:^|\s)Season\s?(\d{1,2})[\s,\-]*Ep(?:isode)?\s?(\d{1,4})\b/i);
  if (m && m.index !== undefined) {
    return { index: m.index, pattern: "SxE", season: Number(m[1]), episodes: [Number(m[2])], absolute: [], special: Number(m[1]) === 0 };
  }
  // 1x04, 1x04-1x05, 1x04-05
  m = t.match(/(?:^|[\s\-(])(\d{1,2})x(\d{2,3})(?:\s?-\s?(?:\d{1,2}x)?(\d{2,3}))?(?=$|[\s\-)])/i);
  if (m && m.index !== undefined) {
    const nums = [Number(m[2]), ...(m[3] ? [Number(m[3])] : [])];
    return {
      index: m.index,
      pattern: "NxN",
      season: Number(m[1]),
      episodes: expand(nums, nums.length === 2),
      absolute: [],
      special: Number(m[1]) === 0,
    };
  }
  // Air date 2024-03-04 / 2024 03 04 (dots were turned into spaces).
  m = t.match(/(?:^|[\s(])((?:19|20)\d\d)[\s\-](0[1-9]|1[0-2])[\s\-](0[1-9]|[12]\d|3[01])(?=$|[\s)\-])/);
  if (m && m.index !== undefined) {
    return { index: m.index, pattern: "date", episodes: [], absolute: [], airDate: `${m[1]}-${m[2]}-${m[3]}`, special: false };
  }
  // Episode 04, Ep 04, Ep04, E04, #04 (optionally after "S02" or "Season 2").
  m = t.match(/(?:^|\s)(?:(?:S|Season\s?)(\d{1,2})\s?)?(?:Episode|Ep|E|#)\s?(\d{1,4})(?:v\d)?(?:\s?-\s?(?:Episode|Ep|E)?\s?(\d{1,4}))?(?=$|[\s\-)])/i);
  if (m && m.index !== undefined) {
    const nums = [Number(m[2]), ...(m[3] ? [Number(m[3])] : [])];
    return {
      index: m.index,
      pattern: "words",
      season: m[1] !== undefined ? Number(m[1]) : undefined,
      episodes: expand(nums, nums.length === 2),
      absolute: [],
      special: false,
    };
  }
  // Specials: SP1, SP 02, OVA, OVA 2, OAD, Special 3.
  m = t.match(/(?:^|[\s\-])(SP|OVA|OAD|ONA|Special)\s?(\d{1,3})?(?=$|[\s\-)])/i);
  if (m && m.index !== undefined) {
    return { index: m.index, pattern: "special-word", season: 0, episodes: m[2] ? [Number(m[2])] : [], absolute: [], special: true };
  }
  // Anime: "Show - 04", "Show - 1004v2", "Show - 01-02".
  m = t.match(/\s-\s(\d{1,4})(?:v\d)?(?:-(\d{1,4}))?(?:v\d)?(?=$|\s)/);
  if (m && m.index !== undefined && !YEAR.test(m[1])) {
    const nums = [Number(m[1]), ...(m[2] ? [Number(m[2])] : [])];
    return { index: m.index, pattern: "dash-number", episodes: [], absolute: expand(nums, nums.length === 2), special: false };
  }
  // A bare number at the end: "Show 04", "Show 104", "04".
  m = t.match(/(?:^|\s)(\d{1,4})(?:v\d)?$/);
  if (m && m.index !== undefined && !YEAR.test(m[1])) {
    return { index: m.index, pattern: "bare-number", episodes: [], absolute: [Number(m[1])], special: false };
  }
  return undefined;
}

/**
 * Reads one file name. `folders` are the parent folder names, nearest first (used for the show
 * name and season when the file name lacks them, e.g. `Cowboy Bebop/Season 1/03.mkv`).
 */
export function parseEpisodeName(fileName: string, folders: string[] = []): ParsedName {
  const extMatch = fileName.match(VIDEO_EXT);
  const ext = extMatch ? extMatch[0].toLowerCase() : "";
  const stem = extMatch ? fileName.slice(0, -ext.length) : fileName;
  const c = clean(stem);
  const notes = [...c.notes];
  const hit = findEpisode(c.text);

  const tidy = tidyName(hit ? c.text.slice(0, hit.index) : c.text, c.year !== undefined);
  let showName = tidy.name;
  let year = c.year ?? tidy.year;
  const ownYear = year; // the year the file's own name states (folders don't count)
  const ownName = tidy.name;
  let season = hit?.season ?? tidy.season;
  let nameFromFolder = false;

  for (const folder of folders) {
    if (season === undefined && hit && hit.pattern !== "date") {
      const fs = seasonFromFolder(folder);
      if (fs !== undefined) {
        season = fs;
        notes.push(`Season ${fs} taken from the folder "${folder}"`);
      }
    }
    if (!showName) {
      const f = showFromFolder(folder);
      if (f.name) {
        showName = f.name;
        year ??= f.year;
        nameFromFolder = true;
        notes.push(`Show name taken from the folder "${folder}"`);
      }
    } else if (year === undefined) {
      const f = showFromFolder(folder);
      if (f.name && showKey(f.name) === showKey(showName)) year = f.year;
    }
  }

  let episodes = hit?.episodes ?? [];
  let absolute = hit?.absolute ?? [];
  let pattern: ParsedName["pattern"] = hit?.pattern ?? "none";
  // A season folder turns an anime/bare number into an episode of that season.
  if (hit && (pattern === "dash-number" || pattern === "bare-number") && season !== undefined) {
    episodes = absolute;
    absolute = [];
    notes.push("Number read as an episode of the folder's season");
  }
  if (pattern === "words" && season === undefined && episodes.length) {
    notes.push("No season in the name");
  }
  if (pattern === "bare-number" && absolute.length && absolute[0] >= 100 && absolute[0] < 1000) {
    notes.push(`"${absolute[0]}" read as episode ${absolute[0]}; it could also mean S${String(Math.floor(absolute[0] / 100)).padStart(2, "0")}E${String(absolute[0] % 100).padStart(2, "0")}`);
  }

  let confidence: Confidence;
  switch (pattern) {
    case "SxE":
    case "NxN":
    case "date":
      confidence = "high";
      break;
    case "words":
    case "dash-number":
      confidence = "medium";
      break;
    case "bare-number":
    case "special-word":
      confidence = "low";
      break;
    default:
      confidence = "none";
  }
  if (pattern === "special-word" && !episodes.length) notes.push("Special without a number");
  if (confidence !== "none" && !showName) {
    confidence = "low";
    notes.push("No show name found");
  } else if (nameFromFolder && confidence === "high") {
    confidence = "medium";
  }
  // "Show - The Movie - Title", "Show Movie 2": a movie, not an episode (docs/09, dry-run point B).
  const movieWord = /\bmovie\b/i.test(c.text) && (pattern === "none" || pattern === "bare-number" || pattern === "dash-number");
  // A year in the name and no season/episode/absolute number at all: a movie candidate (docs/12, F2).
  const movieYear = !movieWord && pattern === "none" && ownYear !== undefined && !!ownName;
  const movie = movieWord || movieYear;
  if (movieYear) {
    notes.push("Looks like a movie");
  } else if (movieWord) {
    const cut = c.text.search(/\s*(?:-\s*)?\b(?:the\s+)?movie\b/i);
    const name = cut > 0 ? tidyName(c.text.slice(0, cut)).name : "";
    if (name) showName = name;
    episodes = [];
    absolute = [];
    notes.push("Looks like a movie");
  } else if (pattern === "none") notes.push("No episode number found");

  return {
    fileName,
    ext,
    showName,
    showKey: showKey(showName),
    year,
    season,
    episodes,
    absolute,
    airDate: hit?.airDate,
    special: hit?.special ?? false,
    movie,
    pattern,
    confidence,
    notes,
  };
}
