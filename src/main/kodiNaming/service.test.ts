// The Name for Kodi page's main-process side (service.ts) and file gathering (gather.ts), on DUMMY
// EMPTY FILES this test makes inside C:\Tools\SpicySpleenTest\NameForKodi (the system temp folder
// on PCs without it), with recorded TMDB/TVmaze answers. Fully offline; removes its own folder.

import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { gatherKodiFiles } from "./gather";
import type { FetchLike } from "./providers/http";
import { mapTmdbShow } from "./providers/tmdb";
import { mapTvmazeShow } from "./providers/tvmaze";
import { KodiService } from "./service";
import { DEFAULT_TEMPLATE } from "../../shared/kodiNaming/template";
import { PICKED_NOTE } from "../../shared/kodiNaming/matcher";

const OWNER_TEST = "C:\\Tools\\SpicySpleenTest";
const BASE = fs.existsSync(OWNER_TEST) ? path.join(OWNER_TEST, "NameForKodi") : path.join(os.tmpdir(), "SpicySpleenNameForKodi");
const RUN = path.join(BASE, `unit-run-service-${process.pid}-${Date.now()}`);
const FIX = path.join(__dirname, "../../../test/fixtures/kodi-naming");
const read = (p: string) => fs.readFileSync(path.join(FIX, p), "utf8");

type Route = [RegExp, number, string];
const ROUTES: Route[] = [
  [/tvmaze\.com\/search\/shows\?q=cowboy%20bebop$/i, 200, read("tvmaze/search_cowboy_bebop.json")],
  [/tvmaze\.com\/lookup\/shows\?thetvdb=76885$/, 200, read("tvmaze/lookup_thetvdb_76885.json")],
  [/tvmaze\.com\/shows\/1121\/episodes\?specials=1/, 200, read("tvmaze/episodes_1121_cowboy_bebop.json")],
  [/themoviedb\.org\/3\/configuration\?.*api_key=bad/, 401, read("tmdb/error_401.json")],
  [/themoviedb\.org\/3\/configuration/, 200, "{}"],
  [/themoviedb\.org\/3\/search\/tv\?query=cowboy%20bebop/i, 200, read("tmdb/search_cowboy_bebop.json")],
  [/themoviedb\.org\/3\/tv\/30991\/season\/0/, 200, read("tmdb/season_30991_0.json")],
  [/themoviedb\.org\/3\/tv\/30991\/season\/1/, 200, read("tmdb/season_30991_1.json")],
  [/themoviedb\.org\/3\/tv\/30991\?/, 200, read("tmdb/tv_30991.json")],
  [/themoviedb\.org\/3\/tv\/84469\?/, 200, read("tmdb/tv_84469.json")],
];
const calls: string[] = [];
const fetchFn: FetchLike = async (url) => {
  calls.push(url);
  const r = ROUTES.find(([re]) => re.test(url));
  if (!r) return { status: 404, headers: { get: () => null }, text: async () => '{"status":404}' };
  return { status: r[1], headers: { get: () => null }, text: async () => r[2] };
};
const noSleep = async () => {};

let dir = "";
let n = 0;
beforeEach(() => {
  dir = path.join(RUN, `case-${++n}`);
  fs.mkdirSync(dir, { recursive: true });
});
afterAll(() => {
  if (RUN.startsWith(BASE) && path.basename(RUN).startsWith("unit-run-")) fs.rmSync(RUN, { recursive: true, force: true });
});
function dummy(rel: string): string {
  const p = path.join(dir, rel);
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, "");
  return p;
}
const service = (key?: string) => new KodiService({ tmdbKey: () => key, ffprobe: async () => undefined, undoDir: path.join(dir, "undo"), fetch: fetchFn, sleep: noSleep });

