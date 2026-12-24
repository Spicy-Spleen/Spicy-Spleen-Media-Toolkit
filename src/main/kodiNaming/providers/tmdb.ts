// TMDB client (https://developer.themoviedb.org/reference), API v3. Kodi's default TV scraper
// uses TMDB, so its season/episode numbers are the ones Kodi will look up.
//
// Key: the user's own, from settings.json "tmdbApiKey". The short "API Key" goes in the
// `api_key` query parameter; the long "API Read Access Token" (starts with "eyJ") goes in an
// `Authorization: Bearer` header. TMDB's limit is "somewhere in the 40 requests per second
// range"; we stay well under it. Credit: see shared/kodiNaming/credits.ts.

import type { EpisodeInfo, ShowMatch } from "../../../shared/kodiNaming/types";
import { FetchLike, JsonClient, ProviderError, throwIfCancelled, type LookupOptions } from "./http";
import { rankShows } from "../../../shared/kodiNaming/showFit";
import { EpisodeProvider, addAbsoluteNumbers, altNamesOf, str, yearOf } from "./types";

const BASE = "https://api.themoviedb.org/3";
/** TMDB's image server, poster width 185 px (small cards). */
export const POSTER_BASE = "https://image.tmdb.org/t/p/w185";
/** How many search results get a details call (network, IDs and episode count on the show cards). */
const DETAILS_FOR_TOP = 10;

interface RawSearchResult {
  id: number;
  name: string;
  original_name?: string;
  first_air_date?: string;
  origin_country?: string[];
  overview?: string;
  poster_path?: string | null;
}
interface RawDetails extends RawSearchResult {
  number_of_episodes?: number;
  networks?: { id: number; name: string; origin_country?: string }[];
  seasons?: { season_number: number; episode_count?: number }[];
  external_ids?: { imdb_id?: string | null; tvdb_id?: number | null };
  alternative_titles?: { results?: { title?: string }[] };
}
interface RawSeason {
  season_number: number;
  episodes?: { episode_number: number; season_number: number; name?: string; air_date?: string | null }[];
}

export function isBearerToken(key: string): boolean {
  return key.startsWith("eyJ") || key.length > 64;
}

export function mapTmdbShow(raw: RawSearchResult | RawDetails): ShowMatch {
  const d = raw as RawDetails;
  return {
    source: "tmdb",
    id: String(raw.id),
    name: raw.name,
    year: yearOf(raw.first_air_date),
    firstAired: str(raw.first_air_date),
    network: d.networks?.length ? d.networks.map((n) => n.name).join(", ") : undefined,
    country: raw.origin_country?.[0],
    overview: str(raw.overview),
    poster: typeof raw.poster_path === "string" && /^\/[\w.-]+$/.test(raw.poster_path) ? `${POSTER_BASE}${raw.poster_path}` : undefined,
    externalIds: {
      tmdb: String(raw.id),
      tvdb: str(d.external_ids?.tvdb_id ?? undefined),
      imdb: str(d.external_ids?.imdb_id ?? undefined),
    },
    episodeCount: typeof d.number_of_episodes === "number" ? d.number_of_episodes : undefined,
    altNames: altNamesOf(raw.name, [raw.original_name, ...(d.alternative_titles?.results ?? []).map((t) => t.title)]),
  };
}

export function mapTmdbSeason(raw: RawSeason): EpisodeInfo[] {
  return (raw.episodes ?? []).map((e) => ({
    season: e.season_number ?? raw.season_number,
    episode: e.episode_number,
    title: e.name ?? "",
    airDate: str(e.air_date),
    special: (e.season_number ?? raw.season_number) === 0,
  }));
}

export class TmdbProvider implements EpisodeProvider {
  readonly id = "tmdb" as const;
  readonly client: JsonClient;

  constructor(
    private readonly key: string | undefined,
    opts: { fetch?: FetchLike; sleep?: (ms: number) => Promise<void>; userAgent?: string; language?: string } = {},
  ) {
    this.client = new JsonClient({ name: "TMDB", minIntervalMs: 50, ...opts });
    this.language = opts.language ?? "en-US";
  }
  private readonly language: string;

  available(): boolean {
    return !!this.key?.trim();
  }

