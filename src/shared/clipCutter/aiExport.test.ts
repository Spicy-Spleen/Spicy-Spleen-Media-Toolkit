import { describe, expect, it } from "vitest";
import {
  NOTES_MANIFEST,
  textWidth,
  clockText,
  actionChecked,
  askFirst,
  DICTATION_TEXT,
  FULL_RECORDINGS,
  TRIM_RULE,
  assignClipIds,
  boxFor,
  buildManifest,
  buildReadme,
  clampBox,
  DEFAULT_KILL_FEED_BOX,
  exportable,
  frameArgs,
  frameGeometry,
  notIncludedReason,
  offsetText,
  packageName,
  readBoxes,
  sheetLayout,
  MAX_SHEET_SIDE,
  SHEET_COLORS,
  sheetFrameCount,
  sheetPages,
  sheetTimes,
  withBox,
  type ExportClip,
  type ExportInfo,
  notReviewedBox,
  notReviewedClips,
  notReviewedLine,
} from "./aiExport";
import { newEntry, readProject, readSettings, type ClipStatus } from "./project";

describe("sheet timing (owner 2026-12-04: the whole kept part, two frames at ACTION, a little context)", () => {
  it("short kept part: 6 frames, IN and OUT, ACTION ±0.5 s, one context frame after OUT, the biggest gap filled", () => {
    const f = sheetTimes({ in: 31.6, action: 36.88, out: 40.88 }, 59.5);
    expect(f.map((x) => x.t)).toEqual([31.6, 33.99, 36.38, 37.38, 40.88, 42.88]);
    expect(f.map((x) => x.mark)).toEqual(["in", null, "action", "action", "out", null]);
    expect(f.map((x) => x.context)).toEqual([false, false, false, false, false, true]);
    expect(f.map(offsetText)).toEqual(["IN · ACTION −5.3 s", "ACTION −2.9 s", "ACTION −0.5 s", "ACTION +0.5 s", "OUT · ACTION +4 s", "context · ACTION +6 s"]);
  });
  it("the Grok test (CLIP_004 kept to 52.4 s, last frame was 43.75): now frames reach OUT and past it, no big gaps", () => {
    const m = { in: 27.528, action: 37.75, out: 52.423 };
    const f = sheetTimes(m, 59.493);
    expect(sheetFrameCount(m)).toBe(12); // 24.9 s kept: two extra rows
    expect(f).toHaveLength(12);
    expect(f.some((x) => x.mark === "out" && x.t === 52.42)).toBe(true);
    expect(f[f.length - 1]).toMatchObject({ t: 54.42, context: true });
    expect(f[0]).toMatchObject({ t: 25.53, context: true }); // context before IN on big sheets
    const inside = f.filter((x) => !x.context).map((x) => x.t);
    const gaps = inside.slice(1).map((t, i) => t - inside[i]);
    expect(Math.max(...gaps)).toBeLessThan(3.6);
    expect(f.filter((x) => x.mark === "action").map((x) => x.t)).toEqual([37.25, 38.25]);
  });
  it("rows grow with the kept length: 6 up to 12 s, 9 up to 24 s, 12 above", () => {
    expect([10, 12, 12.1, 24, 30].map((k) => sheetFrameCount({ in: 5, action: 8, out: 5 + k }))).toEqual([6, 6, 9, 9, 12]);
    expect(sheetTimes({ in: 5, action: 12, out: 25 }, 60)).toHaveLength(9);
  });
  it("ACTION outside the kept part: its frames are context; near the clip's ends frames stay inside the clip", () => {
    const f = sheetTimes({ in: 10, action: 25, out: 18 }, 60);
    expect(f.filter((x) => x.mark === "action").every((x) => x.context)).toBe(true);
    expect(sheetTimes({ in: 0, action: 2, out: 59.4 }, 59.4).every((x) => x.t >= 0 && x.t <= 59.35)).toBe(true);
    // OUT at the very end: no context frame after it.
    const end = sheetTimes({ in: 50, action: 55, out: 59.4 }, 59.4);
    expect(end.some((x) => x.context)).toBe(false);
    expect(end[end.length - 1].t).toBe(59.35);
  });
  it("no ACTION: IN, OUT, context, the rest spread evenly; no offsets", () => {
    const f = sheetTimes({ in: 10, action: null, out: 22 }, 60);
    expect(f.map((x) => x.t)).toEqual([10, 13, 16, 19, 22, 24]);
    expect(f.every((x) => x.offset === null)).toBe(true);
    expect(offsetText(f[0])).toBe("IN");
    expect(offsetText(f[5])).toBe("context");
  });
  it("real-app check: the IN / OUT frames never count as context when rounding puts them a hair outside", () => {
    const f = sheetTimes({ in: 29.563, action: 38.2, out: 38.075 + 4 }, 59.5);
    expect(f.find((x) => x.mark === "in")).toMatchObject({ t: 29.56, context: false });
    expect(f.find((x) => x.mark === "out")).toMatchObject({ t: 42.08, context: false });
  });
  it("real-app check: spare frames shared out evenly (40 s kept, ACTION at 30: no 7 s hole)", () => {
    const f = sheetTimes({ in: 0, action: 30, out: 40 }, 60);
    const inside = f.filter((x) => !x.context).map((x) => x.t);
    const gaps = inside.slice(1).map((t, i) => t - inside[i]);
    expect(f).toHaveLength(12);
    expect(Math.max(...gaps)).toBeLessThan(5);
  });
  it("a very short kept part never repeats the same moment", () => {
    const f = sheetTimes({ in: 10, action: 10.5, out: 11 }, 60);
    const ts = f.map((x) => x.t);
    expect(ts.every((t, i) => i === 0 || t - ts[i - 1] >= 0.4)).toBe(true);
  });
});

