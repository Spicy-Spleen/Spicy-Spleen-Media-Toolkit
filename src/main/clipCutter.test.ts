// Clip Cutter re-cutting (owner 2026-12-04): a new cut replaces the old one only when the old one is
// still exactly the file the tool made; the old one goes to the Recycle Bin (here: a fake), never deleted.

import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ClipCutterService, CLIP_FOLDER_AS_OUTPUT, findCopies, plainName } from "./clipCutter";
import type { QueueState } from "../shared/queue";
import { chosenOutput, withOutput } from "../shared/clipCutter/project";
import { afterMontageTrash } from "../shared/clipCutter/montage";

let dir: string;
let trashed: string[];
let svc: ClipCutterService;

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "clipcut-"));
  fs.mkdirSync(path.join(dir, "clips"));
  fs.mkdirSync(path.join(dir, "out"));
  trashed = [];
  svc = new ClipCutterService({
    ffmpeg: () => Promise.reject(new Error("no FFmpeg in this test")),
    storeDir: path.join(dir, "store"),
    previewDir: path.join(dir, "previews"),
    startQueue: () => ({ ok: true, added: 0 }) as never,
    trash: async (f) => {
      trashed.push(f);
      fs.rmSync(f);
    },
  });
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

const write = (p: string, bytes: number) => {
  fs.writeFileSync(p, Buffer.alloc(bytes, 1));
  const st = fs.statSync(p);
  return { path: p, size: st.size, modified: Math.round(st.mtimeMs) };
};

/** Pretends the queue finished a job for clip a.mp4 that was planned with `replace`. */
async function finish(made: string, name: string, replace: { path: string; size: number; modified: number } | null) {
  const clips = path.join(dir, "clips");
  const priv = svc as unknown as { pending: Map<string, unknown> };
  priv.pending.set("clip:a", { folder: clips, file: "a.mp4", rev: 5, name, replace });
  svc.onQueueChange({ jobs: [{ id: "1", fileId: "clip:a", status: "done", outputPath: made }] } as unknown as QueueState);
  return (await svc.finishedFor(clips)).cuts["a.mp4"];
}

describe("Clip Cutter: replacing an old cut", () => {
  it("same name: the old cut goes to the Recycle Bin and the new one (saved as ' (2)') takes its name", async () => {
    const old = write(path.join(dir, "out", "Halo – ace.mp4"), 100);
    const made = write(path.join(dir, "out", "Halo – ace (2).mp4"), 200).path;
    const f = await finish(made, "Halo – ace.mp4", old);
    expect(trashed).toEqual([old.path]);
    expect(f).toMatchObject({ rev: 5, output: old.path, size: 200 });
    expect(fs.existsSync(made)).toBe(false);
    expect(fs.statSync(old.path).size).toBe(200);
  });
  it("new name (label changed): the old cut goes to the Recycle Bin, the new one keeps its own name", async () => {
    const old = write(path.join(dir, "out", "Halo – ace.mp4"), 100);
    const made = write(path.join(dir, "out", "Halo – team wipe.mp4"), 200).path;
    const f = await finish(made, "Halo – team wipe.mp4", old);
    expect(trashed).toEqual([old.path]);
    expect(f.output).toBe(made);
  });
  it("an old cut changed since (edited, replaced by the user) is kept; the new one stays beside it", async () => {
    const old = write(path.join(dir, "out", "Halo – ace.mp4"), 100);
    write(old.path, 150); // changed outside the app
    const made = write(path.join(dir, "out", "Halo – ace (2).mp4"), 200).path;
    const f = await finish(made, "Halo – ace.mp4", old);
    expect(trashed).toEqual([]);
    expect(fs.existsSync(old.path)).toBe(true);
    expect(f.output).toBe(made);
  });
  it("nothing to replace, or the old cut is gone: nothing goes to the Recycle Bin", async () => {
    const made = write(path.join(dir, "out", "Halo – ace.mp4"), 200).path;
    expect((await finish(made, "Halo – ace.mp4", null)).output).toBe(made);
    const gone = { path: path.join(dir, "out", "gone.mp4"), size: 1, modified: 1 };
    expect((await finish(made, "Halo – ace.mp4", gone)).output).toBe(made);
    expect(trashed).toEqual([]);
  });
  it("checks cuts: as made, changed, gone; no fingerprint counts as changed (never replaced)", () => {
    const c = write(path.join(dir, "out", "c.mp4"), 10);
    expect(
      svc.checkCuts([
        { output: c.path, size: c.size, modified: c.modified },
        { output: c.path, size: 11, modified: c.modified },
        { output: path.join(dir, "out", "x.mp4"), size: 1, modified: 1 },
        { output: c.path, size: null, modified: null },
      ]),
    ).toEqual(["same", "different", "gone", "different"]);
  });
});

