import { describe, expect, it } from "vitest";
import { acceptedMarks, aiLabel, applyImport, checkAnswer, clipNumber, extractAnswer, keepOwnMarks } from "./aiImport";
import { newEntry, readProject, type ClipProject } from "./project";

const PKG = "_AI_Package 2026-12-04 21-05-33";

function project(): ClipProject {
  const a = { ...newEntry("Predecessor-2026_11_30-04_33_22.mp4", 1000, 50000), status: "keep" as const, clipId: 1, marks: { in: 30, action: 36, out: 40 } };
  const b = { ...newEntry("Predecessor-2026_10_08-04_32_42.mp4", 2000, 60000), status: "maybe" as const, clipId: 2 };
  const c = { ...newEntry("Other.mp4", 3000, 70000), status: "keep" as const, clipId: 3 };
  return {
    ...readProject({}, "D:\\Xbox"),
    clips: [a, b, c],
    nextClipId: 4,
    aiPackages: [
      {
        id: PKG,
        clips: {
          CLIP_001: { file: a.file, size: 1000, modified: 50000, durationSec: 60 },
          CLIP_002: { file: b.file, size: 2000, modified: 60000, durationSec: 59.5 },
          CLIP_003: { file: c.file, size: 3000, modified: 70000, durationSec: 30 },
        },
      },
    ],
  };
}

const answer = {
  schema_version: 1,
  package_id: PKG,
  suggestions: [
    { clip_id: "CLIP_001", in_sec: 31.5, action_sec: 36.9, out_sec: 40, score: 8, sequence_position: 1, role: "opener", reason: "Clean double kill." },
    { clip_id: "CLIP_002", in_sec: null, action_sec: null, out_sec: null, score: 3, sequence_position: null, role: "skip", reason: "Repeat of CLIP_001." },
  ],
};

describe("getting the answer out of a reply", () => {
  it("plain JSON, a fenced block inside chat text, a stray brace in the prose, curly quotes and trailing commas", () => {
    expect(extractAnswer(JSON.stringify(answer))).toMatchObject({ ok: true, json: { package_id: PKG } });
    const chat = `Here's my pick {roughly}. I liked CLIP_001 best.\n\n\`\`\`json\n${JSON.stringify(answer, null, 2)}\n\`\`\`\n\nLet me know!`;
    expect(extractAnswer(chat)).toMatchObject({ ok: true, json: { package_id: PKG } });
    const noFence = `Sure! {see below}\n${JSON.stringify(answer)}\nHope that helps.`;
    expect(extractAnswer(noFence)).toMatchObject({ ok: true });
    const mangled = `{\u201csuggestions\u201d: [{\u201cclip_id\u201d: \u201cCLIP_001\u201d, \u201cscore\u201d: 7,},],}`;
    expect(extractAnswer(mangled)).toMatchObject({ ok: true, json: { suggestions: [{ clip_id: "CLIP_001", score: 7 }] } });
    // A bare list of suggestions.
    expect(extractAnswer(JSON.stringify(answer.suggestions))).toMatchObject({ ok: true, json: { suggestions: [{ clip_id: "CLIP_001" }, { clip_id: "CLIP_002" }] } });
  });
  it("review #7: curly quotes inside the AI's text in an unfenced answer (and curly quotes from a chat app)", () => {
    const withQuotes = { ...answer, suggestions: [{ clip_id: "CLIP_001", score: 8, reason: "the “TRIPLE KILL” banner at 0:12" }] };
    const unfenced = `Here you go:\n${JSON.stringify(withQuotes, null, 2)}\nThe “best” one is CLIP_001.`;
    expect(extractAnswer(unfenced)).toMatchObject({ ok: true, json: { suggestions: [{ reason: "the “TRIPLE KILL” banner at 0:12" }] } });
    expect(extractAnswer(JSON.stringify(withQuotes))).toMatchObject({ ok: true });
    // A chat app turned JSON's own quotes curly, and the text has curly quotes too: the text keeps them.
    const both = `Answer: {“suggestions”: [{“clip_id”: “CLIP_001”, “reason”: “the “ace” moment”}]} done`;
    const r = extractAnswer(both);
    expect(r.ok).toBe(true);
    if (r.ok) expect((r.json.suggestions as { clip_id: string }[])[0].clip_id).toBe("CLIP_001");
  });
  it("says plainly when there's no answer", () => {
    expect(extractAnswer("  ")).toMatchObject({ ok: false, message: expect.stringContaining("Nothing to read") });
    expect(extractAnswer("I think CLIP_001 is great.")).toMatchObject({ ok: false, message: expect.stringContaining("No JSON found") });
    expect(extractAnswer('{"clips": []}')).toMatchObject({ ok: false, message: expect.stringContaining('no "suggestions" list') });
  });
  it("clip IDs written loosely", () => {
    expect(["CLIP_003", "clip_3", "CLIP-003", "Clip 3", "3", 3].map(clipNumber)).toEqual([3, 3, 3, 3, 3, 3]);
    expect(["CLIP_", "x3", 0, -1, 2.5, null].map(clipNumber)).toEqual([null, null, null, null, null, null]);
  });
});