describe("gathering files", () => {
  it("takes videos from a folder and its subfolders (8 levels, docs/12 F3), with subtitles beside them", () => {
    const release = path.join(dir, "[Group] Cowboy Bebop - 01 ~ 26 + Movie [BD]");
    dummy("[Group] Cowboy Bebop - 01 ~ 26 + Movie [BD]/Cowboy Bebop - 01.mkv");
    dummy("[Group] Cowboy Bebop - 01 ~ 26 + Movie [BD]/Cowboy Bebop - 01.en.srt");
    dummy("[Group] Cowboy Bebop - 01 ~ 26 + Movie [BD]/Cowboy Bebop - 02.mkv");
    dummy("[Group] Cowboy Bebop - 01 ~ 26 + Movie [BD]/Extras/Cowboy Bebop - 03.mkv");
    dummy("[Group] Cowboy Bebop - 01 ~ 26 + Movie [BD]/Extras/Deeper/Cowboy Bebop - 04.mkv"); // two levels down: now found (F3)
    dummy("[Group] Cowboy Bebop - 01 ~ 26 + Movie [BD]/info.nfo");
    dummy("[Group] Cowboy Bebop - 01 ~ 26 + Movie [BD]/Cowboy Bebop - 05.mkv.partial");
    const g = gatherKodiFiles([release]);
    expect(g.files.map((f) => path.basename(f.path))).toEqual(["Cowboy Bebop - 01.mkv", "Cowboy Bebop - 02.mkv", "Cowboy Bebop - 03.mkv", "Cowboy Bebop - 04.mkv"]);
    expect(g.files[0].sidecars).toEqual([path.join(release, "Cowboy Bebop - 01.en.srt")]);
    expect(g.root).toBe(release);
    expect(g.skipped).toBe(2);
  });

  it("single files: no root, show name may come from their folders", () => {
    const a = dummy("Cowboy Bebop/Season 1/03.mkv");
    const g = gatherKodiFiles([a, path.join(dir, "missing.mkv")]);
    expect(g.files).toHaveLength(1);
    expect(g.files[0].parsed.showName).toBe("Cowboy Bebop");
    expect(g.root).toBe("");
  });
});

describe("posters", () => {
  it("TMDB and TVmaze shows carry a poster from their own image server only", () => {
    expect(mapTmdbShow({ id: 1, name: "X", poster_path: "/abc.jpg" }).poster).toBe("https://image.tmdb.org/t/p/w185/abc.jpg");
    expect(mapTmdbShow({ id: 1, name: "X", poster_path: "../evil" }).poster).toBeUndefined();
    expect(mapTvmazeShow({ id: 1, name: "X", image: { medium: "https://static.tvmaze.com/a.jpg" } }).poster).toBe("https://static.tvmaze.com/a.jpg");
    expect(mapTvmazeShow({ id: 1, name: "X", image: { medium: "http://elsewhere.example/a.jpg" } }).poster).toBeUndefined();
  });
  it("the service never fetches a picture from another site", async () => {
    expect(await service().poster("https://elsewhere.example/a.jpg")).toBeNull();
  });
});

describe("TMDB key test (Settings)", () => {
  it("a working key, a refused key, and no key", async () => {
    expect(await service().testKey("good-key")).toEqual({ ok: true });
    const bad = await service().testKey("bad");
    expect(bad.ok).toBe(false);
    expect(bad.ok === false && bad.message).toMatch(/refused the key/);
    expect(await service().testKey("")).toEqual({ ok: false, message: "No TMDB key set." });
  });
});

