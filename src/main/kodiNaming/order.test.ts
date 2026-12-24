// Episode order (docs/09 decision 23, "Kodi-first") on the REAL recorded Cowboy Bebop answers:
// TMDB 30991 (broadcast order: Asteroid Blues = S01E13) and TVmaze 1121 (DVD order: S01E01).
// Fully offline: a fake fetch answers from the fixture files.

import * as fs from "node:fs";
import * as path from "node:path";
import { describe, expect, it } from "vitest";
import {
  compareOrders,
  episodeFromText,
  guessFileOrder,
  normalizeTitle,
  orderQuestion,
  titleLikeness,
} from "../../shared/kodiNaming/episodeOrder";
import {
  DESTINATION_CHOICES,
  copiedMessage,
  defaultDestination,
  destinationToPreview,
  formatBytes,
  formatSeasons,
  jobLabel,
  leftoversMessage,
} from "../../shared/kodiNaming/destination";
import { InputFile, PreviewOptions, buildPreview, driveOf, findMovies, folderIsForShow, groupByShow, movieRow, organizeBase } from "../../shared/kodiNaming/matcher";
import { parseEpisodeName } from "../../shared/kodiNaming/parseFilename";
import { DEFAULT_TEMPLATE } from "../../shared/kodiNaming/template";
import type { EpisodeInfo } from "../../shared/kodiNaming/types";
import { parseFormatTitle } from "./embeddedTitle";
import { checkEpisodeOrder, previewInputsFor } from "./order";
import { createEpisodeLookup } from "./providers/fallback";
import type { FetchLike } from "./providers/http";

const FIX = path.join(__dirname, "../../../test/fixtures/kodi-naming");
const read = (p: string) => fs.readFileSync(path.join(FIX, p), "utf8");

function fakeFetch(routes: [RegExp, number, string][]): FetchLike {
  return async (url) => {
    const r = routes.find(([re]) => re.test(url));
    if (!r) return { status: 404, headers: { get: () => null }, text: async () => "null" };
    return { status: r[1], headers: { get: () => null }, text: async () => r[2] };
  };
}
const ROUTES: [RegExp, number, string][] = [
  [/themoviedb\.org\/3\/search\/tv\?query=cowboy%20bebop/i, 200, read("tmdb/search_cowboy_bebop.json")],
  [/themoviedb\.org\/3\/tv\/30991\/season\/0/, 200, read("tmdb/season_30991_0.json")],
  [/themoviedb\.org\/3\/tv\/30991\/season\/1/, 200, read("tmdb/season_30991_1.json")],
  [/themoviedb\.org\/3\/tv\/30991\?/, 200, read("tmdb/tv_30991.json")],
  [/tvmaze\.com\/lookup\/shows\?thetvdb=76885$/, 200, read("tvmaze/lookup_thetvdb_76885.json")],
  [/tvmaze\.com\/lookup\/shows/, 404, read("tvmaze/lookup_not_found.json")],
  [/tvmaze\.com\/shows\/1121\/episodes\?specials=1/, 200, read("tvmaze/episodes_1121_cowboy_bebop.json")],
];
const noSleep = async () => {};

async function bebop(routes = ROUTES) {
  const lookup = createEpisodeLookup({ tmdbApiKey: "test-key-not-real", fetch: fakeFetch(routes), sleep: noSleep });
  const search = await lookup.searchShows("Cowboy Bebop", 1998);
  const show = search.matches.find((m) => m.id === "30991")!;
  const full = { ...show, externalIds: { ...show.externalIds, tvdb: "76885", imdb: "tt0213338" } };
  const episodes = await lookup.getEpisodes(full);
  return { lookup, show: full, episodes };
}

const files = (names: string[], tags: Record<string, string> = {}): InputFile[] =>
  names.map((n) => ({ path: `D:\\Downloads\\Bebop\\${n}`, parsed: parseEpisodeName(n), embeddedTitle: tags[n] }));
const opts = (o: Partial<PreviewOptions> = {}): PreviewOptions => ({
  root: "D:\\TV",
  template: DEFAULT_TEMPLATE,
  addKodiIds: false,
  exists: () => false,
  ...o,
});
const by = (list: EpisodeInfo[], title: string) => list.find((e) => e.title === title)!;

