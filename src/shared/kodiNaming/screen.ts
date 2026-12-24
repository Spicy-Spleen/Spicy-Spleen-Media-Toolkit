// Wording and small decisions for the Name for Kodi page (design: docs/mockups/kodi_v2.html).
// Pure, so the tests can check them; the page only lays them out.

import type { OrderChoice, OrderQuestion } from "./episodeOrder";
import type { PreviewRow } from "./matcher";
import type { EpisodeInfo, ProviderId } from "./types";
import type { DestinationMode } from "./destination";
import { checkTemplate, renderTemplate } from "./template";

// The page's user-visible name (owner, 2026-11-24: "Name for Kodi" became "Media Organizer").
// Internal ids stay "kodi" (section id, settings key "nameForKodi", rename-undo folder, IPC), so
// existing rename history and the TMDB key keep working.
export const MEDIA_ORGANIZER_NAME = "Media Organizer";
/** Tooltip on the sidebar entry. */
export const MEDIA_ORGANIZER_HINT = "Match, rename and organize your media library.";
/** Beside the page title. Becomes "Prepare your movies and TV shows for Kodi, Plex and Jellyfin." when Movies mode exists. */
export const MEDIA_ORGANIZER_SUBTITLE = "Prepare your TV shows for Kodi, Plex and Jellyfin.";

export type BadgeKind = "ok" | "warn" | "mut" | "bad";

/** The status badge of a row: "✓ Ready", "! Check", "– Skipped", "✕ Blocked". */
export function statusBadge(row: Pick<PreviewRow, "status">): { kind: BadgeKind; text: string } {
  switch (row.status) {
    case "ready":
      return { kind: "ok", text: "✓ Ready" };
    case "unsure":
    case "no-match":
      return { kind: "warn", text: "! Check" };
    case "blocked":
      return { kind: "bad", text: "✕ Blocked" };
    case "unchanged":
    case "movie":
    default:
      return { kind: "mut", text: "– Skipped" };
  }
}

/** Can the user tick this row? Only rows with a new name that would not hit an existing file. */
export function canSelect(row: Pick<PreviewRow, "status" | "target">): boolean {
  return !!row.target && (row.status === "ready" || row.status === "unsure");
}

/** Rows that need the user: unsure (unticked by default) or no episode found. */
export function needsChoice(row: Pick<PreviewRow, "status">): boolean {
  return row.status === "unsure" || row.status === "no-match";
}

