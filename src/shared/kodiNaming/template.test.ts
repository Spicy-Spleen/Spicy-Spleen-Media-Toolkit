import { describe, expect, it } from "vitest";
import { TVMAZE_NO_ID_NOTE, addKodiId, kodiIdTag, kodiWouldRead } from "./kodiIds";
import { NAMING_PRESETS, NamingValues, checkTemplate, renderTemplate, safeText } from "./template";
import type { ShowMatch } from "./types";

const bebop: NamingValues = { show: "Cowboy Bebop", year: 1998, season: 1, episodes: [4], titles: ["Gateway Shuffle"], source: "tmdb" };
const preset = (id: string) => NAMING_PRESETS.find((p) => p.id === id)!.template;
const path = (t: string, v: NamingValues) => renderTemplate(t, v).parts.join("/");

describe("presets", () => {
  it("Recommended (the owner's layout)", () => {
    expect(preset("recommended")).toBe("{n} ({y})/Season {s.pad(2)}/{n} - S{s.pad(2)}E{e.pad(2)} - {t}");
    expect(path(preset("recommended"), bebop)).toBe("Cowboy Bebop (1998)/Season 01/Cowboy Bebop - S01E04 - Gateway Shuffle");
    expect(NAMING_PRESETS[0].recommended).toBe(true);
  });
  it("Kodi minimal", () => {
    expect(path(preset("plex-jellyfin"), bebop)).toBe("Cowboy Bebop (1998)/Season 01/Cowboy Bebop (1998) - S01E04 - Gateway Shuffle");
  });
  it("Flat keeps the show folder but no season folder", () => {
    expect(path(preset("compact"), bebop)).toBe("Cowboy Bebop (1998)/Season 01/Cowboy Bebop S01E04 Gateway Shuffle");
  });
  it("every preset passes the template check", () => {
    for (const p of NAMING_PRESETS) expect(checkTemplate(p.template)).toEqual([]);
  });
});

describe("placeholders", () => {
  it("multi-episode: S01E01-E02 with both titles", () => {
    const v = { ...bebop, episodes: [1, 2], titles: ["Pilot (1)", "Pilot (2)"] };
    expect(path(preset("recommended"), v)).toBe("Cowboy Bebop (1998)/Season 01/Cowboy Bebop - S01E01-E02 - Pilot (1) & Pilot (2)");
  });
  it("lists every episode of a three-part file (Kodi reads each one)", () => {
    expect(path("{n} S{s.pad(2)}E{e.pad(2)}", { ...bebop, episodes: [1, 2, 3] })).toBe("Cowboy Bebop S01E01-E02-E03");
  });
  it("joins identical titles once", () => {
    expect(path("{n} {e} {t}", { ...bebop, episodes: [1, 2], titles: ["Same", "Same"] })).toBe("Cowboy Bebop 1-2 Same");
  });
  it("1x04 style and padding widths", () => {
    expect(path("{n} {s}x{e.pad(2)}", bebop)).toBe("Cowboy Bebop 1x04");
    expect(path("{n} {s}x{e.pad(2)}", { ...bebop, episodes: [4, 5] })).toBe("Cowboy Bebop 1x04-x05");
    expect(path("{n} - {a.pad(3)}", { ...bebop, absolute: [27] })).toBe("Cowboy Bebop - 027");
  });
  it("air date and source", () => {
    expect(path("{n}/{n} {d} [{source}]", { ...bebop, airDate: "2024-03-04" })).toBe("Cowboy Bebop/Cowboy Bebop 2024-03-04 [TMDB]");
  });
  it("specials go in Season 00 (two digits, like every season; Kodi reads it as specials)", () => {
    expect(path(preset("recommended"), { ...bebop, season: 0, episodes: [1], titles: ["Knockin' on Heaven's Door"] })).toBe(
      "Cowboy Bebop (1998)/Season 00/Cowboy Bebop - S00E01 - Knockin' on Heaven's Door",
    );
  });
});

