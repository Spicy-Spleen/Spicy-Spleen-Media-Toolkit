import { describe, expect, it } from "vitest";
import { applyImport, keepOwnMarks, marksOnAccept } from "./aiImport";
import { acceptPlan, leavingMontage, montage, montageComment, montageListText, montageNumber, montagePrefix, montageSig, montageState, planClips, planPackage, staleMontageCuts, undoPlan, waitingPlan, type AcceptInfo } from "./montage";
import { applyFinished, applyMontageFinished, cutSig, cutState, DEFAULT_CLIP_SETTINGS, maybeBreakdown, maybeText, montageLabel, needsCut, needsMaybeCut, newEntry, planClip, readProject, type AiSuggestion, type ClipEntry, type ClipProject } from "./project";

const PKG = "_AI_Package 2026-12-04 10-13-42";
const sug = (position: number | null, role: string, over: Partial<AiSuggestion> = {}): AiSuggestion => ({
  in: 20,
  action: 25,
  out: 30,
  score: 7,
  position,
  role,
  reason: "",
  label: "",
  package: PKG,
  state: "new",
  ...over,
});
const clip = (file: string, over: Partial<ClipEntry> = {}): ClipEntry => ({ ...newEntry(file, 1000, 5000), ...over });

function project(): ClipProject {
  return {
    ...readProject({}, "D:\\Xbox"),
    plan: PKG,
    clips: [
      clip("a.mp4", { status: "keep", marks: { in: 22, action: 25, out: 28 }, suggestion: sug(2, "build") }),
      clip("b.mp4", { status: "maybe", marks: { in: 5, action: 12, out: 35 }, suggestion: sug(null, "skip", { in: null, action: null, out: null }) }),
      clip("c.mp4", { status: "keep", suggestion: sug(1, "opener", { in: 21.3, action: 24, out: 33 }) }),
      clip("d.mp4", { status: "reject", marks: { in: 1, action: 2, out: 3 }, suggestion: sug(null, "skip") }),
      clip("e.mp4", { status: "maybe", suggestion: sug(3, "closer") }),
      clip("f.mp4", { status: "unreviewed" }),
    ],
  };
}
const info = (over: Partial<AcceptInfo> = {}): Record<string, AcceptInfo> =>
  Object.fromEntries(["a.mp4", "b.mp4", "c.mp4", "d.mp4", "e.mp4"].map((f) => [f, { durationSec: 60, action: 30, snapTo: null, ...over }]));

