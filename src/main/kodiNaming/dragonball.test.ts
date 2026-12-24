// Dragon Ball (1986), the owner's real run on 2026-11-24: TMDB 12609 numbers all 153 episodes as
// ONE season (absolute), TVmaze 2102 uses the DVD seasons 28/29/44/21/31 the files follow. Five
// files were left unticked because their link to TMDB was unsure. These tests use the REAL recorded
// answers and the owner's real file names (test/fixtures/kodi-naming). Fully offline.

import * as fs from "node:fs";
import * as path from "node:path";
import { describe, expect, it } from "vitest";
import { compareOrders, titleLikeness, type OrderLink } from "../../shared/kodiNaming/episodeOrder";
import { buildPreview, linkNote, type InputFile } from "../../shared/kodiNaming/matcher";
import { parseEpisodeName } from "../../shared/kodiNaming/parseFilename";
import { rankShows, shortNetworks, showFacts, showFitWarnings } from "../../shared/kodiNaming/showFit";
import type { EpisodeInfo } from "../../shared/kodiNaming/types";
import { checkEpisodeOrder, previewInputsFor } from "./order";
import { createEpisodeLookup } from "./providers/fallback";
import type { FetchLike } from "./providers/http";
import { KodiService } from "./service";

const FIX = path.join(__dirname, "../../../test/fixtures/kodi-naming");
const read = (p: string) => fs.readFileSync(path.join(FIX, p), "utf8");
const ROUTES: [RegExp, string][] = [
  [/themoviedb\.org\/3\/search\/tv\?query=dragon%20ball.*first_air_date_year=1986/i, read("tmdb/search_dragon_ball_1986.json")],
  [/themoviedb\.org\/3\/search\/tv\?query=dragon%20ball/i, read("tmdb/search_dragon_ball.json")],
  [/themoviedb\.org\/3\/tv\/12609\/season\/0/, read("tmdb/season_12609_0.json")],
  [/themoviedb\.org\/3\/tv\/12609\/season\/1/, read("tmdb/season_12609_1.json")],
  [/themoviedb\.org\/3\/tv\/12609\?/, read("tmdb/tv_12609.json")],
  [/themoviedb\.org\/3\/tv\/12971\?/, read("tmdb/tv_12971.json")],
  [/tvmaze\.com\/lookup\/shows\?thetvdb=76666$/, read("tvmaze/lookup_thetvdb_76666.json")],
  [/tvmaze\.com\/shows\/2102\/episodes\?specials=1/, read("tvmaze/episodes_2102_dragon_ball.json")],
];
const fakeFetch: FetchLike = async (url) => {
  const r = ROUTES.find(([re]) => re.test(url));
  return r ? { status: 200, headers: { get: () => null }, text: async () => r[1] } : { status: 404, headers: { get: () => null }, text: async () => "null" };
};
const ROOT = "D:\\TV\\Dragon Ball (1986)";
const NAMES: string[] = JSON.parse(read("dragon_ball_files.json")).files;

function inputFiles(names = NAMES): InputFile[] {
  return names.map((rel) => {
    const [season, name] = rel.split("\\");
    return { path: `${ROOT}\\${rel}`, parsed: parseEpisodeName(name, [season, "Dragon Ball (1986)"]) };
  });
}

async function dragonBall() {
  const lookup = createEpisodeLookup({ tmdbApiKey: "test-key-not-real", fetch: fakeFetch, sleep: async () => {} });
  const search = await lookup.searchShows("Dragon Ball", 1986);
  const show = search.matches.find((m) => m.id === "12609")!;
  const episodes = await lookup.getEpisodes(show);
  const tvmaze = await lookup.provider("tvmaze")!.getEpisodes("2102");
  return { lookup, show, episodes, tvmaze };
}

const linkOf = (cmp: { links: OrderLink[] }, season: number, episode: number) => cmp.links.find((l) => !l.dvd.special && l.dvd.season === season && l.dvd.episode === episode)!;

describe("titles that differ only a little (rule 2: shortened titles)", () => {
  it("a title with a word left out, or cut short, is close", () => {
    expect(titleLikeness("Beware of the Robot", "Beware of Robot")).toBe("close");
    expect(titleLikeness("Final Match: Goku vs. Tien Shinhan", "Final Match: Goku vs. Tien")).toBe("close");
  });
  it("but not when the shorter one is under 3 words, under half the longer one, or the numbers differ", () => {
    expect(titleLikeness("Goku Returns", "Goku Returns to the Tournament")).toBeNull();
    expect(titleLikeness("The Return of Goku", "The Return of the Great Hero Goku Who Came Back")).toBeNull();
    expect(titleLikeness("Goku vs Tien Part 1", "Goku vs Tien Shinhan Part 2")).toBeNull();
  });
});

