// Clip Cutter R3 (docs/20): the AI's montage plan. Accept the whole plan in one step, the montage it makes (order,
// numbering, names), and undoing an accept. Pure: the window and the main process both use these.

import { marksOnAccept } from "./aiImport";
import { insideCut, momentText, type Moment } from "./moments";
import { montageNumber } from "./naming";
import { clampMarks, snapInToKeyframe, type Marks } from "./marks";
import { cutSig, marksOf, sameValue, type AiSuggestion, type ClipEntry, type ClipProject, type CutFile, type MontagePart } from "./project";

/** A suggestion that puts its clip in the montage ("skip" = not in this montage; docs/20 item 4). */
export const inPlan = (s: AiSuggestion | null): s is AiSuggestion => !!s && s.role !== "skip" && s.position !== null;

/**
 * The package whose answer is the plan: the one imported last (`project.plan`). Projects imported before R3 don't
 * record it (round 2 review #2), so it is worked out: a suggestion still "new" is from the last import (an import
 * clears older waiting ones); otherwise the newest package among the suggestions, by the order of the exports
 * (aiPackages, oldest first), then by the date in its name.
 */
export function planPackage(p: ClipProject): string | null {
  if (p.plan !== null) return p.plan;
  const sugs = p.clips.map((c) => c.suggestion).filter((s): s is AiSuggestion => !!s);
  const waiting = sugs.find((s) => s.state === "new");
  if (waiting) return waiting.package;
  if (!sugs.length) return null;
  const order = new Map(p.aiPackages.map((r, i) => [r.id, i]));
  const rank = (id: string) => order.get(id) ?? -1;
  return [...new Set(sugs.map((s) => s.package))].sort((a, b) => rank(a) - rank(b) || a.localeCompare(b)).at(-1) ?? null;
}

const ofPlan = (p: ClipProject) => {
  const pkg = planPackage(p);
  return (c: ClipEntry) => inPlan(c.suggestion) && c.suggestion.package === pkg;
};

/** Clips in the montage now that an answer doesn't mention: importing it takes them out (round 2 review 2b). */
export function leavingMontage(p: ClipProject, answered: { file: string }[]): string[] {
  const named = new Set(answered.map((a) => a.file));
  return montage(p)
    .map((m) => m.file)
    .filter((f) => !named.has(f));
}

/** Clips of the plan whose suggestion is still waiting (Accept the plan accepts these). */
export function waitingPlan(p: ClipProject): ClipEntry[] {
  const mine = ofPlan(p);
  return p.clips.filter((c) => mine(c) && c.suggestion!.state === "new");
}

/** Every clip of the plan, whatever was decided (for "a plan for 27 clips"). */
export function planClips(p: ClipProject): ClipEntry[] {
  return p.clips.filter(ofPlan(p));
}

export interface MontageClip {
  file: string;
  /** 1 = first; numbered 1..total over the accepted clips, in the AI's order. */
  rank: number;
  total: number;
  role: string;
  entry: ClipEntry;
}

/** The montage: the plan's accepted clips, in the AI's order (ties: list order), numbered from 1. */
export function montage(p: ClipProject): MontageClip[] {
  const mine = ofPlan(p);
  const list = p.clips.map((entry, i) => ({ entry, i })).filter(({ entry }) => mine(entry) && entry.suggestion!.state === "accepted");
  list.sort((a, b) => a.entry.suggestion!.position! - b.entry.suggestion!.position! || a.i - b.i);
  return list.map(({ entry }, k) => ({ file: entry.file, rank: k + 1, total: list.length, role: entry.suggestion!.role, entry }));
}

/**
 * How long the montage of an imported answer is (R4 A, for "fits the song"): the kept length of every suggestion in
 * the montage, from its IN/OUT, or the clip's own marks where the AI gave none (a clip with neither counts 0).
 */
export function planSeconds(items: { suggestion: AiSuggestion; marks: Marks | null }[]): number {
  let sum = 0;
  for (const { suggestion: s, marks } of items) {
    if (!inPlan(s)) continue;
    const a = s.in ?? marks?.in ?? null;
    const b = s.out ?? marks?.out ?? null;
    if (a !== null && b !== null && b > a) sum += b - a;
  }
  return sum;
}

/** What planClip needs for a montage cut. */
export const montagePart = (m: MontageClip): MontagePart => ({ rank: m.rank, total: m.total, role: m.role, aiLabel: m.entry.suggestion?.label ?? "", songIn: m.entry.suggestion?.songIn ?? null });

/**
 * Where a montage clip stands with its montage cut: none (never cut, or the file is gone), done (cut as it is
 * now, at this place), changed (cut, then its marks, label, place or total changed: the new cut replaces it).
 */
export function montageState(m: MontageClip, file?: CutFile): "none" | "done" | "changed" {
  const c = m.entry.montageCut;
  if (!c || file === "gone") return "none";
  return c.sig === montageSig(m.entry, m.rank, m.total, m.role) ? "done" : "changed";
}