describe("checking the answer against the folder", () => {
  it("a good answer: suggestions on the right clips, skip without a position, unanswered clips listed", () => {
    const r = checkAnswer(answer, project());
    expect(r).toMatchObject({ ok: true, packageId: PKG, refused: [], warnings: [], unanswered: ["CLIP_003"] });
    expect(r.items).toEqual([
      // The AI moved IN 1.5 s later (owner's IN 30): the owner's IN is kept (trim rule: longer, never shorter).
      expect.objectContaining({ file: "Predecessor-2026_11_30-04_33_22.mp4", clipId: "CLIP_001", keptOwn: true, notes: ["it shortened your cut, so your IN was kept"], suggestion: { in: 30, action: 36.9, out: 40, score: 8, position: 1, role: "opener", reason: "Clean double kill.", label: "", package: PKG, state: "new" } }),
      expect.objectContaining({ clipId: "CLIP_002", suggestion: expect.objectContaining({ role: "skip", position: null, in: null }) }),
    ]);
  });
  it("refuses a clip that changed since the export, one that's gone, and one given twice", () => {
    const p = project();
    p.clips[0] = { ...p.clips[0], size: 999 }; // CLIP_001 is a different file now
    p.clips.splice(1, 1); // CLIP_002 gone
    const r = checkAnswer({ ...answer, suggestions: [...answer.suggestions, { clip_id: "CLIP_003", score: 5 }, { clip_id: "clip_3", score: 9 }] }, p);
    expect(r.refused).toEqual([
      "CLIP_001: Predecessor-2026_11_30-04_33_22.mp4 has changed since the export (a different file now).",
      "CLIP_002: that clip isn't in this folder anymore.",
      "CLIP_003: given twice; the first one is used.",
    ]);
    expect(r.items.map((i) => [i.clipId, i.suggestion.score])).toEqual([["CLIP_003", 5]]);
  });
  it("a renamed clip is still found (by its ID and fingerprint)", () => {
    const p = project();
    p.clips[0] = { ...p.clips[0], file: "renamed.mp4" };
    expect(checkAnswer(answer, p).items[0].file).toBe("renamed.mp4");
  });
  it("another folder's package is refused; no package_id falls back to the latest export, with a warning", () => {
    expect(checkAnswer({ ...answer, package_id: "_AI_Package 2025-01-01 00-00-00" }, project())).toMatchObject({ ok: false, message: expect.stringContaining("wasn't exported from this folder") });
    const { package_id: _drop, ...noId } = answer;
    const r = checkAnswer(noId, project());
    expect(r.ok).toBe(true);
    expect(r.warnings[0]).toContain("checked against the latest export");
    // No export on record (packages made before R2b): matched by ID only, said so.
    const old = checkAnswer(noId, { ...project(), aiPackages: [] });
    expect(old.ok).toBe(true);
    expect(old.warnings[0]).toContain("without checking the clips");
    expect(checkAnswer(answer, { ...project(), aiPackages: [] })).toMatchObject({ ok: false, message: expect.stringContaining("Export for AI again") });
  });
  it("times outside the clip are ignored (score and reason kept); odd scores left out; newer formats refused", () => {
    const r = checkAnswer({ ...answer, suggestions: [{ clip_id: "CLIP_003", in_sec: 25, action_sec: 99, out_sec: 45, score: 80, reason: "Ace" }] }, project());
    expect(r.items[0].suggestion).toMatchObject({ in: null, action: null, out: null, score: null, reason: "Ace" });
    expect(r.items[0].notes).toEqual(["its IN/OUT don't fit inside the clip, so they were ignored", "its ACTION is outside the clip, so it was ignored", "score 80 isn't 0-10, so it was left out"]);
    // Numbers given as text are fine; times a hair outside are clamped.
    const s = checkAnswer({ ...answer, suggestions: [{ clip_id: "CLIP_003", in_sec: "-0.02", out_sec: "30.03", score: "7" }] }, project()).items[0].suggestion;
    expect(s).toMatchObject({ in: 0, out: 30, score: 7 });
    expect(checkAnswer({ ...answer, schema_version: 3 }, project())).toMatchObject({ ok: false, message: expect.stringContaining("newer format") });
    expect(checkAnswer({ ...answer, suggestions: [] }, project())).toMatchObject({ ok: false });
  });
});