describe("Clip Cutter: folders and history", () => {
  it("refuses the clip folder itself as the output folder (docs/19 E)", async () => {
    const clips = path.join(dir, "clips");
    svc.openFolder(clips);
    svc.saveSettings(withOutput(svc.loadSettings(), clips, clips + path.sep));
    const r = await svc.process(svc.openFolder(clips).project, []);
    expect(r).toMatchObject({ ok: false, added: 0, message: CLIP_FOLDER_AS_OUTPUT });
  });
  it("forget and clear history remove saved reviews only, never clips", () => {
    const clips = path.join(dir, "clips");
    write(path.join(clips, "Halo-2026_11_29-23_33_22.mp4"), 50);
    const opened = svc.openFolder(clips);
    expect(svc.saveProject({ ...opened.project, clips: opened.project.clips.map((c) => ({ ...c, label: "ace" })) })).toBe(true);
    svc.saveProject(opened.project); // makes a .bak too
    const projects = path.join(dir, "store", "projects");
    expect(fs.readdirSync(projects).length).toBeGreaterThanOrEqual(2);
    svc.forgetFolder(clips);
    expect(fs.readdirSync(projects)).toEqual([]);
    expect(svc.saveProject(opened.project)).toBe(false); // not open any more: nothing written back
    svc.openFolder(clips);
    svc.saveSettings({ ...svc.loadSettings(), lastFolder: clips, recentFolders: [clips] });
    svc.saveProject(svc.openFolder(clips).project);
    expect(svc.clearHistory()).toMatchObject({ lastFolder: "", recentFolders: [] });
    expect(fs.readdirSync(projects)).toEqual([]);
    expect(fs.readdirSync(clips)).toEqual(["Halo-2026_11_29-23_33_22.mp4"]);
  });
});

describe("Clip Cutter: exact copies by content", () => {
  it("same size and same first/last MB = a copy; same size, other content = not", () => {
    const big = Buffer.alloc(9 * 1024 * 1024, 7);
    const other = Buffer.from(big);
    other[other.length - 10] = 1; // differs in the last MB
    const files = [
      ["a.mp4", big],
      ["a - Copy.mp4", big],
      ["b.mp4", other],
      ["c.mp4", Buffer.alloc(100, 1)],
      ["c (2).mp4", Buffer.alloc(100, 1)],
      ["d.mp4", Buffer.alloc(100, 2)],
    ].map(([n, b]) => {
      const p = path.join(dir, "clips", n as string);
      fs.writeFileSync(p, b as Buffer);
      return { file: n as string, path: p, size: (b as Buffer).length };
    });
    expect(findCopies(files)).toEqual([
      ["a.mp4", "a - Copy.mp4"],
      ["c.mp4", "c (2).mp4"],
    ]);
  });
});

