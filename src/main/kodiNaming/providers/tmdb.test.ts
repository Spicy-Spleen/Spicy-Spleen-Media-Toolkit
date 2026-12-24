import { describe, expect, it } from "vitest";
import { mapTmdbShow } from "./tmdb";
import { altNamesOf } from "./types";

// docs/12 F1: the other names of a show (so "Digimon Savers" can be recognised as "Digimon Data Squad").
describe("other names of a show", () => {
  it("TMDB: original name and alternative titles, no repeats, no main name", () => {
    const s = mapTmdbShow({
      id: 1,
      name: "Digimon Data Squad",
      original_name: "デジモンセイバーズ",
      first_air_date: "2006-04-02",
      alternative_titles: { results: [{ title: "Digimon Savers" }, { title: "Digimon Savers" }, { title: "Digimon Data Squad" }, { title: "" }] },
    } as never);
    expect(s.altNames).toEqual(["デジモンセイバーズ", "Digimon Savers"]);
  });
  it("no other names: nothing set", () => expect(mapTmdbShow({ id: 2, name: "Dexter" } as never).altNames).toBeUndefined());
  it("altNamesOf drops empty values", () => expect(altNamesOf("A", [undefined, null, " ", "B"])).toEqual(["B"]));
});
