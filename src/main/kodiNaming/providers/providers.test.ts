// Provider clients against real recorded TVmaze and TMDB answers. Fully offline:
// every test swaps in a fake fetch; nothing here reaches the internet.

import * as fs from "node:fs";
import * as path from "node:path";
import { describe, expect, it } from "vitest";
import { EpisodeLookup, createEpisodeLookup, nameVariants } from "./fallback";
import { FetchLike, JsonClient, ProviderError, withoutSecrets } from "./http";
import { TmdbProvider, isBearerToken } from "./tmdb";
import { TvmazeProvider } from "./tvmaze";

const FIX = path.join(__dirname, "../../../../test/fixtures/kodi-naming");
const read = (p: string) => fs.readFileSync(path.join(FIX, p), "utf8");

type Route = [RegExp, number, string | (() => string)];

/** A fake fetch that answers from fixture files and remembers every call. */
function fakeFetch(routes: Route[]) {
  const calls: { url: string; headers: Record<string, string> }[] = [];
  const fn: FetchLike = async (url, init) => {
    calls.push({ url, headers: init.headers });
    const r = routes.find(([re]) => re.test(url));
    if (!r) return { status: 404, headers: { get: () => null }, text: async () => '{"status":404}' };
    const body = typeof r[2] === "function" ? r[2]() : r[2];
    return { status: r[1], headers: { get: (n: string) => (n === "retry-after" ? "1" : null) }, text: async () => body };
  };
  return { fn, calls };
}
const noSleep = async () => {};
const offline: FetchLike = async () => {
  throw new TypeError("fetch failed");
};

const TVMAZE_ROUTES: Route[] = [
  [/tvmaze\.com\/search\/shows\?q=cowboy%20bebop$/i, 200, read("tvmaze/search_cowboy_bebop.json")],
  [/tvmaze\.com\/search\/shows\?q=the%20office$/i, 200, read("tvmaze/search_the_office.json")],
  [/tvmaze\.com\/search\/shows\?q=the%20daily%20show$/i, 200, read("tvmaze/search_daily_show.json")],
  [/tvmaze\.com\/search\/shows/, 200, read("tvmaze/search_empty.json")],
  [/tvmaze\.com\/shows\/1121\/episodes\?specials=1/, 200, read("tvmaze/episodes_1121_cowboy_bebop.json")],
  [/tvmaze\.com\/shows\/919\/episodes\?specials=1/, 200, read("tvmaze/episodes_919_attack_on_titan.json")],
  [/tvmaze\.com\/shows\/66198\/episodesbydate\?date=2024-03-04/, 200, read("tvmaze/bydate_66198_2024-03-04.json")],
  [/tvmaze\.com\/shows\/66198\/episodesbydate/, 404, read("tvmaze/bydate_66198_2024-03-09.json")],
];
const TMDB_ROUTES: Route[] = [
  [/themoviedb\.org\/3\/search\/tv\?query=cowboy%20bebop/i, 200, read("tmdb/search_cowboy_bebop.json")],
  [/themoviedb\.org\/3\/search\/tv/, 200, read("tmdb/search_empty.json")],
  [/themoviedb\.org\/3\/tv\/30991\/season\/0/, 200, read("tmdb/season_30991_0.json")],
  [/themoviedb\.org\/3\/tv\/30991\/season\/1/, 200, read("tmdb/season_30991_1.json")],
  [/themoviedb\.org\/3\/tv\/30991\?/, 200, read("tmdb/tv_30991.json")],
  [/themoviedb\.org\/3\/tv\/84469\?/, 200, read("tmdb/tv_84469.json")],
];

