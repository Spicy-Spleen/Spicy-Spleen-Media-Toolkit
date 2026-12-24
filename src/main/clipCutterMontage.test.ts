// Clip Cutter round 2 review (2026-12-22), Cut montage end to end in the main process, with the clip reading
// (FFmpeg) faked: #4 the old plan's cuts leave only once a new cut is queued; #5 Montage list.txt never keeps
// "(being cut)" after a job ends in any way.

import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ClipCutterService } from "./clipCutter";
import type { QueueState, StartResult } from "../shared/queue";
import { MONTAGE_LIST_FILE } from "../shared/clipCutter/montage";
import type { AiSuggestion, ClipProject } from "../shared/clipCutter/project";

vi.mock("./engine/probe", () => ({
  probeFile: async () => ({ durationSec: 60, sizeBytes: 1000, bitRate: null, formatName: "mp4", video: { codec: "h264", width: 1920, height: 1080, fps: 60, frames: null, pixFmt: "yuv420p", rFrameRate: "60/1" }, audio: [] }),
}));

const PKG = "_AI_Package 2026-12-22 10-00-00";
let dir: string;
let trashed: string[];
let started: number;
let queueAnswer: () => StartResult;
let busy: string | null;
let svc: ClipCutterService;
const clips = () => path.join(dir, "clips");
const montageDir = () => path.join(clips(), "Clip Cutter", "Montage");

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "clipmont-"));
  fs.mkdirSync(clips());
  trashed = [];
  started = 0;
  busy = null;
  queueAnswer = () => ({ ok: true, added: 1 });
  svc = new ClipCutterService({
    ffmpeg: async () => ({ ffmpegPath: "ffmpeg.exe", ffprobePath: "ffprobe.exe" }) as never,
    storeDir: path.join(dir, "store"),
    previewDir: path.join(dir, "previews"),
    startQueue: () => {
      started++;
      return queueAnswer() as never;
    },
    trash: async (f) => {
      trashed.push(f);
      fs.rmSync(f);
    },
    otherWork: () => busy,
  });
  (svc as unknown as { analyze: unknown }).analyze = async () => ({ durationSec: 60, width: 1920, height: 1080, fps: 60, codec: "h264", hdr: false, hasAudio: false, keyframes: [0, 2, 4, 6, 8, 10, 20, 30, 40, 50], peaks: [], loudest: null, loudMoments: [], action: null });
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

const write = (p: string, bytes: number) => {
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, Buffer.alloc(bytes, 1));
  const st = fs.statSync(p);
  return { path: p, size: st.size, modified: Math.round(st.mtimeMs) };
};
const sug = (position: number | null, over: Partial<AiSuggestion> = {}): AiSuggestion => ({ in: 10, action: 12, out: 20, score: 7, position, role: position === null ? "skip" : "build", reason: "", label: "", package: PKG, state: "accepted", ...over });

/** a.mp4 in the new plan; old.mp4 has a montage cut from the old plan (now skipped). */
function setup(): { project: ClipProject; oldCut: string } {
  write(path.join(clips(), "a.mp4"), 50);
  write(path.join(clips(), "old.mp4"), 51);
  const opened = svc.openFolder(clips()).project;
  const old = write(path.join(montageDir(), "01 – old.mp4"), 10);
  const project: ClipProject = {
    ...opened,
    plan: PKG,
    clips: opened.clips.map((c) =>
      c.file === "a.mp4"
        ? { ...c, status: "keep", marks: { in: 10, action: 12, out: 20 }, suggestion: sug(1) }
        : { ...c, status: "keep", marks: { in: 1, action: 2, out: 9 }, suggestion: sug(null), montageCut: { output: old.path, size: old.size, modified: old.modified, sig: "old", at: 1 } },
    ),
  };
  svc.saveProject(project);
  return { project, oldCut: old.path };
}
const list = () => fs.readFileSync(path.join(montageDir(), MONTAGE_LIST_FILE), "utf8");

describe("round 2 review #4: Cut montage never bins the old plan's cuts for a job that was refused", () => {
  it("a Shrink sample running: nothing queued, the old cut stays", async () => {
    const { project, oldCut } = setup();
    busy = "A sample is being made.";
    const r = await svc.process(project, ["a.mp4"], "montage", ["old.mp4"]);
    expect(r).toMatchObject({ ok: false, added: 0 });
    expect(r.oldCuts).toBeUndefined();
    expect(fs.existsSync(oldCut)).toBe(true);
  });
  it("FFmpeg missing, or the queue refuses: the old cut stays", async () => {
    const { project, oldCut } = setup();
    queueAnswer = () => ({ ok: false, message: "The disk is full." });
    expect((await svc.process(project, ["a.mp4"], "montage", ["old.mp4"])).oldCuts).toBeUndefined();
    (svc as unknown as { deps: { ffmpeg: unknown } }).deps.ffmpeg = () => Promise.reject(new Error("FFmpeg not found."));
    expect((await svc.process(project, ["a.mp4"], "montage", ["old.mp4"])).oldCuts).toBeUndefined();
    expect(trashed).toEqual([]);
    expect(fs.existsSync(oldCut)).toBe(true);
  });
  it("queued: then the old cut goes, and Montage list.txt is written after it", async () => {
    const { project, oldCut } = setup();
    const r = await svc.process(project, ["a.mp4"], "montage", ["old.mp4"]);
    expect(r.added).toBe(1);
    expect(r.oldCuts).toEqual([{ file: "old.mp4", result: "trashed" }]);
    expect(trashed).toEqual([oldCut]);
    expect(list()).toContain("(being cut)");
  });
});

