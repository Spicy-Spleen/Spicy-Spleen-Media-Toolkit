// Clip Cutter R4 step B1 (docs/24 B items 9-13): moments.
import { describe, expect, it } from "vitest";
import { buildManifest, buildReadme, frameGeometry, MOMENT_PAIR, offsetText, SHEET_COLORS, sheetLayout, sheetPages, sheetTimes, type ExportClip, type ExportInfo } from "./aiExport";
import { montageListText } from "./montage";
import { addMoment, aiItemsShown, insideCut, MAX_MOMENTS, momentText, moveMoment, readMoments, removeMoment, type Moment } from "./moments";
import { cutSig, hasWork, newEntry, readProject } from "./project";

const clock = (t: number) => `${Math.floor(t / 60)}:${(t % 60).toFixed(2).padStart(5, "0")}`;

describe("adding, moving and removing moments", () => {
  it("added in time order, inside the recording, word tidied and kept short; at most 8", () => {
    let list: Moment[] = [];
    list = addMoment(list, 37.7, "  stun ", 60);
    list = addMoment(list, 32.1, "orbital", 60);
    list = addMoment(list, 75, "", 60);
    list = addMoment(list, -3, "a very long word that goes on and on", 60);
    expect(list).toEqual([
      { t: 0, word: "a very long word that go" },
      { t: 32.1, word: "orbital" },
      { t: 37.7, word: "stun" },
      { t: 60, word: "" },
    ]);
    let full: Moment[] = [];
    for (let i = 0; i < 10; i++) full = addMoment(full, i, "", 60);
    expect(full).toHaveLength(MAX_MOMENTS);
  });
  it("moved (re-sorted, kept inside) and removed", () => {
    const list = [
      { t: 10, word: "a" },
      { t: 20, word: "b" },
    ];
    expect(moveMoment(list, 0, 25.12345, 60)).toEqual([
      { t: 20, word: "b" },
      { t: 25.123, word: "a" },
    ]);
    expect(moveMoment(list, 1, 99, 30)[1]).toEqual({ t: 30, word: "b" });
    expect(moveMoment(list, 5, 1, 60)).toBe(list);
    expect(removeMoment(list, 0)).toEqual([{ t: 20, word: "b" }]);
  });
  it("inside the cut or not; text; read back from the project (broken ones dropped)", () => {
    expect(insideCut({ t: 10, word: "" }, { in: 10, out: 20 })).toBe(true);
    expect(insideCut({ t: 20.004, word: "" }, { in: 10, out: 20 })).toBe(true);
    expect(insideCut({ t: 21, word: "" }, { in: 10, out: 20 })).toBe(false);
    expect(momentText({ t: 33.8, word: "orbital" }, clock)).toBe("orbital 0:33.80");
    expect(momentText({ t: 33.8, word: "" }, clock)).toBe("moment 0:33.80");
    expect(readMoments([{ t: 5, word: "b" }, { t: "x" }, { t: -1 }, null, { t: 2 }])).toEqual([
      { t: 2, word: "" },
      { t: 5, word: "b" },
    ]);
    expect(readMoments("nope")).toEqual([]);
  });
  it("saved with the clip; a clip with only moments counts as worked on; moments never change the cut", () => {
    const e = { ...newEntry("a.mp4", 1, 2), moments: [{ t: 3, word: "stun" }] };
    const back = readProject(JSON.parse(JSON.stringify({ clips: [e] })), "D:\\Xbox");
    expect(back.clips[0].moments).toEqual([{ t: 3, word: "stun" }]);
    expect(readProject({ clips: [newEntry("b.mp4", 1, 2)] }, "D:\\Xbox").clips[0].moments).toEqual([]);
    expect(hasWork(e)).toBe(true);
    expect(cutSig(e)).toBe(cutSig({ ...e, moments: [] }));
  });
});