/** Rows ticked by default: ready ones only. Selected and ready are separate (unsure rows never start ticked). */
export function defaultSelection(rows: Pick<PreviewRow, "source" | "status" | "target" | "include">[]): Set<string> {
  return new Set(rows.filter((r) => r.include && r.status === "ready" && canSelect(r)).map((r) => r.source));
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** Footer: "25 selected · 1 needs a choice (not included) · 1 movie skipped". */
export function footerSummary(rows: Pick<PreviewRow, "source" | "status" | "target">[], selected: Set<string>): { selected: number; rest: string[] } {
  const sel = rows.filter((r) => selected.has(r.source) && canSelect(r)).length;
  const waiting = rows.filter((r) => needsChoice(r) && !selected.has(r.source)).length;
  const blocked = rows.filter((r) => r.status === "blocked").length;
  const named = rows.filter((r) => r.status === "unchanged").length;
  const movies = rows.filter((r) => r.status === "movie").length;
  const rest = [
    waiting ? `${waiting} ${waiting === 1 ? "needs" : "need"} a choice (not included)` : "",
    blocked ? `${plural(blocked, "file")} can't be renamed` : "",
    named ? `${named} already named` : "",
    movies ? `${plural(movies, "movie")} skipped` : "",
  ].filter(Boolean);
  return { selected: sel, rest };
}

/**
 * "Rename 25 files" / "Copy 25 files" (a job where every file goes to another drive);
 * "Rename 148 of 153 files" whenever files are left out (owner, 2026-11-24).
 */
export function renameButtonLabel(count: number, rows: Pick<PreviewRow, "source" | "operation" | "status" | "target">[], selected: Set<string>): string {
  const chosen = rows.filter((r) => selected.has(r.source));
  const allCopy = chosen.length > 0 && chosen.every((r) => r.operation === "copy");
  const c = countLine(rows, selected);
  return `${allCopy ? "Copy" : "Rename"} ${c.needLook > 0 ? `${count} of ${plural(c.found, "file")}` : plural(count, "file")}`;
}

/** A row that is left out of the job (not ticked), apart from files already named this way. */
export function needsLook(row: Pick<PreviewRow, "source" | "status" | "target">, selected: Set<string>): boolean {
  return row.status !== "unchanged" && !(selected.has(row.source) && canSelect(row));
}

/**
 * The count line above the Rename button, always shown (owner, 2026-11-24):
 * "153 videos found · 153 ready · 0 need a look"; orange (`warn`) when anything is left out.
 */
export function countLine(rows: Pick<PreviewRow, "source" | "status" | "target">[], selected: Set<string>): { found: number; ready: number; needLook: number; named: number; text: string; warn: boolean } {
  // One entry per file, so "ready" can never be more than "found" (owner saw "115 found · 153 ready").
  const seen = new Set<string>();
  const files = rows.filter((r) => {
    const k = r.source.toLowerCase();
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
  const found = files.length;
  const ready = Math.min(found, files.filter((r) => selected.has(r.source) && canSelect(r)).length);
  const named = files.filter((r) => r.status === "unchanged").length;
  const needLook = files.filter((r) => needsLook(r, selected)).length;
  const text = [
    `${plural(found, "video")} found`,
    `${ready} ready`,
    `${needLook} ${needLook === 1 ? "needs" : "need"} a look`,
    named ? `${named} already named` : "",
  ]
    .filter(Boolean)
    .join(" · ");
  return { found, ready, needLook, named, text, warn: needLook > 0 };
}

const ATTENTION: Record<PreviewRow["status"], number> = { unsure: 0, "no-match": 0, blocked: 1, movie: 2, ready: 3, unchanged: 4 };

/** Rows needing attention first (Check, No match, Blocked, movies), then the ready ones; otherwise in file order. */
export function attentionFirst<T extends Pick<PreviewRow, "status">>(rows: T[]): T[] {
  return rows
    .map((r, i) => ({ r, i }))
    .sort((a, b) => ATTENTION[a.r.status] - ATTENTION[b.r.status] || a.i - b.i)
    .map((x) => x.r);
}

/** Why a row of the preview was not moved, in plain words. */
function leftOutReason(r: Pick<PreviewRow, "status" | "reasons">): string {
  switch (r.status) {
    case "movie":
      return "Looks like a movie: left as it is";
    case "blocked":
      return r.reasons[r.reasons.length - 1] ?? "Can't be renamed";
    case "unsure":
    case "no-match":
      return r.reasons.join("; ") || "Needs a look";
    default:
      return "Not ticked";
  }
}

/**
 * Every file of the preview that did NOT end up in its new place (owner, 2026-11-24: "5 files
 * were not moved", with the reason). Rows left out (unticked, unsure, no match, blocked, movies),
 * files the job skipped, and files that failed the check against the disk. Files already named
 * this way are not listed.
 */
export function notMovedList(
  rows: Pick<PreviewRow, "source" | "status" | "reasons" | "target">[],
  selected: Set<string>,
  result: { renamed: { from: string }[]; copied: { from: string }[]; skipped: { from: string; reason: string }[] },
): { from: string; reason: string; video: boolean }[] {
  const done = new Set([...result.renamed, ...result.copied].map((m) => m.from.toLowerCase()));
  const skipped = new Map(result.skipped.map((s) => [s.from.toLowerCase(), s.reason]));
  const videos = new Set(rows.map((r) => r.source.toLowerCase()));
  const out: { from: string; reason: string; video: boolean }[] = [];
  for (const r of rows) {
    const k = r.source.toLowerCase();
    if (r.status === "unchanged" || done.has(k)) continue;
    const ticked = selected.has(r.source) && canSelect(r);
    out.push({ from: r.source, reason: skipped.get(k) ?? (ticked ? "Not moved (no reason given)" : leftOutReason(r)), video: true });
  }
  // Subtitles that didn't go with their video.
  for (const s of result.skipped) if (!videos.has(s.from.toLowerCase()) && !done.has(s.from.toLowerCase())) out.push({ from: s.from, reason: s.reason, video: false });
  return out;
}

/** The Done step's headline: "148 renamed · 5 files were not moved" (videos only; subtitles aren't counted). */
export function doneHeadline(result: { renamed: { video?: boolean }[]; copied: { video?: boolean }[]; error?: string }, notMoved: { video: boolean }[]): string {
  if (result.error) return "Nothing was renamed";
  const moved = result.renamed.filter((m) => m.video !== false).length;
  const copied = result.copied.filter((m) => m.video !== false).length;
  const left = notMoved.filter((n) => n.video).length;
  const parts = [moved ? `${moved} renamed` : "", copied ? `${copied} copied` : "", left ? `${plural(left, "file")} ${left === 1 ? "was" : "were"} not moved` : ""].filter(Boolean);
  return parts.join(" · ") || "Nothing to rename";
}

/** The small line under a row's new name, and how it is coloured. */
export function rowNote(row: Pick<PreviewRow, "status" | "conversion" | "reasons" | "info">, kodiOrder: boolean): { text: string; tone: "accent" | "warn" | "muted" | "bad" } | undefined {
  if (row.status === "movie") return undefined;
  if (row.status === "blocked") return { text: row.reasons[row.reasons.length - 1] ?? "Can't be renamed", tone: "bad" };
  if (row.status === "unsure" || row.status === "no-match") return { text: row.reasons.join("; ") || "Check this one", tone: "warn" };
  if (row.status === "unchanged") return { text: "Already named this way", tone: "muted" };
  if (row.conversion) {
    // "Episode 1 → S01E13 Asteroid Blues (DVD order converted)" → "DVD order converted (Episode 1 → S01E13)"
    const m = /^(.*?) → (S\d+E\d+(?:-E\d+)*)\b.*\(DVD order converted\)$/.exec(row.conversion);
    return { text: m ? `DVD order converted (${m[1]} → ${m[2]})` : row.conversion, tone: "accent" };
  }
  if (row.info.length) return { text: row.info.join("; "), tone: "muted" };
  if (kodiOrder) return { text: "Same number on both sites", tone: "muted" };
  return undefined;
}

/** What the order check found, as the page needs it (built in the main process). */
export interface OrderSummary {
  question?: OrderQuestion;
  /** Plain notes ("Your files already follow TMDB's order", "Couldn't compare…"). */
  notes: string[];
  /** Episodes numbered differently on the two sites (0 when they agree or weren't compared). */
  moved: number;
  /** True when both sites' lists were compared and lined up reliably. */
  compared: boolean;
  /** Where the episode list came from. */
  source: ProviderId;
}

export interface Notice {
  /**
   * "decide": orange, with the two buttons. "ok": quiet green tick. "info": quiet green, "i" mark.
   * "silent": nothing to say (the strip keeps its place, empty, so the table doesn't move).
   */
  tone: "decide" | "ok" | "info" | "silent";
  bold?: string;
  text: string;
  /** Show a "Change" link (after the order question was answered). */
  canChange?: boolean;
}

/** The notice strip above the table: always present, so the layout never jumps. */
export function noticeFor(order: OrderSummary | undefined, choice: OrderChoice | undefined): Notice {
  if (!order) return { tone: "info", text: "Pick the show to see the new names." };
  const q = order.question;
  if (q && !choice) {
    const kodi = q.choices.find((c) => c.id === "kodi");
    return { tone: "decide", bold: "Episode numbering differs.", text: kodi?.detail ?? q.heading };
  }
  if (q && choice === "kodi") {
    return { tone: "ok", text: `Using broadcast order: ${plural(order.moved, "episode")} renumbered to match TMDB.`, canChange: true };
  }
  if (q && choice === "dvd") return { tone: "ok", text: DVD_ORDER_NOTE, canChange: true };
  if (order.notes.length) return { tone: "info", text: order.notes.join(" ") };
  if (order.source === "tvmaze") return { tone: "info", text: "Episode numbers and titles from TVmaze (no TMDB key, or TMDB had no answer)." };
  // The orders agree, or TMDB (the site Kodi uses) answered: what the user expects (owner, 2026-11-25).
  return { tone: "silent", text: "" };
}

/** The hint under the destination buttons. */
export const DESTINATION_HINT: Record<DestinationMode, string> = {
  "organize-here": "Creates show and season folders next to your files.",
  library: "Puts the files in show and season folders inside the folder you chose (copied, not moved, when it's on another drive).",
  "rename-only": "Only the file names change; the files stay where they are. Kodi needs the show folder to identify the show.",
};

/** Labels of the three destination buttons (mockup wording). */
export const DESTINATION_BUTTON: Record<DestinationMode, string> = {
  "organize-here": "Organize here",
  library: "Choose folder…",
  "rename-only": "Rename only",
};

/** "S01E08 Jupiter Jazz (1)" for the "Choose episode" menu. */
export function episodeLabel(e: Pick<EpisodeInfo, "season" | "episode" | "title">): string {
  return `S${String(e.season).padStart(2, "0")}E${String(e.episode).padStart(2, "0")}${e.title ? ` ${e.title}` : ""}`;
}

/**
 * Where a show group's files come from (docs/12 F4): the folder they share, the file's own name
 * for a single file, or the first file's name when they share no folder (other drives).
 */
export function groupSource(paths: string[]): string {
  if (!paths.length) return "";
  const parts = (p: string) => p.split(/[\\/]+/).filter(Boolean);
  const first = parts(paths[0]);
  if (paths.length === 1) return first[first.length - 1] ?? "";
  let common = first.slice(0, -1);
  for (const p of paths.slice(1)) {
    const d = parts(p).slice(0, -1);
    let n = 0;
    while (n < common.length && n < d.length && common[n].toLowerCase() === d[n].toLowerCase()) n++;
    common = common.slice(0, n);
  }
  if (!common.length) return first[first.length - 1] ?? "";
  const last = common[common.length - 1];
  return common.length === 1 && /^[a-z]:$/i.test(last) ? `${last}\\` : last;
}

/** "Cowboy Bebop (1998)" */
export function showTitle(s: { name: string; year?: number }): string {
  return s.year ? `${s.name} (${s.year})` : s.name;
}

/** "TV Tokyo, WOWOW Prime · JP · 1 season · 26 episodes · from TMDB" (parts that are known). */
export function showMeta(s: { network?: string; country?: string; source: ProviderId }, episodes?: Pick<EpisodeInfo, "season" | "special">[]): string {
  const regular = episodes?.filter((e) => !e.special && e.season > 0) ?? [];
  const seasons = new Set(regular.map((e) => e.season)).size;
  return [
    s.network,
    s.country,
    episodes ? plural(seasons, "season") : "",
    episodes ? plural(regular.length, "episode") : "",
    `from ${s.source === "tmdb" ? "TMDB" : "TVmaze"}`,
  ]
    .filter(Boolean)
    .join(" · ");
}

/** A saved TMDB key as Settings shows it: dots, then the last four characters. */
export function maskKey(key: string | undefined): string {
  const k = key?.trim() ?? "";
  if (!k) return "";
  return `${"•".repeat(Math.min(12, Math.max(4, k.length - 4)))}${k.slice(-4)}`;
}

/** Top-right corner on Library pages. */
export function onlineStatusText(hasTmdbKey: boolean): string {
  return hasTmdbKey ? "TMDB connected" : "Using TVmaze (no TMDB key)";
}

/** The steps across the top: Files → Show → Check & rename → Done. */
export const KODI_STEPS = ["Files", "Show", "Check & rename", "Done"] as const;
export type KodiStep = 0 | 1 | 2 | 3;

/**
 * "Write your own": the new path a layout gives one file (the first file in the preview with an
 * episode), e.g. "Cowboy Bebop (1998)\Season 01\Cowboy Bebop - S01E13 - Asteroid Blues.mkv".
 */
export function layoutExample(
  template: string,
  show: { name: string; year?: number; source: ProviderId },
  row: { source: string; episodes: Pick<EpisodeInfo, "season" | "episode" | "title" | "absolute" | "airDate">[] } | undefined,
): { ok: true; text: string } | { ok: false; text: string } {
  const problems = checkTemplate(template);
  if (problems.length) return { ok: false, text: problems[0] };
  const eps = row?.episodes ?? [];
  const e = eps[0] ?? { season: 1, episode: 1, title: "Episode Title", absolute: 1 };
  const ext = row ? (/\.[^.\/]+$/.exec(row.source)?.[0] ?? "") : ".mkv";
  const r = renderTemplate(template, {
    show: show.name,
    year: show.year,
    season: e.season,
    episodes: (eps.length ? eps : [e]).map((x) => x.episode),
    titles: (eps.length ? eps : [e]).map((x) => x.title),
    absolute: (eps.length ? eps : [e]).map((x) => x.absolute).filter((n): n is number => n !== undefined),
    airDate: e.airDate,
    source: show.source,
  });
  return { ok: true, text: r.parts.join("\\") + ext };
}

// ---------------------------------------------------------------------------------------------
// Telling the user the Kodi setup that matches their names (owner's Kodi test, 2026-11-24:
// Kodi's TVmaze provider with "Preferred episode order: DVD" matches DVD-order files by itself;
// the owner never knew the setting existed).

/** The two order buttons (owner, 2026-11-24: player-neutral names; ids stay "kodi" / "dvd"). */
export const ORDER_BUTTON = { kodi: "Broadcast order (recommended)", dvd: "DVD order" } as const;
/**
 * The order strip once "DVD order" is chosen (owner, 2026-11-24, sixth round): the key facts on one
 * line, the explanation behind the ⓘ. Same fixed-height strip, so nothing moves.
 */
export const DVD_STRIP = {
  label: "DVD order",
  numbers: "Numbers from TVmaze",
  kodi: "In Kodi: episode order → DVD",
  tipTitle: "Why DVD order?",
  tip: "These files use DVD episode numbers. Kodi uses broadcast order unless you change it, so set this folder's episode order to DVD in Kodi. Jellyfin: Edit metadata → Display order → DVD.",
} as const;
/** The same line as plain text (tests, screen readers). */
export const DVD_ORDER_NOTE = `${DVD_STRIP.label} · ${DVD_STRIP.numbers} · ${DVD_STRIP.kodi}`;

/** Jellyfin's equivalent, checked in Jellyfin's own source (jellyfin-web metadata editor). Plex couldn't be checked. */
export const DVD_ORDER_HINT_JELLYFIN = "Jellyfin: on the show, Edit metadata → Display order → DVD.";

/**
 * The folder to add in Kodi for a renamed file: the one that HOLDS the show folder
 * ("D:\\TV\\Dragon Ball (1986)\\Season 01\\x.mkv" gives "D:\\TV"). Adding the show folder itself
 * makes Kodi look for shows inside it (the owner's info-file test, 2026-11-24).
 */
export function kodiSourceFolder(file: string): string {
  const parts = file.split(/[\\/]/);
  parts.pop(); // the file
  if (parts.length > 1 && /^(season\s*\d+|specials)$/i.test(parts[parts.length - 1])) parts.pop();
  if (parts.length > 1) parts.pop(); // the show folder
  return parts.join("\\") || file;
}

/**
 * Done screen, DVD order only (owner, sixth round): a light reminder, not more work. Collapsed:
 * the heading and one sentence with "Show me how ▸". Expanded: the shows folder and the steps the
 * owner verified in Kodi 21 on 2026-11-24 (don't swap in other menu paths). Broadcast order: none.
 */
export const DVD_REMINDER = {
  heading: "One last thing for Kodi",
  line: "Set this folder's episode order to DVD so Kodi matches the right episodes.",
  more: "Show me how ▸",
  less: "Hide ▾",
  folder: (folder: string) => `Your shows folder: ${folder}`,
  folderNote: "(the folder that holds the show folder)",
  steps: [
    "In Kodi, add that folder as a video source with content TV shows.",
    "Information provider: TVmaze. Open its Settings → Preferred episode order → DVD.",
    "Leave 'Selected folder contains a single TV show' unticked. Set this on that folder only, not on the show folders inside it.",
  ],
  jellyfin: DVD_ORDER_HINT_JELLYFIN,
  dismiss: "Don't show this reminder again",
} as const;

/** Show the DVD reminder on the Done screen? Only for DVD order, and never once dismissed. */
export function showDvdReminder(choice: OrderChoice | undefined, hidden: boolean | undefined): boolean {
  return choice === "dvd" && hidden !== true;
}

/**
 * Hand-picked episodes are saved as bare season/episode numbers, and the two orders number the
 * episodes differently. So when the order answer changes, the picks are dropped (and their ticks
 * with them): the same numbers would silently mean other episodes. Same answer → nothing changes.
 */
export function dropPicksOnOrderChange<T extends { choice?: string; picked: Record<string, unknown>; ticks: Record<string, boolean> }>(
  group: T,
  next: string | undefined,
): { choice: string | undefined; picked: T["picked"]; ticks: T["ticks"] } {
  if (group.choice === next) return { choice: next, picked: group.picked, ticks: group.ticks };
  const ticks = { ...group.ticks };
  for (const path of Object.keys(group.picked)) delete ticks[path];
  return { choice: next, picked: {}, ticks };
}

/**
 * What the free-space check depends on: the ticked files that are copied, and where each copy
 * goes (its target's drive/top folder). The check must run again when this changes, e.g. when
 * the library folder moves to another drive while the same files stay ticked.
 */
export function spaceCheckKey(rows: PreviewRow[], selected: Set<string>): string {
  return rows
    .filter((r) => selected.has(r.source) && r.operation === "copy")
    .map((r) => `${r.source}>${(r.target ?? "").slice(0, 3).toLowerCase()}`)
    .join("|");
}