describe("the page's flow, end to end on dummy files", () => {
  it("TVmaze (no key): search, preview, rename only the ticked rows, undo", async () => {
    const release = path.join(dir, "Cowboy Bebop");
    for (const e of ["01", "02", "03"]) dummy(`Cowboy Bebop/Cowboy Bebop - ${e}.mkv`);
    dummy("Cowboy Bebop/Cowboy Bebop - The Movie.mkv");
    const s = service();
    const g = await s.gather([release]);
    expect(g.groups.map((x) => [x.name, x.paths.length])).toEqual([["Cowboy Bebop", 3]]);
    expect(g.movies).toHaveLength(1);

    const answer = await s.search("Cowboy Bebop", undefined, false);
    expect(answer.source).toBe("tvmaze");
    const show = answer.matches[0];
    const prep = await s.prepare(show, g.files);
    expect(prep.ok && prep.prepared.order).toMatchObject({ source: "tvmaze", moved: 0 });

    const files = g.files.filter((f) => !f.parsed.movie);
    const movies = g.files.filter((f) => f.parsed.movie);
    const pv = await s.preview({ files, movies, show, root: g.root, destination: { mode: "organize-here" }, template: DEFAULT_TEMPLATE, addKodiIds: true, picked: {} });
    if (!pv.ok) throw new Error(pv.message);
    expect(pv.preview.headline).toBe(`Will create: ${path.join(dir, "Cowboy Bebop (1998)")}\\`);
    expect(pv.preview.rows.map((r) => r.status)).toEqual(["ready", "ready", "ready", "movie"]);
    expect(pv.preview.rows[0].target).toBe(path.join(dir, "Cowboy Bebop (1998)", "Season 01", "Cowboy Bebop - S01E01 - Asteroid Blues.mkv")); // TVmaze: no Kodi ID

    // Only rows of the last preview that can be renamed: an unknown path and the movie are ignored.
    const [a, b] = pv.preview.rows;
    const r = await s.run([a.source, path.join(dir, "elsewhere.mkv"), pv.preview.rows[3].source], "Cowboy Bebop", () => {});
    expect(r.renamed.map((x) => x.to)).toEqual([a.target]);
    expect(fs.existsSync(b.source)).toBe(true);
    expect(fs.existsSync(pv.preview.rows[3].source)).toBe(true);
    // A preview is used once.
    expect((await s.run([b.source], "Cowboy Bebop", () => {})).renamed).toEqual([]);

    const [job] = s.history();
    expect(job.label).toMatch(/^Cowboy Bebop, Season 01: 1 file, today /);
    const u = s.undo(job.file);
    expect(u.restored).toHaveLength(1);
    expect(fs.existsSync(a.source)).toBe(true);
    expect(() => s.undo(path.join(dir, "rename-x.json"))).toThrow(/Not a rename record/);
  });

  it("TMDB: the order question, Kodi order by default, Keep DVD order on request", async () => {
    const release = path.join(dir, "[YakuboEncodes] Cowboy Bebop - 01 ~ 26 + Movie [BD 1080p]");
    for (const e of ["01", "02", "20"]) dummy(`[YakuboEncodes] Cowboy Bebop - 01 ~ 26 + Movie [BD 1080p]/[YakuboEncodes] Cowboy Bebop - ${e} [BD 1080p 10bit].mkv`);
    const s = service("good-key");
    const g = await s.gather([release]);
    const answer = await s.search("Cowboy Bebop", undefined, false);
    expect(answer.source).toBe("tmdb");
    const show = answer.matches[0];
    const prep = await s.prepare(show, g.files);
    if (!prep.ok) throw new Error(prep.message);
    expect(prep.prepared.order.question?.choices[0].id).toBe("kodi");
    expect(prep.prepared.order.moved).toBe(18);

    const req = { files: g.files, movies: [], show, root: g.root, destination: { mode: "organize-here" as const }, template: DEFAULT_TEMPLATE, addKodiIds: false, picked: {} };
    const kodi = await s.preview(req);
    if (!kodi.ok) throw new Error(kodi.message);
    expect(kodi.kodiOrder).toBe(true);
    expect(path.basename(kodi.preview.rows[0].target!)).toBe("Cowboy Bebop - S01E13 - Asteroid Blues.mkv");
    expect(kodi.preview.rows[0].conversion).toBe("Episode 1 → S01E13 Asteroid Blues (DVD order converted)");
    expect(kodi.preview.headline).toBe(`Will create: ${path.join(dir, "Cowboy Bebop (1998)")}\\`); // beside the release folder

    const dvd = await s.preview({ ...req, choice: "dvd" });
    if (!dvd.ok) throw new Error(dvd.message);
    expect(dvd.namesFrom.source).toBe("tvmaze");
    expect(path.basename(dvd.preview.rows[0].target!)).toBe("Cowboy Bebop - S01E01 - Asteroid Blues.mkv");

    // "Choose episode": the user's pick wins, comes from the naming list, and is ready.
    const picked = await s.preview({ ...req, picked: { [g.files[2].path]: { season: 1, episode: 21 } } });
    if (!picked.ok) throw new Error(picked.message);
    expect(picked.preview.rows[2]).toMatchObject({ status: "ready", matchedBy: "picked", info: [PICKED_NOTE] });
    expect(path.basename(picked.preview.rows[2].target!)).toBe("Cowboy Bebop - S01E21 - Boogie Woogie Feng Shui.mkv");
  });

  it("the order question is worked out for each batch of files, not once per show (R5)", async () => {
    dummy("A/Cowboy Bebop S01E01 Stray Dog Strut.mkv");
    dummy("A/Cowboy Bebop S01E13 Asteroid Blues.mkv");
    dummy("B/Cowboy Bebop - 01.mkv");
    dummy("B/Cowboy Bebop - 02.mkv");
    const s = service("good-key");
    const a = await s.gather([path.join(dir, "A")]);
    const b = await s.gather([path.join(dir, "B")]);
    const show = (await s.search("Cowboy Bebop", undefined, false)).matches[0];
    const first = await s.prepare(show, a.files); // looks like TMDB order: no question
    if (!first.ok) throw new Error(first.message);
    expect(first.prepared.order.question).toBeUndefined();
    const second = await s.prepare(show, b.files); // same show, other files: the question comes back
    if (!second.ok) throw new Error(second.message);
    expect(second.prepared.order.question).toBeDefined();
    const pv = await s.preview({ files: b.files, movies: [], show, root: b.root, destination: { mode: "organize-here" }, template: DEFAULT_TEMPLATE, addKodiIds: false, picked: {} });
    if (!pv.ok) throw new Error(pv.message);
    expect(pv.kodiOrder).toBe(true); // DVD numbers converted, not read as TMDB numbers
  });

  it("a job that throws comes back as a result with an error, never as a rejected promise (the screen must not stay stuck)", async () => {
    const release = path.join(dir, "Cowboy Bebop");
    dummy("Cowboy Bebop/Cowboy Bebop - 01.mkv");
    fs.writeFileSync(path.join(dir, "undo"), "a file where the undo folder should be"); // mkdir of the undo folder now throws
    const s = service();
    const g = await s.gather([release]);
    const show = (await s.search("Cowboy Bebop", undefined, false)).matches[0];
    await s.prepare(show, g.files);
    const pv = await s.preview({ files: g.files, movies: [], show, root: g.root, destination: { mode: "organize-here" }, template: DEFAULT_TEMPLATE, addKodiIds: true, picked: {} });
    if (!pv.ok) throw new Error(pv.message);
    const r = await s.run([g.files[0].path], "Cowboy Bebop", () => {});
    expect(r.error).toMatch(/stopped|couldn't/i);
    expect(r.renamed).toEqual([]);
    expect(fs.existsSync(g.files[0].path)).toBe(true); // nothing moved
  });

  it("Rename again: the job's choices come back with its files as they are now", async () => {
    const release = path.join(dir, "Cowboy Bebop");
    for (const e of ["01", "02", "03"]) dummy(`Cowboy Bebop/Cowboy Bebop - ${e}.mkv`);
    const s = service();
    const g = await s.gather([release]);
    const show = (await s.search("Cowboy Bebop", undefined, false)).matches[0];
    await s.prepare(show, g.files);
    const picked = { [g.files[1].path]: { season: 1, episode: 5 }, [g.files[2].path]: { season: 1, episode: 7 } };
    const req = { files: g.files, movies: [], show, root: g.root, destination: { mode: "organize-here" as const }, template: DEFAULT_TEMPLATE, addKodiIds: true, picked };
    const pv = await s.preview(req);
    if (!pv.ok) throw new Error(pv.message);
    const r = await s.run([g.files[0].path, g.files[1].path], "Cowboy Bebop", () => {}); // the third is not in the job
    expect(r.renamed).toHaveLength(2);

    expect(await s.renameAgain(r.undoFile)).toEqual({ ok: false, message: "Only an undone job can be renamed again." });
    s.undo(r.undoFile);
    expect(s.history()[0]).toMatchObject({ undone: true, canRenameAgain: true });
    fs.renameSync(g.files[0].path, path.join(release, "renamed by the user.mkv"));

    const again = await s.renameAgain(r.undoFile);
    if (!again.ok) throw new Error(again.message);
    expect(again.setup).toMatchObject({ show, destination: { mode: "organize-here" }, template: DEFAULT_TEMPLATE, addKodiIds: true, root: release });
    expect(again.setup.picked).toEqual({ [g.files[1].path]: { season: 1, episode: 5 } }); // only the job's own files
    expect(again.gathered.files.map((f) => f.path)).toEqual([g.files[1].path]);
    expect(again.gathered.groups).toEqual([{ name: "Cowboy Bebop", year: 1998, paths: [g.files[1].path] }]);
    expect(again.gathered.root).toBe(release);
    expect(again.changes).toEqual([{ path: g.files[0].path, kind: "missing" }]);
    expect(await s.renameAgain(path.join(dir, "rename-x.json"))).toEqual({ ok: false, message: "Not a rename record" });
  });

  it("library mode without a folder asks for one instead of guessing", async () => {
    dummy("Show/Cowboy Bebop - 01.mkv");
    const s = service();
    const g = await s.gather([path.join(dir, "Show")]);
    const show = (await s.search("Cowboy Bebop", undefined, false)).matches[0];
    const pv = await s.preview({ files: g.files, movies: [], show, root: g.root, destination: { mode: "library" }, template: DEFAULT_TEMPLATE, addKodiIds: false, picked: {} });
    expect(pv).toEqual({ ok: false, message: "Pick a library folder first." });
  });
});