describe("kill-feed box per game", () => {
  it("saved once per game by name, kept inside the frame", () => {
    let boxes = withBox({}, " Predecessor ", DEFAULT_KILL_FEED_BOX);
    expect(boxFor(boxes, "predecessor")).toEqual(clampBox(DEFAULT_KILL_FEED_BOX));
    expect(boxFor(boxes, "Halo Infinite")).toBeNull();
    boxes = withBox(boxes, "Halo Infinite", { x: 0.9, y: -1, w: 0.5, h: 0.001 });
    expect(boxFor(boxes, "HALO INFINITE")).toEqual({ x: 0.5, y: 0, w: 0.5, h: 0.03 });
    expect(boxFor(withBox(boxes, "predecessor", null), "Predecessor")).toBeNull();
    expect(readBoxes({ Predecessor: { x: 0.01, y: 0.1, w: 0.1, h: 0.2 }, bad: { x: "1" }, n: null })).toEqual({ predecessor: { x: 0.01, y: 0.1, w: 0.1, h: 0.2 } });
    expect(readSettings({}).killFeedBoxes).toEqual({});
  });
  it("geometry: uncropped without a box; crop + 0.8x inset (Detailed, 1080p) with one", () => {
    expect(frameGeometry(1920, 1080, "detailed", null)).toEqual({ tileW: 500, tileH: 282, insetW: 0, insetH: 0, crop: false, box: null });
    const g = frameGeometry(1920, 1080, "detailed", DEFAULT_KILL_FEED_BOX);
    expect(g).toMatchObject({ tileW: 500, tileH: 282, crop: true, box: { x: 20, y: 128, w: 220, h: 210 }, insetW: 176, insetH: 168 });
    // Standard: smaller inset, same proportions; a 4K source: same size as from 1080p.
    expect(frameGeometry(1920, 1080, "standard", DEFAULT_KILL_FEED_BOX)).toMatchObject({ tileW: 320, insetW: 112, insetH: 108 });
    expect(frameGeometry(3840, 2160, "detailed", DEFAULT_KILL_FEED_BOX)).toMatchObject({ insetW: 176, insetH: 168 });
    // A huge box never takes more than half the tile's width.
    expect(frameGeometry(1920, 1080, "detailed", { x: 0, y: 0, w: 1, h: 1 }).insetW).toBeLessThanOrEqual(250);
  });
  it("FFmpeg: frame at the time, tile (+ inset cut from the full frame) as one JPEG on stdout", () => {
    const a = frameArgs("C:\\c.mp4", 36.38, frameGeometry(1920, 1080, "detailed", DEFAULT_KILL_FEED_BOX));
    expect(a.slice(0, 7)).toEqual(["-hide_banner", "-v", "error", "-ss", "36.38", "-i", "C:\\c.mp4"]);
    const filter = a[a.indexOf("-filter_complex") + 1];
    expect(filter).toContain("crop=iw*0.8:ih*0.8:iw*0.1");
    expect(filter).toContain("crop=220:210:20:128,scale=176:168");
    expect(filter).toContain("pad=500:168:0:0:black");
    expect(a.slice(-6)).toEqual(["-q:v", "3", "-f", "image2pipe", "-c:v", "mjpeg", "pipe:1"].slice(-6));
    expect(frameArgs("x.mp4", 1, frameGeometry(1280, 720, "standard", null))).toContain("[0:V:0]scale=320:180,setsar=1[out]");
  });
});

