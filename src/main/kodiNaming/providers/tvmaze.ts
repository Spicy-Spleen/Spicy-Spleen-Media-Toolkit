// TVmaze client (https://www.tvmaze.com/api). No key needed. Their docs ask for at most 20 calls
// per 10 seconds per IP. Data licence CC BY-SA: credit "Episode data from TVmaze.com".
//
// TVmaze has no season 0: specials sit inside a season with "number": null. We turn them into
// S00E01, S00E02… in air-date order and mark the number as guessed (docs/09, decision 4).

import type { EpisodeInfo, ShowMatch } from "../../../shared/kodiNaming/types";
import { FetchLike, JsonClient, ProviderError, type LookupOptions } from "./http";
import { rankShows } from "../../../shared/kodiNaming/showFit";
import { EpisodeProvider, addAbsoluteNumbers, altNamesOf, str, yearOf } from "./types";

const BASE = "https://api.tvmaze.com";
/** How many search results get their episode count (TVmaze asks for at most 20 calls per 10 s). */
const COUNTS_FOR_TOP = 5;

interface RawShow {
  id: number;
  name: string;
  premiered?: string | null;
  summary?: string | null;
  network?: { name?: string; country?: { code?: string } | null } | null;
  webChannel?: { name?: string; country?: { code?: string } | null } | null;
  externals?: { thetvdb?: number | null; imdb?: string | null } | null;
  image?: { medium?: string | null } | null;
}
interface RawEpisode {
  id: number;
  name?: string | null;
  season: number;
  number: number | null;
  type?: string;
  airdate?: string | null;
}

export function mapTvmazeShow(raw: RawShow): ShowMatch {
  const channel = raw.network ?? raw.webChannel ?? undefined;
  return {
    source: "tvmaze",
    id: String(raw.id),
    name: raw.name,
    year: yearOf(raw.premiered),
    firstAired: str(raw.premiered),
    network: str(channel?.name),
    country: str(channel?.country?.code),
    overview: raw.summary ? raw.summary.replace(/<[^>]+>/g, "").trim() : undefined,
    poster: typeof raw.image?.medium === "string" && raw.image.medium.startsWith("https://static.tvmaze.com/") ? raw.image.medium : undefined,
    externalIds: {
      tvmaze: String(raw.id),
      tvdb: str(raw.externals?.thetvdb ?? undefined),
      imdb: str(raw.externals?.imdb ?? undefined),
    },
  };
}

export function mapTvmazeEpisodes(raw: RawEpisode[]): EpisodeInfo[] {
  const out: EpisodeInfo[] = [];
  const specials: RawEpisode[] = [];
  for (const e of raw) {
    if (e.number === null || e.number === undefined) {
      specials.push(e);
      continue;
    }
    out.push({
      season: e.season,
      episode: e.number,
      title: e.name ?? "",
      airDate: str(e.airdate),
      special: e.season === 0,
    });
  }
  specials
    .sort((a, b) => (a.airdate ?? "9999").localeCompare(b.airdate ?? "9999") || a.id - b.id)
    .forEach((e, i) =>
      out.push({ season: 0, episode: i + 1, title: e.name ?? "", airDate: str(e.airdate), special: true, numberGuessed: true }),
    );
  return addAbsoluteNumbers(out);
}

export class TvmazeProvider implements EpisodeProvider {
  readonly id = "tvmaze" as const;
  readonly client: JsonClient;

  constructor(opts: { fetch?: FetchLike; sleep?: (ms: number) => Promise<void>; userAgent?: string } = {}) {
    this.client = new JsonClient({ name: "TVmaze", minIntervalMs: 500, ...opts });
  }

  available(): boolean {
    return true;
  }

