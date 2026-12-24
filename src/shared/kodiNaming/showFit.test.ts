import { describe, expect, it } from "vitest";
import { noFileMatches } from "./matcher";
import { parseEpisodeName } from "./parseFilename";
import { mayRecommend, nameFits, showFitWarnings, yearFits } from "./showFit";
import type { EpisodeInfo } from "./types";

// docs/12 F1: "Use this show" is only highlighted when the show can really be the one.
const show = (name: string, year?: number, altNames?: string[]) => ({ name, year, altNames });

describe("year rule: more than 1 year apart is not recommended", () => {
  it("Avatar 2009 vs a show from 2026", () => expect(mayRecommend({ name: "Avatar", year: 2009 }, show("Avatar: Something", 2026))).toBe(false));
  it("2 years apart is out, 1 year apart is fine", () => {
    expect(yearFits(2005, 2007)).toBe(false);
    expect(yearFits(2005, 2006)).toBe(true);
    expect(yearFits(2005, 2004)).toBe(true);
  });
  it("an unknown year on either side never blocks", () => {
    expect(yearFits(undefined, 2026)).toBe(true);
    expect(yearFits(2009, undefined)).toBe(true);
  });
});

describe("name rule: one whole word must be shared", () => {
  it("Dune vs H24 shares nothing", () => expect(mayRecommend({ name: "Dune", year: 2021 }, show("H24", 2021))).toBe(false));
  it("a part of a word is not a word", () => expect(nameFits("Matrix", show("Matrixx"))).toBe(false));
  it("'The' alone does not make The Office fit The Walking Dead", () => expect(nameFits("The Office", show("The Walking Dead"))).toBe(false));
  it("The Matrix fits The Matrix Approved (a shared word)", () => expect(nameFits("The Matrix", show("The Matrix Approved"))).toBe(true));
  it("a file with no name is not judged", () => expect(nameFits("", show("Anything"))).toBe(true));
});

describe("the good cases stay recommended", () => {
  it("Trigun 1998", () => expect(mayRecommend({ name: "Trigun", year: 1998 }, show("Trigun", 1998))).toBe(true));
  it("Dexter 2006 (files without a year too)", () => {
    expect(mayRecommend({ name: "Dexter", year: 2006 }, show("Dexter", 2006))).toBe(true);
    expect(mayRecommend({ name: "Dexter" }, show("Dexter", 2006))).toBe(true);
  });
  it("Doctor Who 2005", () => expect(mayRecommend({ name: "Doctor Who", year: 2005 }, show("Doctor Who", 2005))).toBe(true));
  it("Digimon Savers is found through the other names of Digimon Data Squad", () => {
    const squad = show("Digimon Data Squad", 2006, ["Digimon Savers", "デジモンセイバーズ"]);
    expect(mayRecommend({ name: "Digimon Savers" }, squad)).toBe(true);
    // Savers is no word of the main name; here "Digimon" is shared, so also check a name with no shared word:
    expect(nameFits("Savers", show("Digimon Data Squad"))).toBe(false);
    expect(nameFits("Savers", squad)).toBe(true);
  });
});

describe("warnings are kept and the new one is added", () => {
  it("year warning stays", () => expect(showFitWarnings({ year: 2009, count: 1, name: "Avatar" }, { name: "A", year: 2026, episodeCount: 5 })[0]).toBe("Your files say 2009, but A started in 2026."));
  it("name warning", () => expect(showFitWarnings({ name: "Dune" }, { name: "H24" })).toEqual(['No word of "Dune" appears in the names H24 is known by.']));
  it("nothing to say for a good fit", () => expect(showFitWarnings({ name: "Trigun", year: 1998 }, { name: "Trigun", year: 1998 })).toEqual([]));
});

describe("episode rule: no file matches an episode", () => {
  const eps: EpisodeInfo[] = [1, 2, 3].map((n) => ({ season: 1, episode: n, title: `E${n}`, special: false, absolute: n }));
  it("true when none of the files matches", () => expect(noFileMatches(["Avatar.2009.1080p.mkv"].map((f) => parseEpisodeName(f)), eps)).toBe(true));
  it("true for S05E01 on a 3-episode show", () => expect(noFileMatches([parseEpisodeName("Show.S05E01.mkv")], eps)).toBe(true));
  it("false as soon as one file matches", () => expect(noFileMatches([parseEpisodeName("Show.S05E01.mkv"), parseEpisodeName("Show.S01E02.mkv")], eps)).toBe(false));
  it("false when there are no files to judge", () => expect(noFileMatches([], eps)).toBe(false));
});