describe("titles line up ignoring case, punctuation and small differences", () => {
  it("normalizes part numbers, the, &, accents and punctuation", () => {
    expect(normalizeTitle("The Real Folk Blues (Part I)")).toBe("real folk blues 1");
    expect(normalizeTitle("The Real Folk Blues (1)")).toBe("real folk blues 1");
    expect(normalizeTitle("Jupiter Jazz Pt. 2")).toBe("jupiter jazz 2");
    expect(normalizeTitle("Café & Bar!")).toBe("cafe and bar");
  });
  it("same / close / different", () => {
    expect(titleLikeness("Pierrot le Fou", "Pierrot Le Fou")).toBe("same");
    expect(titleLikeness("Jupiter Jazz (Part 1)", "Jupiter Jazz (1)")).toBe("same");
    expect(titleLikeness("Ballad of Fallen Angels", "Ballad of the Fallen Angels")).toBe("close");
    expect(titleLikeness("Jupiter Jazz (Part 1)", "Jupiter Jazz (Part 2)")).toBeNull();
    expect(titleLikeness("Wild Horses", "Mushroom Samba")).toBeNull();
  });
});

describe("Cowboy Bebop: TMDB (broadcast) vs TVmaze (DVD), real data", () => {
  it("lines up all 26 episodes by title and finds the orders differ", async () => {
    const { lookup, show, episodes } = await bebop();
    const tvmaze = await lookup.provider("tvmaze")!.getEpisodes("1121");
    const cmp = compareOrders(episodes, tvmaze);
    expect(cmp.reliable).toBe(true);
    expect(cmp.differs).toBe(true);
    const regular = cmp.links.filter((l) => !l.dvd.special);
    expect(regular).toHaveLength(26);
    expect(regular.every((l) => l.kodi)).toBe(true);
    const asteroid = cmp.links.find((l) => l.dvd.title === "Asteroid Blues")!;
    expect([asteroid.dvd.episode, asteroid.kodi!.episode, asteroid.how]).toEqual([1, 13, "title"]);
    // "The Real Folk Blues (Part II)" ↔ "The Real Folk Blues (2)", same number in both.
    const folk2 = cmp.links.find((l) => l.dvd.episode === 26 && !l.dvd.special)!;
    expect(folk2.kodi!.title).toBe("The Real Folk Blues (2)");
    // Episodes 19-26 keep their number in both orders; the other 18 move.
    expect(cmp.moved).toBe(regular.filter((l) => l.dvd.episode !== l.kodi!.episode).length);
    expect(cmp.moved).toBe(18);
    // The movie (a TVmaze special) is not on TMDB's list: left unlinked, never guessed.
    expect(cmp.links.find((l) => l.dvd.title === "Knockin' on Heaven's Door")!.kodi).toBeUndefined();
    expect(show.name).toBe("Cowboy Bebop");
  });

  it("the same list compared with itself does not differ", async () => {
    const { episodes } = await bebop();
    expect(compareOrders(episodes, episodes).differs).toBe(false);
  });

  it("uses the air date only where the titles differ", async () => {
    const { lookup, episodes } = await bebop();
    const tvmaze = (await lookup.provider("tvmaze")!.getEpisodes("1121")).map((e) => (e.title === "Cowboy Funk" ? { ...e, title: "Kauboi Fanku" } : e));
    const link = compareOrders(episodes, tvmaze).links.find((l) => l.dvd.title === "Kauboi Fanku")!;
    expect([link.how, link.kodi!.title, link.kodi!.episode]).toEqual(["air-date", "Cowboy Funk", 22]);
  });

  it("can't compare when titles don't line up (e.g. another language)", async () => {
    const { lookup, episodes } = await bebop();
    const foreign = (await lookup.provider("tvmaze")!.getEpisodes("1121")).map((e, i) => ({ ...e, title: `Sesshon ${i}`, airDate: undefined }));
    const cmp = compareOrders(episodes, foreign);
    expect([cmp.reliable, cmp.differs]).toEqual([false, false]);
  });
});

