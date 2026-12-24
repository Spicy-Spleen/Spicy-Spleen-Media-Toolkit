import { describe, expect, it } from "vitest";
import { parseEpisodeName, seasonFromFolder } from "./parseFilename";

interface Case {
  file: string;
  folders?: string[];
  show: string;
  year?: number;
  season?: number;
  episodes?: number[];
  absolute?: number[];
  airDate?: string;
  special?: boolean;
  confidence: "high" | "medium" | "low" | "none";
}

// Real-world-style names (made up in the style of scene/fansub/personal rips).
const CASES: Case[] = [
  // Western, scene style
  { file: "Breaking.Bad.S01E01.720p.BluRay.x264-DEMAND.mkv", show: "Breaking Bad", season: 1, episodes: [1], confidence: "high" },
  { file: "The.Office.US.S02E04.1080p.WEB-DL.DD5.1.H.264-NTb.mkv", show: "The Office US", season: 2, episodes: [4], confidence: "high" },
  { file: "Doctor.Who.2005.S01E01.Rose.DVDRip.XviD.avi", show: "Doctor Who", year: 2005, season: 1, episodes: [1], confidence: "high" },
  { file: "Doctor Who (2005) - S04E13 - Journey's End.mkv", show: "Doctor Who", year: 2005, season: 4, episodes: [13], confidence: "high" },
  { file: "the_wire_s03e11_hdtv.avi", show: "the wire", season: 3, episodes: [11], confidence: "high" },
  { file: "Firefly - 1x04 - Shindig.mp4", show: "Firefly", season: 1, episodes: [4], confidence: "high" },
  { file: "firefly.1x04.shindig.mp4", show: "firefly", season: 1, episodes: [4], confidence: "high" },
  { file: "Mr.Robot.S02E01.eps2.0_unm4sk-pt1.tc.1080p.AMZN.WEB-DL.mkv", show: "Mr Robot", season: 2, episodes: [1], confidence: "high" },
  { file: "Game of Thrones S08 E06 2160p HDR.mkv", show: "Game of Thrones", season: 8, episodes: [6], confidence: "high" },
  { file: "Star Trek - The Next Generation - Season 3 Episode 15.mkv", show: "Star Trek - The Next Generation", season: 3, episodes: [15], confidence: "high" },
  { file: "The 100 S01E01 Pilot.mkv", show: "The 100", season: 1, episodes: [1], confidence: "high" },
  { file: "24.S01E01.12.00.AM-1.00.AM.DVDRip.mkv", show: "24", season: 1, episodes: [1], confidence: "high" },
  { file: "Fargo.S01E01.1920x1080.mkv", show: "Fargo", season: 1, episodes: [1], confidence: "high" },
  { file: "House.M.D.S01E01.Pilot.mp4", show: "House M D", season: 1, episodes: [1], confidence: "high" },
  { file: "Sherlock (UK) S01E01 A Study in Pink.mkv", show: "Sherlock UK", season: 1, episodes: [1], confidence: "high" },
  { file: "Cosmos.A.Spacetime.Odyssey.S01E01.Standing.Up.in.the.Milky.Way.1080p.mkv", show: "Cosmos A Spacetime Odyssey", season: 1, episodes: [1], confidence: "high" },
  { file: "Westworld.S01E10.REPACK.1080p.mkv", show: "Westworld", season: 1, episodes: [10], confidence: "high" },
  { file: "true.detective.s01e01.v2.mkv", show: "true detective", season: 1, episodes: [1], confidence: "high" },
  // Multi-episode
  { file: "Friends.S01E16-E17.The.One.With.Two.Parts.mkv", show: "Friends", season: 1, episodes: [16, 17], confidence: "high" },
  { file: "Lost.S01E01E02.Pilot.720p.mkv", show: "Lost", season: 1, episodes: [1, 2], confidence: "high" },
  { file: "Lost - S01E01-02 - Pilot.mkv", show: "Lost", season: 1, episodes: [1, 2], confidence: "high" },
  { file: "Stargate SG-1 - 1x01-1x02 - Children of the Gods.avi", show: "Stargate SG-1", season: 1, episodes: [1, 2], confidence: "high" },
  { file: "Show.Name.S02E01-E03.mkv", show: "Show Name", season: 2, episodes: [1, 2, 3], confidence: "high" },
  // Anime / fansub
  { file: "[HorribleSubs] One Punch Man - 04 [1080p].mkv", show: "One Punch Man", absolute: [4], confidence: "medium" },
  { file: "[SubsPlease] Frieren - 27 (1080p) [A1B2C3D4].mkv", show: "Frieren", absolute: [27], confidence: "medium" },
  { file: "[Erai-raws] Shingeki no Kyojin - The Final Season - 05 [720p][Multiple Subtitle].mkv", show: "Shingeki no Kyojin - The Final Season", absolute: [5], confidence: "medium" },
  { file: "[Group] One Piece - 1004v2 [1080p HEVC].mkv", show: "One Piece", absolute: [1004], confidence: "medium" },
  { file: "[Judas] Cowboy Bebop - S01E04 [BD 1080p x265 10bit].mkv", show: "Cowboy Bebop", season: 1, episodes: [4], confidence: "high" },
  { file: "Cowboy Bebop Episode 05.mkv", show: "Cowboy Bebop", episodes: [5], confidence: "medium" },
  { file: "Cowboy Bebop Ep.12 (BD 1080p).mkv", show: "Cowboy Bebop", episodes: [12], confidence: "medium" },
  { file: "[Group] Bocchi the Rock! - 01-02 [1080p].mkv", show: "Bocchi the Rock!", absolute: [1, 2], confidence: "medium" },
  { file: "Naruto Shippuden 104.mkv", show: "Naruto Shippuden", absolute: [104], confidence: "low" },
  { file: "Attack on Titan S02 - 03 [BD].mkv", show: "Attack on Titan", season: 2, episodes: [3], confidence: "medium" },
  // Daily shows (air dates)
  { file: "The.Daily.Show.2024.03.04.Jonathan.Blitzer.720p.WEB.h264.mkv", show: "The Daily Show", airDate: "2024-03-04", confidence: "high" },
  { file: "Jeopardy 2023-11-20.mp4", show: "Jeopardy", airDate: "2023-11-20", confidence: "high" },
  { file: "Last.Week.Tonight.With.John.Oliver.2019.02.17.mkv", show: "Last Week Tonight With John Oliver", airDate: "2019-02-17", confidence: "high" },
  // Specials
  { file: "Doctor.Who.2005.S00E05.The.Christmas.Invasion.mkv", show: "Doctor Who", year: 2005, season: 0, episodes: [5], special: true, confidence: "high" },
  { file: "[Group] Cowboy Bebop - SP1 [1080p].mkv", show: "Cowboy Bebop", season: 0, episodes: [1], special: true, confidence: "low" },
  { file: "Hellsing Ultimate OVA 3.mkv", show: "Hellsing Ultimate", season: 0, episodes: [3], special: true, confidence: "low" },
  // Name only in the folders
  { file: "03.mkv", folders: ["Season 1", "Cowboy Bebop (1998)"], show: "Cowboy Bebop", year: 1998, season: 1, episodes: [3], confidence: "low" },
  { file: "S02E05.mkv", folders: ["Breaking Bad"], show: "Breaking Bad", season: 2, episodes: [5], confidence: "medium" },
  { file: "Episode 7.mp4", folders: ["Season 02", "The Expanse"], show: "The Expanse", season: 2, episodes: [7], confidence: "medium" },
  { file: "E07.mkv", folders: ["The.Expanse.S03.1080p.WEB-DL"], show: "The Expanse", season: 3, episodes: [7], confidence: "medium" },
  // Year handling
  { file: "Battlestar.Galactica.2003.S01E01.mkv", show: "Battlestar Galactica", year: 2003, season: 1, episodes: [1], confidence: "high" },
  { file: "The Office (2005) S03E01.mkv", show: "The Office", year: 2005, season: 3, episodes: [1], confidence: "high" },
  // Junk / not episodes
  { file: "sample.mkv", show: "sample", confidence: "none" },
  { file: "Behind the Scenes Featurette 1080p.mkv", show: "Behind the Scenes Featurette", confidence: "none" },
  { file: "1080p.x265.mkv", show: "1080p", confidence: "none" },
  { file: "Movie.Night.2019.1080p.BluRay.mkv", show: "Movie Night", year: 2019, confidence: "none" },
];

