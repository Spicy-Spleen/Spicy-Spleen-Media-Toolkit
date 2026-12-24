// Rename + undo on DUMMY EMPTY FILES this test creates itself, inside
// C:\Tools\SpicySpleenTest\NameForKodi (the owner's test folder; the system temp folder on PCs
// without it). Never touches real videos. Each run uses its own new folder and removes only that
// folder at the end.

import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mapTvmazeEpisodes } from "./providers/tvmaze";
import { InputFile, buildPreview, findMovies, groupByShow } from "../../shared/kodiNaming/matcher";
import { parseEpisodeName } from "../../shared/kodiNaming/parseFilename";
import { DEFAULT_TEMPLATE } from "../../shared/kodiNaming/template";
import type { ShowMatch } from "../../shared/kodiNaming/types";
import { applyRenames, checkOnDisk, recordIo, recordRetry, checkSpace, clearRenameHistory, copyVerified, describeLeftovers, freeSpaceAt, listUndoRecords, moveNoOverwrite, pruneUndoHistory, readUndoRecord, renameAgainPlan, undoJob, undoRenames } from "./rename";
import type { JobSetup } from "../../shared/kodiNaming/renameAgain";
import { CLEAR_HISTORY_CONFIRM } from "../../shared/kodiNaming/destination";

const OWNER_TEST = "C:\\Tools\\SpicySpleenTest";
const BASE = fs.existsSync(OWNER_TEST) ? path.join(OWNER_TEST, "NameForKodi") : path.join(os.tmpdir(), "SpicySpleenNameForKodi");
const RUN = path.join(BASE, `unit-run-${process.pid}-${Date.now()}`);

const episodes = mapTvmazeEpisodes(
  JSON.parse(fs.readFileSync(path.join(__dirname, "../../../test/fixtures/kodi-naming/tvmaze/episodes_1121_cowboy_bebop.json"), "utf8")),
);
const show: ShowMatch = { source: "tvmaze", id: "1121", name: "Cowboy Bebop", year: 1998, externalIds: { tvdb: "76885" } };

let dir = "";
let undoDir = "";
let n = 0;
beforeEach(() => {
  dir = path.join(RUN, `case-${++n}`, "Downloads");
  undoDir = path.join(RUN, `case-${n}`, "undo");
  fs.mkdirSync(dir, { recursive: true });
});
afterAll(() => {
  // Remove only this run's own folder of empty dummy files.
  if (RUN.startsWith(BASE) && path.basename(RUN).startsWith("unit-run-")) fs.rmSync(RUN, { recursive: true, force: true });
});

function dummy(name: string, content = ""): string {
  const p = path.join(dir, name);
  fs.writeFileSync(p, content);
  return p;
}
function preview(names: string[], sidecars: Record<string, string[]> = {}, existsOverride?: (p: string) => boolean) {
  const files: InputFile[] = names.map((nm) => ({
    path: dummy(nm, `video:${nm}`),
    parsed: parseEpisodeName(nm),
    sidecars: (sidecars[nm] ?? []).map((s) => dummy(s, `sub:${s}`)),
  }));
  return buildPreview(files, show, episodes, { root: dir, template: DEFAULT_TEMPLATE, addKodiIds: false, exists: existsOverride ?? fs.existsSync });
}
const listTree = (root: string): string[] =>
  fs.readdirSync(root, { recursive: true, withFileTypes: false }).map(String).sort();

