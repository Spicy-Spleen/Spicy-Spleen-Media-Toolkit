// TMDB first, TVmaze automatically when there is no TMDB key, TMDB fails, or TMDB finds nothing
// (owner decision, docs/09 section 4). Every answer says which source it came from, plus a plain
// note when the fallback was used. Episodes always come from the chosen show's own source.

import type { EpisodeInfo, ProviderId, ShowMatch } from "../../../shared/kodiNaming/types";
import { ProviderError, type FetchLike, type LookupOptions, type ProviderErrorKind } from "./http";
import { TmdbProvider } from "./tmdb";
import { TvmazeProvider } from "./tvmaze";
import type { EpisodeProvider } from "./types";

export interface SearchAnswer {
  matches: ShowMatch[];
  /** The source the matches came from (null when every source failed or found nothing). */
  source: ProviderId | null;
  /** Plain-language notes for the screen ("TMDB: no key set — results from TVmaze"). */
  notes: string[];
  /** Set when no source could answer at all (offline etc.). */
  error?: { kind: ProviderErrorKind; message: string };
}

const LABEL: Record<ProviderId, string> = { tmdb: "TMDB", tvmaze: "TVmaze" };

/** Other spellings to try when a name finds nothing: "The Office US" → "The Office". */
export function nameVariants(name: string): string[] {
  const out = [name.trim()];
  const noCountry = name.replace(/\s+\(?(US|UK|AU|NZ|CA)\)?$/i, "").trim();
  if (noCountry && noCountry !== out[0]) out.push(noCountry);
  return out;
}

function why(e: unknown): { kind: ProviderErrorKind; message: string } {
  if (e instanceof ProviderError) return { kind: e.kind, message: e.message };
  return { kind: "bad-data", message: "Unexpected problem reading the answer." };
}

export class EpisodeLookup {
  readonly providers: EpisodeProvider[];

  /** Providers in order of preference (TMDB, then TVmaze). */
  constructor(providers: EpisodeProvider[]) {
    this.providers = providers;
  }

  provider(id: ProviderId): EpisodeProvider | undefined {
    return this.providers.find((p) => p.id === id);
  }

  async searchShows(name: string, year?: number, opts: LookupOptions = {}): Promise<SearchAnswer> {
    const notes: string[] = [];
    let lastError: { kind: ProviderErrorKind; message: string } | undefined;
    for (const p of this.providers) {
      const label = LABEL[p.id];
      if (!p.available()) {
        notes.push(`${label}: no key set.`);
        continue;
      }
      try {
        for (const variant of nameVariants(name)) {
          const matches = await p.searchShows(variant, year, opts);
          if (matches.length) {
            if (notes.length) notes.push(`Results from ${label}.`);
            return { matches, source: p.id, notes };
          }
        }
        notes.push(`${label} found no show called "${name}".`);
      } catch (e) {
        if (e instanceof ProviderError && e.kind === "cancelled") throw e;
        lastError = why(e);
        notes.push(`${label}: ${lastError.message}`);
      }
    }
    return { matches: [], source: null, notes, error: lastError };
  }

  /** Episode list from the show's own source (never mixed with another source's numbering). */
  getEpisodes(show: ShowMatch, opts?: LookupOptions): Promise<EpisodeInfo[]> {
    const p = this.provider(show.source);
    if (!p) return Promise.reject(new ProviderError("no-key", `${LABEL[show.source]} is not available.`));
    return p.getEpisodes(show.id, opts);
  }

  findByAirDate(show: ShowMatch, date: string): Promise<EpisodeInfo[]> {
    const p = this.provider(show.source);
    if (!p) return Promise.reject(new ProviderError("no-key", `${LABEL[show.source]} is not available.`));
    return p.findByAirDate(show.id, date);
  }
}

/** The standard setup: TMDB with the user's key (if any), then TVmaze. */
export function createEpisodeLookup(opts: { tmdbApiKey?: string; fetch?: FetchLike; userAgent?: string; sleep?: (ms: number) => Promise<void> }): EpisodeLookup {
  const shared = { fetch: opts.fetch, userAgent: opts.userAgent, sleep: opts.sleep };
  return new EpisodeLookup([new TmdbProvider(opts.tmdbApiKey, shared), new TvmazeProvider(shared)]);
}
