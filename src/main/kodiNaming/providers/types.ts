// The "provider" interface every episode source implements (docs/09 section 4). Adding a source
// later (TheTVDB, AniDB…) means writing one more of these; the matcher never sees the difference.

import type { EpisodeInfo, ProviderId, ShowMatch } from "../../../shared/kodiNaming/types";
import type { LookupOptions } from "./http";

export interface EpisodeProvider {
  readonly id: ProviderId;
  /** False when the source can't be used now (TMDB without a key). */
  available(): boolean;
  /** Shows whose name matches; a year (when known) moves shows from that year to the top. */
  searchShows(name: string, year?: number, opts?: LookupOptions): Promise<ShowMatch[]>;
  /** Every episode of the show, specials included as season 0. */
  getEpisodes(showId: string, opts?: LookupOptions): Promise<EpisodeInfo[]>;
  /** Episodes that aired on a day (YYYY-MM-DD); empty when none. */
  findByAirDate(showId: string, date: string): Promise<EpisodeInfo[]>;
}

/** Numbers regular episodes 1, 2, 3… in season order (anime "absolute" numbers). */
export function addAbsoluteNumbers(episodes: EpisodeInfo[]): EpisodeInfo[] {
  const regular = episodes
    .filter((e) => !e.special && e.season >= 1)
    .sort((a, b) => a.season - b.season || a.episode - b.episode);
  regular.forEach((e, i) => (e.absolute = i + 1));
  return episodes.sort((a, b) => a.season - b.season || a.episode - b.episode);
}

/** Puts shows from the given year first, keeping the source's order otherwise. */
export function preferYear(matches: ShowMatch[], year?: number): ShowMatch[] {
  if (!year) return matches;
  return [...matches.filter((m) => m.year === year), ...matches.filter((m) => m.year !== year)];
}

export function yearOf(date: unknown): number | undefined {
  return typeof date === "string" && /^\d{4}/.test(date) ? Number(date.slice(0, 4)) : undefined;
}

export function str(v: unknown): string | undefined {
  return typeof v === "string" && v.trim() ? v : typeof v === "number" ? String(v) : undefined;
}

/** Other names for a show, without empty ones, repeats or the main name. */
export function altNamesOf(main: string, names: (string | undefined | null)[]): string[] | undefined {
  const out = [...new Set(names.filter((n): n is string => typeof n === "string" && n.trim() !== "" && n !== main))];
  return out.length ? out : undefined;
}