describe("rename + undo round trip (dummy files)", () => {
  it(`uses the test folder ${BASE}`, async () => {
    expect(fs.existsSync(RUN)).toBe(true);
  });

  it("renames ticked rows into the layout, keeps contents, writes an undo file, and undo restores everything", async () => {
    const before = ["Cowboy.Bebop.S01E01.720p.mkv", "Cowboy.Bebop.S01E01.720p.en.srt", "Cowboy.Bebop.S01E04.mkv"];
    const p = preview(["Cowboy.Bebop.S01E01.720p.mkv", "Cowboy.Bebop.S01E04.mkv"], { "Cowboy.Bebop.S01E01.720p.mkv": ["Cowboy.Bebop.S01E01.720p.en.srt"] });
    expect(listTree(dir)).toEqual(before.sort());

    const r = await applyRenames(p.rows, { undoDir });
    expect(r.skipped).toEqual([]);
    expect(r.renamed).toHaveLength(3);
    const season = path.join(dir, "Cowboy Bebop (1998)", "Season 01");
    expect(fs.readFileSync(path.join(season, "Cowboy Bebop - S01E01 - Asteroid Blues.mkv"), "utf8")).toBe("video:Cowboy.Bebop.S01E01.720p.mkv");
    expect(fs.readFileSync(path.join(season, "Cowboy Bebop - S01E01 - Asteroid Blues.en.srt"), "utf8")).toBe("sub:Cowboy.Bebop.S01E01.720p.en.srt");
    expect(fs.existsSync(path.join(season, "Cowboy Bebop - S01E04 - Gateway Shuffle.mkv"))).toBe(true);
    expect(fs.existsSync(path.join(dir, "Cowboy.Bebop.S01E04.mkv"))).toBe(false);

    const rec = readUndoRecord(r.undoFile);
    expect(rec.moves.every((m) => m.done)).toBe(true);
    expect(rec.createdDirs).toEqual([path.join(dir, "Cowboy Bebop (1998)"), season]);
    expect(listUndoRecords(undoDir)).toEqual([expect.objectContaining({ moved: 3, undone: false })]);

    const u = undoRenames(r.undoFile);
    expect(u.skipped).toEqual([]);
    expect(u.restored).toHaveLength(3);
    expect(u.removedDirs).toHaveLength(2);
    expect(listTree(dir)).toEqual(before.sort());
    expect(fs.readFileSync(path.join(dir, "Cowboy.Bebop.S01E01.720p.mkv"), "utf8")).toBe("video:Cowboy.Bebop.S01E01.720p.mkv");
    expect(listUndoRecords(undoDir)[0].undone).toBe(true);
  });

  it("only ticked rows move; unsure rows stay unless ticked", async () => {
    const p = preview(["Cowboy Bebop S01E02.mkv", "03.mkv"]); // the bare "03" has no show name → unsure/low
    const unsure = p.rows.find((r) => r.source.endsWith("03.mkv"))!;
    expect(unsure.include).toBe(false);
    const r = await applyRenames(p.rows, { undoDir });
    expect(r.renamed).toHaveLength(1);
    expect(fs.existsSync(path.join(dir, "03.mkv"))).toBe(true);
  });

  it("collision: a file that appears at the target after the preview is never overwritten", async () => {
    const p = preview(["Cowboy Bebop S01E05.mkv"]);
    const target = p.rows[0].target!;
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, "SOMEONE ELSE'S FILE");

    const r = await applyRenames(p.rows, { undoDir });
    expect(r.renamed).toEqual([]);
    expect(r.skipped[0].reason).toMatch(/already exists/);
    expect(fs.readFileSync(target, "utf8")).toBe("SOMEONE ELSE'S FILE");
    expect(fs.existsSync(path.join(dir, "Cowboy Bebop S01E05.mkv"))).toBe(true);
  });

  it("docs/14 R2: when the video can't be moved, its subtitles stay beside it", async () => {
    const p = preview(["Cowboy Bebop S01E05.mkv", "Cowboy Bebop S01E06.mkv"], {
      "Cowboy Bebop S01E05.mkv": ["Cowboy Bebop S01E05.en.srt", "Cowboy Bebop S01E05.fr.srt"],
      "Cowboy Bebop S01E06.mkv": ["Cowboy Bebop S01E06.en.srt"],
    });
    const blocked = p.rows[0];
    fs.mkdirSync(path.dirname(blocked.target!), { recursive: true });
    fs.writeFileSync(blocked.target!, "SOMEONE ELSE'S FILE"); // appears after the preview: the video move fails

    const r = await applyRenames(p.rows, { undoDir });
    // Episode 5: nothing moved, every file is listed as not moved, the subtitles are still beside the video.
    expect(fs.existsSync(path.join(dir, "Cowboy Bebop S01E05.mkv"))).toBe(true);
    expect(fs.existsSync(path.join(dir, "Cowboy Bebop S01E05.en.srt"))).toBe(true);
    expect(fs.existsSync(path.join(dir, "Cowboy Bebop S01E05.fr.srt"))).toBe(true);
    for (const sc of blocked.sidecars) expect(fs.existsSync(sc.target!)).toBe(false);
    const skippedFrom = r.skipped.map((x) => path.basename(x.from)).sort();
    expect(skippedFrom).toEqual(["Cowboy Bebop S01E05.en.srt", "Cowboy Bebop S01E05.fr.srt", "Cowboy Bebop S01E05.mkv"]);
    expect(r.skipped.find((x) => x.from.endsWith(".en.srt"))!.reason).toMatch(/video wasn't moved/i);
    // Episode 6 is not affected.
    expect(r.renamed.map((x) => path.basename(x.from)).sort()).toEqual(["Cowboy Bebop S01E06.en.srt", "Cowboy Bebop S01E06.mkv"]);
    // Undo only has the episode 6 files to put back.
    expect(undoRenames(r.undoFile).restored).toHaveLength(2);
  });

  describe("docs/14 R3: the undo record write retries and never drops the job", () => {
    const original = { ...recordIo };
    const quick = { ...recordRetry };
    beforeEach(() => {
      recordRetry.delayMs = 1; // no real waiting in tests
    });
    afterEach(() => {
      Object.assign(recordIo, original);
      Object.assign(recordRetry, quick);
    });
    const eperm = () => Object.assign(new Error("EPERM: operation not permitted"), { code: "EPERM" });
    const names = ["Cowboy Bebop S01E05.mkv", "Cowboy Bebop S01E06.mkv", "Cowboy Bebop S01E07.mkv"];

    it("a replace that fails for a moment (antivirus) is tried again: every move is recorded and undoable", async () => {
      const p = preview(names);
      let failures = 0;
      recordIo.replace = (from, to) => {
        if (failures < 2) {
          failures++;
          throw eperm();
        }
        original.replace(from, to);
      };
      const r = await applyRenames(p.rows, { undoDir });
      expect(failures).toBe(2);
      expect(r.renamed).toHaveLength(3);
      expect(r.message ?? "").not.toMatch(/undo list/i);
      expect(readUndoRecord(r.undoFile).moves.filter((m) => m.done)).toHaveLength(3);
      Object.assign(recordIo, original);
      expect(undoRenames(r.undoFile).restored).toHaveLength(3);
    });

    it("a replace that never works: the record is written in place instead, so undo still works", async () => {
      const p = preview(names);
      recordIo.replace = () => {
        throw eperm();
      };
      const r = await applyRenames(p.rows, { undoDir });
      expect(r.renamed).toHaveLength(3);
      expect(readUndoRecord(r.undoFile).moves.filter((m) => m.done)).toHaveLength(3);
      Object.assign(recordIo, original);
      expect(undoRenames(r.undoFile).restored).toHaveLength(3);
    });

    it("the record can't be written at all after the first write: the job carries on and says so clearly", async () => {
      const p = preview(names);
      let writes = 0;
      recordIo.write = (file, text) => {
        if (++writes > 1) throw eperm(); // the first record is written, nothing after it
        original.write(file, text);
      };
      const r = await applyRenames(p.rows, { undoDir });
      expect(r.renamed.map((x) => path.basename(x.from)).sort()).toEqual([...names].sort()); // all three moved, none dropped
      expect(r.skipped).toEqual([]);
      expect(r.message).toMatch(/couldn't save the undo list/i);
    });

    it("if the record can't be written even the first time, nothing is moved", async () => {
      const p = preview(names);
      recordIo.write = () => {
        throw eperm();
      };
      const r = await applyRenames(p.rows, { undoDir });
      expect(r.renamed).toEqual([]);
      expect(r.undoFile).toBe("");
      expect(r.error).toMatch(/nothing was changed/i);
      for (const nm of names) expect(fs.existsSync(path.join(dir, nm))).toBe(true);
    });
  });

  it("collision: a row the preview blocked is never renamed even if ticked", async () => {
    const p = preview(["Cowboy Bebop S01E06.mkv"], {}, () => true); // pretend every target is taken
    expect(p.rows[0].status).toBe("blocked");
    p.rows[0].include = true;
    const r = await applyRenames(p.rows, { undoDir });
    expect(r.renamed).toEqual([]);
    expect(fs.existsSync(path.join(dir, "Cowboy Bebop S01E06.mkv"))).toBe(true);
  });

  it("collision: two files with the same new name → the preview blocks both", async () => {
    const p = preview(["Cowboy Bebop S01E07.mkv", "Cowboy.Bebop.1x07.mkv"]);
    expect(p.rows.map((r) => r.status)).toEqual(["blocked", "blocked"]);
    for (const r of p.rows) r.include = true; // even if ticked
    expect((await applyRenames(p.rows, { undoDir })).renamed).toEqual([]);
  });

  it("collision: the rename engine checks duplicates again itself (stale preview) → only the first moves", async () => {
    const p = preview(["Cowboy Bebop S01E11.mkv", "Cowboy.Bebop.1x11.mkv"]);
    for (const r of p.rows) {
      r.status = "unsure";
      r.include = true;
    }
    const r = await applyRenames(p.rows, { undoDir });
    expect(r.renamed).toHaveLength(1);
    expect(r.skipped[0].reason).toMatch(/Another ticked file/);
    expect(fs.existsSync(path.join(dir, "Cowboy.Bebop.1x11.mkv"))).toBe(true);
  });

  it("undo leaves alone a file that was changed or replaced since, and keeps non-empty folders", async () => {
    const p = preview(["Cowboy Bebop S01E08.mkv"]);
    const r = await applyRenames(p.rows, { undoDir });
    const moved = r.renamed[0].to;
    // Someone puts a new file at the old name and another in the new season folder.
    dummy("Cowboy Bebop S01E08.mkv", "NEW FILE");
    fs.writeFileSync(path.join(path.dirname(moved), "keep me.txt"), "x");

    const u = undoRenames(r.undoFile);
    expect(u.restored).toEqual([]);
    expect(u.skipped[0].reason).toMatch(/already back at the old name/);
    expect(fs.readFileSync(path.join(dir, "Cowboy Bebop S01E08.mkv"), "utf8")).toBe("NEW FILE");
    expect(fs.existsSync(moved)).toBe(true);
    expect(u.removedDirs).toEqual([]);
  });

  it("undo twice does nothing the second time", async () => {
    const r = await applyRenames(preview(["Cowboy Bebop S01E09.mkv"]).rows, { undoDir });
    undoRenames(r.undoFile);
    expect(undoRenames(r.undoFile)).toEqual({ restored: [], removedCopies: [], skipped: [], removedDirs: [] });
  });

  it("the undo file exists before the first move (crash safety)", async () => {
    const p = preview(["Cowboy Bebop S01E10.mkv"]);
    const r = await applyRenames(p.rows, { undoDir });
    expect(fs.existsSync(r.undoFile)).toBe(true);
    expect(path.dirname(r.undoFile)).toBe(undoDir);
  });

  it("a letter-case-only change is allowed (same file)", async () => {
    const a = dummy("case test.mkv", "x");
    const b = path.join(dir, "Case Test.mkv");
    moveNoOverwrite(a, b);
    expect(fs.readdirSync(dir)).toContain("Case Test.mkv");
  });

  it("moveNoOverwrite refuses a missing source and an existing target", async () => {
    expect(() => moveNoOverwrite(path.join(dir, "nope.mkv"), path.join(dir, "x.mkv"))).toThrow(/no longer there/);
    const a = dummy("a.mkv", "A");
    const b = dummy("b.mkv", "B");
    expect(() => moveNoOverwrite(a, b)).toThrow(/already exists/);
    expect(fs.readFileSync(b, "utf8")).toBe("B");
    expect(fs.readFileSync(a, "utf8")).toBe("A");
  });

  it("refuses a move to another drive (rename only, never copy + delete)", async () => {
    const a = dummy("drive.mkv");
    const other = path.parse(a).root.toLowerCase().startsWith("c") ? "Z:\\x\\drive.mkv" : "C:\\x\\drive.mkv";
    expect(() => moveNoOverwrite(a, other)).toThrow(/different drive/);
    expect(fs.existsSync(a)).toBe(true);
  });
});

describe("whole engine, end to end (offline fake internet, dummy files)", () => {
  it("names → search (no TMDB key → TVmaze) → episodes → preview → rename → undo", async () => {
    const { createEpisodeLookup } = await import("./providers/fallback");
    const { groupByShow } = await import("../../shared/kodiNaming/matcher");
    const fixtures = path.join(__dirname, "../../../test/fixtures/kodi-naming/tvmaze");
    const fakeFetch = async (url: string) => {
      const file = /search\/shows/.test(url) ? "search_cowboy_bebop.json" : /shows\/1121\/episodes/.test(url) ? "episodes_1121_cowboy_bebop.json" : "";
      return { status: file ? 200 : 404, headers: { get: () => null }, text: async () => (file ? fs.readFileSync(path.join(fixtures, file), "utf8") : "{}") };
    };
    const lookup = createEpisodeLookup({ tmdbApiKey: undefined, fetch: fakeFetch, sleep: async () => {} });

    const names = ["[Judas] Cowboy Bebop - S01E01 [BD 1080p x265].mkv", "[Judas] Cowboy Bebop - S01E02 [BD 1080p x265].mkv", "[Judas] Cowboy Bebop - SP1 [BD].mkv"];
    const files: InputFile[] = names.map((nm) => ({ path: dummy(nm), parsed: parseEpisodeName(nm) }));
    const [group] = groupByShow(files);
    const answer = await lookup.searchShows(group.name, group.year);
    expect(answer.source).toBe("tvmaze");
    expect(answer.notes.join(" ")).toMatch(/no key/);

    const chosen = answer.matches[0];
    const eps = await lookup.getEpisodes(chosen);
    const p = buildPreview(group.files, chosen, eps, { root: dir, template: DEFAULT_TEMPLATE, addKodiIds: true, exists: fs.existsSync });
    expect(p.rows.map((r) => r.status)).toEqual(["ready", "ready", "unsure"]);
    expect(p.rows[0].target).toBe(path.join(dir, "Cowboy Bebop (1998)", "Season 01", "Cowboy Bebop - S01E01 - Asteroid Blues.mkv"));

    const r = await applyRenames(p.rows, { undoDir });
    expect(r.renamed).toHaveLength(2);
    expect(fs.existsSync(path.join(dir, names[2]))).toBe(true); // the unsure special was not ticked
    undoRenames(r.undoFile);
    expect(listTree(dir)).toEqual([...names].sort());
  });
});

describe("rename history (kept after the app closes: last 20, at most 30 days)", () => {
  /** A finished undo record written straight into the undo folder (no files moved). */
  function fakeRecord(createdAt: string, name: string) {
    fs.mkdirSync(undoDir, { recursive: true });
    const p = path.join(undoDir, `rename-${name}.json`);
    fs.writeFileSync(p, JSON.stringify({ version: 1, createdAt, moves: [], createdDirs: [] }));
    return p;
  }

  it("keeps the newest 20 and deletes records older than 30 days; nothing else in the folder", async () => {
    const now = new Date("2026-11-24T12:00:00Z");
    for (let i = 0; i < 23; i++) fakeRecord(new Date(now.getTime() - i * 3600_000).toISOString(), `n${String(i).padStart(2, "0")}`);
    const old = fakeRecord("2026-10-20T12:00:00Z", "old");
    const other = path.join(undoDir, "notes.txt");
    fs.writeFileSync(other, "not ours");
    const deleted = pruneUndoHistory(undoDir, { now });
    expect(deleted).toHaveLength(4); // 3 beyond the newest 20, plus the 35-day-old one
    expect(deleted).toContain(old);
    expect(listUndoRecords(undoDir)).toHaveLength(20);
    expect(fs.existsSync(other)).toBe(true);
  });

  it("a record 29 days old stays", async () => {
    const now = new Date("2026-11-24T12:00:00Z");
    fakeRecord("2026-10-26T12:00:00Z", "recent");
    expect(pruneUndoHistory(undoDir, { now })).toEqual([]);
  });

  it("one entry per job with its own label; an older job is undone without touching a later one", async () => {
    const at = (h: number, m: number) => () => new Date(2026, 10, 24, h, m);
    const first = await applyRenames(preview(["Cowboy Bebop S01E11.mkv", "Cowboy Bebop S01E15.mkv"]).rows, { undoDir, now: at(9, 52), show: "Cowboy Bebop" });
    const second = await applyRenames(preview(["Cowboy Bebop S01E12.mkv"]).rows, { undoDir, now: at(10, 5), show: "Cowboy Bebop" });
    const jobs = listUndoRecords(undoDir, new Date(2026, 10, 24, 12, 0));
    expect(jobs.map((j) => j.label)).toEqual(["Cowboy Bebop, Season 01: 1 file, today 10:05", "Cowboy Bebop, Season 01: 2 files, today 9:52"]);
    expect(jobs.every((j) => j.canUndo)).toBe(true);

    const u = undoJob(first.undoFile); // the OLDER job
    expect(u.restored).toHaveLength(2);
    expect(fs.existsSync(path.join(dir, "Cowboy Bebop S01E11.mkv"))).toBe(true);
    expect(fs.existsSync(second.renamed[0].to)).toBe(true); // the later job is untouched
    expect(u.removedDirs).toEqual([]); // the season folder still holds the later job's file
    const after = listUndoRecords(undoDir);
    expect(after.find((j) => j.file === first.undoFile)).toMatchObject({ undone: true, canUndo: false });
    expect(after.find((j) => j.file === second.undoFile)).toMatchObject({ undone: false, canUndo: true });
  });

  it("undo checks each file is still where the job left it: puts back the ones found, lists the rest", async () => {
    const r = await applyRenames(preview(["Cowboy Bebop S01E16.mkv", "Cowboy Bebop S01E17.mkv", "Cowboy Bebop S01E18.mkv"]).rows, { undoDir, show: "Cowboy Bebop" });
    const [a, b, c] = r.renamed.map((x) => x.to);
    fs.renameSync(a, path.join(dir, "moved away by the user.mkv")); // no longer there
    fs.appendFileSync(b, "edited"); // same place, different size
    const u = undoJob(r.undoFile);
    expect(u.restored).toEqual([{ from: c, to: path.join(dir, "Cowboy Bebop S01E18.mkv") }]);
    expect(u.skipped.map((s) => s.reason).sort()).toEqual(["It has changed since the rename (different size)", "It is no longer where the rename put it"]);
    expect(fs.existsSync(b)).toBe(true); // left alone, never guessed
    expect(u.removedDirs).toEqual([]); // the season folder is not empty
    expect(listUndoRecords(undoDir)[0]).toMatchObject({ undone: false, canUndo: true, moved: 2 }); // the two left alone can be tried again later
  });

  it("undo also compares the last-modified time: a same-size edit is noticed and left alone", async () => {
    const r = await applyRenames(preview(["Cowboy Bebop S01E25.mkv", "Cowboy Bebop S01E26.mkv"]).rows, { undoDir });
    const [edited, untouched] = r.renamed.map((x) => x.to);
    const before = fs.readFileSync(edited, "utf8");
    fs.writeFileSync(edited, "X".repeat(before.length)); // same size, different content
    const later = new Date(Date.now() + 60_000);
    fs.utimesSync(edited, later, later); // as an editor would leave it
    const u = undoJob(r.undoFile);
    expect(u.skipped).toEqual([{ from: edited, to: path.join(dir, "Cowboy Bebop S01E25.mkv"), reason: "It has changed since the rename (different last-modified time)" }]);
    expect(u.restored).toEqual([{ from: untouched, to: path.join(dir, "Cowboy Bebop S01E26.mkv") }]);
    expect(readUndoRecord(r.undoFile).moves.every((m) => typeof m.mtimeMs === "number")).toBe(true);
  });

  it("undo of a copy keeps the copy when the original was changed since (same size, newer time)", async () => {
    const p = preview(["Cowboy Bebop S01E09v2.mkv"]);
    p.rows[0].operation = "copy";
    const r = await applyRenames(p.rows, { undoDir });
    const later = new Date(Date.now() + 60_000);
    fs.utimesSync(r.copied[0].from, later, later);
    const u = undoJob(r.undoFile);
    expect(u.removedCopies).toEqual([]);
    expect(u.skipped[0].reason).toBe("The original has changed since the copy, so the copy was kept");
  });

  it("copy to the library (other drive): copies are checked, originals stay, undo removes the copies", async () => {
    const p = preview(["Cowboy Bebop S01E19.mkv", "Cowboy Bebop S01E20.mkv"], { "Cowboy Bebop S01E19.mkv": ["Cowboy Bebop S01E19.en.srt"] });
    for (const row of p.rows) row.operation = "copy"; // as the preview marks rows whose library is on another drive
    const r = await applyRenames(p.rows, { undoDir, show: "Cowboy Bebop" });
    expect(r.skipped).toEqual([]);
    expect(r.renamed).toEqual([]);
    expect(r.copied).toHaveLength(3);
    expect(r.message).toBe(`Copied 2 files. The originals are still in ${dir}; delete them yourself after checking Kodi.`);
    for (const c of r.copied) {
      expect(fs.readFileSync(c.to, "utf8")).toBe(fs.readFileSync(c.from, "utf8")); // original still there, same content
      expect(fs.existsSync(`${c.to}.partial`)).toBe(false);
    }
    expect(listUndoRecords(undoDir)[0].label).toMatch(/^Cowboy Bebop, Season 01: 2 files copied, /);

    const u = undoJob(r.undoFile);
    expect(u.removedCopies).toHaveLength(3);
    expect(u.restored).toEqual([]);
    expect(u.removedDirs).toHaveLength(2); // the show and season folders the job made, now empty
    expect(listTree(dir)).toEqual(["Cowboy Bebop S01E19.en.srt", "Cowboy Bebop S01E19.mkv", "Cowboy Bebop S01E20.mkv"]);
  });

  it("undo of a copy keeps the copy when the original is gone (the user already deleted it)", async () => {
    const p = preview(["Cowboy Bebop S01E21.mkv"]);
    p.rows[0].operation = "copy";
    const r = await applyRenames(p.rows, { undoDir });
    fs.unlinkSync(r.copied[0].from); // the user deleted the original after checking Kodi
    const u = undoJob(r.undoFile);
    expect(u.removedCopies).toEqual([]);
    expect(u.skipped[0].reason).toBe("The original is no longer there, so the copy was kept");
    expect(fs.existsSync(r.copied[0].to)).toBe(true);
  });

  it("not enough space: the copy job does not start at all", async () => {
    const p = preview(["Cowboy Bebop S01E22.mkv"]);
    p.rows[0].operation = "copy";
    const space = checkSpace(p.rows, { freeSpace: () => 5 });
    expect(space.ok).toBe(false);
    expect(space.warnings).toEqual([`Copying needs 1 KB on ${path.parse(dir).root.toUpperCase()}, but only 1 KB is available.`]);
    const r = await applyRenames(p.rows, { undoDir, freeSpace: () => 5 });
    expect(r.error).toBe(space.warnings[0]);
    expect([r.copied, r.renamed, r.undoFile]).toEqual([[], [], ""]);
    expect(fs.existsSync(p.rows[0].target!)).toBe(false);
    expect(listUndoRecords(undoDir)).toEqual([]);
  });

  it("space check: shows the space needed and warns when the drive would be nearly full", () => {
    const p = preview(["Cowboy Bebop S01E23.mkv"]);
    p.rows[0].operation = "copy";
    const needed = fs.statSync(p.rows[0].source).size;
    const tight = checkSpace(p.rows, { freeSpace: () => needed + 1000 });
    expect([tight.ok, tight.needed]).toEqual([true, needed]);
    expect(tight.warnings[0]).toMatch(/will have less than 1 GB available after copying\.$/);
    expect(checkSpace(p.rows, { freeSpace: () => 50 * 1024 ** 3 }).warnings).toEqual([]);
    expect(checkSpace(preview(["Cowboy Bebop S01E24.mkv"]).rows).needed).toBe(0); // moves need no space
    expect(freeSpaceAt(path.join(dir, "not yet made", "Season 1"))).toBeGreaterThan(0); // real reading, nearest existing folder
  });

  it("copyVerified never overwrites, and a leftover .partial is reported, not replaced", async () => {
    const a = dummy("copy source.mkv", "AAA");
    const b = dummy("copy target.mkv", "BBB");
    await expect(copyVerified(a, b)).rejects.toThrow(/already exists/);
    expect(fs.readFileSync(b, "utf8")).toBe("BBB");
    const c = path.join(dir, "copy c.mkv");
    fs.writeFileSync(`${c}.partial`, "leftover");
    await expect(copyVerified(a, c)).rejects.toThrow(/unfinished copy/);
    expect(fs.readFileSync(`${c}.partial`, "utf8")).toBe("leftover");
    expect(await copyVerified(a, path.join(dir, "copy d.mkv"))).toBe(3);
    expect(fs.readFileSync(a, "utf8")).toBe("AAA");
  });

  it("a rename with nothing ticked writes no undo record", async () => {
    const rows = preview(["Cowboy Bebop S01E13.mkv"]).rows.map((r) => ({ ...r, include: false }));
    expect((await applyRenames(rows, { undoDir })).undoFile).toBe("");
    expect(listUndoRecords(undoDir)).toEqual([]);
  });

  it("Clear rename history removes every undo record and never a video", async () => {
    const r = await applyRenames(preview(["Cowboy Bebop S01E14.mkv"]).rows, { undoDir });
    fakeRecord("2026-11-20T12:00:00Z", "older");
    expect(clearRenameHistory(undoDir)).toBe(2);
    expect(listUndoRecords(undoDir)).toEqual([]);
    expect(fs.readFileSync(r.renamed[0].to, "utf8")).toBe("video:Cowboy Bebop S01E14.mkv");
    expect(CLEAR_HISTORY_CONFIRM).toBe(
      "This removes the undo records for all past renames. Those renames can no longer be undone. Your files aren't touched.",
    );
  });
});

describe("Organize here from a release folder (dry-run point C), on dummy files", () => {
  it("creates the show folder beside the release folder, reports the leftovers, deletes nothing; undo removes the show folder", async () => {
    const releaseName = "[Grp] Cowboy Bebop - 01 ~ 03 + Movie [BD 1080p]";
    const release = path.join(dir, releaseName);
    fs.mkdirSync(release);
    const names = [1, 2, 3].map((n) => `[Grp] Cowboy Bebop - 0${n} [BD 1080p].mkv`);
    const movie = "[Grp] Cowboy Bebop - The Movie - Knockin' on Heaven's Door [BD 1080p].mkv";
    for (const n of [...names, movie, "release info.nfo"]) fs.writeFileSync(path.join(release, n), `x:${n}`);
    const all: InputFile[] = [...names, movie].map((n) => ({ path: path.join(release, n), parsed: parseEpisodeName(n, [releaseName]) }));

    expect(findMovies(all)).toHaveLength(1);
    const [group] = groupByShow(all);
    const p = buildPreview(group.files, show, episodes, { destination: "organize-here", root: release, template: DEFAULT_TEMPLATE, addKodiIds: false, exists: fs.existsSync });
    const showDir = path.join(dir, "Cowboy Bebop (1998)");
    expect(p.headline).toBe(`Will create: ${showDir}\\`);
    // Before renaming, the screen can already say what will be left behind.
    expect(describeLeftovers(release, { gone: group.files.map((f) => f.path) }).message).toBe("The original folder now holds only the movie and extras.");

    const r = await applyRenames(p.rows, { undoDir, show: "Cowboy Bebop" });
    expect(r.renamed).toHaveLength(3);
    expect(r.renamed[0].to).toBe(path.join(showDir, "Season 01", "Cowboy Bebop - S01E01 - Asteroid Blues.mkv"));
    expect(r.leftovers).toEqual([{ folder: release, movies: 1, otherVideos: 0, otherFiles: 1, message: "The original folder now holds only the movie and extras." }]);
    expect(fs.readdirSync(release).sort()).toEqual([movie, "release info.nfo"]); // nothing deleted

    const u = undoJob(r.undoFile);
    expect(u.restored).toHaveLength(3);
    expect(u.removedDirs).toEqual([path.join(showDir, "Season 01"), showDir]);
    expect(fs.existsSync(showDir)).toBe(false);
    expect(fs.readdirSync(release)).toHaveLength(5);
  });

  it("leftovers: empty folder is reported, never deleted; episodes still there → no message", async () => {
    const n1 = "Cowboy Bebop S01E03.mkv";
    const r = await applyRenames(preview([n1]).rows, { undoDir });
    // The case folder held only this file; the show folder the job made there is not counted.
    expect(r.leftovers[0]).toMatchObject({ folder: dir, movies: 0, otherVideos: 0, otherFiles: 0, message: "The original folder is now empty (it was not deleted)." });
    expect(fs.existsSync(dir)).toBe(true);
    const r2 = await applyRenames(preview(["Cowboy Bebop S01E04.mkv", "03.mkv"]).rows, { undoDir }); // the bare "03" stays (unsure)
    expect(r2.leftovers[0].message).toBeUndefined();
  });
});

describe("R7 #9 and #10: the leftovers message", () => {
  it("a second run into a show folder that already existed does not count that folder as an extra", async () => {
    const showDir = path.join(dir, "Cowboy Bebop (1998)");
    fs.mkdirSync(path.join(showDir, "Season 01"), { recursive: true });
    fs.writeFileSync(path.join(showDir, "Season 01", "Cowboy Bebop - S01E01 - Asteroid Blues.mkv"), "old");
    const r = await applyRenames(preview(["Cowboy Bebop S01E03.mkv"]).rows, { undoDir });
    expect(r.leftovers[0]).toMatchObject({ folder: dir, otherFiles: 0, message: "The original folder is now empty (it was not deleted)." });
  });

  it("a leftover .flv or .ogm is not counted as a video (the same list as the gatherer)", () => {
    fs.writeFileSync(path.join(dir, "old clip.flv"), "x");
    fs.writeFileSync(path.join(dir, "old clip.ogm"), "x");
    const l = describeLeftovers(dir);
    expect(l).toMatchObject({ movies: 0, otherVideos: 0, otherFiles: 2 });
  });
});

describe("Rename again (an undone job reopened; reads only)", () => {
  const setup = (): JobSetup => ({
    show,
    choice: "kodi",
    destination: { mode: "organize-here" },
    template: DEFAULT_TEMPLATE,
    addKodiIds: true,
    root: dir,
    picked: {},
  });

  it("the job's choices are saved in its record; only a fully undone job offers Rename again", async () => {
    const r = await applyRenames(preview(["Cowboy Bebop S01E03.mkv", "Cowboy Bebop S01E04.mkv"]).rows, { undoDir, show: "Cowboy Bebop", setup: setup() });
    expect(readUndoRecord(r.undoFile).setup).toEqual(setup());
    expect(listUndoRecords(undoDir)[0]).toMatchObject({ undone: false, canRenameAgain: false }); // a done job: no button
    expect(() => renameAgainPlan(r.undoFile)).toThrow(/Only an undone job/);
    undoJob(r.undoFile);
    expect(listUndoRecords(undoDir)[0]).toMatchObject({ undone: true, canUndo: false, canRenameAgain: true });
  });

  it("a job written before Rename again existed (no saved choices) gets no button", async () => {
    const r = await applyRenames(preview(["Cowboy Bebop S01E05.mkv"]).rows, { undoDir });
    undoJob(r.undoFile);
    expect(listUndoRecords(undoDir)[0]).toMatchObject({ undone: true, canRenameAgain: false });
    expect(() => renameAgainPlan(r.undoFile)).toThrow(/before Rename again existed/);
  });

  it("a partly undone job (a file was moved away) is not offered", async () => {
    const r = await applyRenames(preview(["Cowboy Bebop S01E06.mkv", "Cowboy Bebop S01E07.mkv"]).rows, { undoDir, setup: setup() });
    fs.renameSync(r.renamed[0].to, path.join(dir, "elsewhere.mkv"));
    undoJob(r.undoFile);
    expect(listUndoRecords(undoDir)[0]).toMatchObject({ undone: false, canUndo: true, canRenameAgain: false });
  });

  it("nothing changed: the same files, no flags", async () => {
    const r = await applyRenames(preview(["Cowboy Bebop S01E08.mkv", "Cowboy Bebop S01E10.mkv"], { "Cowboy Bebop S01E08.mkv": ["Cowboy Bebop S01E08.en.srt"] }).rows, {
      undoDir,
      setup: setup(),
    });
    undoJob(r.undoFile);
    const plan = renameAgainPlan(r.undoFile);
    expect(plan.files).toEqual([path.join(dir, "Cowboy Bebop S01E08.mkv"), path.join(dir, "Cowboy Bebop S01E10.mkv")]);
    expect(plan.changes).toEqual([]);
    expect(plan.setup).toEqual(setup());
  });

  it("flags a video that is gone, one that changed, and a subtitle that is gone; reads only", async () => {
    const names = ["Cowboy Bebop S01E13.mkv", "Cowboy Bebop S01E14.mkv", "Cowboy Bebop S01E19.mkv"];
    const r = await applyRenames(preview(names, { "Cowboy Bebop S01E19.mkv": ["Cowboy Bebop S01E19.en.srt"] }).rows, { undoDir, setup: setup() });
    undoJob(r.undoFile);
    const [gone, edited, kept] = names.map((x) => path.join(dir, x));
    fs.renameSync(gone, path.join(dir, "renamed by the user.mkv"));
    fs.appendFileSync(edited, "edited");
    fs.unlinkSync(path.join(dir, "Cowboy Bebop S01E19.en.srt"));
    const before = listTree(dir);
    const recordBefore = fs.readFileSync(r.undoFile, "utf8");
    const plan = renameAgainPlan(r.undoFile);
    expect(plan.files).toEqual([edited, kept]); // a changed file stays in, flagged; a gone one is left out
    expect(plan.changes).toEqual([
      { path: gone, kind: "missing" },
      { path: edited, kind: "changed" },
      { path: path.join(dir, "Cowboy Bebop S01E19.en.srt"), kind: "subtitle-missing" },
    ]);
    expect(listTree(dir)).toEqual(before);
    expect(fs.readFileSync(r.undoFile, "utf8")).toBe(recordBefore);
  });

  it("a same-size edit is noticed by its last-modified time", async () => {
    const r = await applyRenames(preview(["Cowboy Bebop S01E20.mkv"]).rows, { undoDir, setup: setup() });
    undoJob(r.undoFile);
    const p = path.join(dir, "Cowboy Bebop S01E20.mkv");
    const later = new Date(Date.now() + 60_000);
    fs.utimesSync(p, later, later);
    expect(renameAgainPlan(r.undoFile).changes).toEqual([{ path: p, kind: "changed" }]);
  });
});

describe("after a job, every file is checked on the disk, not just the plan (owner, 2026-11-24)", () => {
  it("a normal move passes; subtitles are marked as not videos", async () => {
    const pv = preview(["Cowboy Bebop - 01.mkv"], { "Cowboy Bebop - 01.mkv": ["Cowboy Bebop - 01.en.srt"] });
    const r = await applyRenames(pv.rows, { undoDir });
    expect(r.skipped).toEqual([]);
    expect(r.renamed.map((m) => m.video)).toEqual([true, false]);
  });

  it("checkOnDisk: missing new file, wrong size, original still there (move) or gone (copy)", () => {
    const a = dummy("a.mkv", "12345");
    const b = dummy("b.mkv", "123");
    expect(checkOnDisk(a, path.join(dir, "nope.mkv"), "move", 5)).toBe("the new file is not there");
    expect(checkOnDisk(path.join(dir, "gone.mkv"), b, "move", 5)).toBe("the new file has a different size (3 bytes, the original had 5)");
    expect(checkOnDisk(a, b, "move", 3)).toBe("the original is still in its old place");
    expect(checkOnDisk(path.join(dir, "gone.mkv"), b, "copy", 3)).toBe("the original is no longer in its old place");
    expect(checkOnDisk(path.join(dir, "gone.mkv"), b, "move", 3)).toBeUndefined();
    expect(checkOnDisk(a, b, "copy", 3)).toBeUndefined();
  });
});