  private get(pathAndQuery: string, signal?: AbortSignal): Promise<unknown> {
    const key = this.key?.trim();
    if (!key) return Promise.reject(new ProviderError("no-key", "No TMDB key set."));
    const sep = pathAndQuery.includes("?") ? "&" : "?";
    let url = `${BASE}${pathAndQuery}${sep}language=${encodeURIComponent(this.language)}`;
    const headers: Record<string, string> = {};
    if (isBearerToken(key)) headers.Authorization = `Bearer ${key}`;
    else url += `&api_key=${encodeURIComponent(key)}`;
    return this.client.get(url, headers, signal);
  }

  /**
   * Shows whose name fits. With a year: the shows from that year AND the plain search (TMDB's year
   * filter alone hid every other show; the plain search alone put Dragon Ball 7th behind newer,
   * more popular shows). Ranked by name and year (rankShows); the top ones get a details call.
   */
  async searchShows(name: string, year?: number, opts: LookupOptions = {}): Promise<ShowMatch[]> {
    const q = `/search/tv?query=${encodeURIComponent(name)}&include_adult=false&page=1`;
    const read = async (path: string) => {
      const data = (await this.get(path, opts.signal)) as { results?: RawSearchResult[] };
      if (!data || !Array.isArray(data.results)) throw new ProviderError("bad-data", "TMDB sent an answer we could not read.");
      return data.results.filter((r) => typeof r?.id === "number");
    };
    const plain = await read(q);
    const fromYear = year ? await read(`${q}&first_air_date_year=${year}`) : [];
    const seen = new Set<number>();
    const raw = [...fromYear, ...plain].filter((r) => !seen.has(r.id) && seen.add(r.id));
    const ranked = rankShows(raw.map(mapTmdbShow), name, year);

    const shows: ShowMatch[] = [];
    for (const [i, s] of ranked.entries()) {
      if (i < DETAILS_FOR_TOP) {
        throwIfCancelled(opts.signal);
        opts.onProgress?.(`Getting details for the shows found on TMDB… ${i + 1} of ${Math.min(DETAILS_FOR_TOP, ranked.length)}`);
        try {
          shows.push(mapTmdbShow(await this.details(s.id, opts.signal)));
          continue;
        } catch (e) {
          if (e instanceof ProviderError && e.kind === "cancelled") throw e;
          // fall through: a card without network is still useful
        }
      }
      shows.push(s);
    }
    return shows;
  }

  private async details(showId: string, signal?: AbortSignal): Promise<RawDetails> {
    const d = (await this.get(`/tv/${encodeURIComponent(showId)}?append_to_response=external_ids,alternative_titles`, signal)) as RawDetails;
    if (!d || typeof d.id !== "number") throw new ProviderError("bad-data", "TMDB sent an answer we could not read.");
    return d;
  }

  async getEpisodes(showId: string, opts: LookupOptions = {}): Promise<EpisodeInfo[]> {
    opts.onProgress?.("Getting the show's details from TMDB…");
    const d = await this.details(showId, opts.signal);
    const seasons = (d.seasons ?? []).map((s) => s.season_number).filter((n) => Number.isInteger(n) && n >= 0);
    const out: EpisodeInfo[] = [];
    for (const [i, n] of seasons.entries()) {
      throwIfCancelled(opts.signal);
      opts.onProgress?.(`Getting the episode list from TMDB… season ${i + 1} of ${seasons.length}`);
      try {
        const s = (await this.get(`/tv/${encodeURIComponent(showId)}/season/${n}`, opts.signal)) as RawSeason;
        out.push(...mapTmdbSeason(s));
      } catch (e) {
        // A listed season that TMDB can't return is skipped; anything else stops the lookup.
        if (!(e instanceof ProviderError && e.kind === "not-found")) throw e;
      }
    }
    return addAbsoluteNumbers(out);
  }

  /**
   * Settings → Test: one small call that needs a valid key. Never cached (a fixed key must be
   * testable again), never logged with the key.
   */
  async testKey(): Promise<{ ok: true } | { ok: false; message: string }> {
    if (!this.available()) return { ok: false, message: "No TMDB key set." };
    try {
      await this.get(`/configuration?check=${Date.now()}`);
      return { ok: true };
    } catch (e) {
      return { ok: false, message: e instanceof ProviderError ? e.message : "Unexpected problem." };
    }
  }

  /** TMDB has no "episodes on a date" call; the episode list (cached) is filtered instead. */
  async findByAirDate(showId: string, date: string): Promise<EpisodeInfo[]> {
    return (await this.getEpisodes(showId)).filter((e) => e.airDate === date);
  }
}