describe("Clip Cutter: code review fixes (2026-12-04)", () => {
  const clips = () => path.join(dir, "clips");
  const pend = (made: string) => ({ folder: clips(), file: "a.mp4", rev: 5, sig: null, name: path.basename(made), replace: null, start: 0, duration: 5, source: { size: 1, modified: 1 } });
  const job = (status: string, outputPath: string | null = null) => ({ jobs: [{ id: "1", fileId: "clip:a", status, outputPath }] }) as unknown as QueueState;
  const req = {} as never;

  it("#1: a cut that failed and then worked after 'Retry failed' is still recorded as done", async () => {
    const made = write(path.join(dir, "out", "a – cut.mp4"), 200).path;
    (svc as unknown as { deps: { startQueue: unknown } }).deps.startQueue = () => ({ ok: true, added: 1 });
    expect(svc.handOver("clip:a", pend(made), req)).toMatchObject({ ok: true });
    svc.onQueueChange(job("running"));
    svc.onQueueChange(job("failed"));
    svc.onQueueChange(job("waiting")); // Retry failed: the same job again
    svc.onQueueChange(job("done", made));
    expect((await svc.finishedFor(clips())).cuts["a.mp4"]).toMatchObject({ rev: 5, output: made });
  });
  it("#2: a job that fails while the queue is starting it doesn't leave the clip 'Already in the queue'", () => {
    let calls = 0;
    (svc as unknown as { deps: { startQueue: unknown } }).deps.startQueue = () => {
      calls++;
      svc.onQueueChange(job("failed")); // fails before start() returns (output folder on an unplugged drive)
      return { ok: true, added: 1 };
    };
    expect(svc.handOver("clip:a", pend("x.mp4"), req)).toMatchObject({ ok: true });
    expect(svc.handOver("clip:a", pend("x.mp4"), req)).toMatchObject({ ok: true }); // not refused
    expect(calls).toBe(2);
    // While it is really waiting or running, a second one is refused.
    svc.onQueueChange(job("running"));
    expect(svc.handOver("clip:a", pend("x.mp4"), req)).toMatchObject({ ok: false, busy: true });
    // Refused by the queue itself: no record left behind.
    svc.onQueueChange({ jobs: [] } as unknown as QueueState);
    const priv = svc as unknown as { pending: Map<string, unknown>; deps: { startQueue: unknown } };
    priv.pending.clear();
    priv.deps.startQueue = () => ({ ok: false, message: "no" });
    expect(svc.handOver("clip:a", pend("x.mp4"), req)).toMatchObject({ ok: false });
    expect(priv.pending.has("clip:a")).toBe(false);
  });
  it("#4: no FFmpeg → the preview copy says 'couldn't' (null), and isn't remembered, so it works once FFmpeg is fixed", async () => {
    const f = write(path.join(clips(), "a.mp4"), 50).path;
    svc.openFolder(clips());
    expect(await svc.previewCopy(f)).toBeNull();
    expect((svc as unknown as { previews: Map<string, unknown> }).previews.size).toBe(0);
    let asked = 0;
    (svc as unknown as { deps: { ffmpeg: unknown } }).deps.ffmpeg = () => {
      asked++;
      return Promise.reject(new Error("still none"));
    };
    expect(await svc.previewCopy(f)).toBeNull();
    expect(asked).toBe(1); // tried again, not the old answer
  });
  it("#3: after Clear history the open folder's review is refused (false), never written back silently", () => {
    write(path.join(clips(), "a.mp4"), 50);
    const opened = svc.openFolder(clips());
    expect(svc.saveProject(opened.project)).toBe(true);
    svc.clearHistory();
    expect(svc.saveProject(opened.project)).toBe(false);
  });
  it("#8: Process and Export for AI wait while a Shrink sample is being made", async () => {
    const busy = new ClipCutterService({
      ffmpeg: () => Promise.reject(new Error("x")),
      storeDir: path.join(dir, "store2"),
      previewDir: path.join(dir, "previews"),
      startQueue: () => {
        throw new Error("must not start");
      },
      trash: async () => {},
      otherWork: () => "A sample is being made.",
    });
    write(path.join(clips(), "a.mp4"), 50);
    const p = busy.openFolder(clips()).project;
    expect(await busy.process(p, ["a.mp4"])).toMatchObject({ ok: false, added: 0, message: "A sample is being made." });
    expect(await busy.exportForAI(p, ["a.mp4"], () => {})).toMatchObject({ ok: false, message: "A sample is being made." });
    expect(busy.isBusy()).toBe(false);
  });
  it("#9: only Clip Cutter's own cuts are trusted; names from the window are plain names", async () => {
    const out = path.join(dir, "out");
    expect(svc.ownCut(clips(), out, path.join(out, "Halo – ace.mp4"))).toBe(true);
    expect(svc.ownCut(clips(), out, path.join(out, "Halo", "Halo – ace.mp4"))).toBe(true); // per-game folder
    expect(svc.ownCut(clips(), out, path.join(clips(), "a.mp4"))).toBe(false); // an original
    expect(svc.ownCut(clips(), out, path.join(out, "notes.docx"))).toBe(false);
    expect(svc.ownCut(clips(), out, path.join(dir, "elsewhere", "x.mp4"))).toBe(false);
    expect(svc.ownCut(clips(), out, "x.mp4")).toBe(false);
    // One this tool recorded is trusted wherever it is (the output folder may have changed since).
    const made = write(path.join(dir, "old-out.mp4"), 10).path;
    await finish(made, "a.mp4", null);
    expect(svc.ownCut(clips(), out, made)).toBe(true);
    const doc = write(path.join(dir, "secret.txt"), 10);
    expect(svc.checkCuts([{ output: doc.path, size: doc.size, modified: doc.modified }])).toEqual(["gone"]);
    expect(plainName("a.mp4")).toBe(true);
    for (const bad of ["..\\x.mp4", "../x.mp4", "C:\\x.mp4", "sub\\a.mp4", "..", ""]) expect(plainName(bad)).toBe(false);
    write(path.join(clips(), "a.mp4"), 50);
    const p = svc.openFolder(clips()).project;
    (svc as unknown as { deps: { ffmpeg: unknown } }).deps.ffmpeg = async () => ({ ffmpegPath: "ffmpeg.exe", ffprobePath: "ffprobe.exe" });
    const r = await svc.process({ ...p, clips: [...p.clips, { ...p.clips[0], file: "..\\a.mp4" }] }, ["..\\a.mp4"]);
    expect(r.problems).toEqual([{ file: "..\\a.mp4", reason: "Not a clip in this folder." }]);
  });
});