describe("moments on the AI sheets", () => {
  const marks = { in: 30, action: 36, out: 40 };
  it("a frame pair per moment (−0.5 / +0.5 s), on top of the usual frames; outside IN-OUT counts as outside", () => {
    const plain = sheetTimes(marks, 60);
    const withM = sheetTimes(marks, 60, [
      { t: 33, word: "stun" },
      { t: 50, word: "orbital" },
    ]);
    expect(withM).toHaveLength(plain.length + 4);
    const mf = withM.filter((f) => f.moment);
    expect(mf.map((f) => [f.t, f.moment!.word, f.moment!.offset, f.context])).toEqual([
      [32.5, "stun", -0.5, false],
      [33.5, "stun", 0.5, false],
      [49.5, "orbital", -0.5, true],
      [50.5, "orbital", 0.5, true],
    ]);
    expect(MOMENT_PAIR).toEqual([-0.5, 0.5]);
    expect(withM.map((f) => f.t)).toEqual([...withM.map((f) => f.t)].sort((a, b) => a - b));
  });
  it("a moment frame right on a frame already there labels that frame (no second, same picture)", () => {
    const withM = sheetTimes(marks, 60, [{ t: 36, word: "kill" }]); // ACTION's pair is at 35.5 / 36.5
    expect(withM).toHaveLength(sheetTimes(marks, 60).length);
    const near = withM.filter((f) => f.moment);
    expect(near.map((f) => [f.t, f.mark])).toEqual([
      [35.5, "action"],
      [36.5, "action"],
    ]);
    // On a frame that is already ACTION's, the ACTION label stays.
    expect(offsetText(near[0])).toBe("ACTION −0.5 s");
  });
  it("labels: ★ word ±0.5 s, and outside your cut", () => {
    expect(offsetText({ t: 32.5, offset: -3.5, context: false, mark: null, moment: { word: "stun", offset: -0.5 } })).toBe("★ stun −0.5 s");
    expect(offsetText({ t: 50.5, offset: 14.5, context: true, mark: null, moment: { word: "", offset: 0.5 } })).toBe("★ moment +0.5 s · outside cut");
  });
  it("layout: moment frames are never darkened, their label is yellow, yellow marks on the bar", () => {
    const geom = frameGeometry(1920, 1080, "detailed", null);
    const frames = sheetTimes(marks, 60, [{ t: 50, word: "orbital" }]);
    const moments = [{ t: 50, word: "orbital" }];
    const l = sheetLayout({ geom, title: "T", note: "N", frames, marks, durationSec: 60, moments });
    const dims = l.ops.filter((o) => o.kind === "rect" && o.color === SHEET_COLORS.dim).length;
    const contextFrames = frames.filter((f) => f.context && !f.moment).length;
    expect(dims).toBe(contextFrames);
    expect(l.ops.filter((o) => o.kind === "text" && o.color === SHEET_COLORS.moment).map((o) => (o.kind === "text" ? o.text : ""))).toEqual(["★ orbital −0.5 s · outside cut", "★ orbital +0.5 s · outside cut"]);
    expect(l.ops.filter((o) => o.kind === "rect" && o.color === SHEET_COLORS.moment)).toHaveLength(1);
    // Many moments: the sheet splits rather than shrinks.
    const many = sheetTimes({ in: 0, action: 30, out: 60 }, 60, [5, 12, 19, 26, 40, 47, 54, 58].map((t) => ({ t, word: "x" })));
    expect(sheetPages({ geom, title: "T", note: "N", frames: many, marks: { in: 0, action: 30, out: 60 }, durationSec: 60 }, "CLIP_001").length).toBeGreaterThan(1);
  });
});