describe("sheet layout", () => {
  it("3 x 2 tiles, time under each frame, inset in the strip, context frames darkened", () => {
    const geom = frameGeometry(1920, 1080, "detailed", DEFAULT_KILL_FEED_BOX);
    const marks = { in: 31.6, action: 36.88, out: 40.88 };
    const frames = sheetTimes(marks, 59.5);
    const l = sheetLayout({ geom, title: "CLIP_003 · Predecessor · 2026-11-29 23:33:22", note: "ACTION 0:36.88", frames, marks, durationSec: 59.5 });
    expect(l.width).toBe(3 * 500 + 4 * 4);
    const images = l.ops.filter((o) => o.kind === "image");
    expect(images).toHaveLength(12); // 6 frames + 6 insets
    const texts = l.ops.filter((o) => o.kind === "text").map((o) => (o.kind === "text" ? o.text : ""));
    expect(texts).toContain("0:31.60");
    expect(texts).toContain("context · ACTION +6 s");
    // Every time label is below its frame (never on the picture: docs/18).
    const first = images[0];
    const time = l.ops.find((o) => o.kind === "text" && o.text === "0:31.60");
    expect(time && time.kind === "text" && first.kind === "image" && time.y > first.y + first.h).toBe(true);
    expect(l.ops.filter((o) => o.kind === "rect" && o.color.startsWith("rgba"))).toHaveLength(1); // one context frame
    expect(l.height).toBeGreaterThan(2 * (282 + 168));
  });
  it("owner 2026-12-22: ACTION near an edge keeps its label inside the bar; the clip length is hidden when they'd overlap", () => {
    const geom = frameGeometry(1920, 1080, "detailed", null);
    const bar = (marks: { in: number; action: number; out: number }, d: number) => {
      const l = sheetLayout({ geom, title: "T", note: "N", frames: sheetTimes(marks, d), marks, durationSec: d });
      const texts = l.ops.filter((o): o is Extract<typeof o, { kind: "text" }> => o.kind === "text");
      return { l, action: texts.find((o) => o.text.startsWith("ACTION "))!, length: texts.find((o) => o.text === clockText(d)) };
    };
    const right = (o: { x: number; align?: string; text: string; size: number; bold: boolean }) => (o.align === "right" ? o.x : o.align === "center" ? o.x + textWidth(o.text, o.size, o.bold) / 2 : o.x + textWidth(o.text, o.size, o.bold));
    const left = (o: { x: number; align?: string; text: string; size: number; bold: boolean }) => (o.align === "left" || !o.align ? o.x : o.align === "center" ? o.x - textWidth(o.text, o.size, o.bold) / 2 : o.x - textWidth(o.text, o.size, o.bold));
    // CLIP_043 in the 18-13-16 package: ACTION 0:59.00 of 0:59.30.
    const late = bar({ in: 45.846, action: 59, out: 59.226 }, 59.3);
    expect(late.action.align).toBe("right");
    expect(right(late.action)).toBeLessThanOrEqual(late.l.width - 12);
    expect(late.length).toBeUndefined();
    // ACTION near the start: left-aligned at the bar's start, the length still shown.
    const early = bar({ in: 0.05, action: 0.4, out: 10 }, 60);
    expect(early.action.align).toBe("left");
    expect(left(early.action)).toBeGreaterThanOrEqual(12);
    expect(early.length).toBeDefined();
    // In the middle: centred on ACTION, the length shown.
    const mid = bar({ in: 20, action: 30, out: 40 }, 60);
    expect(mid.action.align).toBe("center");
    expect(mid.length).toBeDefined();
  });
  it("the IN → ACTION → OUT bar under the header: kept part, a tick per frame, ACTION marked, above the frames", () => {
    const geom = frameGeometry(1920, 1080, "detailed", null);
    const marks = { in: 30, action: 45, out: 50 };
    const frames = sheetTimes(marks, 60);
    const l = sheetLayout({ geom, title: "T", note: "N", frames, marks, durationSec: 60 });
    const texts = l.ops.flatMap((o) => (o.kind === "text" ? [o] : []));
    const action = texts.find((t) => t.text === "ACTION 0:45.00")!;
    const inLabel = texts.find((t) => t.text === "IN 0:30.00")!;
    const outLabel = texts.find((t) => t.text === "OUT 0:50.00")!;
    expect(action.align).toBe("center");
    expect(outLabel.align).toBe("right");
    // Positions along the bar follow time: IN at 50 %, ACTION at 75 %, OUT at 83 % of the bar.
    const x0 = 12;
    const w = l.width - 24;
    expect(Math.abs(inLabel.x - (x0 + 0.5 * w))).toBeLessThanOrEqual(1);
    expect(Math.abs(action.x - (x0 + 0.75 * w))).toBeLessThanOrEqual(1);
    const kept = l.ops.find((o) => o.kind === "rect" && o.color === "#2ec5ff" && o.h < 20)!;
    expect(kept.kind === "rect" && Math.abs(kept.w - (w * 20) / 60)).toBeLessThanOrEqual(1);
    const ticks = l.ops.filter((o) => o.kind === "rect" && o.w === 2);
    expect(ticks).toHaveLength(frames.length);
    const firstImage = l.ops.find((o) => o.kind === "image")!;
    expect(texts.filter((t) => /^(IN|OUT) \d/.test(t.text)).every((t) => firstImage.kind === "image" && t.y < firstImage.y)).toBe(true);
    // A 12-frame sheet has 4 rows.
    const big = sheetTimes({ in: 5, action: 20, out: 40 }, 60);
    const l4 = sheetLayout({ geom, title: "T", note: "N", frames: big, marks: { in: 5, action: 20, out: 40 }, durationSec: 60 });
    expect(new Set(l4.ops.filter((o) => o.kind === "image").map((o) => o.y)).size).toBe(4);
  });
});

describe("sheet size: never over what an AI takes unshrunk (1,568 px), split instead", () => {
  const spec = (box: boolean, size: "detailed" | "standard", kept: number) => {
    const marks = { in: 5, action: 8, out: 5 + kept };
    return { geom: frameGeometry(1920, 1080, size, box ? DEFAULT_KILL_FEED_BOX : null), title: "CLIP_001 · Predecessor", note: "N", frames: sheetTimes(marks, 60), marks, durationSec: 60 };
  };
  const side = (p: { spec: Parameters<typeof sheetLayout>[0] }) => { const l = sheetLayout(p.spec); return Math.max(l.width, l.height); };
  it("6 and 9 frames: one sheet (Detailed with a box: 1516 x 1048 and 1516 x 1510)", () => {
    for (const kept of [10, 20]) {
      const pages = sheetPages(spec(true, "detailed", kept), "CLIP_001");
      expect(pages.map((p) => p.file)).toEqual(["CLIP_001.jpg"]);
      expect(side(pages[0])).toBeLessThanOrEqual(MAX_SHEET_SIDE);
      expect(pages[0].spec.title).toBe("CLIP_001 · Predecessor");
    }
  });
  it("12 frames Detailed (1516 x 1972 with a box, 1580 without): two sheets of 6, a then b, time order", () => {
    for (const box of [true, false]) {
      const sp = spec(box, "detailed", 40);
      expect(Math.max(sheetLayout(sp).width, sheetLayout(sp).height)).toBeGreaterThan(MAX_SHEET_SIDE);
      const pages = sheetPages(sp, "CLIP_001");
      expect(pages.map((p) => p.file)).toEqual(["CLIP_001a.jpg", "CLIP_001b.jpg"]);
      expect(pages.map((p) => p.from)).toEqual([0, 6]);
      expect(pages.map((p) => p.spec.frames.length)).toEqual([6, 6]);
      expect([...pages[0].spec.frames, ...pages[1].spec.frames]).toEqual(sp.frames);
      expect(pages.every((p) => side(p) <= MAX_SHEET_SIDE)).toBe(true);
      expect(pages[1].spec.title).toBe("CLIP_001 · Predecessor · sheet b of 2");
      // Each part's bar still shows the other part's frames (dim), so you see where it sits.
      expect(pages[0].spec.otherFrames).toEqual(pages[1].spec.frames);
      const dim = sheetLayout(pages[0].spec).ops.filter((o) => o.kind === "rect" && o.color === SHEET_COLORS.other);
      expect(dim).toHaveLength(6);
    }
  });
  it("Standard sheets always fit in one", () => {
    expect(sheetPages(spec(true, "standard", 40), "CLIP_002").map((p) => p.file)).toEqual(["CLIP_002.jpg"]);
  });
});