describe("titles found in the file", () => {
  it("reads the episode from a title tag or a file name", async () => {
    const { episodes } = await bebop();
    expect(episodeFromText("Asteroid Blues", episodes)?.episode).toBe(13);
    expect(episodeFromText("Cowboy Bebop - S01E01 - Asteroid Blues.mkv", episodes, "Cowboy Bebop")?.title).toBe("Asteroid Blues");
    expect(episodeFromText("Cowboy Bebop Session 8 - Jupiter Jazz Part 2", episodes, "Cowboy Bebop")?.title).toBe("Jupiter Jazz (2)");
    expect(episodeFromText("Cowboy Bebop", episodes, "Cowboy Bebop")).toBeUndefined();
    expect(episodeFromText("Cowboy Bebop - 01 [1080p].mkv", episodes, "Cowboy Bebop")).toBeUndefined();
  });
  it("parses ffprobe's format title tag", () => {
    expect(parseFormatTitle('{"format":{"tags":{"title":"Asteroid Blues"}}}')).toBe("Asteroid Blues");
    expect(parseFormatTitle('{"format":{"tags":{"TITLE":" Stray Dog Strut "}}}')).toBe("Stray Dog Strut");
    expect(parseFormatTitle('{"format":{"tags":{"title":"  "}}}')).toBeUndefined();
    expect(parseFormatTitle('{"format":{}}')).toBeUndefined();
    expect(parseFormatTitle("not json")).toBeUndefined();
  });
});