describe("round 2 review #5: Montage list.txt never keeps \"(being cut)\" after a job ends", () => {
  const ID = () => `clip:montage|${path.join(clips(), "a.mp4")}`;
  const report = (status: string | null, outputPath?: string) =>
    svc.onQueueChange({ jobs: status === null ? [] : [{ id: "1", fileId: ID(), status, ...(outputPath ? { outputPath } : {}) }] } as unknown as QueueState);
  for (const end of ["failed", "cancelled", "skipped"]) {
    it(`${end}: the list is written again without it`, async () => {
      const { project } = setup();
      await svc.process(project, ["a.mp4"], "montage");
      expect(list()).toContain("(being cut)"); // handed over, not reported yet
      report("running");
      report(end);
      expect(list()).not.toContain("(being cut)");
    });
  }
  it("cleared from the queue (gone from it): not queued any more", async () => {
    const { project } = setup();
    await svc.process(project, ["a.mp4"], "montage");
    report("waiting");
    report(null);
    expect(list()).not.toContain("(being cut)");
  });
  it("Retry failed still works: queued again, then recorded when it finishes", async () => {
    const { project } = setup();
    await svc.process(project, ["a.mp4"], "montage");
    report("failed");
    expect(list()).not.toContain("(being cut)");
    report("waiting"); // Retry failed
    expect(list()).toContain("(being cut)");
    const made = write(path.join(montageDir(), "01 – a.mp4"), 70).path;
    report("done", made);
    const done = await svc.finishedFor(clips());
    expect(done.montage["a.mp4"]).toMatchObject({ output: made });
    expect(list()).not.toContain("(being cut)");
    expect(list()).toContain("01 – a.mp4");
  });
});

describe("round 2 review #4: a new montage cut numbered only because an old cut was in the way", () => {
  const pend = (name: string) => ({ folder: clips(), file: "a.mp4", rev: 1, sig: "s", name, replace: null, start: 0, duration: 5, source: { size: 50, modified: 1 }, place: "montage" });
  const finish = async (name: string, made: string) => {
    const priv = svc as unknown as { pending: Map<string, unknown> };
    priv.pending.set("clip:montage|x", pend(name));
    svc.onQueueChange({ jobs: [{ id: "9", fileId: "clip:montage|x", status: "done", outputPath: made }] } as unknown as QueueState);
    return (await svc.finishedFor(clips())).montage["a.mp4"]?.output;
  };
  it("takes its planned name once that name is free; any other name is left alone", async () => {
    write(path.join(clips(), "a.mp4"), 50);
    svc.openFolder(clips());
    const made = write(path.join(montageDir(), "01 – a (2).mp4"), 70).path;
    expect(await finish("01 – a.mp4", made)).toBe(path.join(montageDir(), "01 – a.mp4"));
    const other = write(path.join(montageDir(), "zz.mp4"), 70).path;
    expect(await finish("01 – b.mp4", other)).toBe(other);
    write(path.join(montageDir(), "02 – c.mp4"), 5); // the planned name is taken: keeps " (2)"
    const taken = write(path.join(montageDir(), "02 – c (2).mp4"), 70).path;
    expect(await finish("02 – c.mp4", taken)).toBe(taken);
  });
});

describe("round 2 review #6: Clip Cutter and Shrink's Sample never run together", () => {
  it("while Process is reading clips, Clip Cutter counts as busy", async () => {
    const { project } = setup();
    let seen: boolean | null = null;
    (svc as unknown as { analyze: unknown }).analyze = async () => {
      seen = svc.isBusy();
      return { durationSec: 60, hdr: false, keyframes: null, peaks: [], loudest: null, loudMoments: [], action: null };
    };
    expect(svc.isBusy()).toBe(false);
    await svc.process(project, ["a.mp4"]);
    expect(seen).toBe(true);
    expect(svc.isBusy()).toBe(false);
  });
  it("a sample that starts while clips are read: nothing more is queued, the message comes once", async () => {
    const { project } = setup();
    (svc as unknown as { analyze: unknown }).analyze = async () => {
      busy = "A sample is being made.";
      return { durationSec: 60, hdr: false, keyframes: null, peaks: [], loudest: null, loudMoments: [], action: null };
    };
    const r = await svc.process({ ...project, clips: project.clips.map((c) => ({ ...c, status: "keep" as const })) }, ["a.mp4", "old.mp4"]);
    expect(started).toBe(0);
    expect(r).toMatchObject({ ok: false, added: 0, message: "A sample is being made." });
    expect(r.problems).toEqual([]);
    expect(svc.isBusy()).toBe(false);
  });
  it("Export for AI counts as busy from before its first wait", async () => {
    write(path.join(clips(), "a.mp4"), 50);
    const p = svc.openFolder(clips()).project;
    let release: (e: Error) => void = () => {};
    const deps = (svc as unknown as { deps: { ffmpeg: unknown; sheetCanvas: unknown } }).deps;
    deps.sheetCanvas = async () => ({});
    deps.ffmpeg = () => new Promise((_res, rej) => (release = rej));
    const run = svc.exportForAI({ ...p, clips: p.clips.map((c) => ({ ...c, status: "keep" as const })) }, ["a.mp4"], () => {});
    expect(svc.isBusy()).toBe(true);
    release(new Error("FFmpeg not found."));
    expect(await run).toMatchObject({ ok: false, message: "FFmpeg not found." });
    expect(svc.isBusy()).toBe(false);
  });
});