describe("moments in the AI package and Montage list.txt", () => {
  const info: ExportInfo = {
    packageId: "_AI_Package 2026-12-05 21-00-00",
    exportedAt: new Date(2026, 11, 5, 21, 0, 0),
    folder: "D:\\Xbox",
    brief: "",
    size: "detailed",
    boxGames: [],
    include: "none",
    gameNotes: {},
    pdfs: [],
    notReviewed: [],
  };
  const clip = {
    id: "CLIP_013",
    file: "a.mp4",
    path: "D:\\Xbox\\a.mp4",
    size: 1,
    modified: 0,
    game: "Predecessor",
    recorded: "2026-12-01 10:00:00",
    fromXbox: true,
    status: "keep",
    label: "",
    tags: [],
    note: "",
    marks: { in: 30, action: 36, out: 40 },
    actionChecked: true,
    durationSec: 60,
    fps: 60,
    width: 1920,
    height: 1080,
    codec: "h264",
    hdr: false,
    audio: true,
    loudMoments: [],
    moments: [
      { t: 32.1, word: "orbital" },
      { t: 42.7, word: "orbital" },
    ],
    cut: { state: "none", file: null, includedAs: null, notIncluded: null, start: null, duration: null, estimated: false },
    sheets: ["sheets/CLIP_013.jpg"],
    frames: [
      { t: 31.6, offset: -4.4, context: false, mark: null, moment: { word: "orbital", offset: -0.5 }, sheet: "sheets/CLIP_013.jpg" },
      { t: 36, offset: 0, context: false, mark: "action", sheet: "sheets/CLIP_013.jpg" },
    ],
    pdf: null,
    problem: null,
  } as ExportClip;

  it("manifest: moments with inside_cut, moment frames, and what moments mean", () => {
    const m = buildManifest(info, [clip]) as { moments_meaning: string; sheet_layout: Record<string, string>; clips: { moments: unknown; sheet_frames: Record<string, unknown>[] }[] };
    expect(m.clips[0].moments).toEqual([
      { t: 32.1, word: "orbital", inside_cut: true },
      { t: 42.7, word: "orbital", inside_cut: false },
    ]);
    expect(m.clips[0].sheet_frames[0]).toMatchObject({ moment: "orbital", offset_from_moment_sec: -0.5 });
    expect(m.clips[0].sheet_frames[1]).not.toHaveProperty("moment");
    expect(m.moments_meaning).toContain("inside_cut false");
    expect(m.sheet_layout.moment_frames).toContain("yellow star");
  });
  it("README: what moments are, and a Moments column only when a clip has some", () => {
    const r = buildReadme(info, [clip]);
    expect(r).toContain("- **Moments** (★ in yellow on the sheets");
    expect(r).toContain("| ACTION | Moments | Sheet | Cut |");
    expect(r).toContain("| orbital 0:32.10, orbital 0:42.70 (outside) |");
    const none = buildReadme(info, [{ ...clip, moments: [] }]);
    expect(none).not.toContain("Moments");
  });
  it("Montage list.txt: a moments line per piece, outside the cut said", () => {
    const text = montageListText({
      folder: "D:\\Xbox",
      when: new Date(2026, 11, 5, 21, 0),
      pieces: [{ rank: 1, total: 1, role: "peak", original: "a.mp4", marks: { in: 30, action: 36, out: 40 }, cut: { state: "none", name: null, start: null }, moments: clip.moments }],
    });
    expect(text).toContain("    moments  orbital 0:32.10 · orbital 0:42.70 (outside the cut)\r\n");
  });
});

describe("AI items start hidden (owner 2026-12-05)", () => {
  const plain = { moments: [] as Moment[], suggestion: null };
  it("hidden in a folder with no moments and no AI plan, until AI Assist is opened", () => {
    expect(aiItemsShown([], false)).toBe(false);
    expect(aiItemsShown([plain, { moments: [] }], false)).toBe(false);
    expect(aiItemsShown([plain], true)).toBe(true);
  });
  it("shown when the folder already has a moment or an imported AI plan", () => {
    expect(aiItemsShown([plain, { moments: [{ t: 3, word: "stun" }], suggestion: null }], false)).toBe(true);
    expect(aiItemsShown([plain, { moments: [], suggestion: { role: "skip" } }], false)).toBe(true);
  });
});