describe("TVmaze (recorded answers)", () => {
  it("searches shows with name, year, network, country and other sites' IDs", async () => {
    const f = fakeFetch(TVMAZE_ROUTES);
    const tv = new TvmazeProvider({ fetch: f.fn, sleep: noSleep });
    const [bebop] = await tv.searchShows("cowboy bebop");
    expect(bebop).toMatchObject({ source: "tvmaze", id: "1121", name: "Cowboy Bebop", year: 1998, network: "WOWOW", country: "JP" });
    expect(bebop.externalIds).toEqual({ tvmaze: "1121", tvdb: "76885", imdb: "tt0213338" });
    expect(bebop.overview).not.toContain("<p>");
  });

  it("puts the show from the file's year first (The Office 2001 vs 2005)", async () => {
    const tv = new TvmazeProvider({ fetch: fakeFetch(TVMAZE_ROUTES).fn, sleep: noSleep });
    expect((await tv.searchShows("the office", 2001))[0]).toMatchObject({ name: "The Office", network: "BBC Two", year: 2001 });
    expect((await tv.searchShows("the office", 2005))[0]).toMatchObject({ name: "The Office", network: "NBC", year: 2005 });
  });

  it("lists episodes with titles, air dates, absolute numbers, and the special as S00E01", async () => {
    const tv = new TvmazeProvider({ fetch: fakeFetch(TVMAZE_ROUTES).fn, sleep: noSleep });
    const eps = await tv.getEpisodes("1121");
    const regular = eps.filter((e) => !e.special);
    expect(regular).toHaveLength(26);
    expect(regular.find((e) => e.season === 1 && e.episode === 4)).toMatchObject({ title: "Gateway Shuffle", absolute: 4 });
    const special = eps.filter((e) => e.special);
    expect(special).toEqual([expect.objectContaining({ season: 0, episode: 1, title: "Knockin' on Heaven's Door", numberGuessed: true })]);
  });

  it("numbers Attack on Titan straight through the seasons (absolute 26 = S02E01)", async () => {
    const tv = new TvmazeProvider({ fetch: fakeFetch(TVMAZE_ROUTES).fn, sleep: noSleep });
    const eps = await tv.getEpisodes("919");
    expect(eps.find((e) => e.absolute === 26)).toMatchObject({ season: 2, episode: 1 });
    expect(eps.find((e) => e.absolute === 38)).toMatchObject({ season: 3, episode: 1 }); // 25 + 12 before it
    const specials = eps.filter((e) => e.season === 0).map((e) => e.episode);
    expect(specials).toEqual(Array.from({ length: specials.length }, (_, i) => i + 1));
    expect(specials.length).toBe(32);
  });

  it("finds a daily show episode by air date, and nothing on a day off (404)", async () => {
    const tv = new TvmazeProvider({ fetch: fakeFetch(TVMAZE_ROUTES).fn, sleep: noSleep });
    expect(await tv.findByAirDate("66198", "2024-03-04")).toEqual([
      expect.objectContaining({ season: 2, episode: 13, title: "Jonathan Blitzer", airDate: "2024-03-04" }),
    ]);
    expect(await tv.findByAirDate("66198", "2024-03-09")).toEqual([]);
  });

  it("returns an empty list for an unknown show", async () => {
    const tv = new TvmazeProvider({ fetch: fakeFetch(TVMAZE_ROUTES).fn, sleep: noSleep });
    expect(await tv.searchShows("zzqx not a show")).toEqual([]);
  });
});

describe("TMDB (real answers recorded 2026-11-24)", () => {
  it("is unavailable without a key, and says so instead of calling", async () => {
    const f = fakeFetch(TMDB_ROUTES);
    const t = new TmdbProvider(undefined, { fetch: f.fn, sleep: noSleep });
    expect(t.available()).toBe(false);
    await expect(t.searchShows("cowboy bebop")).rejects.toMatchObject({ kind: "no-key" });
    expect(f.calls).toHaveLength(0);
  });

  it("sends a short API key as api_key and a read access token as a Bearer header", async () => {
    const a = fakeFetch(TMDB_ROUTES);
    await new TmdbProvider("abc123", { fetch: a.fn, sleep: noSleep }).searchShows("cowboy bebop");
    expect(a.calls[0].url).toContain("api_key=abc123");
    expect(a.calls[0].headers.Authorization).toBeUndefined();

    const b = fakeFetch(TMDB_ROUTES);
    await new TmdbProvider("eyJhbGciOiJIUzI1NiJ9.token", { fetch: b.fn, sleep: noSleep }).searchShows("cowboy bebop");
    expect(b.calls[0].url).not.toContain("api_key");
    expect(b.calls[0].headers.Authorization).toBe("Bearer eyJhbGciOiJIUzI1NiJ9.token");
    expect(isBearerToken("0123456789abcdef0123456789abcdef")).toBe(false);
  });

  it("searches shows and fills network and IDs from the details call", async () => {
    const t = new TmdbProvider("k", { fetch: fakeFetch(TMDB_ROUTES).fn, sleep: noSleep });
    const shows = await t.searchShows("cowboy bebop");
    expect(shows[0]).toMatchObject({ source: "tmdb", id: "30991", year: 1998, network: "TV Tokyo, WOWOW Prime", country: "JP" });
    expect(shows[0].externalIds).toEqual({ tmdb: "30991", tvdb: "76885", imdb: "tt0213338" });
    expect(shows[1]).toMatchObject({ id: "84469", year: 2021, network: "Netflix" });
  });

  it("prefers the year from the file name", async () => {
    const t = new TmdbProvider("k", { fetch: fakeFetch(TMDB_ROUTES).fn, sleep: noSleep });
    expect((await t.searchShows("cowboy bebop", 2021))[0].id).toBe("84469");
  });

  it("lists episodes from every season including specials (season 0)", async () => {
    const t = new TmdbProvider("k", { fetch: fakeFetch(TMDB_ROUTES).fn, sleep: noSleep });
    const eps = await t.getEpisodes("30991");
    expect(eps.filter((e) => e.season === 0).map((e) => e.title)).toEqual(["Session XX; Mish-Mash Blues", "Session #0", "Ein's Summer Vacation"]);
    // TMDB uses the original TV Tokyo broadcast order: Gateway Shuffle is S01E14 there (S01E04 on TVmaze / DVD).
    expect(eps.find((e) => e.season === 1 && e.episode === 14)).toMatchObject({ title: "Gateway Shuffle", absolute: 14, airDate: "1998-11-14" });
    expect(eps.find((e) => e.season === 1 && e.episode === 1)?.title).toBe("Stray Dog Strut");
    expect(eps.filter((e) => e.season === 1)).toHaveLength(26);
    expect(eps.find((e) => e.season === 0)?.numberGuessed).toBeUndefined();
  });

  it("finds by air date from the (cached) episode list", async () => {
    const f = fakeFetch(TMDB_ROUTES);
    const t = new TmdbProvider("k", { fetch: f.fn, sleep: noSleep });
    await t.getEpisodes("30991");
    const before = f.calls.length;
    expect(await t.findByAirDate("30991", "1998-11-14")).toEqual([expect.objectContaining({ season: 1, episode: 14 })]);
    expect(f.calls.length).toBe(before); // all from the session cache
  });

  it("turns a 401 into a plain 'check the key' message without the key in it", async () => {
    const f = fakeFetch([[/themoviedb/, 401, read("tmdb/error_401.json")]]);
    const t = new TmdbProvider("SECRETKEY", { fetch: f.fn, sleep: noSleep });
    const err = await t.searchShows("x").catch((e) => e);
    expect(err).toBeInstanceOf(ProviderError);
    expect(err.kind).toBe("auth");
    expect(err.message).not.toContain("SECRETKEY");
  });
});