describe("Clip Cutter R3: montage and Maybe folders (docs/20)", () => {
  const clips = () => path.join(dir, "clips");
  const out = () => path.join(clips(), "Clip Cutter");

  it("a montage job is recorded as the clip's montage cut, not its normal cut; the normal cut is kept", async () => {
    write(path.join(clips(), "a.mp4"), 50);
    svc.openFolder(clips());
    fs.mkdirSync(path.join(out(), "Montage"), { recursive: true });
    const made = write(path.join(out(), "Montage", "03 – a – cut.mp4"), 70).path;
    const priv = svc as unknown as { pending: Map<string, unknown> };
    priv.pending.set("clip:montage|a", { folder: clips(), file: "a.mp4", rev: 1, sig: "sig-m", name: "03 – a – cut.mp4", replace: null, start: 0, duration: 5, source: { size: 50, modified: 1 }, place: "montage" });
    svc.onQueueChange({ jobs: [{ id: "9", fileId: "clip:montage|a", status: "done", outputPath: made }] } as unknown as QueueState);
    const done = await svc.finishedFor(clips());
    expect(done.cuts["a.mp4"]).toBeUndefined();
    expect(done.montage["a.mp4"]).toMatchObject({ output: made, size: 70, sig: "sig-m" });
  });

  it("a Maybe job is recorded with maybe: true (its cut is in Maybe\)", async () => {
    write(path.join(clips(), "a.mp4"), 50);
    svc.openFolder(clips());
    fs.mkdirSync(path.join(out(), "Maybe"), { recursive: true });
    const made = write(path.join(out(), "Maybe", "a – cut.mp4"), 60).path;
    const priv = svc as unknown as { pending: Map<string, unknown> };
    priv.pending.set("clip:a", { folder: clips(), file: "a.mp4", rev: 2, sig: null, name: "a – cut.mp4", replace: null, start: 0, duration: 5, source: { size: 50, modified: 1 }, place: "maybe" });
    svc.onQueueChange({ jobs: [{ id: "8", fileId: "clip:a", status: "done", outputPath: made }] } as unknown as QueueState);
    expect((await svc.finishedFor(clips())).cuts["a.mp4"]).toMatchObject({ output: made, maybe: true });
  });

  it("a new plan: the old plan's montage cuts go to the Recycle Bin only when they're the tool's own and unchanged", async () => {
    write(path.join(clips(), "a.mp4"), 50);
    write(path.join(clips(), "b.mp4"), 51);
    write(path.join(clips(), "c.mp4"), 52);
    const p = svc.openFolder(clips()).project;
    fs.mkdirSync(path.join(out(), "Montage"), { recursive: true });
    const a = write(path.join(out(), "Montage", "01 – a.mp4"), 10);
    const b = write(path.join(out(), "Montage", "02 – b.mp4"), 10);
    const elsewhere = write(path.join(dir, "elsewhere.mp4"), 10);
    const cut = (f: { path: string; size: number; modified: number }) => ({ output: f.path, size: f.size, modified: f.modified, sig: "s", at: 1 });
    const project = {
      ...p,
      clips: p.clips.map((c) => (c.file === "a.mp4" ? { ...c, montageCut: cut(a) } : c.file === "b.mp4" ? { ...c, montageCut: { ...cut(b), size: 999 } } : { ...c, montageCut: cut(elsewhere) })),
    };
    const r = await svc.trashMontageCuts(project, ["a.mp4", "b.mp4", "c.mp4"]);
    expect(r).toEqual([
      { file: "a.mp4", result: "trashed" },
      { file: "b.mp4", result: "changed" }, // changed since it was made
      { file: "c.mp4", result: "unknown" }, // not in the output folder: never the tool's to delete
    ]);
    expect(trashed).toEqual([a.path]);
    expect(fs.existsSync(b.path) && fs.existsSync(elsewhere.path)).toBe(true);
  });

  it("polish pass 2 (#29): only clips marked Reject, directly in the open folder, go to the Recycle Bin", async () => {
    const r1 = write(path.join(clips(), "r1.mp4"), 50);
    write(path.join(clips(), "r2.mp4"), 51);
    const k = write(path.join(clips(), "k.mp4"), 52);
    write(path.join(clips(), "notes.txt"), 5);
    const p = svc.openFolder(clips()).project;
    const project = { ...p, clips: p.clips.map((c) => ({ ...c, status: c.file === "k.mp4" ? ("keep" as const) : ("reject" as const) })) };
    svc.saveProject(project); // the window saves before it asks (round 2 review 1d: both are checked)
    fs.rmSync(path.join(clips(), "r2.mp4")); // gone already
    const r = await svc.trashRejects(project, ["r1.mp4", "r2.mp4", "k.mp4", "../out/x.mp4", "notes.txt"]);
    expect(r).toEqual([
      { file: "r1.mp4", result: "trashed" },
      { file: "r2.mp4", result: "gone" },
      { file: "k.mp4", result: "left" }, // marked Keep
      { file: "../out/x.mp4", result: "left" }, // not a plain name in the folder
      { file: "notes.txt", result: "left" }, // not a clip
    ]);
    expect(trashed).toEqual([r1.path]);
    expect(fs.existsSync(k.path)).toBe(true);
    // A folder that isn't open: nothing.
    expect(await svc.trashRejects({ ...project, folder: path.join(dir, "other") }, ["r1.mp4"])).toEqual([]);
    // The review keeps the trashed clip (as missing): restored from the Recycle Bin, it's still Reject.
    svc.saveProject(project);
    expect(svc.openFolder(clips()).project.missing.map((m) => [m.file, m.status])).toContainEqual(["r1.mp4", "reject"]);
  });

  it("polish pass 2: Save to is remembered per clip folder; Forget drops it", () => {
    const a = path.join(dir, "clips");
    const b = path.join(dir, "clipsB");
    fs.mkdirSync(b);
    svc.openFolder(a);
    svc.saveSettings(withOutput(svc.loadSettings(), a, path.join(dir, "out")));
    expect(chosenOutput(svc.loadSettings(), a + "\\")).toBe(path.join(dir, "out"));
    expect(chosenOutput(svc.loadSettings(), b)).toBe("");
    svc.forgetFolder(a);
    expect(chosenOutput(svc.loadSettings(), a)).toBe("");
    svc.saveSettings(withOutput(svc.loadSettings(), b, path.join(dir, "out")));
    expect(svc.clearHistory().outputFolders).toEqual({});
  });

  it("cuts in Montage\, Maybe\ and Maybe\<game>\ are the tool's own; other nested folders aren't", () => {
    const o = path.join(dir, "out");
    expect(svc.ownCut(clips(), o, path.join(o, "Montage", "01 – a.mp4"))).toBe(true);
    expect(svc.ownCut(clips(), o, path.join(o, "Maybe", "a.mp4"))).toBe(true);
    expect(svc.ownCut(clips(), o, path.join(o, "Maybe", "Halo", "a.mp4"))).toBe(true);
    expect(svc.ownCut(clips(), o, path.join(o, "Halo", "Deep", "a.mp4"))).toBe(false);
  });
});

