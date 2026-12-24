// Matcher + preview against real recorded TVmaze episode lists (Cowboy Bebop, Attack on Titan,
// The Daily Show) and the hand-written TMDB list.

import * as fs from "node:fs";
import * as path from "node:path";
import { describe, expect, it } from "vitest";
import { mapTmdbSeason } from "../../main/kodiNaming/providers/tmdb";
import { mapTvmazeEpisodes } from "../../main/kodiNaming/providers/tvmaze";
import { addAbsoluteNumbers } from "../../main/kodiNaming/providers/types";
import { InputFile, PreviewOptions, buildPreview, findMovies, groupByShow, matchEpisodes } from "./matcher";
import { parseEpisodeName } from "./parseFilename";
import { DEFAULT_TEMPLATE } from "./template";
import type { EpisodeInfo, ShowMatch } from "./types";

const FIX = path.join(__dirname, "../../../test/fixtures/kodi-naming");
const json = (p: string) => JSON.parse(fs.readFileSync(path.join(FIX, p), "utf8"));

const bebopEps = mapTvmazeEpisodes(json("tvmaze/episodes_1121_cowboy_bebop.json"));
const aotEps = mapTvmazeEpisodes(json("tvmaze/episodes_919_attack_on_titan.json"));
const dailyEps: EpisodeInfo[] = mapTvmazeEpisodes(json("tvmaze/bydate_66198_2024-03-04.json"));
const tmdbBebop = addAbsoluteNumbers([...mapTmdbSeason(json("tmdb/season_30991_0.json")), ...mapTmdbSeason(json("tmdb/season_30991_1.json"))]);

const bebop: ShowMatch = { source: "tvmaze", id: "1121", name: "Cowboy Bebop", year: 1998, externalIds: { tvmaze: "1121", tvdb: "76885", imdb: "tt0213338" } };
const bebopTmdb: ShowMatch = { source: "tmdb", id: "30991", name: "Cowboy Bebop", year: 1998, externalIds: { tmdb: "30991" } };
const aot: ShowMatch = { source: "tvmaze", id: "919", name: "Attack on Titan", year: 2013, externalIds: { tvmaze: "919" } };
const daily: ShowMatch = { source: "tvmaze", id: "66198", name: "The Daily Show", year: 2023, externalIds: { tvmaze: "66198" } };

const DIR = "C:\\Downloads\\Bebop";
const file = (name: string, sidecars?: string[]): InputFile => ({
  path: `${DIR}\\${name}`,
  parsed: parseEpisodeName(name),
  sidecars: sidecars?.map((s) => `${DIR}\\${s}`),
});
const opts = (over: Partial<PreviewOptions> = {}): PreviewOptions => ({ root: DIR, template: DEFAULT_TEMPLATE, addKodiIds: false, exists: () => false, ...over });