describe("which clips, IDs, ACTION checked", () => {
  it("Keep + Maybe (+ unreviewed when asked); never Reject", () => {
    expect(["keep", "maybe", "unreviewed", "reject"].map((s) => exportable(s as never, false))).toEqual([true, true, false, false]);
    expect(["keep", "maybe", "unreviewed", "reject"].map((s) => exportable(s as never, true))).toEqual([true, true, true, false]);
  });
  it("stable clip IDs: kept across exports, new clips get the next numbers", () => {
    const clips = [{ ...newEntry("a.mp4", 1, 1), clipId: 2 }, newEntry("b.mp4", 1, 1), newEntry("c.mp4", 1, 1)];
    expect(assignClipIds(clips, ["a.mp4", "b.mp4", "c.mp4"], 1)).toEqual({ ids: { "a.mp4": 2, "b.mp4": 3, "c.mp4": 4 }, next: 5 });
    expect(assignClipIds(clips, ["c.mp4"], 10)).toEqual({ ids: { "c.mp4": 10 }, next: 11 });
  });
  it("ACTION counts as checked when a person set it, or (old saves) it isn't where a guess put it", () => {
    const e = { ...newEntry("a.mp4", 1, 1), marks: { in: 0, action: 36.88, out: 50 } };
    expect(actionChecked(e, 36.88, 20)).toBe(false);
    expect(actionChecked(e, 40, 36.88)).toBe(false);
    expect(actionChecked(e, 40, 20)).toBe(true);
    expect(actionChecked({ ...e, actionSet: true }, 36.88, 36.88)).toBe(true);
    expect(actionChecked({ ...e, marks: { in: 0, action: null, out: 5 } }, null, null)).toBe(false);
  });
  it("docs/20 item 16: an old ACTION saved outside IN–OUT counts as not checked, even if a person set it", () => {
    const e = { ...newEntry("a.mp4", 1, 1), marks: { in: 10, action: 35, out: 30 }, actionSet: true };
    expect(actionChecked(e, 20, 20)).toBe(false);
    expect(actionChecked({ ...e, marks: { in: 10, action: 30, out: 30 } }, 20, 20)).toBe(true);
  });
});