describe("parseEpisodeName: real-world-style names", () => {
  expect(CASES.length).toBeGreaterThanOrEqual(40);
  for (const c of CASES) {
    it(c.file + (c.folders ? `  (in ${c.folders.join(" < ")})` : ""), () => {
      const p = parseEpisodeName(c.file, c.folders);
      expect(p.showName).toBe(c.show);
      expect(p.year).toBe(c.year);
      expect(p.season).toBe(c.season);
      expect(p.episodes).toEqual(c.episodes ?? []);
      expect(p.absolute).toEqual(c.absolute ?? []);
      expect(p.airDate).toBe(c.airDate);
      expect(p.special).toBe(c.special ?? false);
      expect(p.confidence).toBe(c.confidence);
    });
  }
});

describe("parseEpisodeName: details", () => {
  it("keeps the extension in lower case", () => {
    expect(parseEpisodeName("Show.S01E01.MKV").ext).toBe(".mkv");
  });
  it("explains a three-digit number that could be S01E04", () => {
    const p = parseEpisodeName("Show 104.mkv");
    expect(p.notes.join(" ")).toContain("S01E04");
  });
  it("says when the show name came from the folder", () => {
    const p = parseEpisodeName("S01E01.mkv", ["Firefly"]);
    expect(p.notes.join(" ")).toContain("Firefly");
  });
  it("gives the same key to differently written names of one show", () => {
    expect(parseEpisodeName("the.office.s01e01.mkv").showKey).toBe(parseEpisodeName("The Office - S01E02.mkv").showKey);
  });
});