describe("Accept the plan in one step (docs/20 A)", () => {
  it("accepts every waiting suggestion with a position; skips are never touched", () => {
    const p = project();
    expect(waitingPlan(p).map((c) => c.file)).toEqual(["a.mp4", "c.mp4", "e.mp4"]);
    const r = acceptPlan(p, info());
    expect(r.accepted).toEqual(["a.mp4", "c.mp4", "e.mp4"]);
    const by = (f: string) => r.project.clips.find((c) => c.file === f)!;
    expect(by("a.mp4")).toMatchObject({ marks: { in: 20, action: 25, out: 30 }, status: "keep", actionSet: true, rev: 1 });
    expect(by("a.mp4").suggestion!.state).toBe("accepted");
    // A clip never opened: the AI's times on top of the defaults.
    expect(by("c.mp4").marks).toEqual({ in: 21.3, action: 24, out: 33 });
    // Maybe stays Maybe.
    expect(by("e.mp4").status).toBe("maybe");
    // Skips: exactly as they were (status, marks, suggestion still waiting), Reject never set by the plan.
    expect(by("b.mp4")).toEqual(p.clips[1]);
    expect(by("d.mp4")).toEqual(p.clips[3]);
    expect(r.project.clips.filter((c) => c.status === "reject").map((c) => c.file)).toEqual(["d.mp4"]);
    expect(waitingPlan(r.project)).toEqual([]);
  });

  it("Fast: IN snaps to its keyframe (same as a single Accept)", () => {
    const r = acceptPlan(project(), info({ snapTo: [0, 10, 18, 21, 40] }));
    expect(r.project.clips.find((c) => c.file === "c.mp4")!.marks!.in).toBe(21);
    expect(r.project.clips.find((c) => c.file === "a.mp4")!.marks!.in).toBe(18);
  });

  it("a clip already cut becomes 'changed' (will replace the old cut)", () => {
    const p = project();
    p.clips[0] = { ...p.clips[0], output: "D:\\Xbox\\Clip Cutter\\a.mp4", outputRev: 0, outputSig: "x" };
    expect(cutState(p.clips[0])).toBe("done");
    const r = acceptPlan(p, info());
    expect(cutState(r.project.clips[0])).toBe("changed");
  });

  it("clips that couldn't be read are left waiting", () => {
    const i = info();
    delete i["e.mp4"];
    const r = acceptPlan(project(), i);
    expect(r.missed).toEqual(["e.mp4"]);
    expect(waitingPlan(r.project).map((c) => c.file)).toEqual(["e.mp4"]);
  });

  it("one undo step puts every clip back exactly", () => {
    const p = project();
    const r = acceptPlan(p, info({ snapTo: [0, 18] }));
    const back = undoPlan(r.project, r.undo);
    // Everything back, except that a revision never goes down (round 2 review 3b).
    expect(back.clips.map((c) => ({ ...c, rev: 0 }))).toEqual(p.clips.map((c) => ({ ...c, rev: 0 })));
  });
  it("3b: accept, cut, undo, change a mark: the cut is out of date, never 'done' by a number given back", () => {
    const p = project();
    const r = acceptPlan(p, info());
    // Cut a.mp4 as accepted (rev 1).
    const cutA = (q: ClipProject) => ({ ...q, clips: q.clips.map((c) => (c.file === "a.mp4" ? { ...c, output: "D:\\out\\a.mp4", outputRev: c.rev, outputSig: cutSig(c) } : c)) });
    const cut = cutA(r.project);
    const a0 = cut.clips.find((c) => c.file === "a.mp4")!;
    expect(cutState(a0)).toBe("done");
    let q = undoPlan(cut, r.undo);
    const a1 = q.clips.find((c) => c.file === "a.mp4")!;
    expect(a1.rev).toBeGreaterThan(a0.rev);
    expect(cutState(a1)).toBe("changed");
    // A mark change afterwards (the window's update adds one): still not "done".
    q = { ...q, clips: q.clips.map((c) => (c.file === "a.mp4" ? { ...c, marks: { ...c.marks!, out: 29 }, rev: c.rev + 1 } : c)) };
    expect(cutState(q.clips.find((c) => c.file === "a.mp4")!)).toBe("changed");
    // Marks set back to exactly how it was cut: "done" again, by the signature.
    q = { ...q, clips: q.clips.map((c) => (c.file === "a.mp4" ? { ...c, marks: a0.marks, rev: c.rev + 1 } : c)) };
    expect(cutState(q.clips.find((c) => c.file === "a.mp4")!)).toBe("done");
  });

  it("only the plan's own package counts; old projects without `plan` use the suggestions' package", () => {
    const p = project();
    p.clips[4] = { ...p.clips[4], suggestion: sug(3, "closer", { package: "older" }) };
    expect(waitingPlan(p).map((c) => c.file)).toEqual(["a.mp4", "c.mp4"]);
    expect(planPackage({ ...p, plan: null })).toBe(PKG);
    expect(planClips(p)).toHaveLength(2);
  });
});

describe("round 2 review #2: the plan of a project imported before R3 (no `plan` recorded)", () => {
  const OLD = "_AI_Package 2026-12-01 09-00-00";
  const NEW = "_AI_Package 2026-12-03 21-00-00";
  const rec = (id: string) => ({ id, clips: {} });
  it("a suggestion still waiting is from the last import: its package", () => {
    const p = { ...project(), plan: null, clips: [clip("a.mp4", { suggestion: sug(1, "opener", { package: OLD, state: "accepted" }) }), clip("b.mp4", { suggestion: sug(2, "build", { package: NEW }) })] };
    expect(planPackage(p)).toBe(NEW);
  });
  it("all decided: the newest package by export order, even when the first clip holds an older answer", () => {
    const clips = [clip("a.mp4", { suggestion: sug(1, "opener", { package: OLD, state: "accepted" }) }), clip("b.mp4", { suggestion: sug(2, "build", { package: NEW, state: "accepted" }) })];
    expect(planPackage({ ...project(), plan: null, clips, aiPackages: [rec(OLD), rec(NEW)] })).toBe(NEW);
    // Export order wins over the name; a package no longer in the list counts as oldest, then by its date.
    expect(planPackage({ ...project(), plan: null, clips, aiPackages: [rec(NEW), rec(OLD)] })).toBe(OLD);
    expect(planPackage({ ...project(), plan: null, clips, aiPackages: [] })).toBe(NEW);
    expect(planPackage({ ...project(), plan: null, clips: [clip("a.mp4")] })).toBeNull();
  });
});