describe("tidy and Windows-safe", () => {
  it("drops empty brackets when the year is unknown, and a trailing dash when the title is missing", () => {
    expect(path(preset("recommended"), { ...bebop, year: undefined, titles: [""] })).toBe("Cowboy Bebop/Season 01/Cowboy Bebop - S01E04");
  });
  it("replaces characters Windows forbids", () => {
    expect(safeText('Star Wars: Andor')).toBe("Star Wars - Andor");
    expect(safeText('What? Who* "Me" <You> | 1/2 a\\b 10:30')).toBe("What Who 'Me' You - 1 - 2 a - b 10-30");
  });
  it("a slash in a title never makes an extra folder", () => {
    const r = renderTemplate(preset("recommended"), { ...bebop, titles: ["AC/DC Live"] });
    expect(r.parts).toHaveLength(3);
    expect(r.parts[2]).toBe("Cowboy Bebop - S01E04 - AC - DC Live");
  });
  it("no trailing dots or spaces, reserved names get _", () => {
    expect(renderTemplate("{n}/{n} {e}", { ...bebop, show: "Agents of S.H.I.E.L.D." }).parts[0]).toBe("Agents of S.H.I.E.L.D");
    expect(renderTemplate("{n}/x{e}", { ...bebop, show: "CON" }).parts[0]).toBe("CON_");
  });
  it("very long titles are shortened", () => {
    const r = renderTemplate("{n} {e} {t}", { ...bebop, titles: ["x".repeat(400)] });
    expect(r.parts[0].length).toBeLessThanOrEqual(150);
  });
});

describe("checkTemplate (Write your own)", () => {
  it("explains unknown placeholders, empty folders and a name with no episode", () => {
    expect(checkTemplate("{n}/{q}")[0]).toContain("{q}");
    expect(checkTemplate("{n}//{e}").join(" ")).toContain("empty");
    expect(checkTemplate("{n}/{t}").join(" ")).toContain("{e}");
    expect(checkTemplate("../{n} {e}").join(" ")).toContain("..");
    expect(checkTemplate("{n {e}").join(" ")).toMatch(/not a placeholder|not closed/);
    expect(checkTemplate("")).toEqual(["The layout is empty."]);
  });
});

describe("Add Kodi IDs to folder names", () => {
  const tmdbShow: ShowMatch = { source: "tmdb", id: "30991", name: "Cowboy Bebop", year: 1998, externalIds: { tmdb: "30991", tvdb: "76885" } };
  const tvmazeShow: ShowMatch = { source: "tvmaze", id: "1121", name: "Cowboy Bebop", year: 1998, externalIds: { tvmaze: "1121", tvdb: "76885", imdb: "tt0213338" } };

  it("off (default): folders stay clean", () => {
    expect(path(preset("recommended"), bebop)).not.toMatch(/\[|\{/);
  });

  it("on with a TMDB match: [tmdbid-…] on the show folder only, and Kodi's own pattern reads it", () => {
    const r = renderTemplate(preset("recommended"), bebop);
    const out = addKodiId(r.parts, r.showFolderIndex, kodiIdTag(tmdbShow));
    expect(out.parts.join("/")).toBe("Cowboy Bebop (1998) [tmdbid-30991]/Season 01/Cowboy Bebop - S01E04 - Gateway Shuffle");
    expect(kodiWouldRead(out.parts[0])).toEqual({ source: "tmdb", id: "30991" });
    expect(out.note).toBeUndefined();
  });

  it("on with a TVmaze match: no ID at all (owner 2026-11-24), with a note", () => {
    const r = renderTemplate(preset("recommended"), { ...bebop, source: "tvmaze" });
    const a = addKodiId(r.parts, r.showFolderIndex, kodiIdTag(tvmazeShow));
    expect(a.parts).toEqual(r.parts);
    expect(a.parts[0]).toBe("Cowboy Bebop (1998)");
    expect(a.note).toBe(TVMAZE_NO_ID_NOTE);
  });

  it("a layout without a show folder gets no ID, with a note", () => {
    const r = renderTemplate("{n} - S{s.pad(2)}E{e.pad(2)}", bebop);
    const out = addKodiId(r.parts, r.showFolderIndex, kodiIdTag(tmdbShow));
    expect(out.parts).toEqual(["Cowboy Bebop - S01E04"]);
    expect(out.note).toMatch(/no show folder/);
  });

  it("Kodi ignores a TVmaze key (checked against Kodi's source list)", () => {
    expect(kodiWouldRead("Show [tvmazeid-1121]")).toBeUndefined();
    expect(kodiWouldRead("Show {tmdb=1396}")).toEqual({ source: "tmdb", id: "1396" });
  });
});