/** Clips with a montage cut that aren't in the montage anymore (a new plan): their cuts are replaced (Recycle Bin). */
export function staleMontageCuts(p: ClipProject): ClipEntry[] {
  const inIt = new Set(montage(p).map((m) => m.file));
  return p.clips.filter((c) => c.montageCut && !inIt.has(c.file));
}

/** What became of an old plan's montage cut (round 2 review 1b): each reason kept apart. */
export type MontageTrashResult = "trashed" | "gone" | "changed" | "unknown" | "failed" | "shared";

/** The note shown for an old montage cut that stayed on disk, worded for its real reason. */
export function montageLeftReason(result: MontageTrashResult, montageFolder: string): string | null {
  if (result === "changed") return `its old montage cut was changed outside the app, so it was left in ${montageFolder}`;
  if (result === "unknown") return "the app can't confirm its old montage cut is one it made (it isn't in the Save to folder or in the saved review), so it was left where it is";
  if (result === "shared") return `its old montage cut is also in the review of another clip folder (a copy of this one), so it was left in ${montageFolder} for that folder`;
  if (result === "failed") return `its old montage cut couldn't be moved to the Recycle Bin (it may be open in another program), so it was left in ${montageFolder}`;
  return null;
}

/**
 * After the old plan's cuts were sent to the Recycle Bin: a clip forgets its montage cut only when the file really
 * left (trashed, or already gone); a cut still on disk stays recorded (round 2 review 1b).
 */
export function afterMontageTrash(clips: ClipEntry[], results: { file: string; result: MontageTrashResult }[], montageFolder: string): { clips: ClipEntry[]; left: { file: string; reason: string }[] } {
  // "shared": the file stays, but it's another folder's cut, not this clip's.
  const forget = new Set(results.filter((r) => r.result === "trashed" || r.result === "gone" || r.result === "shared").map((r) => r.file));
  const left = results.flatMap((r) => {
    const reason = montageLeftReason(r.result, montageFolder);
    return reason ? [{ file: r.file, reason }] : [];
  });
  return { clips: clips.map((c) => (forget.has(c.file) ? { ...c, montageCut: null } : c)), left };
}

// One place for the montage number and comment (round 2 review #8): in naming.ts, which project.ts can use too.
export { montageComment, montageNumber, montagePrefix } from "./naming";

/** What a montage cut is made from: the clip's cut (marks, label, tags, E), its place, the total and role. */
export function montageSig(e: ClipEntry, rank: number, total: number, role: string): string {
  // The song position (R4 A) is in the cut's comment: only added when there is one, so cuts made without a song
  // keep their signature.
  const song = e.suggestion?.songIn;
  return JSON.stringify([cutSig(e), rank, total, role, e.suggestion?.label ?? "", ...(song !== undefined ? [song] : [])]);
}

/** What the window knows about a clip to accept its suggestion (from the analysis). */
export interface AcceptInfo {
  durationSec: number;
  /** The loudest-moment guess (marks for a clip never opened). */
  action: number | null;
  /** Fast: IN snaps to the keyframe at or before it, as with a single Accept. null = no snapping (Precise). */
  snapTo: number[] | null;
}

/** What Accept the plan changed on each clip, so Ctrl+Z can put it all back in one step. */
export type PlanUndo = Record<string, Pick<ClipEntry, "marks" | "suggestion" | "actionSet" | "rev">>;

/** The marks a suggestion gives a clip (same rules as a single Accept): its times, IN snapped in Fast, kept in the clip. */
export function suggestedMarks(e: ClipEntry, s: AiSuggestion, info: AcceptInfo): Marks {
  const base = marksOf(e, info.durationSec, info.action);
  return clampMarks(snapInToKeyframe(marksOnAccept(s, base, info.durationSec), info.snapTo), info.durationSec);
}

/**
 * Accept the plan (docs/20 A): every waiting suggestion of the plan is accepted at once. Skips are never touched
 * (status and marks stay as they are). A clip whose marks change gets a new revision, so one already cut becomes
 * "changed". Clips with no `info` (couldn't be read) are left waiting and listed in `missed`.
 */
export function acceptPlan(p: ClipProject, info: Record<string, AcceptInfo>): { project: ClipProject; undo: PlanUndo; accepted: string[]; missed: string[] } {
  const undo: PlanUndo = {};
  const accepted: string[] = [];
  const missed: string[] = [];
  const waiting = new Set(waitingPlan(p).map((c) => c.file));
  const clips = p.clips.map((e) => {
    if (!waiting.has(e.file)) return e;
    const s = e.suggestion!;
    const i = info[e.file];
    if (!i || !(i.durationSec > 0)) {
      missed.push(e.file);
      return e;
    }
    const marks = suggestedMarks(e, s, i);
    undo[e.file] = { marks: e.marks, suggestion: e.suggestion, actionSet: e.actionSet, rev: e.rev };
    accepted.push(e.file);
    const changed = !sameValue(marks, e.marks);
    // The person approved the AI's ACTION: it counts as checked in the next export (as with a single Accept).
    return { ...e, marks, suggestion: { ...s, state: "accepted" as const }, actionSet: marks.action !== null ? true : e.actionSet, rev: changed ? e.rev + 1 : e.rev };
  });
  return { project: { ...p, clips }, undo, accepted, missed };
}