describe("matchEpisodes", () => {
  it("season/episode", () => {
    const m = matchEpisodes(parseEpisodeName("Cowboy.Bebop.S01E04.mkv"), bebopEps);
    expect(m.episodes.map((e) => e.title)).toEqual(["Gateway Shuffle"]);
    expect(m.unsure).toEqual([]);
  });
  it("absolute number → season via the episode order (Attack on Titan 26 = S02E01), unsure", () => {
    const m = matchEpisodes(parseEpisodeName("[Group] Attack on Titan - 26 [1080p].mkv"), aotEps);
    expect(m.episodes[0]).toMatchObject({ season: 2, episode: 1 });
    expect(m.matchedBy).toBe("absolute");
    expect(m.unsure[0]).toContain("S02E01");
  });
  it("absolute number in a one-season show is sure", () => {
    const m = matchEpisodes(parseEpisodeName("[Group] Cowboy Bebop - 05 [BD].mkv"), bebopEps);
    expect(m.episodes[0]).toMatchObject({ season: 1, episode: 5 });
    expect(m.unsure).toEqual([]);
  });
  it("S01E27 that doesn't exist is tried as absolute 27 (unsure)", () => {
    const m = matchEpisodes(parseEpisodeName("Attack on Titan S01E27.mkv"), aotEps);
    expect(m.episodes[0]).toMatchObject({ season: 2, episode: 2 });
    expect(m.unsure[0]).toMatch(/doesn't exist/);
  });
  it("air date", () => {
    const m = matchEpisodes(parseEpisodeName("The.Daily.Show.2024.03.04.720p.mkv"), dailyEps);
    expect(m.episodes[0]).toMatchObject({ season: 2, episode: 13, title: "Jonathan Blitzer" });
    expect(m.matchedBy).toBe("air-date");
  });
  it("air date with no episode that day fails plainly", () => {
    expect(matchEpisodes(parseEpisodeName("The.Daily.Show.2024.03.09.mkv"), dailyEps).fail).toMatch(/No episode aired/);
  });
  it("specials: TMDB numbers are sure, TVmaze's counted numbers are unsure", () => {
    expect(matchEpisodes(parseEpisodeName("Cowboy Bebop S00E02.mkv"), tmdbBebop)).toMatchObject({ unsure: [], episodes: [expect.objectContaining({ title: "Session #0" })] });
    const tv = matchEpisodes(parseEpisodeName("Cowboy Bebop S00E01.mkv"), bebopEps);
    expect(tv.episodes[0].title).toBe("Knockin' on Heaven's Door");
    expect(tv.unsure[0]).toMatch(/TVmaze has no numbers/);
  });
  it("special without a number, and a missing episode, fail with a reason", () => {
    expect(matchEpisodes(parseEpisodeName("Cowboy Bebop OVA.mkv"), bebopEps).fail).toMatch(/Special without a number/);
    expect(matchEpisodes(parseEpisodeName("Cowboy Bebop S03E01.mkv"), bebopEps).fail).toMatch(/S03E01 is not in/);
    expect(matchEpisodes(parseEpisodeName("sample.mkv"), bebopEps).fail).toMatch(/No episode number/);
  });
  it("multi-episode", () => {
    expect(matchEpisodes(parseEpisodeName("Cowboy Bebop S01E01-E02.mkv"), bebopEps).episodes.map((e) => e.episode)).toEqual([1, 2]);
  });
  it("low-confidence names are unsure even when they match", () => {
    expect(matchEpisodes(parseEpisodeName("03.mkv", ["Cowboy Bebop"]), bebopEps).unsure).toContain("The file name was hard to read");
  });
});

describe("buildPreview", () => {
  it("old → new with the recommended layout, subtitles travel along", () => {
    const p = buildPreview([file("Cowboy.Bebop.S01E04.720p.mkv", ["Cowboy.Bebop.S01E04.720p.en.srt"])], bebop, bebopEps, opts());
    expect(p.rows[0]).toMatchObject({
      status: "ready",
      include: true,
      target: `${DIR}\\Cowboy Bebop (1998)\\Season 01\\Cowboy Bebop - S01E04 - Gateway Shuffle.mkv`,
    });
    expect(p.rows[0].sidecars[0].target).toBe(`${DIR}\\Cowboy Bebop (1998)\\Season 01\\Cowboy Bebop - S01E04 - Gateway Shuffle.en.srt`);
  });

  it("keeps the file's own extension", () => {
    expect(buildPreview([file("Cowboy Bebop S01E01.MP4")], bebop, bebopEps, opts()).rows[0].target).toMatch(/Asteroid Blues\.MP4$/);
  });

  it("Kodi IDs on: the show folder gets the ID of the source that matched", () => {
    const tm = buildPreview([file("Cowboy Bebop S01E04.mkv")], bebopTmdb, tmdbBebop, opts({ addKodiIds: true }));
    expect(tm.rows[0].target).toContain("\\Cowboy Bebop (1998) [tmdbid-30991]\\Season 01\\");
    const tv = buildPreview([file("Cowboy Bebop S01E04.mkv")], bebop, bebopEps, opts({ addKodiIds: true }));
    expect(tv.rows[0].target).toContain("\\Cowboy Bebop (1998)\\Season 01\\"); // TVmaze: no ID
    expect(tv.notes[0]).toMatch(/^Will create: /); // the headline comes first
    expect(tv.notes[1]).toMatch(/TVmaze/);
  });

  it("Kodi IDs off: no ID anywhere", () => {
    expect(buildPreview([file("Cowboy Bebop S01E04.mkv")], bebopTmdb, tmdbBebop, opts()).rows[0].target).not.toContain("tmdbid");
  });

  it("two files for the same episode: both flagged, neither ticked", () => {
    const p = buildPreview([file("Cowboy Bebop S01E04.mkv"), file("[Grp] Cowboy Bebop - 04 [1080p].mkv")], bebop, bebopEps, opts());
    for (const r of p.rows) {
      expect(r.include).toBe(false);
      expect(r.reasons).toContain("2 files match S01E04");
    }
  });

  it("never targets an existing file (blocked, can't be ticked)", () => {
    const taken = `${DIR}\\Cowboy Bebop (1998)\\Season 01\\Cowboy Bebop - S01E04 - Gateway Shuffle.mkv`;
    const p = buildPreview([file("Cowboy Bebop S01E04.mkv")], bebop, bebopEps, opts({ exists: (x) => x.toLowerCase() === taken.toLowerCase() }));
    expect(p.rows[0]).toMatchObject({ status: "blocked", include: false });
    expect(p.rows[0].reasons.join()).toMatch(/already exists/);
  });

  it("a taken subtitle name blocks the row too", () => {
    const takenSrt = `${DIR}\\Cowboy Bebop (1998)\\Season 01\\Cowboy Bebop - S01E04 - Gateway Shuffle.srt`;
    const p = buildPreview([file("Cowboy Bebop S01E04.mkv", ["Cowboy Bebop S01E04.srt"])], bebop, bebopEps, opts({ exists: (x) => x === takenSrt }));
    expect(p.rows[0].status).toBe("blocked");
  });

  it("never targets another file in the list (a flat layout that names two files the same)", () => {
    const p = buildPreview([file("Cowboy Bebop S01E04.mkv"), file("Cowboy Bebop S01E05.mkv")], bebop, bebopEps, opts({ template: "{n}/{n} {e}x{e}" }));
    expect(p.rows.every((r) => r.status === "ready")).toBe(true); // different names: fine
    const clash = buildPreview([file("Cowboy Bebop S01E04.mkv"), file("Cowboy Bebop S01E04.avi")], bebop, bebopEps, opts());
    expect(clash.rows.every((r) => !r.include)).toBe(true);
  });

  it("a file already named correctly is left alone", () => {
    const name = `${DIR}\\Cowboy Bebop (1998)\\Season 01\\Cowboy Bebop - S01E04 - Gateway Shuffle.mkv`;
    const f: InputFile = { path: name, parsed: parseEpisodeName("Cowboy Bebop - S01E04 - Gateway Shuffle.mkv") };
    const p = buildPreview([f], bebop, bebopEps, opts({ exists: (x) => x === name }));
    expect(p.rows[0]).toMatchObject({ status: "unchanged", include: false });
  });

  it("anime absolute numbers in a multi-season show are unsure and unticked", () => {
    const f: InputFile = { path: "C:\\A\\[G] Attack on Titan - 26.mkv", parsed: parseEpisodeName("[G] Attack on Titan - 26.mkv") };
    const p = buildPreview([f], aot, aotEps, opts({ root: "C:\\A" }));
    expect(p.rows[0]).toMatchObject({ status: "unsure", include: false });
    expect(p.rows[0].target).toMatch(/Season 02\\Attack on Titan - S02E01 - /);
  });

  it("no-match rows have no target and a reason", () => {
    const p = buildPreview([file("sample.mkv")], bebop, bebopEps, opts());
    expect(p.rows[0]).toMatchObject({ status: "no-match", include: false });
    expect(p.rows[0].target).toBeUndefined();
    expect(p.rows[0].reasons[0]).toMatch(/No episode number/);
  });

  it("paths too long for Windows are blocked", () => {
    const p = buildPreview([file("Cowboy Bebop S01E04.mkv")], bebop, bebopEps, opts({ root: "C:\\" + "x".repeat(240) }));
    expect(p.rows[0].status).toBe("blocked");
    expect(p.rows[0].reasons.join()).toMatch(/too long/);
  });

  it("a broken layout explains itself and renames nothing", () => {
    const p = buildPreview([file("Cowboy Bebop S01E04.mkv")], bebop, bebopEps, opts({ template: "{n}/{bogus}" }));
    expect(p.rows[0].include).toBe(false);
    expect(p.notes[0]).toMatch(/layout can't be used/);
  });
});

describe("groupByShow", () => {
  it("groups by show name, biggest group first, with the common year", () => {
    const g = groupByShow([
      file("Cowboy.Bebop.1998.S01E01.mkv"),
      file("cowboy bebop - S01E02.mkv"),
      file("Firefly 1x01.mkv"),
    ]);
    expect(g.map((x) => [x.name, x.files.length, x.year])).toEqual([
      ["Cowboy Bebop", 2, 1998],
      ["Firefly", 1, undefined],
    ]);
  });
});

// docs/12 F2: movie candidates are kept out of the show groups (they get their own section on the screen).
describe("movies and show groups", () => {
  const f = (name: string) => ({ path: `D:\drop\${name}`, parsed: parseEpisodeName(name), sidecars: [] as string[] });
  it("3 shows + movies: movies are listed separately and never grouped", () => {
    const files = [
      "Dexter.S01E01.mkv", "Dexter.S01E02.mkv", "Doctor.Who.2005.S01E03.mkv", "[Judas] Bleach - 001.mkv",
      "Avatar.2009.1080p.mkv", "Dune.2021.2160p.mkv", "The.Matrix.1999.REMASTERED.1080p.mkv",
    ].map(f);
    expect(groupByShow(files).map((g) => g.name).sort()).toEqual(["Bleach", "Dexter", "Doctor Who"]);
    expect(findMovies(files).map((x) => x.parsed.showName)).toEqual(["Avatar", "Dune", "The Matrix"]);
  });
  it("movies only: no groups at all", () => {
    const files = ["Avatar.2009.1080p.mkv", "Dune.2021.2160p.mkv"].map(f);
    expect(groupByShow(files)).toEqual([]);
    expect(findMovies(files)).toHaveLength(2);
  });
  it("a single movie file", () => {
    const files = [f("Dragon Ball Z - The Movie - The World's Strongest [DVD].mkv")];
    expect(groupByShow(files)).toEqual([]);
    expect(findMovies(files)).toHaveLength(1);
  });
});

// docs/14 R1: even if a wrong subtitle is handed in, only "<video name>." + tags gets a new name.
describe("subtitle names follow only their own video", () => {
  it("Episode 10.srt beside Episode 1.mkv gets no new name", () => {
    const f = file("Cowboy.Bebop.S01E04.mkv", ["Cowboy.Bebop.S01E04.en.srt", "Cowboy.Bebop.S01E04.0.srt", "Cowboy.Bebop.S01E040.srt"]);
    const [good, a, b] = buildPreview([f], bebop, bebopEps, opts()).rows[0].sidecars;
    expect(good.target).toContain("Gateway Shuffle.en.srt");
    expect(a.target).toContain("Gateway Shuffle.0.srt"); // "." follows the name: a tag, like ".en"
    expect(b.target).toBeUndefined();
  });
});