describe("HTTP behaviour", () => {
  it("caches answers for the session (one network call for two identical lookups)", async () => {
    const f = fakeFetch(TVMAZE_ROUTES);
    const tv = new TvmazeProvider({ fetch: f.fn, sleep: noSleep });
    await tv.getEpisodes("1121");
    await tv.getEpisodes("1121");
    expect(f.calls).toHaveLength(1);
  });

  it("keeps the gap between calls to one source (TVmaze: 500 ms)", async () => {
    let clock = 0;
    const waits: number[] = [];
    const client = new JsonClient({
      name: "T",
      minIntervalMs: 500,
      fetch: fakeFetch([[/./, 200, "{}"]]).fn,
      now: () => clock,
      sleep: async (ms) => {
        waits.push(ms);
        clock += ms;
      },
    });
    await Promise.all([client.get("https://x/1"), client.get("https://x/2"), client.get("https://x/3")]);
    expect(waits).toEqual([500, 500]);
  });

  it("waits and retries once after 429, then gives a 'slow down' error", async () => {
    let n = 0;
    const waits: number[] = [];
    const once = fakeFetch([[/./, 0, ""]]);
    const fetch429: FetchLike = async (url, init) => {
      n++;
      await once.fn(url, init);
      return { status: n === 1 ? 429 : 200, headers: { get: () => "3" }, text: async () => "[]" };
    };
    const c = new JsonClient({ name: "T", minIntervalMs: 0, fetch: fetch429, sleep: async (ms) => void waits.push(ms) });
    expect(await c.get("https://x/a")).toEqual([]);
    expect(waits).toContain(3000);

    const always429: FetchLike = async () => ({ status: 429, headers: { get: () => null }, text: async () => "" });
    const c2 = new JsonClient({ name: "T", minIntervalMs: 0, fetch: always429, sleep: noSleep });
    await expect(c2.get("https://x/b")).rejects.toMatchObject({ kind: "rate-limit" });
  });

  it("gives a plain 'offline' error when there is no internet, never a crash", async () => {
    const tv = new TvmazeProvider({ fetch: offline, sleep: noSleep });
    await expect(tv.searchShows("anything")).rejects.toMatchObject({ kind: "offline", message: expect.stringContaining("internet") });
  });

  it("reports unreadable answers and server errors plainly", async () => {
    const bad = new TvmazeProvider({ fetch: fakeFetch([[/./, 200, "<html>oops"]]).fn, sleep: noSleep });
    await expect(bad.searchShows("x")).rejects.toMatchObject({ kind: "bad-data" });
    const down = new TvmazeProvider({ fetch: fakeFetch([[/./, 503, ""]]).fn, sleep: noSleep });
    await expect(down.searchShows("x")).rejects.toMatchObject({ kind: "server" });
  });

  it("never keeps the key in cache keys", () => {
    expect(withoutSecrets("https://api.themoviedb.org/3/search/tv?query=a&api_key=SECRET")).not.toContain("SECRET");
  });
});