describe("round 2 review 2b: a new answer to the same package replaces the plan", () => {
  it("a clip accepted earlier that the new answer leaves out leaves the montage; its marks stay", () => {
    let p = acceptPlan(project(), info()).project; // a, c, e in the montage
    expect(montage(p).map((m) => m.file)).toEqual(["c.mp4", "a.mp4", "e.mp4"]);
    const marksA = p.clips.find((c) => c.file === "a.mp4")!.marks;
    // The revised answer (same package) uses c and e only.
    const items = [
      { file: "c.mp4", clipId: "CLIP_003", notes: [], suggestion: sug(1, "opener") },
      { file: "e.mp4", clipId: "CLIP_005", notes: [], suggestion: sug(2, "closer") },
    ];
    expect(leavingMontage(p, items)).toEqual(["a.mp4"]); // what the dialog counts before importing
    p = applyImport(p, items);
    p = acceptPlan(p, info()).project;
    expect(montage(p).map((m) => m.file)).toEqual(["c.mp4", "e.mp4"]);
    const a = p.clips.find((c) => c.file === "a.mp4")!;
    expect(a.suggestion).toBeNull();
    expect(a.marks).toEqual(marksA);

    expect(p.clips.find((c) => c.file === "d.mp4")!.suggestion).toBeNull(); // a waiting skip the new answer leaves out: cleared, as before
  });
  it("accepted / rejected suggestions of another package stay as history", () => {
    const OTHER = "_AI_Package 2026-11-30 10-00-00";
    const base = { ...project(), clips: [clip("x.mp4", { suggestion: sug(1, "opener", { package: OTHER, state: "accepted" }) }), clip("y.mp4", { suggestion: sug(2, "build", { state: "rejected" }) })] };
    const p = applyImport(base, [{ file: "z.mp4", clipId: "CLIP_009", notes: [], suggestion: sug(1, "opener") }]);
    expect(p.clips.map((c) => c.suggestion?.state ?? null)).toEqual(["accepted", "rejected"]);
  });
});

describe("round 2 review #3: longer, never shorter, also at accept time", () => {
  const one = (marks: ClipEntry["marks"], s: Partial<AiSuggestion>) => ({ ...project(), clips: [clip("a.mp4", { status: "keep", marks, suggestion: sug(1, "opener", s) })] });
  const accepted = (p: ClipProject) => acceptPlan(p, { "a.mp4": { durationSec: 60, action: null, snapTo: null } }).project.clips[0].marks;
  it("widened after the import: Accept the plan can't shorten it back", () => {
    // Imported against 20-30 (fine then); the owner widened to 10-45 afterwards.
    expect(accepted(one({ in: 10, action: 25, out: 45 }, { in: 20, action: 25, out: 30 }))).toEqual({ in: 10, action: 25, out: 45 });
    // Lengthening still works.
    expect(accepted(one({ in: 22, action: 25, out: 28 }, { in: 20, action: 25, out: 30 }))).toEqual({ in: 20, action: 25, out: 30 });
  });
  it("an answer with only IN or only OUT follows the rule too", () => {
    expect(keepOwnMarks({ in: 25, out: null }, { in: 10, out: 40 })).toEqual({ in: 10, out: null, restored: ["IN"] });
    expect(keepOwnMarks({ in: null, out: 30 }, { in: 10, out: 40 })).toEqual({ in: null, out: 40, restored: ["OUT"] });
    expect(accepted(one({ in: 10, action: 25, out: 40 }, { in: 25, out: null }))).toMatchObject({ in: 10, out: 40 });
  });
  it("not against the automatic whole clip (0 to full length): just opening a clip changes nothing", () => {
    expect(accepted(one({ in: 0, action: null, out: 60 }, { in: 20, action: 25, out: 30 }))).toEqual({ in: 20, action: 25, out: 30 });
    expect(accepted(one(null, { in: 20, action: 25, out: 30 }))).toEqual({ in: 20, action: 25, out: 30 });
  });
  it("single Accept uses the same rule", () => {
    expect(marksOnAccept(sug(1, "opener", { in: 20, out: 30 }), { in: 10, action: 25, out: 45 }, 60)).toEqual({ in: 10, action: 25, out: 45 });
    expect(marksOnAccept(sug(1, "opener", { in: 20, out: 30 }), { in: 0, action: 25, out: 60 }, 60)).toEqual({ in: 20, action: 25, out: 30 });
  });
});

