// Matches files to episodes and builds the old → new preview (docs/09 sections 2 and 7).
// Pure: the "does this path exist?" check is passed in, so nothing here touches the disk.
//
// Never targets an existing file: a row whose new name is already taken (on disk, by another
// row, or by a subtitle file) is "blocked" and can't be ticked. Rows the app is unsure about are
// "unsure" and unticked by default; the user decides.

import { episodeCode, episodeFromText, titleLikeness, toKodiOrder, type OrderComparison, type OrderLink } from "./episodeOrder";
import { MOVIE_NOTE, SHOW_FOLDER_HINT, type DestinationMode } from "./destination";
import { addKodiId, kodiIdTag } from "./kodiIds";
import { seasonFromFolder, showFromFolder, showKey } from "./parseFilename";
import { checkTemplate, renderTemplate } from "./template";
import type { EpisodeInfo, ParsedName, ProviderId, ShowMatch } from "./types";

export interface InputFile {
  /** Full path of the video. */
  path: string;
  parsed: ParsedName;
  /** Full paths of files travelling with it (subtitles with the same start of name). */
  sidecars?: string[];
  /** The container's own title tag (ffprobe format tags), used as strong evidence of the episode. */
  embeddedTitle?: string;
}

/** "movie": looks like a movie; never searched for, never renamed (Movies mode comes later). */
export type RowStatus = "ready" | "unsure" | "blocked" | "unchanged" | "no-match" | "movie";

export interface PreviewRow {
  source: string;
  /** Full new path (undefined when no episode was matched). */
  target?: string;
  status: RowStatus;
  /** Ticked by default only when "ready". */
  include: boolean;
  /** Plain-language reasons shown on the row (any reason makes a row unsure). */
  reasons: string[];
  /** Plain-language information that is not a worry ("The title inside the file agrees"). */
  info: string[];
  /** Set when the file's DVD-order number was converted: "Episode 1 → S01E13 Asteroid Blues (DVD order converted)". */
  conversion?: string;
  matchedBy: "season-episode" | "absolute" | "air-date" | "special" | "title" | "picked" | "none";
  episodes: EpisodeInfo[];
  sidecars: { source: string; target?: string }[];
  /** "move" on the same drive; "copy" when the target is on another drive (the original stays). */
  operation: "move" | "copy";
}

/** "Kodi order" chosen for a show whose files are in DVD order (docs/09 decision 23). */
export interface KodiOrderPlan {
  /** The DVD-order list (TVmaze) the files' numbers are read against. */
  dvdEpisodes: EpisodeInfo[];
  comparison: OrderComparison;
  dvdSource: ProviderId;
}

export interface PreviewOptions {
  /**
   * "library" (default): `root` is the library folder. "organize-here": `root` is the folder the
   * user added ("" = each file's own folder); Show/Season folders are made there. "rename-only":
   * each file keeps its folder; only the file-name part of the layout is used.
   */
  destination?: DestinationMode;
  root: string;
  /** Renumber files from DVD order to the show's (Kodi/TMDB) order. */
  kodiOrder?: KodiOrderPlan;
  template: string;
  addKodiIds: boolean;
  /** True when something already exists at this path (case-insensitive on Windows). */
  exists: (path: string) => boolean;
  /** Path separator (Windows: "\\"). */
  sep?: string;
  /** Longest full path allowed (Windows without long-path support: 259). */
  maxPath?: number;
  /**
   * Episodes the user chose by hand ("Choose episode" on a row), by file path. The episode is
   * taken from the list the names come from (`episodes`), so no conversion is applied to it.
   */
  picked?: Record<string, { season: number; episode: number }>;
}

/** Shown on a row whose episode the user chose by hand. */
export const PICKED_NOTE = "Episode picked by you";

export interface Preview {
  /** First line of the preview: the exact destination ("Will create: R:\\Sdownloads\\Cowboy Bebop (1998)\\"). */
  headline: string;
  rows: PreviewRow[];
  /** Notes for the whole preview (Kodi ID substitute, bad layout…). */
  notes: string[];
}

const code = (s: number, e: number) => `S${String(s).padStart(2, "0")}E${String(e).padStart(2, "0")}`;