describe("the AI trim rule (owner 2026-12-05: longer yes, shorter never)", () => {
  const own = { in: 30, out: 40 };
  it("lengthening is the AI's call; a side moved inward goes back to the owner's mark, per side, reason or not", () => {
    expect(keepOwnMarks({ in: 28, out: 43 }, own)).toEqual({ in: 28, out: 43, restored: [] });
    expect(keepOwnMarks({ in: 33, out: 43 }, own)).toEqual({ in: 30, out: 43, restored: ["IN"] });
    expect(keepOwnMarks({ in: 28, out: 37 }, own)).toEqual({ in: 28, out: 40, restored: ["OUT"] });
    expect(keepOwnMarks({ in: 33, out: 37 }, own)).toEqual({ in: 30, out: 40, restored: ["IN", "OUT"] });
    // A hair inside (Fast keyframes, rounding) isn't shortening.
    expect(keepOwnMarks({ in: 30.3, out: 39.7 }, own)).toEqual({ in: 30.3, out: 39.7, restored: [] });
    // A clip moved later (both marks later): IN goes back, so it ends up longer (owner's IN to the AI's OUT).
    expect(keepOwnMarks({ in: 33, out: 43 }, own)).toEqual({ in: 30, out: 43, restored: ["IN"] });
    // No marks of the owner's, or no times from the AI: nothing to check.
    expect(keepOwnMarks({ in: 33, out: 37 }, null)).toEqual({ in: 33, out: 37, restored: [] });
    expect(keepOwnMarks({ in: null, out: null }, own)).toEqual({ in: null, out: null, restored: [] });
  });
  it("in an import: a shortening with a reason still keeps the owner's marks, the reason is kept as a note; skips and unmarked clips aren't checked", () => {
    const p = project();
    p.clips[1] = { ...p.clips[1], marks: { in: 10, action: 12, out: 20 } };
    const r = checkAnswer(
      {
        ...answer,
        suggestions: [
          { ...answer.suggestions[0], in_sec: 32, out_sec: 38, shorten_reason: "  sheet CLIP_001, 0:31.0:\n walking back " },
          { clip_id: "CLIP_002", in_sec: 15, out_sec: 18, role: "skip", sequence_position: null },
          { clip_id: "CLIP_003", in_sec: 5, out_sec: 9, score: 6, sequence_position: 2, role: "build" },
        ],
      },
      p,
    );
    // CLIP_051 (owner 2026-12-05): the AI gave a reason and still cut a build-up the owner wanted.
    expect(r.items[0].keptOwn).toBe(true);
    expect(r.items[0].suggestion).toMatchObject({ in: 30, out: 40, shortenReason: "sheet CLIP_001, 0:31.0: walking back" });
    expect(r.items[1].suggestion).toMatchObject({ in: 15, out: 18 });
    expect(r.items[1].suggestion).not.toHaveProperty("shortenReason");
    expect(r.items[2].suggestion).toMatchObject({ in: 5, out: 9 }); // CLIP_003 has no marks of its own
    // A reason without any shortening isn't stored (nothing to show).
    const plain = checkAnswer({ ...answer, suggestions: [{ ...answer.suggestions[0], in_sec: 29, shorten_reason: "x" }] }, project());
    expect(plain.items[0].suggestion).not.toHaveProperty("shortenReason");
    // Saved and read back.
    const saved = readProject(JSON.parse(JSON.stringify(applyImport(p, r.items))), "D:\\Xbox");
    expect(saved.clips[0].suggestion?.shortenReason).toBe("sheet CLIP_001, 0:31.0: walking back");
  });
});