describe("which order the files follow, and the question", () => {
  it("files whose names carry DVD titles look DVD-ordered", async () => {
    const { lookup, episodes } = await bebop();
    const dvd = await lookup.provider("tvmaze")!.getEpisodes("1121");
    const f = files(["Cowboy Bebop - S01E01 - Asteroid Blues.mkv", "Cowboy Bebop - S01E02 - Stray Dog Strut.mkv", "Cowboy Bebop - S01E22 - Cowboy Funk.mkv"]);
    expect(guessFileOrder(f, episodes, dvd, "Cowboy Bebop")).toEqual({ dvd: 2, kodi: 0, looks: "dvd" });
  });
  it("an embedded title tag counts as evidence", async () => {
    const { lookup, episodes } = await bebop();
    const dvd = await lookup.provider("tvmaze")!.getEpisodes("1121");
    const f = files(["Cowboy Bebop S01E01.mkv", "Cowboy Bebop S01E02.mkv"], { "Cowboy Bebop S01E01.mkv": "Stray Dog Strut", "Cowboy Bebop S01E02.mkv": "Honky Tonk Women" });
    expect(guessFileOrder(f, episodes, dvd, "Cowboy Bebop").looks).toBe("kodi");
  });
  it("no titles at all → unknown", async () => {
    const { lookup, episodes } = await bebop();
    const dvd = await lookup.provider("tvmaze")!.getEpisodes("1121");
    expect(guessFileOrder(files(["Cowboy Bebop - 01.mkv"]), episodes, dvd, "Cowboy Bebop").looks).toBe("unknown");
  });

  it("asks once per show, in the owner's words, Kodi order recommended", async () => {
    const { lookup, show, episodes } = await bebop();
    const check = await checkEpisodeOrder(lookup, show, episodes, files(["Cowboy Bebop - 01.mkv", "Cowboy Bebop - 02.mkv"]));
    expect(check.dvdShow).toMatchObject({ source: "tvmaze", id: "1121" });
    const q = check.question!;
    expect(q.choices.map((c) => `${c.label}: ${c.detail}`)).toEqual([
      "Broadcast order (recommended): Most releases are numbered in DVD order; media players look shows up in broadcast order (TMDB). Renumber so the right episodes show.",
      "DVD order: Keep the DVD numbers. Your media player then needs one setting: episode order → DVD.",
    ]);
    expect(q.choices[0].recommended).toBe(true);
    expect(q.evidence[0]).toBe("TMDB and TVmaze number 18 episodes of Cowboy Bebop differently.");
  });

  it("no question when the files already follow TMDB's order (silent: what the user expects)", async () => {
    const { lookup, show, episodes } = await bebop();
    const check = await checkEpisodeOrder(lookup, show, episodes, files(["Cowboy Bebop S01E01 Stray Dog Strut.mkv", "Cowboy Bebop S01E13 Asteroid Blues.mkv"]));
    expect(check.question).toBeUndefined();
    expect(check.notes).toEqual([]);
  });

  it("no question when the orders agree", () => {
    const eps: EpisodeInfo[] = [{ season: 1, episode: 1, title: "Pilot", special: false, absolute: 1 }];
    expect(orderQuestion("Show", compareOrders(eps, eps), { dvd: 0, kodi: 0, looks: "unknown" })).toBeUndefined();
  });

  it("TVmaze unreachable or unknown → a note, never a block", async () => {
    const offlineTvmaze: [RegExp, number, string][] = ROUTES.filter(([re]) => !/tvmaze/.test(re.source));
    const { lookup, show, episodes } = await bebop(offlineTvmaze);
    const unknown = await checkEpisodeOrder(lookup, show, episodes, files(["Cowboy Bebop - 01.mkv"]));
    expect(unknown).toEqual({ notes: [] });
    const failing = createEpisodeLookup({
      tmdbApiKey: "k",
      fetch: async (url) => {
        if (/tvmaze/.test(url)) throw new TypeError("fetch failed");
        return fakeFetch(ROUTES)(url, { headers: {} });
      },
      sleep: noSleep,
    });
    const check = await checkEpisodeOrder(failing, show, episodes, files(["Cowboy Bebop - 01.mkv"]));
    expect(check.question).toBeUndefined();
    expect(check.notes[0]).toMatch(/^Couldn't check TVmaze's episode order: Can't reach TVmaze/);
  });
});

describe("preview with Kodi order (DVD numbers converted to TMDB's)", () => {
  async function kodiPreview(names: string[], tags: Record<string, string> = {}, extra: Partial<PreviewOptions> = {}) {
    const { lookup, show, episodes } = await bebop();
    const input = files(names, tags);
    const check = await checkEpisodeOrder(lookup, show, episodes, input);
    const p = previewInputsFor("kodi", show, episodes, check);
    return buildPreview(input, p.show, p.episodes, opts({ kodiOrder: p.kodiOrder, ...extra }));
  }

  it('shows "Episode 1 → S01E13 Asteroid Blues (DVD order converted)" and names the file with TMDB\'s number', async () => {
    const pv = await kodiPreview(["Cowboy Bebop - 01.mkv", "Cowboy Bebop - 14.mkv", "Cowboy Bebop - 21.mkv"]);
    const [ep1, ep14, ep21] = pv.rows;
    expect(ep1.conversion).toBe("Episode 1 → S01E13 Asteroid Blues (DVD order converted)");
    expect(ep1.target).toBe("D:\\TV\\Cowboy Bebop (1998)\\Season 01\\Cowboy Bebop - S01E13 - Asteroid Blues.mkv");
    expect([ep1.status, ep1.include]).toEqual(["ready", true]);
    expect(ep14.conversion).toBe("Episode 14 → S01E10 Bohemian Rhapsody (DVD order converted)");
    // Boogie Woogie Feng Shui is episode 21 in both orders: nothing to convert.
    expect(ep21.conversion).toBeUndefined();
    expect(ep21.target).toMatch(/S01E21 - Boogie Woogie Feng Shui\.mkv$/);
    expect(pv.notes).toContain("Broadcast order: file numbers are read in DVD order (TVmaze) and renumbered to TMDB's order.");
  });

  it("S01E12 (DVD Jupiter Jazz Part 1) → S01E08 Jupiter Jazz (1)", async () => {
    const [r] = (await kodiPreview(["Cowboy Bebop S01E12.mkv"])).rows;
    expect(r.conversion).toBe("S01E12 → S01E08 Jupiter Jazz (1) (DVD order converted)");
  });

  it("an episode TMDB doesn't have is flagged, not guessed", async () => {
    const [r] = (await kodiPreview(["Cowboy Bebop S00E01.mkv"])).rows;
    expect(r.status).toBe("no-match");
    expect(r.reasons[0]).toBe(`"Knockin' on Heaven's Door" (TVmaze S00E01) couldn't be found in TMDB's list, so it can't be renumbered safely; pick the episode by hand`);
  });

  it("a title tag that agrees is noted; one that disagrees wins but the row is unsure", async () => {
    const pv = await kodiPreview(["Cowboy Bebop S01E05.mkv", "Cowboy Bebop S01E06.mkv"], {
      "Cowboy Bebop S01E05.mkv": "Ballad of Fallen Angels",
      "Cowboy Bebop S01E06.mkv": "Asteroid Blues",
    });
    const [agree, disagree] = pv.rows;
    expect(agree.info).toContain("The title inside the file agrees");
    expect(agree.conversion).toBe("S01E05 → S01E15 Ballad of Fallen Angels (DVD order converted)");
    expect(agree.status).toBe("ready");
    expect(disagree.episodes[0]).toMatchObject({ episode: 13, title: "Asteroid Blues" });
    expect(disagree.status).toBe("unsure");
    expect(disagree.reasons[0]).toBe('The number says S01E06 ("Sympathy for the Devil"), but the title inside the file says "Asteroid Blues"; using the title');
  });

  it("a file with no number is matched by its title tag", async () => {
    const [r] = (await kodiPreview(["Cowboy Bebop bonus disc.mkv"], { "Cowboy Bebop bonus disc.mkv": "Cowboy Bebop: Mushroom Samba" })).rows;
    expect(r.episodes[0]).toMatchObject({ episode: 18, title: "Mushroom Samba" });
    expect(r.info).toContain('Matched by the title inside the file: "Mushroom Samba"');
    expect(r.conversion).toBe("S01E17 → S01E18 Mushroom Samba (DVD order converted)");
  });

  it("an air-date line-up whose neighbours agree is sure (rule 3, owner 2026-11-24)", async () => {
    const { lookup, show, episodes } = await bebop();
    const input = files(["Cowboy Bebop S01E22.mkv"]);
    const check = await checkEpisodeOrder(lookup, show, episodes, input);
    const dvd = check.dvdEpisodes!.map((e) => (e.title === "Cowboy Funk" ? { ...e, title: "Kauboi Fanku" } : e));
    const cmp = compareOrders(episodes, dvd);
    const [r] = buildPreview(input, show, episodes, opts({ kodiOrder: { dvdEpisodes: dvd, comparison: cmp, dvdSource: "tvmaze" } })).rows;
    expect(r.status).toBe("ready");
    expect(r.info).toContain('"Kauboi Fanku" is called "Cowboy Funk" on TMDB; same air date, and the episodes either side agree');
  });

  it("an air-date line-up without agreeing neighbours is converted but marked unsure", async () => {
    const { lookup, show, episodes } = await bebop();
    const input = files(["Cowboy Bebop S01E22.mkv"]);
    const check = await checkEpisodeOrder(lookup, show, episodes, input);
    const at = check.dvdEpisodes!.findIndex((e) => e.title === "Cowboy Funk");
    // The next episode's title is unknown too, so nothing firm sits on that side.
    const dvd = check.dvdEpisodes!.map((e, i) => (i === at ? { ...e, title: "Kauboi Fanku" } : i === at + 1 ? { ...e, title: "Zzz Unknown Title" } : e));
    const cmp = compareOrders(episodes, dvd);
    const [r] = buildPreview(input, show, episodes, opts({ kodiOrder: { dvdEpisodes: dvd, comparison: cmp, dvdSource: "tvmaze" } })).rows;
    expect(r.status).toBe("unsure");
    expect(r.reasons).toContain('"Kauboi Fanku" is called "Cowboy Funk" on TMDB; lined up by air date only');
  });

  it('"Keep DVD order" names with TVmaze\'s numbers and titles', async () => {
    const { lookup, show, episodes } = await bebop();
    const input = files(["Cowboy Bebop - 01.mkv"]);
    const check = await checkEpisodeOrder(lookup, show, episodes, input);
    const p = previewInputsFor("dvd", show, episodes, check);
    expect(p.show.source).toBe("tvmaze");
    const [r] = buildPreview(input, p.show, p.episodes, opts()).rows;
    expect(r.target).toMatch(/Cowboy Bebop - S01E01 - Asteroid Blues\.mkv$/);
    expect(r.conversion).toBeUndefined();
  });

  it("without Kodi order, a TMDB name for a DVD-numbered file follows the number (unchanged behaviour)", async () => {
    const { show, episodes } = await bebop();
    const [r] = buildPreview(files(["Cowboy Bebop S01E01.mkv"]), show, episodes, opts()).rows;
    expect(r.target).toMatch(/S01E01 - Stray Dog Strut\.mkv$/);
  });
});

describe("destination: organize here, move/copy into library, rename only", () => {
  const one = (name: string, at = "D:\\Downloads\\Bebop") => [{ path: `${at}\\${name}`, parsed: parseEpisodeName(name) }];

  it("Organize here makes Show (Year)\\Season folders where the files are", async () => {
    const { show, episodes } = await bebop();
    const [r] = buildPreview(files(["Cowboy Bebop S01E13.mkv"]), show, episodes, opts({ destination: "organize-here", root: "" })).rows;
    expect(r.target).toBe("D:\\Downloads\\Bebop\\Cowboy Bebop (1998)\\Season 01\\Cowboy Bebop - S01E13 - Asteroid Blues.mkv");
    expect(r.operation).toBe("move");
  });

  it("Organize here never nests a second show folder: files already in Show\\Season 1 organize from above", async () => {
    const { show, episodes } = await bebop();
    const [r] = buildPreview(one("Cowboy Bebop S01E13.mkv", "D:\\TV\\Cowboy Bebop\\Season 1"), show, episodes, opts({ destination: "organize-here", root: "" })).rows;
    expect(r.target).toBe("D:\\TV\\Cowboy Bebop (1998)\\Season 01\\Cowboy Bebop - S01E13 - Asteroid Blues.mkv");
    expect(organizeBase("D:\\TV\\Cowboy Bebop (1998)", "Cowboy Bebop")).toBe("D:\\TV");
    expect(organizeBase("D:\\TV\\Season 2", "Cowboy Bebop")).toBe("D:\\TV");
    expect(organizeBase("D:\\Downloads", "Cowboy Bebop")).toBe("D:\\Downloads");
    expect(organizeBase("D:\\Cowboy Bebop", "Cowboy Bebop")).toBe("D:");
  });

  it("Organize here uses the added folder when one is given", async () => {
    const { show, episodes } = await bebop();
    const [r] = buildPreview(one("Cowboy Bebop S01E13.mkv", "D:\\Downloads\\Bebop\\Disc 1"), show, episodes, opts({ destination: "organize-here", root: "D:\\Downloads\\Bebop" })).rows;
    expect(r.target).toBe("D:\\Downloads\\Bebop\\Cowboy Bebop (1998)\\Season 01\\Cowboy Bebop - S01E13 - Asteroid Blues.mkv");
  });

  it("Rename only keeps each file in its folder, with the show-folder hint; no Kodi ID", async () => {
    const { show, episodes } = await bebop();
    const pv = buildPreview(files(["Cowboy Bebop S01E13.mkv"]), show, episodes, opts({ destination: "rename-only", root: "", addKodiIds: true }));
    expect(pv.rows[0].target).toBe("D:\\Downloads\\Bebop\\Cowboy Bebop - S01E13 - Asteroid Blues.mkv");
    expect(pv.notes).toContain("Rename only: no show folder is made. Kodi needs the show folder to identify the show.");
    expect(pv.notes).toContain('Kodi IDs go on the show folder; "Rename only" makes no show folder, so none is added.');
  });

  it("library on the same drive → move; on another drive → copy (the row stays ready)", async () => {
    const { show, episodes } = await bebop();
    const [same] = buildPreview(files(["Cowboy Bebop S01E13.mkv"]), show, episodes, opts({ root: "D:\\TV" })).rows;
    expect(same.operation).toBe("move");
    const [other] = buildPreview(files(["Cowboy Bebop S01E13.mkv"]), show, episodes, opts({ root: "E:\\Kodi\\TV" })).rows;
    expect([other.operation, other.status, other.include]).toEqual(["copy", "ready", true]);
    expect(other.info).toContain("Other drive: will be copied and checked; the original stays");
    const [nas] = buildPreview(files(["Cowboy Bebop S01E13.mkv"]), show, episodes, opts({ root: "\\\\NAS\\Media\\TV" })).rows;
    expect(nas.operation).toBe("copy");
  });

  it("drive letters and network shares", () => {
    expect(driveOf("D:\\TV\\x.mkv")).toBe("d:");
    expect(driveOf("\\\\NAS\\Media\\TV\\x.mkv")).toBe("\\\\nas\\media");
    expect(driveOf("//nas/media/x")).toBe("\\\\nas\\media");
  });

  it("default: the library folder if one is set, otherwise Organize here", () => {
    expect(defaultDestination(undefined)).toBe("organize-here");
    expect(defaultDestination("D:\\TV")).toBe("library");
    expect(destinationToPreview(undefined)).toEqual({ ok: true, destination: "organize-here", root: "" });
    expect(destinationToPreview({ libraryFolder: "D:\\TV" })).toEqual({ ok: true, destination: "library", root: "D:\\TV" });
    expect(destinationToPreview({ mode: "rename-only", libraryFolder: "D:\\TV" })).toEqual({ ok: true, destination: "rename-only", root: "" });
    expect(destinationToPreview({ mode: "library" })).toEqual({ ok: false, message: "Pick a library folder first." });
    expect(DESTINATION_CHOICES.map((c) => c.label)).toEqual(["Organize here", "Move/copy into library folder", "Rename only"]);
  });
});

describe("history wording", () => {
  const now = new Date(2026, 10, 24, 12, 0);
  it("job labels", () => {
    expect(jobLabel({ show: "Cowboy Bebop", seasons: [1], files: 26, copied: 0 }, new Date(2026, 10, 24, 9, 52), now)).toBe("Cowboy Bebop, Season 01: 26 files, today 9:52");
    expect(jobLabel({ show: "Cowboy Bebop", seasons: [1], files: 26, copied: 26 }, new Date(2026, 10, 23, 18, 5), now)).toBe("Cowboy Bebop, Season 01: 26 files copied, yesterday 18:05");
    expect(jobLabel({ show: "Attack on Titan", seasons: [0, 1, 2], files: 40, copied: 3 }, new Date(2026, 10, 2, 9, 7), now)).toBe("Attack on Titan, Seasons 01-02 + Specials: 40 files (3 copied), 2 Nov 9:07");
    expect(jobLabel({ show: "", seasons: [], files: 1, copied: 0 }, new Date(2025, 11, 31, 23, 59), now)).toBe("Rename: 1 file, 31 Dec 2025 23:59");
  });
  it("seasons, sizes, copy message", () => {
    expect(formatSeasons([1, 3])).toBe("Seasons 01, 03");
    expect(formatSeasons([0])).toBe("Specials");
    expect(formatBytes(1.5 * 1024 ** 3)).toBe("1.5 GB");
    expect(formatBytes(820 * 1024 ** 2)).toBe("820 MB");
    expect(copiedMessage(1, "D:\\Downloads")).toBe("Copied 1 file. The originals are still in D:\\Downloads; delete them yourself after checking Kodi.");
  });
});

describe("dry-run points A-C (owner, 2026-11-24)", () => {
  const RELEASE = "R:\\Sdownloads\\[YakuboEncodes] Cowboy Bebop - 01 ~ 26 + Movie [BD 1080p 10bit][x265 HEVC][Dual Audio 5.1]";
  const RELEASE_NAME = "[YakuboEncodes] Cowboy Bebop - 01 ~ 26 + Movie [BD 1080p 10bit][x265 HEVC][Dual Audio 5.1]";
  const MOVIE = "[YakuboEncodes] Cowboy Bebop - The Movie - Knockin' on Heaven's Door [BD 1080p 10bit][x265 HEVC][Dual Audio 5.1].mkv";
  const ep = (n: number) => `[YakuboEncodes] Cowboy Bebop - ${String(n).padStart(2, "0")} [BD 1080p 10bit][x265 HEVC][Dual Audio 5.1].mkv`;
  const inRelease = (names: string[]): InputFile[] => names.map((n) => ({ path: `${RELEASE}\\${n}`, parsed: parseEpisodeName(n, [RELEASE_NAME]) }));

  it('A: "Your files look numbered in DVD order" only when their titles show it', async () => {
    const { lookup, show, episodes } = await bebop();
    const shown = await checkEpisodeOrder(lookup, show, episodes, files(["Cowboy Bebop - S01E01 - Asteroid Blues.mkv", "Cowboy Bebop - S01E02 - Stray Dog Strut.mkv"]));
    expect(shown.question!.choices[0].detail).toBe("Your files look numbered in DVD order; media players look shows up in broadcast order (TMDB). Renumber so the right episodes show.");
    const unknown = await checkEpisodeOrder(lookup, show, episodes, inRelease([ep(1), ep(2)]));
    expect(unknown.question!.choices[0].detail).toBe("Most releases are numbered in DVD order; media players look shows up in broadcast order (TMDB). Renumber so the right episodes show.");
  });

  it("B: movie-looking names are recognised (and episodes are not)", () => {
    const m = parseEpisodeName(MOVIE);
    expect([m.movie, m.showName, m.episodes, m.absolute]).toEqual([true, "Cowboy Bebop", [], []]);
    expect(parseEpisodeName("Pokemon Movie 2.mkv").movie).toBe(true);
    expect(parseEpisodeName("Cowboy Bebop Movie.mkv").movie).toBe(true);
    expect(parseEpisodeName("The Movie Show S01E02.mkv").movie).toBe(false);
    expect(parseEpisodeName(ep(5)).movie).toBe(false);
  });

  it("B: a movie gets its own row, no show search (kept out of the show groups), never renamed", async () => {
    const all = inRelease([ep(1), ep(2), MOVIE]);
    const groups = groupByShow(all);
    expect(groups.map((g) => [g.name, g.files.length])).toEqual([["Cowboy Bebop", 2]]);
    const movies = findMovies(all);
    expect(movies.map((f) => f.path.endsWith(MOVIE))).toEqual([true]);
    const row = movieRow(movies[0]);
    expect([row.status, row.include, row.target, row.info]).toEqual([
      "movie",
      false,
      undefined,
      ["Looks like a movie: Kodi keeps movies in its Movies library. Left as it is (Movies mode comes later)."],
    ]);
    // Even if a movie file reaches buildPreview, it gets the same row.
    const { show, episodes } = await bebop();
    expect(buildPreview(all, show, episodes, opts({ destination: "organize-here", root: RELEASE })).rows[2].status).toBe("movie");
  });

  it("C: Organize here creates the show folder BESIDE a release folder, and the first line says where", async () => {
    const { show, episodes } = await bebop();
    const pv = buildPreview(inRelease([ep(1), ep(2)]), show, episodes, opts({ destination: "organize-here", root: RELEASE }));
    expect(pv.headline).toBe("Will create: R:\\Sdownloads\\Cowboy Bebop (1998)\\");
    expect(pv.notes[0]).toBe(pv.headline);
    expect(pv.rows[1].target).toBe("R:\\Sdownloads\\Cowboy Bebop (1998)\\Season 01\\Cowboy Bebop - S01E02 - Honky Tonk Women.mkv");
    const existing = buildPreview(inRelease([ep(1)]), show, episodes, opts({ destination: "organize-here", root: RELEASE, exists: (p) => p === "R:\\Sdownloads\\Cowboy Bebop (1998)" }));
    expect(existing.headline).toBe("Will add to: R:\\Sdownloads\\Cowboy Bebop (1998)\\");
    expect(buildPreview(inRelease([ep(1)]), show, episodes, opts({ destination: "rename-only", root: "" })).headline).toBe("Files stay in their folders; only their names change.");
    expect(buildPreview(inRelease([ep(1)]), show, episodes, opts({ root: "D:\\TV" })).headline).toBe("Will create: D:\\TV\\Cowboy Bebop (1998)\\");
  });

  it("C: which folders count as the show's own (release folders do; Downloads doesn't)", () => {
    expect(folderIsForShow(RELEASE_NAME, "Cowboy Bebop")).toBe(true);
    expect(folderIsForShow("Cowboy Bebop", "Cowboy Bebop")).toBe(true);
    expect(folderIsForShow("Cowboy Bebop (1998)", "Cowboy Bebop")).toBe(true);
    expect(folderIsForShow("Downloads", "Cowboy Bebop")).toBe(false);
    expect(folderIsForShow("Cowboy Beboppers Fan Edits", "Cowboy Bebop")).toBe(false);
    expect(organizeBase(RELEASE, "Cowboy Bebop")).toBe("R:\\Sdownloads");
  });

  it("C: leftover messages (nothing is deleted)", () => {
    expect(leftoversMessage({ movies: 1, otherVideos: 0, otherFiles: 2 })).toBe("The original folder now holds only the movie and extras.");
    expect(leftoversMessage({ movies: 1, otherVideos: 0, otherFiles: 0 })).toBe("The original folder now holds only the movie.");
    expect(leftoversMessage({ movies: 0, otherVideos: 0, otherFiles: 3 })).toBe("The original folder now holds only extras.");
    expect(leftoversMessage({ movies: 0, otherVideos: 0, otherFiles: 0 })).toBe("The original folder is now empty (it was not deleted).");
    expect(leftoversMessage({ movies: 1, otherVideos: 2, otherFiles: 0 })).toBeUndefined();
  });
});