function lastSep(p: string): number {
  return Math.max(p.lastIndexOf("\\"), p.lastIndexOf("/"));
}
function fileNameOf(p: string): string {
  return p.slice(lastSep(p) + 1);
}
function extOf(p: string): string {
  const name = fileNameOf(p);
  const dot = name.lastIndexOf(".");
  return dot > 0 ? name.slice(dot) : "";
}
const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
/** "c:" or "\\server\share" (lower case); "" when the path has neither. */
/**
 * True when a subtitle belongs to a video: its name is the video's name followed by "." and the
 * rest ("Ep 04.en.srt" for "Ep 04.mkv"). Without the "." check, "Episode 1.mkv" would also claim
 * "Episode 10.srt" (docs/14, R1).
 */
export function isSidecarName(videoStem: string, subtitleName: string): boolean {
  const stem = videoStem.toLowerCase();
  const name = subtitleName.toLowerCase();
  return name.startsWith(stem) && name.charAt(stem.length) === ".";
}

export function driveOf(p: string): string {
  const m = p.match(/^([a-z]:)/i) ?? p.match(/^([\\/]{2}[^\\/]+[\\/][^\\/]+)/);
  return m ? m[1].toLowerCase().replace(/\//g, "\\") : "";
}

/** True when a folder is named after the show: "Cowboy Bebop", or a release folder such as
 * "[YakuboEncodes] Cowboy Bebop - 01 ~ 26 + Movie [BD 1080p]". */
export function folderIsForShow(folderName: string, showName: string): boolean {
  const f = showKey(showFromFolder(folderName).name);
  const s = showKey(showName);
  return !!s && (f === s || f.startsWith(s + " "));
}

/**
 * Where "Organize here" puts the show folder: the given folder, or BESIDE it when the files sit in
 * a season folder ("Season 1") and/or a folder named after the show, including a release folder
 * holding the episodes (owner, dry-run point C). Never nests a second show folder inside the first.
 */
export function organizeBase(dir: string, showName: string): string {
  let d = dir.replace(/[\\/]+$/, "");
  for (let i = 0; i < 2; i++) {
    const cut = lastSep(d);
    if (cut <= 0) break;
    const name = d.slice(cut + 1);
    const isSeason = seasonFromFolder(name) !== undefined;
    const isShow = folderIsForShow(name, showName);
    if (!isSeason && !isShow) break;
    d = d.slice(0, cut);
    if (isShow) break;
  }
  return d;
}

interface Match {
  episodes: EpisodeInfo[];
  info?: string[];
  conversion?: string;
  matchedBy: PreviewRow["matchedBy"];
  unsure: string[];
  fail?: string;
}

/** Finds the episode(s) one file is. */
export function matchEpisodes(parsed: ParsedName, episodes: EpisodeInfo[]): Match {
  const regularSeasons = new Set(episodes.filter((e) => !e.special && e.season >= 1).map((e) => e.season));
  const oneSeason = regularSeasons.size <= 1;
  const find = (s: number, e: number) => episodes.find((x) => x.season === s && x.episode === e);
  const byAbsolute = (nums: number[]) => nums.map((n) => episodes.find((x) => x.absolute === n));
  const lowParse = parsed.confidence === "low" ? ["The file name was hard to read"] : [];

  if (parsed.airDate) {
    const hits = episodes.filter((e) => e.airDate === parsed.airDate);
    if (!hits.length) return { episodes: [], matchedBy: "air-date", unsure: [], fail: `No episode aired on ${parsed.airDate}` };
    if (hits.length > 1) {
      return { episodes: [hits[0]], matchedBy: "air-date", unsure: [`${hits.length} episodes aired on ${parsed.airDate}; check which one this is`] };
    }
    return { episodes: hits, matchedBy: "air-date", unsure: lowParse };
  }

  if (parsed.special || parsed.season === 0) {
    if (!parsed.episodes.length) return { episodes: [], matchedBy: "special", unsure: [], fail: "Special without a number: pick the episode" };
    const hits = parsed.episodes.map((n) => find(0, n));
    if (hits.some((h) => !h)) return { episodes: [], matchedBy: "special", unsure: [], fail: `${code(0, parsed.episodes[0])} is not in the list of specials` };
    const unsure = [...lowParse];
    if (hits.some((h) => h!.numberGuessed)) unsure.push("TVmaze has no numbers for specials; S00 numbers are counted in air-date order");
    return { episodes: hits as EpisodeInfo[], matchedBy: "special", unsure };
  }

  if (parsed.season !== undefined && parsed.episodes.length) {
    const hits = parsed.episodes.map((n) => find(parsed.season!, n));
    if (hits.every(Boolean)) return { episodes: hits as EpisodeInfo[], matchedBy: "season-episode", unsure: lowParse };
    // S01E27 when season 1 has 26: anime release groups often count straight through.
    if (parsed.season === 1) {
      const abs = byAbsolute(parsed.episodes);
      if (abs.every(Boolean)) {
        const to = abs.map((e) => code(e!.season, e!.episode)).join(", ");
        return { episodes: abs as EpisodeInfo[], matchedBy: "absolute", unsure: [`${code(1, parsed.episodes[0])} doesn't exist; read as episode ${parsed.episodes[0]} counted from the start → ${to}`] };
      }
    }
    return { episodes: [], matchedBy: "season-episode", unsure: [], fail: `${code(parsed.season, parsed.episodes[0])} is not in the episode list` };
  }

  const nums = parsed.absolute.length ? parsed.absolute : parsed.episodes;
  if (nums.length) {
    const abs = byAbsolute(nums);
    if (!abs.every(Boolean)) return { episodes: [], matchedBy: "absolute", unsure: [], fail: `Episode ${nums[0]} is not in the episode list` };
    const unsure = [...lowParse];
    if (!oneSeason) {
      const to = abs.map((e) => code(e!.season, e!.episode)).join(", ");
      unsure.push(`Matched by absolute number ${nums.join(", ")} → ${to}`);
    }
    return { episodes: abs as EpisodeInfo[], matchedBy: "absolute", unsure };
  }

  return { episodes: [], matchedBy: "none", unsure: [], fail: "No episode number found" };
}

/** True when files were given and not one of them matches an episode of the list (docs/12 F1, third rule). */
export function noFileMatches(files: ParsedName[], episodes: EpisodeInfo[]): boolean {
  return files.length > 0 && files.every((p) => matchEpisodes(p, episodes).episodes.length === 0);
}

/** The file's own numbering, as written: "S01E01", "S01E01-E02" or "Episode 1". */
function fileNumberLabel(p: ParsedName, fallback: EpisodeInfo[]): string {
  if (p.season !== undefined && p.episodes.length) return `${code(p.season, p.episodes[0])}${p.episodes.slice(1).map((e) => `-E${String(e).padStart(2, "0")}`).join("")}`;
  const nums = p.absolute.length ? p.absolute : p.episodes;
  if (nums.length) return `Episode ${nums.join(" & ")}`;
  return fallback.map((e) => code(e.season, e.episode)).join("-");
}

/**
 * What a row says about how its DVD episode was lined up with the Kodi list (undefined when the
 * titles simply agree). Identical titles never read "X is called X".
 */
export function linkNote(l: Pick<OrderLink, "dvd" | "kodi" | "how" | "confirmed">, kodiLabel: string): string | undefined {
  if (!l.kodi) return undefined;
  const differs = titleLikeness(l.dvd.title, l.kodi.title) === null;
  const called = differs ? `"${l.dvd.title}" is called "${l.kodi.title}" on ${kodiLabel}` : `"${l.dvd.title}"`;
  if (l.how === "air-date") return l.confirmed ? `${called}; same air date, and the episodes either side agree` : `${called}; lined up by air date only`;
  if (l.how === "neighbours") return `${called}; lined up by position (the only episode between its neighbors)`;
  return undefined;
}

/**
 * Finds the episode(s) one file is, using (1) its number, (2) a title inside the file or in its
 * name as strong evidence, and (3) for "Kodi order", the DVD → TMDB line-up by title.
 */
function resolveFile(f: InputFile, show: ShowMatch, episodes: EpisodeInfo[], opts: PreviewOptions): Match {
  const plan = opts.kodiOrder;
  const list = plan ? plan.dvdEpisodes : episodes;
  const info: string[] = [];
  let m: Match = matchEpisodes(f.parsed, list);

  // A title that names one episode beats the number (no deep scans: tag and file name only).
  const fromTag = episodeFromText(f.embeddedTitle, list, show.name);
  const named = fromTag ?? episodeFromText(f.parsed.fileName, list, show.name);
  const where = fromTag ? "the title inside the file" : "the title in the file name";
  if (named) {
    if (m.fail || !m.episodes.length) {
      m = { episodes: [named], matchedBy: "title", unsure: [] };
      info.push(`Matched by ${where}: "${named.title}"`);
    } else if (m.episodes.length === 1 && m.episodes[0] !== named) {
      const was = m.episodes[0];
      m = {
        episodes: [named],
        matchedBy: "title",
        unsure: [`The number says ${fileNumberLabel(f.parsed, [was])} ("${was.title}"), but ${where} says "${named.title}"; using the title`],
      };
    } else if (fromTag && m.episodes.includes(named)) {
      info.push("The title inside the file agrees");
    }
  }
  if (!plan || m.fail || !m.episodes.length) return { ...m, info };

  // Kodi order: each DVD episode → the same episode in TMDB's list. Never guessed.
  const dvdLabel = plan.dvdSource === "tvmaze" ? "TVmaze" : "TMDB";
  const kodiLabel = show.source === "tmdb" ? "TMDB" : "TVmaze";
  const links = m.episodes.map((e) => toKodiOrder(plan.comparison, e));
  const missing = m.episodes.find((e, i) => !links[i]?.kodi);
  if (missing) {
    return {
      episodes: [],
      matchedBy: m.matchedBy,
      unsure: [],
      info,
      fail: `"${missing.title}" (${dvdLabel} ${code(missing.season, missing.episode)}) couldn't be found in ${kodiLabel}'s list, so it can't be renumbered safely; pick the episode by hand`,
    };
  }
  const kodiEps = links.map((l) => l!.kodi!);
  const unsure = [...m.unsure];
  for (const l of links) {
    const msg = linkNote(l!, kodiLabel);
    if (!msg) continue;
    if (l!.how === "air-date" && !l!.confirmed) unsure.push(msg);
    else info.push(msg);
  }
  const changed = links.some((l) => l!.dvd.season !== l!.kodi!.season || l!.dvd.episode !== l!.kodi!.episode);
  const from = m.matchedBy === "title" ? links.map((l) => episodeCode(l!.dvd)).join("-") : fileNumberLabel(f.parsed, m.episodes);
  const to = `${kodiEps.map((e, i) => (i === 0 ? code(e.season, e.episode) : `E${String(e.episode).padStart(2, "0")}`)).join("-")} ${kodiEps.map((e) => e.title).join(" & ")}`.trim();
  return {
    episodes: kodiEps,
    matchedBy: m.matchedBy,
    unsure,
    info,
    conversion: changed ? `${from} → ${to} (DVD order converted)` : undefined,
  };
}

/** Builds the preview rows for one show. */
export function buildPreview(files: InputFile[], show: ShowMatch, episodes: EpisodeInfo[], opts: PreviewOptions): Preview {
  const sep = opts.sep ?? "\\";
  const maxPath = opts.maxPath ?? 259;
  const notes: string[] = [];
  const templateProblems = checkTemplate(opts.template);
  if (templateProblems.length) {
    return {
      rows: files.map((f) => ({ source: f.path, status: "no-match", include: false, reasons: templateProblems, info: [], matchedBy: "none", episodes: [], sidecars: (f.sidecars ?? []).map((s) => ({ source: s })), operation: "move" })),
      headline: "The layout can't be used.",
      notes: ["The layout can't be used: " + templateProblems.join(" ")],
    };
  }
  const destination = opts.destination ?? "library";
  const renameOnly = destination === "rename-only";
  const idTag = opts.addKodiIds && !renameOnly ? kodiIdTag(show) : undefined;
  if (renameOnly) notes.push(`Rename only: no show folder is made. ${SHOW_FOLDER_HINT}`);
  if (opts.addKodiIds && renameOnly) notes.push('Kodi IDs go on the show folder; "Rename only" makes no show folder, so none is added.');
  if (opts.kodiOrder) {
    const dvd = opts.kodiOrder.dvdSource === "tvmaze" ? "TVmaze" : "TMDB";
    notes.push(`Broadcast order: file numbers are read in DVD order (${dvd}) and renumbered to ${show.source === "tmdb" ? "TMDB" : "TVmaze"}'s order.`);
  }
  let idNoteAdded = false;
  const root = opts.root.replace(/[\\/]+$/, "");

  const showDirs = new Set<string>();
  const rows: PreviewRow[] = files.map((f) => {
    const sidecars = (f.sidecars ?? []).map((s) => ({ source: s }) as { source: string; target?: string });
    if (f.parsed.movie) return movieRow(f);
    const pick = opts.picked?.[f.path];
    const pickedEp = pick ? episodes.find((e) => e.season === pick.season && e.episode === pick.episode) : undefined;
    const m: Match = pickedEp ? { episodes: [pickedEp], matchedBy: "picked", unsure: [], info: [PICKED_NOTE] } : resolveFile(f, show, episodes, opts);
    if (m.fail || !m.episodes.length) {
      return { source: f.path, status: "no-match", include: false, reasons: [m.fail ?? "No match", ...f.parsed.notes], info: m.info ?? [], matchedBy: m.matchedBy, episodes: [], sidecars, operation: "move" };
    }
    const eps = m.episodes;
    const reasons = [...m.unsure];
    const twoSeasons = new Set(eps.map((e) => e.season)).size > 1;
    if (twoSeasons) reasons.push("The episodes in this file are in different seasons");
    const unsure = reasons.length > 0;
    // A missing title is only a note: the name still works, it just ends at the episode number.
    if (eps.some((e) => !e.title)) reasons.push("No episode title yet on " + (show.source === "tmdb" ? "TMDB" : "TVmaze"));

    const rendered = renderTemplate(opts.template, {
      show: show.name,
      year: show.year,
      season: eps[0].season,
      episodes: eps.map((e) => e.episode),
      titles: eps.map((e) => e.title),
      absolute: eps.map((e) => e.absolute).filter((n): n is number => n !== undefined),
      airDate: eps[0].airDate,
      source: show.source,
    });
    let parts = rendered.parts;
    if (idTag) {
      const withId = addKodiId(parts, rendered.showFolderIndex, idTag);
      parts = withId.parts;
      if (withId.note && !idNoteAdded) {
        notes.push(withId.note);
        idNoteAdded = true;
      }
    }
    const videoName = fileNameOf(f.path);
    const videoStem = videoName.slice(0, videoName.length - extOf(f.path).length);
    const fileDir = f.path.slice(0, lastSep(f.path));
    const base = destination === "organize-here" ? organizeBase(root || fileDir, show.name) : root;
    const targetStem = renameOnly ? fileDir + sep + parts[parts.length - 1] : base + sep + parts.join(sep);
    if (!renameOnly) showDirs.add(base + sep + (rendered.showFolderIndex >= 0 && parts.length > 1 ? parts.slice(0, rendered.showFolderIndex + 1).join(sep) : parts.slice(0, -1).join(sep)));
    const target = targetStem + extOf(f.path);
    const operation = driveOf(target) !== driveOf(f.path) ? "copy" : "move";
    const info = [...(m.info ?? [])];
    if (operation === "copy") info.push("Other drive: will be copied and checked; the original stays");
    for (const s of sidecars) {
      const name = fileNameOf(s.source);
      // "Ep 04.en.srt" beside "Ep 04.mkv" keeps ".en.srt".
      s.target = isSidecarName(videoStem, name) ? targetStem + name.slice(videoStem.length) : undefined;
    }
    return {
      source: f.path,
      target,
      status: unsure ? "unsure" : "ready",
      include: !unsure,
      reasons,
      info,
      conversion: m.conversion,
      matchedBy: m.matchedBy,
      episodes: eps,
      sidecars,
      operation,
    };
  });

  // Two files that are the same episode: neither is ticked; the user picks.
  const byEpisode = new Map<string, PreviewRow[]>();
  for (const r of rows) {
    for (const e of r.episodes) {
      const k = `${e.season}x${e.episode}`;
      byEpisode.set(k, [...(byEpisode.get(k) ?? []), r]);
    }
  }
  for (const [k, list] of byEpisode) {
    if (list.length < 2) continue;
    const [s, e] = k.split("x").map(Number);
    for (const r of list) {
      if (r.status === "ready") r.status = "unsure";
      r.include = false;
      const msg = `${list.length} files match ${code(s, e)}`;
      if (!r.reasons.includes(msg)) r.reasons.push(msg);
    }
  }

  // Already named, taken targets, too-long paths.
  const sourcesLower = new Set(rows.flatMap((r) => [r.source, ...r.sidecars.map((s) => s.source)]).map((p) => p.toLowerCase()));
  const targetCount = new Map<string, number>();
  for (const r of rows) for (const t of [r.target, ...r.sidecars.map((s) => s.target)]) if (t) targetCount.set(t.toLowerCase(), (targetCount.get(t.toLowerCase()) ?? 0) + 1);

  for (const r of rows) {
    if (!r.target) continue;
    if (r.target === r.source && r.sidecars.every((s) => !s.target || s.target === s.source)) {
      r.status = "unchanged";
      r.include = false;
      r.reasons.push("Already named this way");
      continue;
    }
    const pairs = [{ source: r.source, target: r.target }, ...r.sidecars.filter((s) => s.target)] as { source: string; target: string }[];
    for (const p of pairs) {
      const t = p.target;
      if (same(t, p.source)) continue; // only the letter case changes: allowed
      let blocked: string | undefined;
      if (opts.exists(t) || sourcesLower.has(t.toLowerCase())) blocked = `A file called "${fileNameOf(t)}" already exists there`;
      else if ((targetCount.get(t.toLowerCase()) ?? 0) > 1) blocked = `Another file in this list would get the name "${fileNameOf(t)}"`;
      else if (t.length > maxPath) blocked = `The new path is too long for Windows (${t.length} characters, limit ${maxPath})`;
      if (blocked) {
        r.status = "blocked";
        r.include = false;
        if (!r.reasons.includes(blocked)) r.reasons.push(blocked);
      }
    }
    for (const s of r.sidecars) if (!s.target) r.reasons.push(`"${fileNameOf(s.source)}" stays where it is (its name doesn't start like the video's)`);
  }

  // First line: exactly where the files go.
  let headline: string;
  const dirs = [...showDirs].filter((d) => !d.endsWith(sep));
  if (renameOnly) headline = "Files stay in their folders; only their names change.";
  else if (!dirs.length) headline = "No file has a new place yet.";
  else {
    const make = dirs.filter((d) => !opts.exists(d));
    const into = dirs.filter((d) => opts.exists(d));
    headline = [make.length ? `Will create: ${make.map((d) => d + sep).join(", ")}` : "", into.length ? `Will add to: ${into.map((d) => d + sep).join(", ")}` : ""].filter(Boolean).join("; ");
  }
  return { headline, rows, notes: [headline, ...notes] };
}

/** The row for a movie-looking file: never searched for, never renamed. */
export function movieRow(f: InputFile): PreviewRow {
  return {
    source: f.path,
    status: "movie",
    include: false,
    reasons: [],
    info: [MOVIE_NOTE],
    matchedBy: "none",
    episodes: [],
    sidecars: (f.sidecars ?? []).map((s) => ({ source: s })),
    operation: "move",
  };
}

/** Movie-looking files, kept out of the show groups (no show search for them). */
export function findMovies(files: InputFile[]): InputFile[] {
  return files.filter((f) => f.parsed.movie);
}

/** Groups files by show name (for one "confirm the show" step per show). Largest group first.
 * Movie-looking files are left out (see findMovies). */
export function groupByShow(files: InputFile[]): { name: string; year?: number; files: InputFile[] }[] {
  const groups = new Map<string, InputFile[]>();
  for (const f of files) if (!f.parsed.movie) groups.set(f.parsed.showKey, [...(groups.get(f.parsed.showKey) ?? []), f]);
  const commonest = <T>(xs: T[]): T | undefined => {
    const c = new Map<T, number>();
    for (const x of xs) if (x !== undefined) c.set(x, (c.get(x) ?? 0) + 1);
    return [...c.entries()].sort((a, b) => b[1] - a[1])[0]?.[0];
  };
  return [...groups.values()]
    .map((list) => ({
      name: commonest(list.map((f) => f.parsed.showName)) ?? "",
      year: commonest(list.map((f) => f.parsed.year).filter((y): y is number => y !== undefined)),
      files: list,
    }))
    .sort((a, b) => b.files.length - a.files.length);
}