describe("the montage: order and names (docs/20 B)", () => {
  it("accepted plan clips in the AI's order, numbered from 1 (gaps closed)", () => {
    const p = acceptPlan(project(), info()).project;
    // Positions 2, 1, 3 → c, a, e. A gap in the AI's numbers doesn't leave a gap in the file names.
    p.clips[4] = { ...p.clips[4], suggestion: { ...p.clips[4].suggestion!, position: 9 } };
    expect(montage(p).map((m) => [m.file, m.rank, m.total, m.role])).toEqual([
      ["c.mp4", 1, 3, "opener"],
      ["a.mp4", 2, 3, "build"],
      ["e.mp4", 3, 3, "closer"],
    ]);
    // Not accepted (dismissed, or still waiting) = not in the montage.
    expect(montage(project())).toEqual([]);
  });

  it("numbers: two digits, three above 99; the comment names the place and role", () => {
    expect(montageNumber(1, 27)).toBe("01");
    expect(montageNumber(27, 27)).toBe("27");
    expect(montageNumber(7, 120)).toBe("007");
    expect(montagePrefix(3, 27)).toBe("03 – ");
    expect(montageComment(12, 27, "peak")).toBe("Montage #12 of 27 · peak");
  });
});

describe("montage cuts (docs/20 B, item 20)", () => {
  const id = { game: "Predecessor", date: "2026-11-29", time: "23-33-22", fromXbox: true, sortTime: 0 };
  const src = { path: "C:\Clips\Predecessor-2026_11_30-04_33_22.mp4", durationSec: 59.5, hdr: false, keyframes: [0, 20] };
  const e = { ...clip("Predecessor-2026_11_30-04_33_22.mp4"), label: "triple", tags: ["Kill"], marks: { in: 21, action: 25, out: 30 } };
  const part = { rank: 7, total: 27, role: "peak", aiLabel: "tower dive triple" };

  it("name starts with the place, comment says Montage #7 of 27 · role; per-game folders don't apply; normal cuts unchanged", () => {
    const s = { ...DEFAULT_CLIP_SETTINGS, perGameFolders: true };
    const p = planClip(src, e, id, s, null, part);
    expect(p).toMatchObject({ ok: true, name: "07 – Predecessor – 2026-11-29 23-33-22 – triple", subfolder: null });
    if (p.ok) {
      expect(p.args).toContain("title=07 – Predecessor – 2026-11-29 23-33-22 – triple");
      expect(p.args).toContain("comment=Montage #7 of 27 · peak · triple · Kill");
    }
    expect(planClip(src, e, id, s)).toMatchObject({ ok: true, name: "Predecessor – 2026-11-29 23-33-22 – triple", subfolder: "Predecessor" });
    expect(planClip(src, e, id, s, null, { ...part, rank: 7, total: 120 })).toMatchObject({ name: "007 – Predecessor – 2026-11-29 23-33-22 – triple" });
  });

  it("item 20: the AI's label names the montage cut only when the clip has no label of its own", () => {
    const bare = { ...e, label: "", tags: [] };
    expect(planClip(src, bare, id, DEFAULT_CLIP_SETTINGS, null, part)).toMatchObject({ name: "07 – Predecessor – 2026-11-29 23-33-22 – tower dive triple" });
    expect(planClip(src, bare, id, DEFAULT_CLIP_SETTINGS, null, { ...part, aiLabel: "  " })).toMatchObject({ name: "07 – Predecessor – 2026-11-29 23-33-22 – cut" });
    // Characters a file name can't hold are cleaned.
    expect(planClip(src, bare, id, DEFAULT_CLIP_SETTINGS, null, { ...part, aiLabel: 'ace: "clean"' })).toMatchObject({ ok: true });
    expect(montageLabel(bare, 'ace: "clean"')).toBe("ace clean");
    // The normal cut never takes the AI's label.
    expect(planClip(src, bare, id, DEFAULT_CLIP_SETTINGS)).toMatchObject({ name: "Predecessor – 2026-11-29 23-33-22 – cut" });
  });

  it("a montage cut is done until its marks, place, total or role change; stale cuts are the ones out of the plan", () => {
    const p0 = acceptPlan(project(), info()).project;
    const m = montage(p0)[0];
    const sig = montageSig(m.entry, m.rank, m.total, m.role);
    const cut = { output: "D:\Xbox\Clip Cutter\Montage\01 – c.mp4", size: 5, modified: 6, sig, at: 1 };
    const withCut = { ...p0, clips: p0.clips.map((c) => (c.file === m.file ? { ...c, montageCut: cut } : c)) };
    const m1 = montage(withCut)[0];
    expect(montageState(m1)).toBe("done");
    expect(montageState(m1, "gone")).toBe("none");
    expect(montageState({ ...m1, rank: 2 })).toBe("changed");
    expect(montageState({ ...m1, entry: { ...m1.entry, marks: { in: 1, action: 2, out: 3 } } })).toBe("changed");
    // A new plan without this clip: its montage cut is stale.
    const next = { ...withCut, plan: "newer" };
    expect(staleMontageCuts(next).map((c) => c.file)).toEqual([m.file]);
    expect(staleMontageCuts(withCut)).toEqual([]);
  });

  it("finished montage cuts: only on the clip they were cut from, newer replaces older, saved and read back", () => {
    const e0 = clip("a.mp4");
    const f = { output: "M\01 – a.mp4", size: 1, modified: 2, sig: "s", at: 10, start: 7.5, source: { size: 1000, modified: 5000 } };
    expect(applyMontageFinished(e0, f).montageCut).toEqual({ output: "M\01 – a.mp4", size: 1, modified: 2, sig: "s", at: 10, start: 7.5 });
    expect(applyMontageFinished({ ...e0, size: 999 }, f).montageCut).toBeNull();
    const newer = applyMontageFinished(e0, { ...f, at: 20, output: "M\02 – a.mp4" });
    expect(applyMontageFinished(newer, f).montageCut!.output).toBe("M\02 – a.mp4");
    const saved = readProject(JSON.parse(JSON.stringify({ ...project(), clips: [newer] })), "D:\Xbox");
    expect(saved.clips[0].montageCut).toEqual(newer.montageCut);
    expect(saved.plan).toBe(PKG);
  });
});