describe("Dragon Ball (1986): TMDB (one season) vs TVmaze (DVD seasons), real data", () => {
  it("lines up all 153 regular episodes", async () => {
    const { episodes, tvmaze } = await dragonBall();
    const cmp = compareOrders(episodes, tvmaze);
    const regular = cmp.links.filter((l) => !l.dvd.special);
    expect(regular).toHaveLength(153);
    expect(regular.filter((l) => !l.kodi)).toEqual([]);
    expect(cmp.reliable && cmp.differs).toBe(true);
  });

  it("the five episodes left out on 2026-11-24 now line up, and are sure", async () => {
    const { episodes, tvmaze } = await dragonBall();
    const cmp = compareOrders(episodes, tvmaze);
    const got = (s: number, e: number) => {
      const l = linkOf(cmp, s, e);
      return [l.kodi?.episode, l.how, l.how === "air-date" ? l.confirmed : true];
    };
    // Title used twice: the copy with the same air date (rule 1).
    expect(got(3, 28)).toEqual([85, "title", true]);
    expect(got(5, 12)).toEqual([134, "title", true]);
    // Shortened titles (rule 2). TMDB's E51 also has E50's air date, so the date can't help.
    expect(got(2, 23)).toEqual([51, "close-title", true]);
    expect(got(3, 40)).toEqual([97, "close-title", true]);
    // Different title, same air date, neighbours agree (rule 3).
    expect(got(1, 22)).toEqual([22, "air-date", true]);
  });

  it("is fast: the whole line-up takes well under a second (it took 7.8 s and froze the window)", async () => {
    const { episodes, tvmaze } = await dragonBall();
    const t = performance.now();
    compareOrders(episodes, tvmaze);
    expect(performance.now() - t).toBeLessThan(1000);
  });

  it("the owner's 153 files: all Ready with Kodi order, the five as expected", async () => {
    const { lookup, show, episodes } = await dragonBall();
    const files = inputFiles();
    const check = await checkEpisodeOrder(lookup, show, episodes, files);
    expect(check.question).toBeDefined();
    const inp = previewInputsFor("kodi", show, episodes, check);
    const pv = buildPreview(files, inp.show, inp.episodes, {
      destination: "organize-here",
      root: ROOT,
      template: "{n} ({y})/Season {s.pad(2)}/{n} - S{s.pad(2)}E{e.pad(2)} - {t}",
      addKodiIds: true,
      exists: () => false,
      kodiOrder: inp.kodiOrder,
    });
    const count = (s: string) => pv.rows.filter((r) => r.status === s).length;
    expect([count("ready"), count("unsure"), count("no-match"), count("blocked")]).toEqual([153, 0, 0, 0]);
    const target = (rel: string) => path.basename(pv.rows.find((r) => r.source === `${ROOT}\\${rel}`)!.target!);
    expect(target("Season 1\\Dragon Ball - S01E22 - Yamcha vs. Jackie Chun.mp4")).toBe("Dragon Ball - S01E22 - Quarterfinals Begin.mp4");
    expect(target("Season 2\\Dragon Ball - S02E23 - Beware of the Robot.mp4")).toBe("Dragon Ball - S01E51 - Beware of Robot.mp4");
    expect(target("Season 3\\Dragon Ball - S03E28 - Preliminary Peril.mp4")).toBe("Dragon Ball - S01E85 - Preliminary Peril.mp4");
    expect(target("Season 3\\Dragon Ball - S03E40 - Final Match Goku vs. Tien Shinhan.mp4")).toBe("Dragon Ball - S01E97 - Final Match - Goku vs. Tien.mp4");
    expect(target("Season 5\\Dragon Ball - S05E12 - Preliminary Peril.mp4")).toBe("Dragon Ball - S01E134 - Preliminary Peril.mp4");
    const e22 = pv.rows.find((r) => r.source.endsWith("S01E22 - Yamcha vs. Jackie Chun.mp4"))!;
    expect(e22.info).toContain('"Yamcha vs. Jackie Chun" is called "Quarterfinals Begin" on TMDB; same air date, and the episodes either side agree');
  });
});