describe("Clip Cutter round 2 review (2026-12-22)", () => {
  const clips = () => path.join(dir, "clips");
  const fresh = (extra: Record<string, unknown> = {}) =>
    new ClipCutterService({
      ffmpeg: () => Promise.reject(new Error("no FFmpeg in this test")),
      storeDir: path.join(dir, "store"),
      previewDir: path.join(dir, "previews"),
      startQueue: () => ({ ok: true, added: 0 }) as never,
      trash: async (f) => {
        trashed.push(f);
        fs.rmSync(f);
      },
      ...extra,
    });
  /** Saves a review for the clip folder whose a.mp4 has this cut (and this montage cut), as the app would. */
  const saveWithCut = (cut: { path: string; size: number; modified: number } | null, montageCut: { path: string; size: number; modified: number } | null = null) => {
    write(path.join(clips(), "a.mp4"), 50);
    const p = svc.openFolder(clips()).project;
    const project = {
      ...p,
      clips: p.clips.map((c) => ({
        ...c,
        status: "keep" as const,
        ...(cut ? { output: cut.path, outputSize: cut.size, outputModified: cut.modified, outputRev: c.rev, outputSig: "s" } : {}),
        ...(montageCut ? { montageCut: { output: montageCut.path, size: montageCut.size, modified: montageCut.modified, sig: "m", at: 1 } } : {}),
      })),
    };
    expect(svc.saveProject(project)).toBe(true);
    return project;
  };

  it("#1: a cut recorded in the saved review is still ours after Save to changed and the app restarted", async () => {
    fs.mkdirSync(path.join(dir, "oldout"));
    const old = write(path.join(dir, "oldout", "a – cut.mp4"), 100);
    saveWithCut(old);
    svc.saveSettings(withOutput(svc.loadSettings(), clips(), path.join(dir, "out")));
    svc = fresh(); // a restart: nothing made this session
    svc.openFolder(clips());
    expect(svc.ownCut(clips(), path.join(dir, "out"), old.path)).toBe(true);
    // Re-cut: the replace is planned from it, so the old cut goes and only one file is left.
    const made = write(path.join(dir, "out", "a – cut.mp4"), 200).path;
    await finish(made, "a – cut.mp4", old);
    expect(trashed).toEqual([old.path]);
    expect(fs.readdirSync(path.join(dir, "oldout"))).toEqual([]);
    expect(fs.readdirSync(path.join(dir, "out"))).toEqual(["a – cut.mp4"]);
  });
  it("#1: the record must match exactly (size and time), be a video, and never sit directly in any known clip folder", () => {
    fs.mkdirSync(path.join(dir, "oldout"));
    const old = write(path.join(dir, "oldout", "a – cut.mp4"), 100);
    saveWithCut(old);
    svc = fresh();
    svc.openFolder(clips());
    write(old.path, 150); // changed since it was made
    expect(svc.ownCut(clips(), path.join(dir, "out"), old.path)).toBe(false);
  });
  it("#1: a record pointing at an original in another clip folder is refused, even with the right size and time", () => {
    const other = path.join(dir, "clipsB");
    fs.mkdirSync(other);
    const original = write(path.join(other, "b.mp4"), 80);
    svc.openFolder(other); // known: it has a saved review / is recent
    svc.saveProject(svc.openFolder(other).project);
    saveWithCut(original); // a.mp4's "cut" points at clipsB\b.mp4
    svc = fresh();
    svc.openFolder(clips());
    expect(svc.ownCut(clips(), path.join(dir, "out"), original.path)).toBe(false);
    // Also when Save to is set to that other clip folder.
    expect(svc.ownCut(clips(), other, original.path)).toBe(false);
  });
  it("#1: the old plan's montage cut in the old Save to folder still goes to the Recycle Bin after a restart", async () => {
    fs.mkdirSync(path.join(dir, "oldout", "Montage"), { recursive: true });
    const m = write(path.join(dir, "oldout", "Montage", "01 – a.mp4"), 30);
    const project = saveWithCut(null, m);
    svc.saveSettings(withOutput(svc.loadSettings(), clips(), path.join(dir, "out")));
    svc = fresh();
    svc.openFolder(clips());
    expect(await svc.trashMontageCuts(project, ["a.mp4"])).toEqual([{ file: "a.mp4", result: "trashed" }]);
    expect(trashed).toEqual([m.path]);
  });
  it("1b: the reasons stay apart (changed, can't confirm, Recycle Bin refused, gone) and only a file that left is forgotten", async () => {
    write(path.join(clips(), "a.mp4"), 50);
    for (const f of ["b", "c", "d", "e"]) write(path.join(clips(), `${f}.mp4`), 51);
    const p = svc.openFolder(clips()).project;
    const mdir = path.join(clips(), "Clip Cutter", "Montage");
    fs.mkdirSync(mdir, { recursive: true });
    const ok = write(path.join(mdir, "01 – a.mp4"), 10);
    const changed = write(path.join(mdir, "02 – b.mp4"), 10);
    const stranger = write(path.join(dir, "elsewhere.mp4"), 10);
    const locked = write(path.join(mdir, "04 – d.mp4"), 10);
    const gone = { path: path.join(mdir, "05 – e.mp4"), size: 10, modified: 1 };
    const cut = (f: { path: string; size: number; modified: number }, size = f.size) => ({ output: f.path, size, modified: f.modified, sig: "s", at: 1 });
    const byFile: Record<string, ReturnType<typeof cut>> = { "a.mp4": cut(ok), "b.mp4": cut(changed, 999), "c.mp4": cut(stranger), "d.mp4": cut(locked), "e.mp4": cut(gone) };
    const project = { ...p, clips: p.clips.map((c) => ({ ...c, montageCut: byFile[c.file] ?? null })) };
    (svc as unknown as { deps: { trash: unknown } }).deps.trash = async (f: string) => {
      if (f === locked.path) throw new Error("in use");
      trashed.push(f);
      fs.rmSync(f);
    };
    const r = await svc.trashMontageCuts(project, ["a.mp4", "b.mp4", "c.mp4", "d.mp4", "e.mp4"]);
    expect(r.map((x) => x.result)).toEqual(["trashed", "changed", "unknown", "failed", "gone"]);
    const after = afterMontageTrash(project.clips, r, "Montage");
    const kept = after.clips.filter((c) => c.montageCut).map((c) => c.file);
    expect(kept).toEqual(["b.mp4", "c.mp4", "d.mp4"]); // still on disk: still recorded
    expect(after.left.map((l) => l.reason)).toEqual([
      "its old montage cut was changed outside the app, so it was left in Montage",
      "the app can't confirm its old montage cut is one it made (it isn't in the Save to folder or in the saved review), so it was left where it is",
      "its old montage cut couldn't be moved to the Recycle Bin (it may be open in another program), so it was left in Montage",
    ]);
  });
  it("1c: a renamed clip folder keeps its cuts (same relative path, size and time) and its Save to choice", () => {
    const old = path.join(dir, "clips");
    const sub = path.join(old, "Clip Cutter");
    fs.mkdirSync(path.join(sub, "Montage"), { recursive: true });
    fs.mkdirSync(path.join(old, "Mine"));
    write(path.join(old, "a.mp4"), 50);
    write(path.join(old, "b.mp4"), 51);
    const ca = write(path.join(sub, "a – cut.mp4"), 100);
    const cb = write(path.join(old, "Mine", "b – cut.mp4"), 101);
    const m = write(path.join(sub, "Montage", "01 – a.mp4"), 30);
    const p = svc.openFolder(old).project;
    const rec = (f: { path: string; size: number; modified: number }) => ({ output: f.path, outputSize: f.size, outputModified: f.modified });
    svc.saveProject({
      ...p,
      clips: p.clips.map((c) => (c.file === "a.mp4" ? { ...c, ...rec(ca), montageCut: { output: m.path, size: m.size, modified: m.modified, sig: "m", at: 1 } } : { ...c, ...rec(cb) })),
    });
    svc.saveSettings(withOutput(svc.loadSettings(), old, path.join(old, "Mine")));
    const renamed = path.join(dir, "clips renamed");
    fs.renameSync(old, renamed);
    svc = fresh();
    const opened = svc.openFolder(renamed);
    expect(opened.warning).toContain("Continued the review");
    const a = opened.project.clips.find((c) => c.file === "a.mp4")!;
    const b = opened.project.clips.find((c) => c.file === "b.mp4")!;
    expect(a.output).toBe(path.join(renamed, "Clip Cutter", "a – cut.mp4"));
    expect(a.montageCut?.output).toBe(path.join(renamed, "Clip Cutter", "Montage", "01 – a.mp4"));
    expect(b.output).toBe(path.join(renamed, "Mine", "b – cut.mp4"));
    // Still cut: the files are there as made, so nothing is cut again (no " (2)" copies).
    expect(svc.checkCuts([a, b].map((e) => ({ output: e.output!, size: e.outputSize, modified: e.outputModified })))).toEqual(["same", "same"]);
    expect(svc.ownCut(renamed, path.join(renamed, "Mine"), b.output!)).toBe(true);
    // Save to came along, re-based into the renamed folder.
    expect(chosenOutput(svc.loadSettings(), renamed)).toBe(path.join(renamed, "Mine"));
  });
  it("1c: a cut that isn't at the new place as made is left alone (shows as gone, which is true)", () => {
    const old = path.join(dir, "clips");
    fs.mkdirSync(path.join(old, "Clip Cutter"), { recursive: true });
    write(path.join(old, "a.mp4"), 50);
    const ca = write(path.join(old, "Clip Cutter", "a – cut.mp4"), 100);
    const p = svc.openFolder(old).project;
    svc.saveProject({ ...p, clips: p.clips.map((c) => ({ ...c, output: ca.path, outputSize: ca.size, outputModified: ca.modified })) });
    const renamed = path.join(dir, "clips2");
    fs.renameSync(old, renamed);
    write(path.join(renamed, "Clip Cutter", "a – cut.mp4"), 120); // a different file now
    svc = fresh();
    expect(svc.openFolder(renamed).project.clips[0].output).toBe(ca.path);
  });
  it("1d: an original goes to the Recycle Bin only when it's Reject in the saved review AND in the project sent", async () => {
    const r1 = write(path.join(clips(), "r1.mp4"), 50);
    const r2 = write(path.join(clips(), "r2.mp4"), 51);
    const p = svc.openFolder(clips()).project;
    // Saved: r1 Reject, r2 Keep. Sent: both Reject (a window that got it wrong).
    svc.saveProject({ ...p, clips: p.clips.map((c) => ({ ...c, status: c.file === "r1.mp4" ? ("reject" as const) : ("keep" as const) })) });
    const sent = { ...p, clips: p.clips.map((c) => ({ ...c, status: "reject" as const })) };
    expect(await svc.trashRejects(sent, ["r1.mp4", "r2.mp4"])).toEqual([
      { file: "r1.mp4", result: "trashed" },
      { file: "r2.mp4", result: "left" },
    ]);
    expect(trashed).toEqual([r1.path]);
    expect(fs.existsSync(r2.path)).toBe(true);
  });
  it("1d: no saved review at all: nothing is moved", async () => {
    const r1 = write(path.join(clips(), "r1.mp4"), 50);
    const p = svc.openFolder(clips()).project;
    expect(await svc.trashRejects({ ...p, clips: p.clips.map((c) => ({ ...c, status: "reject" as const })) }, ["r1.mp4"])).toEqual([{ file: "r1.mp4", result: "left" }]);
    expect(fs.existsSync(r1.path)).toBe(true);
  });
  it("1c: a copy of the folder beside the original (both there) carries the marks but not the Save to choice", () => {
    const old = path.join(dir, "clips");
    write(path.join(old, "a.mp4"), 50);
    const p = svc.openFolder(old).project;
    svc.saveProject({ ...p, clips: p.clips.map((c) => ({ ...c, status: "keep" as const })) });
    svc.saveSettings(withOutput(svc.loadSettings(), old, path.join(dir, "out")));
    const copy = path.join(dir, "clips copy");
    fs.mkdirSync(copy);
    fs.copyFileSync(path.join(old, "a.mp4"), path.join(copy, "a.mp4"));
    fs.utimesSync(path.join(copy, "a.mp4"), fs.statSync(path.join(old, "a.mp4")).atime, fs.statSync(path.join(old, "a.mp4")).mtime);
    svc = fresh();
    const opened = svc.openFolder(copy);
    expect(opened.warning).toContain("Continued the review");
    expect(opened.project.clips[0].status).toBe("keep");
    expect(chosenOutput(svc.loadSettings(), copy)).toBe("");
    expect(chosenOutput(svc.loadSettings(), old)).toBe(path.join(dir, "out"));
  });
  // ---------- round 2 follow-up (owner 2026-12-22): a copy beside the original never inherits its cuts ----------
  const orig = () => path.join(dir, "orig");
  const copyFile = (from: string, to: string) => {
    fs.mkdirSync(path.dirname(to), { recursive: true });
    fs.copyFileSync(from, to);
    const st = fs.statSync(from);
    fs.utimesSync(to, st.atime, st.mtime);
  };
  /** Folder A (orig) with a.mp4, its cut and montage cut, recorded in A's saved review. */
  const reviewA = () => {
    fs.mkdirSync(path.join(orig(), "Clip Cutter", "Montage"), { recursive: true });
    write(path.join(orig(), "a.mp4"), 50);
    const cut = write(path.join(orig(), "Clip Cutter", "a – cut.mp4"), 100);
    const mcut = write(path.join(orig(), "Clip Cutter", "Montage", "01 – a.mp4"), 30);
    const p = svc.openFolder(orig()).project;
    svc.saveProject({
      ...p,
      clips: p.clips.map((c) => ({ ...c, status: "keep" as const, label: "ace", output: cut.path, outputSize: cut.size, outputModified: cut.modified, outputRev: 0, outputSig: "s", montageCut: { output: mcut.path, size: mcut.size, modified: mcut.modified, sig: "m", at: 1 } })),
    });
    return { cut, mcut };
  };
  it("copy of the clips only (A still there): marks come along, A's cuts don't; the message says so", () => {
    const { cut } = reviewA();
    fs.rmSync(clips(), { recursive: true, force: true });
    copyFile(path.join(orig(), "a.mp4"), path.join(clips(), "a.mp4"));
    svc = fresh();
    const opened = svc.openFolder(clips());
    const a = opened.project.clips[0];
    expect(a).toMatchObject({ status: "keep", label: "ace", output: null, outputSize: null, outputSig: null, montageCut: null });
    expect(opened.warning).toBe(`Continued the review saved for ${orig()} (the same clips). Marks, labels, tags and notes came along; that folder's cuts stay with it, so 1 clip shows as not cut here.`); // one clip, even with a cut and a montage cut
    expect(fs.existsSync(cut.path)).toBe(true);
  });
  it("a copy that includes the Clip Cutter folder uses its own copied cuts", () => {
    const { cut, mcut } = reviewA();
    fs.rmSync(clips(), { recursive: true, force: true });
    copyFile(path.join(orig(), "a.mp4"), path.join(clips(), "a.mp4"));
    copyFile(cut.path, path.join(clips(), "Clip Cutter", "a – cut.mp4"));
    copyFile(mcut.path, path.join(clips(), "Clip Cutter", "Montage", "01 – a.mp4"));
    svc = fresh();
    const opened = svc.openFolder(clips());
    const a = opened.project.clips[0];
    expect(a.output).toBe(path.join(clips(), "Clip Cutter", "a – cut.mp4"));
    expect(a.montageCut?.output).toBe(path.join(clips(), "Clip Cutter", "Montage", "01 – a.mp4"));
    expect(opened.warning).toBe(`Continued the review saved for ${orig()} (the same clips).`);
  });
  it("a review continued from a copy earlier, still holding A's cut: re-cutting in B leaves A's cut and keeps the new one beside it", async () => {
    const { cut } = reviewA();
    fs.rmSync(clips(), { recursive: true, force: true });
    copyFile(path.join(orig(), "a.mp4"), path.join(clips(), "a.mp4"));
    const p = svc.openFolder(clips()).project;
    // As saved by the older version: B's review records A's cut.
    svc.saveProject({ ...p, clips: p.clips.map((c) => ({ ...c, output: cut.path, outputSize: cut.size, outputModified: cut.modified })) });
    svc = fresh();
    svc.openFolder(clips());
    expect(svc.ownCut(clips(), path.join(clips(), "Clip Cutter"), cut.path)).toBe(true); // trusted by B's own record…
    fs.mkdirSync(path.join(clips(), "Clip Cutter"), { recursive: true });
    const made = write(path.join(clips(), "Clip Cutter", "a – cut.mp4"), 120).path;
    const f = await finish(made, "a – cut.mp4", cut);
    expect(trashed).toEqual([]); // …but A's review records it: never sent to the Recycle Bin
    expect(fs.existsSync(cut.path)).toBe(true);
    expect(f.output).toBe(made);
  });
  it("the same for a montage cut: A's montage cut stays, B's clip forgets it", async () => {
    const { mcut } = reviewA();
    fs.rmSync(clips(), { recursive: true, force: true });
    copyFile(path.join(orig(), "a.mp4"), path.join(clips(), "a.mp4"));
    const p = svc.openFolder(clips()).project;
    const held = { ...p, clips: p.clips.map((c) => ({ ...c, montageCut: { output: mcut.path, size: mcut.size, modified: mcut.modified, sig: "m", at: 1 } })) };
    svc.saveProject(held);
    svc = fresh();
    svc.openFolder(clips());
    const r = await svc.trashMontageCuts(held, ["a.mp4"]);
    expect(r).toEqual([{ file: "a.mp4", result: "shared" }]);
    expect(trashed).toEqual([]);
    expect(fs.existsSync(mcut.path)).toBe(true);
    const after = afterMontageTrash(held.clips, r, "Montage");
    expect(after.clips[0].montageCut).toBeNull();
    expect(after.left[0].reason).toContain("another clip folder");
  });
});
