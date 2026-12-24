// Naming layouts for Name for Kodi (docs/09 section 5): FileBot-style placeholders, three presets
// plus "write your own", Windows-safe names. Pure: returns path parts, never touches files.

import type { ProviderId } from "./types";

export interface NamingPreset {
  id: "recommended" | "plex-jellyfin" | "compact";
  label: string;
  template: string;
  recommended?: boolean;
}

// Every preset: show folder, "Season 01" (two digits), and the episode title (owner, 2026-11-24).
// 1. The owner's layout (recommended).
// 2. Plex / Jellyfin / Emby style: the year in the file name too. Plex's guide (support.plex.tv,
//    "Naming and organizing your TV show files", read 2026-11-24): "Band of Brothers (2001)/Season 01/
//    Band of Brothers (2001) - s01e01 - Currahee.mkv"; letter case and dashes don't matter to Plex.
// 3. Compact: Jellyfin's guide (jellyfin.org/docs/general/server/media/shows, read 2026-11-24):
//    "Series Name A (2021)/Season 01/Series Name A S01E01 Title" (spaces only).
// Kodi reads all three (S01E01 anywhere in the name; the show from the folder).
export const NAMING_PRESETS: NamingPreset[] = [
  { id: "recommended", label: "Recommended", template: "{n} ({y})/Season {s.pad(2)}/{n} - S{s.pad(2)}E{e.pad(2)} - {t}", recommended: true },
  { id: "plex-jellyfin", label: "Plex / Jellyfin / Emby", template: "{n} ({y})/Season {s.pad(2)}/{n} ({y}) - S{s.pad(2)}E{e.pad(2)} - {t}" },
  { id: "compact", label: "Compact", template: "{n} ({y})/Season {s.pad(2)}/{n} S{s.pad(2)}E{e.pad(2)} {t}" },
];
export const DEFAULT_TEMPLATE = NAMING_PRESETS[0].template;

/**
 * The owner's preset as it was before "Season 01" (a template saved then is read as today's).
 * The removed presets ("Kodi minimal", "Flat") are not mapped: a saved one stays as written and
 * shows as "Write your own", so nobody's names change behind their back.
 */
const OLD_PRESETS: Record<string, string> = {
  "{n} ({y})/Season {s}/{n} - S{s.pad(2)}E{e.pad(2)} - {t}": NAMING_PRESETS[0].template,
};

/** Every placeholder for the "Write your own" help panel, in a useful order, with its meaning. */
export const PLACEHOLDER_HELP: { token: string; meaning: string }[] = [
  { token: "{n}", meaning: "Show name" },
  { token: "{y}", meaning: "Year the show started" },
  { token: "{s}", meaning: "Season number (1)" },
  { token: "{s.pad(2)}", meaning: "Season number, two digits (01)" },
  { token: "{e}", meaning: "Episode number (4)" },
  { token: "{e.pad(2)}", meaning: "Episode number, two digits (04)" },
  { token: "{t}", meaning: "Episode title" },
  { token: "{a}", meaning: "Absolute episode number, counted from the start (anime)" },
  { token: "{a.pad(3)}", meaning: "Absolute number, three digits (004)" },
  { token: "{d}", meaning: "Air date (YYYY-MM-DD)" },
  { token: "{source}", meaning: "Where the data came from (TMDB or TVmaze)" },
  { token: "/", meaning: "Starts a new folder" },
];

/** A saved layout, brought up to date (old presets become today's; the user's own stay as written). */
export function upgradeTemplate(template: string | undefined): string {
  if (!template?.trim()) return DEFAULT_TEMPLATE;
  return OLD_PRESETS[template] ?? template;
}

/** The preset a template is, or undefined for the user's own ("Write your own"). */
export function presetOf(template: string): NamingPreset | undefined {
  return NAMING_PRESETS.find((p) => p.template === upgradeTemplate(template));
}

/** A layout in words for the dropdown: "Show (Year) / Season 01 / Show - S01E01 - Title". */
export function describeTemplate(template: string): string {
  return template
    .split(/[\\/]/)
    .map((part) =>
      part
        .replace(/\{n\}/g, "Show")
        .replace(/\{y\}/g, "Year")
        .replace(/\{s\.pad\(2\)\}/g, "01")
        .replace(/\{e\.pad\(2\)\}/g, "01")
        .replace(/\{s\}/g, "1")
        .replace(/\{e\}/g, "1")
        .replace(/\{t\}/g, "Title")
        .replace(/\{a(\.pad\(\d\))?\}/g, "004")
        .replace(/\{d\}/g, "2024-03-04")
        .replace(/\{source\}/g, "TMDB"),
    )
    .join(" / ");
}

/** Placeholders and what they mean (for the "Write your own" help). */
export const PLACEHOLDERS: Record<string, string> = {
  n: "Show name",
  y: "Year the show started",
  s: "Season number",
  e: "Episode number",
  t: "Episode title",
  a: "Absolute episode number",
  d: "Air date (YYYY-MM-DD)",
  source: "Where the data came from (TMDB / TVmaze)",
};