describe("the AI's label (docs/20 item 20)", () => {
  it("is read from the answer, one line, at most 40 characters cut at a word; missing = none", () => {
    const withLabel = { ...answer, suggestions: [{ ...answer.suggestions[0], label: "  tower   dive\n double kill " }, answer.suggestions[1]] };
    const r = checkAnswer(withLabel, project());
    expect(r.items[0].suggestion.label).toBe("tower dive double kill");
    expect(r.items[1].suggestion.label).toBe("");
    expect(aiLabel("a very long label that keeps going on and on past the limit")).toBe("a very long label that keeps going on");
    expect(aiLabel("x".repeat(60))).toHaveLength(40);
    expect(aiLabel(42)).toBe("");
  });
});

describe("using the suggestions", () => {
  it("an import replaces waiting suggestions, keeps accepted/rejected ones as history", () => {
    const p = project();
    p.clips[2] = { ...p.clips[2], suggestion: { in: 1, action: 2, out: 3, score: 5, position: 2, role: "build", reason: "", label: "", package: "old", state: "new" } };
    p.clips[1] = { ...p.clips[1], suggestion: { in: 1, action: 2, out: 3, score: 5, position: 2, role: "build", reason: "", package: "old", state: "accepted" } };
    const r = checkAnswer({ ...answer, suggestions: [answer.suggestions[0]] }, p);
    const next = applyImport(p, r.items);
    expect(next.clips[0].suggestion).toMatchObject({ score: 8, state: "new" });
    expect(next.clips[1].suggestion).toMatchObject({ package: "old", state: "accepted" });
    expect(next.clips[2].suggestion).toBeNull();
    // Saved and read back.
    expect(readProject(JSON.parse(JSON.stringify(next)), "D:\\Xbox").clips[0].suggestion).toMatchObject({ score: 8, role: "opener", package: PKG, state: "new" });
  });
  it("accepted marks: the suggestion's times where it has them, the clip's own where not", () => {
    const own = { in: 30, action: 36, out: 40 };
    const s = { in: 31.5, action: 36.9, out: 40, score: 8, position: 1, role: "opener", reason: "", label: "", package: PKG, state: "new" as const };
    expect(acceptedMarks(s, own)).toEqual({ in: 31.5, action: 36.9, out: 40 });
    expect(acceptedMarks({ ...s, in: null, out: null }, own)).toEqual({ in: 30, action: 36.9, out: 40 });
    expect(acceptedMarks({ ...s, in: 45, out: null }, own)).toEqual({ in: 30, action: 36.9, out: 40 }); // would end before it starts
  });
});