describe("Maybe clips on Process (docs/20 C)", () => {
  const cutDone = (over: Partial<ClipEntry> = {}) => ({ output: "X\Maybe\a.mp4", outputRev: 0, rev: 0, outputSig: null, ...over });
  const maybes = [
    clip("m1.mp4", { status: "maybe" }),
    clip("m2.mp4", { status: "maybe", ...cutDone() }), // already cut
    clip("m3.mp4", { status: "maybe" }), // in the queue right now
    clip("m4.mp4", { status: "maybe", ...cutDone({ rev: 1 }) }), // cut, then changed: can be cut again
    clip("k1.mp4", { status: "keep" }),
  ];

  it("item 14: the warning counts every Maybe and says why some can't be cut", () => {
    const b = maybeBreakdown(maybes, () => undefined, (f) => f === "m3.mp4");
    expect(b.total).toBe(4);
    expect(b.canCut.map((c) => c.file)).toEqual(["m1.mp4", "m4.mp4"]);
    expect([b.done, b.queued]).toEqual([1, 1]);
    expect(maybeText(b)).toBe("2 of 4 Maybe clips can be cut; 1 is already cut, 1 is in the queue.");
    expect(maybeText(maybeBreakdown([maybes[0], maybes[3]], () => undefined, () => false))).toBe("2 clips are still Maybe.");
    // A deleted cut can be cut again.
    expect(maybeBreakdown([maybes[1]], () => "gone", () => false).canCut).toHaveLength(1);
  });

  it("a Maybe cut stays Maybe; once the clip is Keep, its cut in Maybe\ is cut again into the output folder", () => {
    const m = clip("a.mp4", { status: "maybe", ...cutDone(), outputMaybe: true });
    expect(needsMaybeCut(m)).toBe(false);
    expect(needsCut(m)).toBe(false);
    expect(needsCut({ ...m, status: "keep" })).toBe(true);
    expect(needsCut({ ...m, status: "keep", outputMaybe: false })).toBe(false);
    expect(applyFinished(clip("a.mp4", { rev: 0 }), { rev: 0, output: "X\Maybe\a.mp4", size: 1, modified: 2, sig: null, start: 0, duration: 1, maybe: true }).outputMaybe).toBe(true);
  });
});