export interface NamingValues {
  show: string;
  year?: number;
  season: number;
  /** One or more episode numbers (multi-episode files). */
  episodes: number[];
  /** Titles in the same order as `episodes`. */
  titles: string[];
  absolute?: number[];
  airDate?: string;
  source?: ProviderId;
}

export interface RenderedName {
  /** Folder names then the file name (without extension), already Windows-safe. */
  parts: string[];
  /** Index of the show's folder in `parts` (first folder that uses {n}); -1 when there is none. */
  showFolderIndex: number;
}

const TOKEN = /\{([a-z]+)(?:\.pad\((\d)\))?\}/g;

/** Problems with a template, in plain words; empty when it can be used. */
export function checkTemplate(template: string): string[] {
  const problems: string[] = [];
  if (!template.trim()) return ["The layout is empty."];
  for (const m of template.matchAll(/\{([^}]*)\}/g)) {
    const t = m[1].match(/^([a-z]+)(?:\.pad\((\d)\))?$/);
    if (!t) problems.push(`"{${m[1]}}" is not a placeholder we know.`);
    else if (!(t[1] in PLACEHOLDERS)) problems.push(`"{${t[1]}}" is not a placeholder we know.`);
  }
  if (/[{}]/.test(template.replace(/\{[^{}]*\}/g, ""))) problems.push("A { or } is not closed.");
  const parts = template.split(/[\\/]/);
  if (parts.some((p) => !p.trim())) problems.push("A folder name is empty (two slashes together, or a slash at the start or end).");
  if (parts.some((p) => p.trim() === ".." || p.trim() === ".")) problems.push('Folder names "." and ".." are not allowed.');
  const file = parts[parts.length - 1];
  if (!/\{(e|a|d)(\.pad\(\d\))?\}/.test(file)) problems.push("The file name needs {e}, {a} or {d}, or every episode would get the same name.");
  return problems;
}

const RESERVED = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\..*)?$/i;
/** Longest folder or file name we write (Windows allows 255; leave room for " (2)" etc.). */
export const MAX_PART_LENGTH = 150;

/** Makes text safe inside one Windows file or folder name (no folder separators either). */
export function safeText(s: string): string {
  return s
    .replace(/[\u0000-\u001f]/g, "")
    .replace(/\s*:\s+/g, " - ")
    .replace(/:/g, "-")
    .replace(/"/g, "'")
    .replace(/[<>?*]/g, "")
    .replace(/\s*[|/\\]\s*/g, " - ")
    .replace(/\s+/g, " ")
    .trim();
}

/** Final tidy of a rendered name: no empty brackets, doubled dashes, trailing dots or reserved names. */
export function tidyPart(s: string): string {
  let out = s;
  for (let i = 0; i < 3; i++) {
    out = out
      .replace(/\(\s*\)|\[\s*\]/g, "")
      .replace(/\s+/g, " ")
      .replace(/(\s-)+\s-\s/g, " - ")
      .replace(/^[\s\-–]+|[\s\-–]+$/g, "")
      .trim();
  }
  if (out.length > MAX_PART_LENGTH) out = out.slice(0, MAX_PART_LENGTH).trim();
  out = out.replace(/[. ]+$/, "");
  if (RESERVED.test(out)) out = `${out}_`;
  return out;
}

function pad(n: number, width: number | undefined): string {
  return width ? String(n).padStart(width, "0") : String(n);
}

/** "S{s.pad(2)}E{e.pad(2)}" with episodes 1,2 → "S01E01-E02" (every episode listed, as Kodi reads it). */
function numbers(list: number[], width: number | undefined, before: string): string {
  if (!list.length) return "";
  const letter = /([A-Za-z])$/.exec(before)?.[1] ?? "";
  return list.map((n, i) => (i === 0 ? pad(n, width) : `-${letter}${pad(n, width)}`)).join("");
}

function joinTitles(titles: string[]): string {
  const unique = titles.map((t) => t.trim()).filter((t, i, a) => t && a.indexOf(t) === i);
  return unique.join(" & ");
}

/** Fills a template. Each placeholder value is made Windows-safe before it goes in. */
export function renderTemplate(template: string, v: NamingValues): RenderedName {
  const rawParts = template.split(/[\\/]/);
  let showFolderIndex = -1;
  const parts = rawParts.map((part, idx) => {
    if (idx < rawParts.length - 1 && showFolderIndex === -1 && /\{n(\.pad\(\d\))?\}/.test(part)) showFolderIndex = idx;
    const filled = part.replace(TOKEN, (_m, key: string, w: string | undefined, offset: number) => {
      const width = w ? Number(w) : undefined;
      const before = part.slice(0, offset);
      switch (key) {
        case "n":
          return safeText(v.show);
        case "y":
          return v.year ? String(v.year) : "";
        case "s":
          return pad(v.season, width);
        case "e":
          return numbers(v.episodes, width, before);
        case "t":
          return safeText(joinTitles(v.titles));
        case "a":
          return numbers(v.absolute ?? [], width, before);
        case "d":
          return v.airDate ?? "";
        case "source":
          return v.source === "tmdb" ? "TMDB" : v.source === "tvmaze" ? "TVmaze" : "";
        default:
          return "";
      }
    });
    return tidyPart(filled);
  });
  return { parts, showFolderIndex };
}