describe("rule 3: filling a gap between two firm neighbours (owner: anything ambiguous stays ! Check)", () => {
  const blank = (list: EpisodeInfo[], ...at: [number, number][]) =>
    list.map((e) => (at.some(([s, n]) => !e.special && e.season === s && e.episode === n) ? { ...e, title: `Zzz Unknown ${e.season}x${e.episode}`, airDate: undefined } : e));

  it("one unknown episode between two firm neighbours, one free TMDB episode between theirs: filled", async () => {
    const { episodes, tvmaze } = await dragonBall();
    const cmp = compareOrders(episodes, blank(tvmaze, [2, 10]));
    const l = linkOf(cmp, 2, 10);
    expect([l.kodi?.episode, l.how]).toEqual([38, "neighbours"]);
    expect(linkNote(l, "TMDB")).toBe(`"Zzz Unknown 2x10" is called "${l.kodi!.title}" on TMDB; lined up by position (the only episode between its neighbors)`);
  });

  it("two unknown episodes side by side: neither is guessed", async () => {
    const { episodes, tvmaze } = await dragonBall();
    const cmp = compareOrders(episodes, blank(tvmaze, [2, 10], [2, 11]));
    expect(linkOf(cmp, 2, 10).kodi).toBeUndefined();
    expect(linkOf(cmp, 2, 11).kodi).toBeUndefined();
  });

  it("an unknown episode whose TMDB gap holds two episodes: not guessed", async () => {
    const { episodes, tvmaze } = await dragonBall();
    // The DVD list loses 2x11, so 2x10's neighbours are 2x9 (TMDB E37) and 2x12 (TMDB E40):
    // two TMDB episodes sit between them, so which one 2x10 is can't be told.
    const dvd = blank(tvmaze, [2, 10]).filter((e) => !(e.season === 2 && e.episode === 11));
    const cmp = compareOrders(episodes, dvd);
    expect(linkOf(cmp, 2, 10).kodi).toBeUndefined();
  });
});

describe("wording: identical titles never read 'X is called X'", () => {
  it("air-date link with the same title", () => {
    const e = (episode: number, title: string): EpisodeInfo => ({ season: 1, episode, title, special: false });
    expect(linkNote({ dvd: e(28, "Preliminary Peril"), kodi: e(85, "Preliminary Peril"), how: "air-date" }, "TMDB")).toBe('"Preliminary Peril"; lined up by air date only');
    expect(linkNote({ dvd: e(28, "Preliminary Peril"), kodi: e(85, "Preliminary Peril"), how: "title" }, "TMDB")).toBeUndefined();
  });
});

describe("show picker (owner picked Dragon Ball Z by mistake, 2026-11-24)", () => {
  it("with the files' year: Dragon Ball (1986) first, and the other shows are still offered", async () => {
    const { lookup } = await dragonBall();
    const a = await lookup.searchShows("Dragon Ball", 1986);
    expect(a.matches[0]).toMatchObject({ id: "12609", name: "Dragon Ball", year: 1986, episodeCount: 153 });
    expect(a.matches.length).toBeGreaterThan(5);
    expect(a.matches.some((m) => m.id === "12971")).toBe(true);
  });

  it("without a year: the exact name still comes first (TMDB itself put it 7th, after Dragon Ball Z)", async () => {
    const { lookup } = await dragonBall();
    const a = await lookup.searchShows("dragon ball");
    expect(a.matches[0].id).toBe("12609");
    // The cards show the first-air year and the episode count.
    expect(showFacts(a.matches[0])).toBe("First aired 1986 · 153 episodes");
    expect(a.matches.find((m) => m.id === "12971")).toMatchObject({ year: 1989, episodeCount: 291 });
  });

  it("warns when the show clearly doesn't fit the files", () => {
    const dbz = { name: "Dragon Ball Z", year: 1989, episodeCount: 291 };
    expect(showFitWarnings({ year: 1986, count: 153 }, dbz)).toEqual([
      "Your files say 1986, but Dragon Ball Z started in 1989.",
      "153 files, but Dragon Ball Z has 291 episodes. Fine if you only have part of it; otherwise check it's the right show.",
    ]);
    expect(showFitWarnings({ year: 1986, count: 153 }, { name: "Dragon Ball", year: 1986, episodeCount: 153 })).toEqual([]);
    expect(showFitWarnings({ count: 30 }, { name: "Cowboy Bebop", year: 1998, episodeCount: 26 })).toEqual(["30 files, but Cowboy Bebop has only 26 episodes."]);
    // A year one off (a show that started late in the year) and a mostly complete set: no warning.
    expect(showFitWarnings({ year: 1997, count: 20 }, { name: "Cowboy Bebop", year: 1998, episodeCount: 26 })).toEqual([]);
  });

  it("ranking: exact name and year first, then either, then the source's own order", () => {
    const s = (id: string, name: string, year: number) => ({ source: "tmdb" as const, id, name, year, externalIds: {} });
    const ranked = rankShows([s("a", "Dragon Ball Z", 1989), s("b", "Dragon Ball Super", 2015), s("c", "Dragon Ball", 1986), s("d", "Dragon Ball", 2009)], "Dragon Ball", 1986);
    expect(ranked.map((m) => m.id)).toEqual(["c", "d", "a", "b"]);
  });
});

