// Show picker help (owner, 2026-11-24, after picking Dragon Ball Z for Dragon Ball by mistake):
// the search results are ranked so the show whose name and year fit the files comes first, and a
// show that clearly doesn't fit the files gets a warning. Pure: no I/O.

import { showKey } from "./parseFilename";
import type { ShowMatch } from "./types";

/**
 * Best fit first: the exact name AND the year of the files, then the exact name or the year, then
 * the source's own order (TMDB sorts by popularity, which put Dragon Ball Z before Dragon Ball).
 */
export function rankShows(matches: ShowMatch[], name: string, year?: number): ShowMatch[] {
  const key = showKey(name);
  const score = (m: ShowMatch) => (key && showKey(m.name) === key ? 2 : 0) + (year && m.year === year ? 2 : 0);
  return matches
    .map((m, i) => ({ m, i, s: score(m) }))
    .sort((a, b) => b.s - a.s || a.i - b.i)
    .map((x) => x.m);
}

/** "Fuji TV, TV Asahi, Kansai TV + 27 more": long network lists cut short for a show card. */
export function shortNetworks(network: string | undefined, keep = 3): string | undefined {
  if (!network) return undefined;
  const parts = network.split(", ");
  return parts.length > keep ? `${parts.slice(0, keep).join(", ")} + ${parts.length - keep} more` : network;
}

/** "First aired 1986 · 153 episodes" for a show card (the parts that are known). */
export function showFacts(s: Pick<ShowMatch, "year" | "episodeCount">): string {
  return [s.year ? `First aired ${s.year}` : "", s.episodeCount !== undefined ? `${s.episodeCount} episode${s.episodeCount === 1 ? "" : "s"}` : ""].filter(Boolean).join(" · ");
}

/** Words too common to prove a show fits ("The Office" must not fit "The Walking Dead" because of "the"). */
const COMMON_WORDS = new Set(["the", "a", "an", "of", "and"]);

const wordsOf = (text: string): string[] => showKey(text).split(" ").filter((w) => w && !COMMON_WORDS.has(w));

/** Docs/12 F1 rule: the file's year and the show's start year must not differ by more than 1 (unknown year: fits). */
export function yearFits(fileYear: number | undefined, showYear: number | undefined): boolean {
  return !(fileYear && showYear && Math.abs(fileYear - showYear) > 1);
}

/** Docs/12 F1 rule: at least one whole word of the file's show name is in the show's name or one of its other names. */
export function nameFits(fileName: string | undefined, show: Pick<ShowMatch, "name" | "altNames">): boolean {
  const mine = wordsOf(fileName ?? "");
  if (!mine.length) return true; // nothing to compare
  const theirs = new Set([show.name, ...(show.altNames ?? [])].flatMap(wordsOf));
  return mine.some((w) => theirs.has(w));
}

/**
 * Whether the first card may be highlighted as "Use this show": the year and the name must fit
 * (docs/12 F1). The third rule, "at least one file matches an episode", needs the episode list
 * and is checked by the screen (noFileMatches in matcher.ts).
 */
export function mayRecommend(files: { year?: number; name?: string }, show: Pick<ShowMatch, "name" | "year" | "altNames">): boolean {
  return yearFits(files.year, show.year) && nameFits(files.name, show);
}

/**
 * Warnings when a show clearly doesn't fit the files: a different start year than the folder or
 * file names give (2 years or more apart), more files than the show has episodes, or far fewer
 * (under 60 %, said gently: having part of a show is normal).
 */
export function showFitWarnings(files: { year?: number; count?: number; name?: string }, show: Pick<ShowMatch, "name" | "year" | "episodeCount" | "altNames">): string[] {
  const out: string[] = [];
  if (!yearFits(files.year, show.year)) {
    out.push(`Your files say ${files.year}, but ${show.name} started in ${show.year}.`);
  }
  if (!nameFits(files.name, show)) {
    out.push(`No word of "${files.name}" appears in the names ${show.name} is known by.`);
  }
  const eps = show.episodeCount;
  // No count when only some of the files are on the page ("Back to these N", "Rename again").
  if (eps !== undefined && eps > 0 && files.count !== undefined) {
    if (files.count > eps) out.push(`${files.count} files, but ${show.name} has only ${eps} episode${eps === 1 ? "" : "s"}.`);
    else if (files.count < eps * 0.6) out.push(`${files.count} files, but ${show.name} has ${eps} episodes. Fine if you only have part of it; otherwise check it's the right show.`);
  }
  return out;
}
