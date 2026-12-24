// Checks whether a TMDB show's episodes are numbered differently on TVmaze (DVD order) and builds
// the one question per show (docs/09 decision 23, "Kodi-first"). Network: one TVmaze lookup and
// one episode list per show. Failure never blocks naming: it only adds a note.

import { compareOrders, guessFileOrder, orderNote, orderQuestion, type OrderChoice, type OrderComparison, type OrderQuestion } from "../../shared/kodiNaming/episodeOrder";
import type { InputFile, KodiOrderPlan } from "../../shared/kodiNaming/matcher";
import type { EpisodeInfo, ShowMatch } from "../../shared/kodiNaming/types";
import type { EpisodeLookup } from "./providers/fallback";
import { ProviderError, throwIfCancelled, type LookupOptions } from "./providers/http";
import { TvmazeProvider } from "./providers/tvmaze";

export interface OrderCheck {
  /** Set when the orders differ and the user must choose (asked once per show). */
  question?: OrderQuestion;
  /** Plain notes for the preview ("Your files already follow TMDB's order"). */
  notes: string[];
  /** The DVD-order show and list, when found (needed for either answer). */
  dvdShow?: ShowMatch;
  dvdEpisodes?: EpisodeInfo[];
  comparison?: OrderComparison;
}

/** Compares the chosen TMDB show with the same show on TVmaze. */
export async function checkEpisodeOrder(lookup: EpisodeLookup, show: ShowMatch, episodes: EpisodeInfo[], files: InputFile[], opts: LookupOptions = {}): Promise<OrderCheck> {
  if (show.source !== "tmdb") return { notes: [] }; // TVmaze results already are DVD order
  const tvmaze = lookup.provider("tvmaze");
  if (!(tvmaze instanceof TvmazeProvider)) return { notes: [] };
  try {
    opts.onProgress?.("Finding the same show on TVmaze to compare episode orders…");
    const dvdShow = await tvmaze.lookupShow({ tvdb: show.externalIds.tvdb, imdb: show.externalIds.imdb }, opts.signal);
    if (!dvdShow) return { notes: [] };
    const dvdEpisodes = await tvmaze.getEpisodes(dvdShow.id, opts);
    throwIfCancelled(opts.signal);
    opts.onProgress?.("Lining up the two episode lists…");
    // Let the progress line reach the window before the (short) line-up work.
    await new Promise<void>((r) => setImmediate(r));
    const comparison = compareOrders(episodes, dvdEpisodes);
    return judgeOrder(show, episodes, files, { notes: [], dvdShow, dvdEpisodes, comparison });
  } catch (e) {
    if (e instanceof ProviderError && e.kind === "cancelled") throw e; // Cancel is not a "couldn't check"
    const why = e instanceof ProviderError ? e.message : "Unexpected problem.";
    return { notes: [`Couldn't check TVmaze's episode order: ${why} Names use TMDB's order.`] };
  }
}

/**
 * The question and note for THESE files, from the already fetched lists. Cheap and offline, so it
 * runs again for every group of files even when the lists come from the cache.
 */
export function judgeOrder(show: ShowMatch, episodes: EpisodeInfo[], files: InputFile[], fetched: OrderCheck): OrderCheck {
  const { dvdEpisodes, comparison } = fetched;
  if (!dvdEpisodes || !comparison) return fetched;
  const guess = guessFileOrder(
    files.map((f) => ({ parsed: f.parsed, embeddedTitle: f.embeddedTitle })),
    episodes,
    dvdEpisodes,
    show.name,
  );
  const note = orderNote(comparison, guess);
  return { ...fetched, question: orderQuestion(show.name, comparison, guess), notes: note ? [note] : [] };
}

/**
 * What to pass to buildPreview for the user's answer:
 * - "kodi": the TMDB show and list, plus the DVD → TMDB plan (files read in DVD order, renumbered);
 * - "dvd": the TVmaze show and list (DVD numbers and titles; badge and Kodi ID from TVmaze).
 */
export function previewInputsFor(
  choice: OrderChoice,
  show: ShowMatch,
  episodes: EpisodeInfo[],
  check: OrderCheck,
): { show: ShowMatch; episodes: EpisodeInfo[]; kodiOrder?: KodiOrderPlan; notes: string[] } {
  if (!check.dvdShow || !check.dvdEpisodes || !check.comparison) return { show, episodes, notes: [] };
  if (choice === "dvd") return { show: check.dvdShow, episodes: check.dvdEpisodes, notes: ["DVD order: numbers and titles from TVmaze."] };
  return { show, episodes, kodiOrder: { dvdEpisodes: check.dvdEpisodes, comparison: check.comparison, dvdSource: check.dvdShow.source }, notes: [] };
}