/**
 * Ctrl+Z after Accept the plan: every clip it changed goes back to how it was (marks, suggestion, ACTION checked).
 * Its revision never goes down (round 2 review 3b): a number given back could match a cut made in between and call
 * an out-of-date cut "done". When the marks change it goes up, as with any mark change; a clip truly back to how it
 * was cut is still recognised by its cut's signature.
 */
export function undoPlan(p: ClipProject, undo: PlanUndo): ClipProject {
  return {
    ...p,
    clips: p.clips.map((e) => {
      const u = undo[e.file];
      if (!u) return e;
      return { ...e, ...u, rev: sameValue(u.marks, e.marks) ? e.rev : e.rev + 1 };
    }),
  };
}

// ---------- Montage list.txt (R4 C, owner 2026-12-05) ----------

export const MONTAGE_LIST_FILE = "Montage list.txt";

/** One piece of the montage as Montage list.txt describes it. */
export interface MontageListPiece {
  rank: number;
  total: number;
  role: string;
  /** The original recording's file name (in the clip folder). */
  original: string;
  /** The clip's own marks in the original (no clip cushion added). null: never marked. */
  marks: Marks | null;
  /**
   * The piece's cut in Montage\: done (cut as it is now), queued (in the queue), changed (cut, but its marks or place
   * changed since: Cut montage again), none (not cut). `start`: where the cut starts in the original (null = not known).
   */
  cut: { state: "done" | "queued" | "changed" | "none"; name: string | null; start: number | null };
  /** From the AI plan when it had a song (R4 A): where the piece starts in the song, the strong hit ACTION lands on. */
  songIn?: number | null;
  payoffOn?: number | null;
  /** The owner's moments (R4 B1), times in the original. */
  moments?: Moment[];
}

/** 0:36.88 */
function listClock(t: number): string {
  const s = Math.max(0, t);
  const m = Math.floor(s / 60);
  return `${m}:${(s - m * 60).toFixed(2).padStart(5, "0")}`;
}

const pad2 = (n: number) => String(n).padStart(2, "0");

/**
 * The text of Montage list.txt: for every piece of the montage, cut or not, its number and role, the cut's file name,
 * the original it comes from with IN / OUT / ACTION (times in the original), and where IN is inside the cut file.
 * Windows line ends, so Notepad shows it right everywhere. It stays on the owner's computer (never in the AI
 * package), so it names the originals' folder.
 */
export function montageListText(o: { folder: string; when: Date; pieces: MontageListPiece[]; song?: string | null }): string {
  const w = o.when;
  const date = `${w.getFullYear()}-${pad2(w.getMonth() + 1)}-${pad2(w.getDate())} ${pad2(w.getHours())}:${pad2(w.getMinutes())}`;
  const folderName = o.folder.replace(/[\\/]+$/, "").split(/[\\/]/).pop() || o.folder;
  const n = o.pieces.length;
  const lines = [
    `Montage list · ${folderName} · ${date} · ${n} piece${n === 1 ? "" : "s"}`,
    `Originals: ${o.folder}`,
    ...(o.song ? [`Song: ${o.song}`] : []),
    "IN, OUT and ACTION are times in the original recording. This list is written again each time you cut the montage.",
    "",
  ];
  for (const p of o.pieces) {
    const num = montageNumber(p.rank, p.total);
    const file =
      p.cut.state === "none" || !p.cut.name
        ? "(not cut yet)"
        : p.cut.state === "queued"
          ? `${p.cut.name} (being cut)`
          : p.cut.state === "changed"
            ? `${p.cut.name} (out of date: cut the montage again)`
            : p.cut.name;
    lines.push(`${num}  ${[p.role, file].filter(Boolean).join(" · ")}`);
    const m = p.marks;
    const marks = m ? [`IN ${listClock(m.in)}`, `OUT ${listClock(m.out)}`, ...(m.action !== null ? [`ACTION ${listClock(m.action)}`] : [])].join(" · ") : "not marked (whole clip)";
    lines.push(`    original  ${p.original} · ${marks}`);
    if (m && p.cut.start !== null && p.cut.state !== "none" && p.cut.state !== "changed") {
      const at = Math.max(0, m.in - p.cut.start);
      lines.push(`    IN is at ${listClock(at)} in this file (the file starts at ${listClock(p.cut.start)} in the original)`);
    }
    const song = [
      ...(p.songIn !== undefined && p.songIn !== null ? [`starts at ${listClock(p.songIn)} in the song`] : []),
      ...(p.payoffOn !== undefined && p.payoffOn !== null ? [`ACTION on the hit at ${listClock(p.payoffOn)}`] : []),
    ];
    if (song.length) lines.push(`    song  ${song.join(" · ")}`);
    if (p.moments?.length) lines.push(`    moments  ${p.moments.map((mo) => `${momentText(mo, listClock)}${m && !insideCut(mo, m) ? " (outside the cut)" : ""}`).join(" · ")}`);
    lines.push("");
  }
  return lines.join("\r\n");
}