describe("TMDB → TVmaze fallback", () => {
  const both = (tmdbRoutes: Route[] | FetchLike, key: string | null = "k") => {
    const tm = typeof tmdbRoutes === "function" ? tmdbRoutes : fakeFetch(tmdbRoutes).fn;
    const tv = fakeFetch(TVMAZE_ROUTES).fn;
    return new EpisodeLookup([new TmdbProvider(key ?? undefined, { fetch: tm, sleep: noSleep }), new TvmazeProvider({ fetch: tv, sleep: noSleep })]);
  };

  it("uses TMDB when it has a key and a match", async () => {
    const a = await both(TMDB_ROUTES).searchShows("cowboy bebop");
    expect(a.source).toBe("tmdb");
    expect(a.matches[0].source).toBe("tmdb");
    expect(a.notes).toEqual([]);
  });

  it("falls back to TVmaze when there is no TMDB key", async () => {
    const a = await both(TMDB_ROUTES, null).searchShows("cowboy bebop");
    expect(a.source).toBe("tvmaze");
    expect(a.matches[0]).toMatchObject({ source: "tvmaze", id: "1121" });
    expect(a.notes.join(" ")).toMatch(/TMDB: no key set.*Results from TVmaze/);
  });

  it("falls back to TVmaze when TMDB is down or refuses the key", async () => {
    const down = await both([[/./, 503, ""]]).searchShows("cowboy bebop");
    expect(down.source).toBe("tvmaze");
    expect(down.notes[0]).toMatch(/TMDB had a problem/);
    const refused = await both([[/./, 401, read("tmdb/error_401.json")]]).searchShows("cowboy bebop");
    expect(refused.source).toBe("tvmaze");
    expect(refused.notes[0]).toMatch(/refused the key/);
  });

  it("falls back to TVmaze when TMDB finds no match", async () => {
    const a = await both(TMDB_ROUTES).searchShows("the daily show");
    expect(a.source).toBe("tvmaze");
    expect(a.notes[0]).toMatch(/TMDB found no show/);
  });

  it("tries the name without a country tag ('The Office US')", async () => {
    expect(nameVariants("The Office US")).toEqual(["The Office US", "The Office"]);
    const a = await both(TMDB_ROUTES, null).searchShows("The Office US", 2005);
    expect(a.matches[0]).toMatchObject({ network: "NBC" });
  });

  it("says when nothing could be reached at all (offline)", async () => {
    const lookup = createEpisodeLookup({ tmdbApiKey: "k", fetch: offline, sleep: noSleep });
    const a = await lookup.searchShows("cowboy bebop");
    expect(a).toMatchObject({ matches: [], source: null, error: { kind: "offline" } });
    expect(a.notes).toHaveLength(2);
  });

  it("gets episodes from the chosen show's own source only", async () => {
    const lookup = both(TMDB_ROUTES);
    const tvShow = (await both(TMDB_ROUTES, null).searchShows("cowboy bebop")).matches[0];
    const eps = await lookup.getEpisodes(tvShow);
    expect(eps.some((e) => e.numberGuessed)).toBe(true); // TVmaze's special numbering, not TMDB's
  });
});

describe("R7 #8: a cancel or timeout while the answer is being read", () => {
  const slowBody = (name: string): FetchLike => async () => ({
    status: 200,
    headers: { get: () => null },
    text: async () => {
      const e = new Error("aborted");
      e.name = name;
      throw e;
    },
  });
  it("Cancel during the body read is 'cancelled', not 'bad-data'", async () => {
    const ctl = new AbortController();
    const client = new JsonClient({ name: "TMDB", minIntervalMs: 0, sleep: noSleep, fetch: async () => ({
      status: 200,
      headers: { get: () => null },
      text: async () => {
        ctl.abort();
        throw new DOMException("aborted", "AbortError");
      },
    }) });
    await expect(client.get("https://x.test/a", {}, ctl.signal)).rejects.toMatchObject({ kind: "cancelled" });
  });
  it("a timeout during the body read says it did not answer in time", async () => {
    const client = new JsonClient({ name: "TMDB", minIntervalMs: 0, sleep: noSleep, fetch: slowBody("TimeoutError") });
    await expect(client.get("https://x.test/b")).rejects.toMatchObject({ kind: "offline", message: "TMDB did not answer in time." });
  });
  it("a body that is not JSON is still 'bad-data'", async () => {
    const client = new JsonClient({ name: "TMDB", minIntervalMs: 0, sleep: noSleep, fetch: async () => ({ status: 200, headers: { get: () => null }, text: async () => "<html>" }) });
    await expect(client.get("https://x.test/c")).rejects.toMatchObject({ kind: "bad-data" });
  });
});