describe("manifest and README", () => {
  const info: ExportInfo = {
    packageId: "_AI_Package 2026-12-04 21-05-33",
    exportedAt: new Date(2026, 11, 4, 21, 5, 33),
    folder: "D:\\Xbox",
    brief: "45 s hype montage, funny ending",
    size: "detailed",
    boxGames: ["Predecessor"],
    include: "none",
    gameNotes: { Predecessor: "Kill feed top-left; TRIPLE KILL banner comes ~1 s after the third kill." },
    pdfs: ["sheets_batch_01.pdf"],
    notReviewed: [],
  };
  const clip: ExportClip = {
    id: "CLIP_003",
    file: "Predecessor-2026_11_30-04_33_22.mp4",
    path: "D:\\Xbox\\Predecessor-2026_11_30-04_33_22.mp4",
    size: 135221058,
    modified: Date.UTC(2026, 10, 30, 4, 33, 26),
    game: "Predecessor",
    recorded: "2026-11-29 23:33:22",
    fromXbox: true,
    status: "keep",
    label: "tower | dive",
    tags: ["Kill", "Clutch"],
    note: "slow start",
    marks: { in: 31.6, action: 36.875, out: 40.875 },
    actionChecked: false,
    durationSec: 59.493,
    fps: 59.94006,
    width: 1920,
    height: 1080,
    codec: "h264",
    hdr: false,
    audio: true,
    loudMoments: [36.875, 22.4],
    cut: { state: "done", file: "D:\\Xbox\\Clip Cutter\\x.mp4", includedAs: null, notIncluded: null, start: 30.5, duration: 10.375, estimated: false },
    sheets: ["sheets/CLIP_003.jpg"],
    frames: sheetTimes({ in: 31.6, action: 36.875, out: 40.875 }, 59.493).map((f) => ({ ...f, sheet: "sheets/CLIP_003.jpg" })),
    pdf: "sheets_batch_01.pdf",
    problem: null,
  };
  it("docs/20 item 15: a long dictated note (450+ characters) goes into the manifest whole", () => {
    const note = "Triple kill at the tower, and I like how the ult lands right on the beat. ".repeat(7).trim();
    expect(note.length).toBeGreaterThan(450);
    const m = buildManifest(info, [{ ...clip, note }]) as { clips: { note: string }[] };
    expect(m.clips[0].note).toBe(note);
  });
  it("owner 2026-12-22 (docs/22): notes come first; README has each full note under its clip ID; no 'hints, not verified'", () => {
    const note = "Triple kill at the tower, and I like how the ult lands right on the beat. ".repeat(7).trim();
    const two = { ...clip, id: "CLIP_004", note: "Line one\nline two" };
    const none = { ...clip, id: "CLIP_005", note: "  " };
    const r = buildReadme(info, [{ ...clip, note }, two, none]);
    // The rule, in the owner's order: read first, trust it for what and why, sheets for the times, ask when they disagree.
    expect(r).toContain("## Read first: the owner's notes");
    expect(r).toContain("- **Read every note first**, before the sheets and the table.");
    expect(r).toContain("- **Trust a note for what happened and why the clip matters.**");
    expect(r).toContain("- **Use the sheets to find the exact times** (IN, ACTION, OUT)");
    expect(r).toContain("- **If a note and the sheets disagree**, put it in your questions (next section).");
    // Dictated notes: misheard words read by their meaning, quoted exactly as they are.
    expect(r).toContain(DICTATION_TEXT);
    expect(DICTATION_TEXT).toBe(
      'The notes may be dictated or typed, so some words may be misheard (example: "alts me" means "ults me": used an ultimate). Work out the meaning from the game and the sheets. When you quote a note, quote it exactly as it is; in your `label` and `reason`, use the corrected words (example: the note says "Michael", the character is Mako, so the label says Mako). A note that stops mid-sentence was cut off: use what is there.',
    );
    // Each clip's full note under its ID (nothing shortened), line breaks kept; clips without a note listed once.
    expect(r).toContain(`### CLIP_003\n\n> ${note}\n`);
    expect(r).toContain("### CLIP_004\n\n> Line one\n> line two\n");
    expect(r).not.toContain("### CLIP_005");
    expect(r).toContain("No note: CLIP_005.");
    // Before the brief, the times and the table; the work steps start with the notes.
    expect(r.indexOf("## The brief")).toBeLessThan(r.indexOf("## Read first: the owner's notes"));
    expect(r.indexOf("### CLIP_003")).toBeLessThan(r.indexOf("## The clips"));
    expect(r).toContain("1. Read the brief and every clip's note first");
    expect(r).not.toMatch(/hints|not verified/);
    // Manifest: the same rule, the old "hints" line gone.
    const m = buildManifest(info, [clip]) as Record<string, unknown>;
    expect(m.owner_notes).toBe(NOTES_MANIFEST);
    expect(NOTES_MANIFEST).toContain("Read the brief and every note first. Trust a note for what happened and why the clip matters; use the sheets to find the exact times.");
    expect(NOTES_MANIFEST).toContain('"alts me" means "ults me"');
    expect(NOTES_MANIFEST).toContain("When you quote a note, quote it exactly as it is; in your label and reason, use the corrected words");
    expect(m.hints).toBeUndefined();
    expect(JSON.stringify(m)).not.toMatch(/not verified/);
    // No notes at all: a one-line section.
    expect(buildReadme(info, [none])).toContain("No clip has a note in this package: work from the sheets, labels and tags.");
  });
  it("kill banners (game-neutral, owner 2026-12-05), what skip means, the optional AI label (in the example too)", () => {
    const r = buildReadme(info, [clip]);
    expect(r).toContain("- **Some games show a kill banner a moment after the kill; if one is cut off at OUT, extend OUT.**");
    expect(r).not.toMatch(/DOUBLE KILL|ACE/);
    expect(r).toContain('`skip` only means "not in this montage"; the clip itself stays.');
    expect(r).toContain("`label` (optional, for clips in the montage)");
    expect(r).toContain("Don't ask the owner for it");
    expect(r).toContain('"label": "tower dive double kill"');
  });
  it("manifest: schema version, stable ID, fingerprint, marks, everything the AI needs", () => {
    const m = buildManifest(info, [clip]) as { schema_version: number; package_id: string; brief: string; clips: Record<string, unknown>[]; local: { clip_folder: string; clips: Record<string, unknown> } };
    expect(m.schema_version).toBe(2);
    expect(m.package_id).toBe("_AI_Package 2026-12-04 21-05-33");
    expect(m.brief).toBe("45 s hype montage, funny ending");
    // Relative data first; absolute paths only in "local" (owner 2026-12-04).
    expect(JSON.stringify(m.clips)).not.toContain("D:");
    expect(m).not.toHaveProperty("local");
    expect(m.clips[0]).toMatchObject({
      clip_id: "CLIP_003",
      source: { file: clip.file, size_bytes: 135221058, modified: "2026-11-30T04:33:26.000Z" },
      status: "keep",
      label: "tower | dive",
      tags: ["Kill", "Clutch"],
      note: "slow start",
      in_sec: 31.6,
      action_sec: 36.875,
      out_sec: 40.875,
      kept_sec: 9.275,
      action_source: "loudest_sound",
      cut: { state: "done", included: false, included_as: null, not_included: null, cut_start_sec: 30.5, cut_duration_sec: 10.375 },
      fps: 59.94,
      resolution: "1920x1080",
      audio: true,
      loud_moments_sec: [36.875, 22.4],
      sheets: ["sheets/CLIP_003.jpg"],
    });
    expect((m.clips[0].sheet_frames as unknown[])[0]).toEqual({ time_sec: 31.6, offset_from_action_sec: -5.3, context: false, mark: "in", sheet: "sheets/CLIP_003.jpg" });
    expect(m.game_notes).toEqual({ Predecessor: "Kill feed top-left; TRIPLE KILL banner comes ~1 s after the third kill." });
    const user = buildManifest(info, [{ ...clip, actionChecked: true }, { ...clip, id: "CLIP_004", marks: { ...clip.marks, action: null } }]) as { clips: { action_source: unknown }[] };
    expect(user.clips.map((c) => c.action_source)).toEqual(["user", null]);
  });
  it("a cut that isn't included says why, in the manifest and the README", () => {
    const out = { ...clip, cut: { ...clip.cut, state: "changed" as const, start: null, duration: null, notIncluded: notIncludedReason("changed", true, "same") } };
    const m = buildManifest({ ...info, include: "cuts" }, [out]) as { clips: { cut: Record<string, unknown> }[] };
    expect(m.clips[0].cut).toMatchObject({ included: false, included_as: null, not_included: expect.stringContaining("out of date") });
    expect(buildReadme({ ...info, include: "cuts" }, [out])).toContain("not included: Changed since it was cut (out of date)");
    expect(notIncludedReason("done", true, "same")).toBeNull();
    expect(notIncludedReason("none", true, "gone")).toBe("Its cut was deleted or moved.");
    expect(notIncludedReason("none", false, undefined)).toBe("Not cut yet.");
  });
  it("README with cuts included: the two timelines and an FFmpeg example converted to the cut's time", () => {
    const inc = { ...clip, cut: { ...clip.cut, includedAs: "clips/CLIP_003 x.mp4" } };
    const r = buildReadme({ ...info, include: "cuts" }, [inc]);
    expect(r).toContain("Time in the cut = original time − cut_start_sec.");
    expect(r).toContain("Use times in the cut only for this; answer in original times.");
    expect(r).toContain('`ffmpeg -ss 6.375 -i "clips/CLIP_003 x.mp4" -frames:v 1 frame.jpg`');
    expect(r).toContain("`clips/CLIP_003 x.mp4` (starts at 0:30.50)");
    // Without the cuts: the sheets are all there is, and no cut-time line.
    expect(buildReadme(info, [clip])).toContain("No video is included: work from the sheets.");
    expect(buildReadme(info, [clip])).not.toContain("cut_start_sec");
  });
  it("README: the task, the brief, the crop note, a table row per clip, the answer format", () => {
    const r = buildReadme(info, [clip]);
    expect(r).toContain("The owner has picked and trimmed these game clips for a montage.");
    expect(r).toContain("You don't edit\nvideo");
    expect(r).toContain("only the\n  loudest sound");
    expect(r).toContain("**Labels and tags** are the owner's own words too");
    expect(r).not.toContain("hints, not verified");
    // Fresh-AI review (owner 2026-12-05): no app history or app-only words.
    expect(r).not.toMatch(/\bperson\b|Xbox|Fast mode|Import AI/);
    expect(r).toContain("loudest first");
    expect(r).toContain("the last one may have fewer");
    expect(r).toContain("One entry for every clip");
    expect(r).not.toContain("Include only the clips you'd use");
    expect(r).toContain('"package_id": "_AI_Package 2026-12-04 21-05-33"');
    expect(r).toContain("45 s hype montage, funny ending");
    expect(r).toContain("For Predecessor: frames show the middle 80%");
    expect(r).toContain("| CLIP_003 | Predecessor | 2026-11-29 23:33:22 | Keep | tower / dive | Kill, Clutch |");
    expect(r).toContain("0:36.88 (not checked)");
    expect(r).toContain('"clip_id": "CLIP_001"');
    expect(r).toContain('"sequence_position": 1');
    expect(buildReadme({ ...info, brief: " ", boxGames: [], pdfs: [] }, [])).toContain("(No brief given.");
  });
  it("README rules from the Grok test: extend IN/OUT for a context frame; frames spread over the kept part", () => {
    const r = buildReadme(info, [clip]);
    expect(r).toContain("If something important happens in a context frame, extend IN or OUT to include it.");
    expect(r).toContain("spread over the whole kept part");
    expect(r).not.toContain("6 frames around the clip's ACTION");
  });
  it("trim rule (owner 2026-12-05): longer yes, shorter never; full recordings; no automatic tail; README, answer format and manifest", () => {
    const r = buildReadme(info, [clip]);
    expect(r).toContain("- **Longer, never shorter.** You may move IN earlier and OUT later.");
    expect(r).toContain("- `shorten_reason` (optional): only if you think the clip should be shorter");
    expect(r).toContain("The owner sees it as a note.");
    expect(r).toContain("- The clips come from full-length recordings the owner still has, so any clip can be made longer, up to the whole recording (`duration_sec`).");
    expect(r).not.toMatch(/after OUT on its own|move it\.|Shorten only with proof/);
    const m = buildManifest(info, [clip]) as Record<string, unknown>;
    expect(m.trim_rule).toBe(TRIM_RULE);
    expect(TRIM_RULE).toContain("never shorter");
    expect(m.full_recordings).toBe(FULL_RECORDINGS);
    expect(m).not.toHaveProperty("cuts_keep_after_out_sec");
  });
  it("R4 step 2 + polish pass 1: clips not reviewed and not sent are listed in the manifest and named in one README line, no sheets", () => {
    const notReviewed = [
      { file: "Predecessor-2026_12_01-20_10_05.mp4", game: "Predecessor", recorded: "2026-12-01 20:10:05", durationSec: 59.4934 },
      { file: "odd.mp4", game: "odd", recorded: "2026-12-02 08:00:00", durationSec: null },
    ];
    const m = buildManifest({ ...info, notReviewed }, [clip]) as { not_reviewed: unknown[]; clips: unknown[] };
    expect(m).not.toHaveProperty("unmarked");
    expect(m.not_reviewed).toEqual([
      { file: "Predecessor-2026_12_01-20_10_05.mp4", game: "Predecessor", recorded_local: "2026-12-01 20:10:05", duration_sec: 59.493 },
      { file: "odd.mp4", game: "odd", recorded_local: "2026-12-02 08:00:00", duration_sec: null },
    ]);
    expect(m.clips).toHaveLength(1);
    const r = buildReadme({ ...info, notReviewed }, [clip]);
    const line = "2 more recordings weren't reviewed by the owner: listed in `manifest.json` under `not_reviewed` (file, game, date, length; no sheets). Ask the owner if you need one.";
    expect(r).toContain(line);
    expect(r.indexOf(line)).toBeGreaterThan(r.indexOf("| CLIP_003 |"));
    expect(r.indexOf(line)).toBeLessThan(r.indexOf("## Answer format"));
    expect(r).not.toContain("odd.mp4"); // named in the manifest only
    expect(buildReadme({ ...info, notReviewed: [notReviewed[0]] }, [clip])).toContain("1 more recording wasn't reviewed by the owner");
    // None: no line, and an empty list in the manifest.
    expect(buildReadme(info, [clip])).not.toContain("reviewed by the owner");
    expect((buildManifest(info, [clip]) as { not_reviewed: unknown[] }).not_reviewed).toEqual([]);
  });
  it("polish pass 1: one group: every clip not reviewed that isn't sent, opened or not; the export dialog's checkbox and line", () => {
    const c = (file: string, status: ClipStatus, marks: unknown) => ({ file, status, marks });
    const clips = [
      c("keep.mp4", "keep", { in: 1, action: null, out: 2 }),
      c("maybe.mp4", "maybe", null),
      c("reject.mp4", "reject", null),
      c("opened.mp4", "unreviewed", { in: 0, action: 5, out: 30 }), // opened once: has marks
      c("never1.mp4", "unreviewed", null),
      c("never2.mp4", "unreviewed", null),
    ];
    expect(notReviewedClips(clips, ["keep.mp4", "maybe.mp4"]).map((x) => x.file)).toEqual(["opened.mp4", "never1.mp4", "never2.mp4"]);
    // Ticked: they all go in with sheets, so none is listed as well.
    expect(notReviewedClips(clips, ["keep.mp4", "maybe.mp4", "opened.mp4", "never1.mp4", "never2.mp4"])).toEqual([]);
    expect(notReviewedBox(5)).toBe("Also the 5 clips you haven't reviewed");
    expect(notReviewedBox(1)).toBe("Also the 1 clip you haven't reviewed");
    expect(notReviewedLine(false)).toBe("Left out: the AI only gets their names, dates and lengths (no pictures).");
    expect(notReviewedLine(true)).toBe("Sent with sheets, like your picks.");
  });
  it("game notes: a README section per game, in the manifest under game_notes; nothing when empty", () => {
    const r = buildReadme(info, [clip]);
    expect(r).toContain("## Game notes");
    expect(r).toContain("- **Predecessor**: Kill feed top-left; TRIPLE KILL banner comes ~1 s after the third kill.");
    const none = buildReadme({ ...info, gameNotes: { Predecessor: "  " } }, [clip]);
    expect(none).not.toContain("## Game notes");
    expect((buildManifest({ ...info, gameNotes: {} }, [clip]) as { game_notes: unknown }).game_notes).toEqual({});
  });
  it("no paths from the person's computer anywhere in the package (owner 2026-12-04): no local section, no folder", () => {
    const inc = { ...clip, cut: { ...clip.cut, includedAs: "clips/CLIP_003 x.mp4" } };
    for (const include of ["none", "cuts"] as const) {
      const m = buildManifest({ ...info, include }, [inc, { ...clip, id: "CLIP_004", problem: "Couldn't read it", sheets: [] }]);
      const r = buildReadme({ ...info, include }, [inc]);
      for (const text of [JSON.stringify(m), r]) {
        expect(text).not.toContain("D:");
        expect(text).not.toMatch(/source_path|cut_path|clip_folder|local section|this computer/);
      }
      expect(m).not.toHaveProperty("local");
    }
    expect(buildReadme(info, [clip])).not.toMatch(/[A-Za-z]:\\/);
  });
  it("nor in the reason a clip couldn't be read (FFmpeg's own words can hold the whole path, docs/30)", () => {
    const bad = { ...clip, sheets: [], problem: 'Command failed: C:\\Tools\\bin\\ffprobe.exe -v error "C:\\Users\\Some Body\\Videos\\broken.mp4"' };
    for (const text of [JSON.stringify(buildManifest(info, [bad])), buildReadme(info, [bad])]) {
      expect(text).toContain("broken.mp4");
      expect(text).not.toMatch(/Some Body|Users|Tools/);
    }
  });
  it("the package never re-encodes: no small copies anywhere", () => {
    const inc = { ...clip, cut: { ...clip.cut, includedAs: "clips/CLIP_003 x.mp4" } };
    const r = buildReadme({ ...info, include: "cuts" }, [inc]);
    expect(r).not.toMatch(/small cop/i);
    expect(JSON.stringify(buildManifest({ ...info, include: "cuts" }, [inc]))).not.toMatch(/small|included_kind/);
  });
  it("settings: the old 'copy the cuts' checkbox becomes Include clips; game notes are kept by game", () => {
    expect(readSettings({ aiIncludeClips: true }).aiInclude).toBe("cuts");
    expect(readSettings({ aiIncludeClips: false }).aiInclude).toBe("none");
    expect(readSettings({}).aiInclude).toBe("none");
    // "small" (small copies) was removed again: it asked for clips, so the finished cuts.
    expect(readSettings({ aiInclude: "small", aiIncludeClips: false }).aiInclude).toBe("cuts");
    expect(readSettings({ aiInclude: "cuts" }).aiInclude).toBe("cuts");
    expect(readSettings({ aiInclude: "weird" }).aiInclude).toBe("none");
    expect(readSettings({ gameNotes: { " Predecessor ": "feed top-left", Halo: " ", x: 3 } }).gameNotes).toEqual({ predecessor: "feed top-left" });
  });
  it("README and manifest: the limit and the a / b sheets", () => {
    const r = buildReadme(info, [clip]);
    expect(r).toContain("Sheets are at most 1,568 px on the long side");
    expect(r).toContain("`CLIP_###a.jpg` (earlier frames) and `CLIP_###b.jpg` (later): look at both");
    const two = { ...clip, sheets: ["sheets/CLIP_003a.jpg", "sheets/CLIP_003b.jpg"] };
    expect(buildReadme(info, [two])).toContain("| sheets/CLIP_003a.jpg, sheets/CLIP_003b.jpg |");
    const m = buildManifest(info, [two]) as { sheet_layout: Record<string, unknown>; clips: Record<string, unknown>[] };
    expect(m.sheet_layout.max_side_px).toBe(1568);
    expect(m.clips[0].sheets).toEqual(["sheets/CLIP_003a.jpg", "sheets/CLIP_003b.jpg"]);
  });
  it("Target length is gone (owner 2026-12-04: the AI asks instead): not in the manifest or README; an old saved value is ignored", () => {
    const m = buildManifest(info, [clip]) as Record<string, unknown>;
    expect(m).not.toHaveProperty("target_length_sec");
    const r = buildReadme(info, [clip]);
    expect(r).not.toMatch(/target length|add up to about/i);
    const p = readProject({ brief: "x", targetSec: 45, clips: [] }, "C:\Clips") as unknown as Record<string, unknown>;
    expect(p).not.toHaveProperty("targetSec");
    expect(p.brief).toBe("x");
  });
  it("README order (owner 2026-12-22): task, brief, notes, order of work (questions after every sheet), song, rest", () => {
    const r = buildReadme(info, [clip]);
    const at = (t: string) => r.indexOf(t);
    expect(at("## Your task")).toBeGreaterThan(0);
    expect(at("## Your task")).toBeLessThan(at("## The brief"));
    expect(at("## The brief")).toBeLessThan(at("## Read first: the owner's notes"));
    expect(at("### CLIP_003")).toBeLessThan(at("## Order of work: questions before the plan"));
    expect(at("## Order of work: questions before the plan")).toBeLessThan(at("## Game notes"));
    expect(at("## Game notes")).toBeLessThan(at("## Times"));
    // Brief and notes, every sheet, THEN one short list, then plan; batches only for looking. Said once.
    expect(askFirst(false)).toBe(
      "Work in this order: read the brief and every note, look at every sheet, **then** ask the owner everything at once in **one short list**, then plan. Put in the list what the brief and notes don't already answer (for example where the video is going (YouTube, or TikTok/Shorts vertical), how long, music and mood, order (by time or building to a climax), any clips that must be in) and any note that disagrees with its sheet. Ask only if the answer would change the plan. Don't stop to ask about each clip. Batches of 20 are only for looking at the sheets: ask and plan once, after all of them.",
    );
    expect(r.split("Work in this order").length).toBe(2);
    expect(askFirst(true)).not.toMatch(/how long|music and mood/);
    // "How to work" follows the same order, with the asking step after the sheets and before the plan.
    const steps = r.slice(at("## How to work"), at("## The clips"));
    const s = (t: string) => steps.indexOf(t);
    expect(s("1. Read the brief and every clip's note first")).toBeGreaterThan(0);
    expect(s("Look at every clip's sheet")).toBeGreaterThan(s("1. Read the brief"));
    expect(s("look at the sheets in batches of 20")).toBeGreaterThan(s("Look at every clip's sheet"));
    expect(steps).toContain("Batches are only for looking: don't ask or plan after each one.");
    expect(s("**Only after you've read every note and looked at every sheet**, ask the owner")).toBeGreaterThan(s("batches of 20"));
    expect(s("Plan the montage, then answer with JSON")).toBeGreaterThan(s("**Only after you've read every note"));
    // Labels use corrected words.
    expect(r).toContain("from the owner's notes (misheard words corrected)");
    // The manifest says the same, without the bold marks.
    const m = buildManifest(info, [clip]) as Record<string, unknown>;
    expect(m.ask_first).toBe(askFirst(false).replace(/\*\*/g, ""));
    expect(m.owner_notes).toContain('the note says "Michael", the character is Mako, so the label says Mako');
    expect(m.owner_notes).toContain("A note that stops mid-sentence was cut off: use what is there.");
  });
  it("Maybe clips: named in the README with what Maybe means, and in the manifest", () => {
    const maybe = { ...clip, id: "CLIP_004", status: "maybe" as const };
    const r = buildReadme(info, [clip, maybe]);
    expect(r).toContain("Maybe = the owner isn't sure about this clip. Use it only if it makes the montage better.");
    expect(r).toContain("**Maybe clips in this package: CLIP_004.**");
    expect(r).toContain("| CLIP_004 | Predecessor | 2026-11-29 23:33:22 | **Maybe** |");
    expect(r).toContain("| CLIP_003 | Predecessor | 2026-11-29 23:33:22 | Keep |");
    expect(buildReadme(info, [clip])).toContain("No clip in this package is Maybe.");
    const m = buildManifest(info, [clip, maybe]) as { maybe_clips: string[]; status_meaning: Record<string, string>; clips: { status: string }[] };
    expect(m.maybe_clips).toEqual(["CLIP_004"]);
    expect(m.status_meaning.maybe).toBe("The owner isn't sure about this clip. Use it only if it makes the montage better.");
    expect(m.clips.map((c) => c.status)).toEqual(["keep", "maybe"]);
  });
  it("package folder name: date and local time", () => {
    expect(packageName(new Date(2026, 11, 4, 21, 5, 3))).toBe("_AI_Package 2026-12-04 21-05-03");
  });
});