describe("seasonFromFolder", () => {
  it.each([
    ["Season 1", 1],
    ["Season 02", 2],
    ["S03", 3],
    ["Series 4", 4],
    ["Specials", 0],
    ["Show.Name.S05.1080p.WEB-DL", 5],
    ["Cowboy Bebop", undefined],
  ])("%s → %s", (folder, season) => {
    expect(seasonFromFolder(folder)).toBe(season);
  });
});

// docs/12 F2: the year is read anywhere before the release tags; a year and no episode number = movie candidate.
describe("movie candidates and the year", () => {
  it.each([
    ["Avatar.2009.1080p.BluRay.x265-RARBG.mkv", "Avatar", 2009],
    ["Dune.2021.2160p.WEB-DL.mkv", "Dune", 2021],
    ["The.Matrix.1999.REMASTERED.1080p.BluRay.mkv", "The Matrix", 1999],
    ["The.Matrix.1999.Directors.Cut.EXTENDED.UNRATED.1080p.mkv", "The Matrix", 1999],
    ["2001 A Space Odyssey 1968.mkv", "2001 A Space Odyssey", 1968],
    ["1917.2019.1080p.mkv", "1917", 2019],
    ["Blade Runner 2049 (2017) [2160p].mkv", "Blade Runner 2049", 2017],
  ])("%s is a movie candidate: %s (%s)", (file, show, year) => {
    const p = parseEpisodeName(file);
    expect(p.showName).toBe(show);
    expect(p.year).toBe(year);
    expect(p.movie).toBe(true);
    expect(p.episodes).toEqual([]);
    expect(p.absolute).toEqual([]);
    expect(p.notes).toContain("Looks like a movie");
  });

  it("the Dragon Ball movie (with and without the apostrophe) is still a movie", () => {
    expect(parseEpisodeName("Dragon Ball Z - The Movie - The World's Strongest [DVD].mkv").movie).toBe(true);
    expect(parseEpisodeName("Dragon Ball Z - The Movie - The Worlds Strongest [DVD].mkv").movie).toBe(true);
  });

  it.each([
    ["Doctor.Who.2005.S01E03.720p.BluRay.x264.mkv", "Doctor Who", 2005, [3], []],
    ["[Judas] Bleach - 001 [BD 1080p].mkv", "Bleach", undefined, [], [1]],
    ["Dexter.S01E01E02.720p.mkv", "Dexter", undefined, [1, 2], []],
  ])("%s stays a TV episode", (file, show, year, episodes, absolute) => {
    const p = parseEpisodeName(file);
    expect(p.movie).toBe(false);
    expect(p.showName).toBe(show);
    expect(p.year).toBe(year);
    expect(p.episodes).toEqual(episodes);
    expect(p.absolute).toEqual(absolute);
  });

  it("a year that only a folder knows does not make a file a movie", () => {
    expect(parseEpisodeName("Extras.mkv", ["Dexter (2006)"]).movie).toBe(false);
  });
});

describe("air-date names are TV episodes, not movies", () => {
  it.each([
    "The.Daily.Show.2023.11.05.720p.mkv",
    "The Daily Show - 2023-11-05.mkv",
    "Last Week Tonight 2024 03 04.mkv",
  ])("%s", (file) => {
    const p = parseEpisodeName(file);
    expect(p.movie).toBe(false);
    expect(p.pattern).toBe("date");
    expect(p.airDate).toBeDefined();
  });
});