  /** Shows whose name fits, ranked by name and year; the top few get their episode count. */
  async searchShows(name: string, year?: number, opts: LookupOptions = {}): Promise<ShowMatch[]> {
    const data = await this.client.get(`${BASE}/search/shows?q=${encodeURIComponent(name)}`, {}, opts.signal);
    if (!Array.isArray(data)) throw new ProviderError("bad-data", "TVmaze sent an answer we could not read.");
    const shows = rankShows(
      data.filter((r) => r && r.show && typeof r.show.id === "number").map((r) => mapTvmazeShow(r.show)),
      name,
      year,
    );
    // Episode counts for the top cards (one call each, cached: the chosen show's list is reused).
    const top = shows.slice(0, COUNTS_FOR_TOP);
    for (const [i, s] of top.entries()) {
      opts.onProgress?.(`Counting episodes on TVmaze… ${i + 1} of ${top.length}`);
      try {
        const eps = await this.getEpisodes(s.id, { signal: opts.signal });
        s.episodeCount = eps.filter((e) => !e.special).length;
      } catch (e) {
        if (e instanceof ProviderError && e.kind === "cancelled") throw e;
      }
      // Other names ("also known as"), so a show listed under another title can still be recognised.
      try {
        const akas = await this.client.get(`${BASE}/shows/${encodeURIComponent(s.id)}/akas`, {}, opts.signal);
        if (Array.isArray(akas)) s.altNames = altNamesOf(s.name, akas.map((a) => (typeof a?.name === "string" ? a.name : undefined)));
      } catch (e) {
        if (e instanceof ProviderError && e.kind === "cancelled") throw e;
      }
    }
    return shows;
  }

  /**
   * The same show found by another site's ID (TheTVDB first, then IMDb), for comparing episode
   * orders with TMDB. Undefined when TVmaze doesn't know it.
   */
  async lookupShow(ids: { tvdb?: string; imdb?: string }, signal?: AbortSignal): Promise<ShowMatch | undefined> {
    const tries = [
      ids.tvdb && /^\d+$/.test(ids.tvdb) ? `thetvdb=${ids.tvdb}` : undefined,
      ids.imdb && /^tt\d+$/.test(ids.imdb) ? `imdb=${ids.imdb}` : undefined,
    ].filter((q): q is string => !!q);
    for (const q of tries) {
      let data: unknown;
      try {
        data = await this.client.get(`${BASE}/lookup/shows?${q}`, {}, signal); // TVmaze redirects to /shows/<id>
      } catch (e) {
        if (e instanceof ProviderError && e.kind === "not-found") continue;
        throw e;
      }
      const raw = data as RawShow | null;
      if (raw && typeof raw.id === "number") return mapTvmazeShow(raw);
    }
    return undefined;
  }

  async getEpisodes(showId: string, opts: LookupOptions = {}): Promise<EpisodeInfo[]> {
    opts.onProgress?.("Getting the episode list from TVmaze…");
    const data = await this.client.get(`${BASE}/shows/${encodeURIComponent(showId)}/episodes?specials=1`, {}, opts.signal);
    if (!Array.isArray(data)) throw new ProviderError("bad-data", "TVmaze sent an answer we could not read.");
    return mapTvmazeEpisodes(data);
  }

  async findByAirDate(showId: string, date: string): Promise<EpisodeInfo[]> {
    let data: unknown;
    try {
      data = await this.client.get(`${BASE}/shows/${encodeURIComponent(showId)}/episodesbydate?date=${encodeURIComponent(date)}`);
    } catch (e) {
      if (e instanceof ProviderError && e.kind === "not-found") return []; // nothing aired that day
      throw e;
    }
    if (!Array.isArray(data)) throw new ProviderError("bad-data", "TVmaze sent an answer we could not read.");
    // A special has no number on TVmaze; its S00 number only exists in the full list.
    if (data.some((e: RawEpisode) => e.number === null)) {
      return (await this.getEpisodes(showId)).filter((e) => e.airDate === date);
    }
    return mapTvmazeEpisodes(data);
  }
}