describe("progress line and Cancel (the window must never look frozen)", () => {
  it("says which season it is getting", async () => {
    const { lookup, show } = await dragonBall();
    const lines: string[] = [];
    // A fresh lookup so nothing is cached.
    const fresh = createEpisodeLookup({ tmdbApiKey: "test-key-not-real", fetch: fakeFetch, sleep: async () => {} });
    await fresh.getEpisodes(show, { onProgress: (t) => lines.push(t) });
    expect(lines).toEqual(["Getting the show's details from TMDB…", "Getting the episode list from TMDB… season 1 of 2", "Getting the episode list from TMDB… season 2 of 2"]);
    void lookup;
  });

  it("Cancel stops the lookup with a 'cancelled' error (not a 'couldn't reach' one)", async () => {
    const { show } = await dragonBall();
    const fresh = createEpisodeLookup({ tmdbApiKey: "test-key-not-real", fetch: fakeFetch, sleep: async () => {} });
    const c = new AbortController();
    c.abort();
    await expect(fresh.getEpisodes(show, { signal: c.signal })).rejects.toMatchObject({ kind: "cancelled", message: "Stopped." });
  });

  it("the order check passes Cancel on instead of turning it into a note", async () => {
    const { show, episodes } = await dragonBall();
    const fresh = createEpisodeLookup({ tmdbApiKey: "test-key-not-real", fetch: fakeFetch, sleep: async () => {} });
    const c = new AbortController();
    c.abort();
    await expect(checkEpisodeOrder(fresh, show, episodes, inputFiles(), { signal: c.signal })).rejects.toMatchObject({ kind: "cancelled" });
  });

  it("KodiService: Cancel during prepare answers 'Stopped.' and nothing is cached", async () => {
    const { show } = await dragonBall();
    // A fetch that waits until it is aborted, like a slow connection.
    const slow: FetchLike = (url, init) =>
      new Promise((resolve, reject) => {
        if (/tv\/12609\?/.test(url)) {
          init.signal?.addEventListener("abort", () => reject(Object.assign(new Error("aborted"), { name: "AbortError" })));
          return;
        }
        void fakeFetch(url, init).then(resolve);
      });
    const svc = new KodiService({ tmdbKey: () => "test-key-not-real", ffprobe: async () => undefined, undoDir: "unused", fetch: slow, sleep: async () => {} });
    const lines: string[] = [];
    svc.onStatus = (t) => lines.push(t);
    const pending = svc.prepare(show, inputFiles());
    await new Promise((r) => setTimeout(r, 20));
    svc.cancel();
    expect(await pending).toEqual({ ok: false, message: "Stopped.", cancelled: true });
    expect(lines[0]).toBe("Getting the show's details from TMDB…");
    expect(lines.at(-1)).toBe(""); // the progress line is cleared
    // Trying again works (the cancelled answer was not cached).
    const ok = new KodiService({ tmdbKey: () => "test-key-not-real", ffprobe: async () => undefined, undoDir: "unused", fetch: fakeFetch, sleep: async () => {} });
    expect((await ok.prepare(show, inputFiles())).ok).toBe(true);
  });
});

describe("show cards: small polish", () => {
  it("long network lists are cut short; no count warning when only some files are on the page", () => {
    expect(shortNetworks("Fuji TV, Tokai, Kansai TV, Fukui TV, NBS")).toBe("Fuji TV, Tokai, Kansai TV + 2 more");
    expect(shortNetworks("Fuji TV")).toBe("Fuji TV");
    expect(showFitWarnings({ year: 1986 }, { name: "Dragon Ball", year: 1986, episodeCount: 153 })).toEqual([]);
  });
});