describe("Montage list.txt (R4 C, owner 2026-12-05)", () => {
  const when = new Date(2026, 11, 5, 14, 20);
  const piece = (rank: number, over: Partial<Parameters<typeof montageListText>[0]["pieces"][number]> = {}) => ({
    rank,
    total: 3,
    role: "build",
    original: `rec${rank}.mp4`,
    marks: { in: 42.79, action: 46.75, out: 52.5 },
    cut: { state: "done" as const, name: `0${rank} – Halo – cut.mp4`, start: 37.79 },
    ...over,
  });

  it("names the folder, every piece, its original and IN / OUT / ACTION, and where IN is in the cut", () => {
    const text = montageListText({ folder: "C:\\Tools\\SpicySpleenTest\\xbox-r3", when, pieces: [piece(1, { role: "opener" }), piece(2), piece(3, { role: "closer" })] });
    const lines = text.split("\r\n");
    expect(lines[0]).toBe("Montage list · xbox-r3 · 2026-12-05 14:20 · 3 pieces");
    expect(lines[1]).toBe("Originals: C:\\Tools\\SpicySpleenTest\\xbox-r3");
    expect(lines[2]).toContain("times in the original recording");
    expect(lines.slice(4, 8)).toEqual([
      "01  opener · 01 – Halo – cut.mp4",
      "    original  rec1.mp4 · IN 0:42.79 · OUT 0:52.50 · ACTION 0:46.75",
      "    IN is at 0:05.00 in this file (the file starts at 0:37.79 in the original)",
      "",
    ]);
    expect(text).toContain("03  closer · 03 – Halo – cut.mp4");
    expect(text).not.toMatch(/[^\r]\n/); // Windows line ends only
  });

  it("says which pieces are being cut, out of date or not cut yet", () => {
    const text = montageListText({
      folder: "D:\\Xbox",
      when,
      pieces: [
        piece(1, { cut: { state: "queued", name: "01 – a.mp4", start: 40 } }),
        piece(2, { cut: { state: "changed", name: "02 – b.mp4", start: 40 } }),
        piece(3, { role: "", cut: { state: "none", name: null, start: null } }),
      ],
    });
    expect(text).toContain("01  build · 01 – a.mp4 (being cut)\r\n");
    expect(text).toContain("    IN is at 0:02.79 in this file");
    expect(text).toContain("02  build · 02 – b.mp4 (out of date: cut the montage again)\r\n    original  rec2.mp4");
    expect(text).toContain("03  (not cut yet)\r\n    original  rec3.mp4");
    // Only the cut being made says where IN is (an out-of-date or missing cut doesn't).
    expect(text.match(/IN is at/g)).toHaveLength(1);
  });

  it("leaves out what isn't known: no ACTION, no start (cut before starts were kept), no marks", () => {
    const text = montageListText({
      folder: "D:\\Xbox\\",
      when,
      pieces: [piece(1, { total: 1, marks: { in: 3, action: null, out: 9 }, cut: { state: "done", name: "01 – a.mp4", start: null } }), piece(2, { total: 1, marks: null })],
    });
    expect(text).toContain("Montage list · Xbox · 2026-12-05 14:20 · 2 pieces");
    expect(text).toContain("    original  rec1.mp4 · IN 0:03.00 · OUT 0:09.00\r\n");
    expect(text).toContain("    original  rec2.mp4 · not marked (whole clip)\r\n");
    expect(text).not.toContain("IN is at");
  });

  it("a long clip: minutes, and IN never before the file's start", () => {
    const text = montageListText({ folder: "D:\\X", when, pieces: [piece(1, { total: 1, marks: { in: 125.5, action: 130, out: 140.25 }, cut: { state: "done", name: "x.mp4", start: 126 } })] });
    expect(text).toContain("IN 2:05.50 · OUT 2:20.25 · ACTION 2:10.00");
    expect(text).toContain("IN is at 0:00.00 in this file");
  });
});

describe("a montage cut remembers where it starts (for Montage list.txt)", () => {
  it("reads start back, and null for cuts made before it was kept", () => {
    const base = { output: "D:\\Xbox\\Clip Cutter\\Montage\\01 – a.mp4", size: 1, modified: 2, sig: "s", at: 3 };
    const p = readProject({ clips: [{ ...newEntry("a.mp4", 1, 2), montageCut: { ...base, start: 12.5 } }, { ...newEntry("b.mp4", 1, 2), montageCut: base }] }, "D:\\Xbox");
    expect(p.clips[0].montageCut?.start).toBe(12.5);
    expect(p.clips[1].montageCut?.start).toBeNull();
  });
});
