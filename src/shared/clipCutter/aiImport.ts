// Clip Cutter R2b (docs/17 "Import AI Suggestions"): read an AI's answer to an Export for AI package.
// Pure: pull the JSON out of a chat reply, check it (schema, package, each clip's fingerprint, the times),
// and turn it into suggestions on the clips. Nothing here touches the disk or the marks.

import { AI_LABEL_MAX, AI_SCHEMA_VERSION, ANSWER_ROLES, clipIdText } from "./aiExport";
import type { AiPackageRecord, AiSuggestion, ClipEntry, ClipProject } from "./project";

// ---------- getting the JSON out of a reply ----------

/**
 * The balanced {...} starting at `start` (quotes and escapes respected), or null. A string opened with a straight
 * quote ends only at a straight quote, so curly quotes inside the AI's text ("the “TRIPLE KILL” banner") don't
 * end it (review #7); one opened with a curly quote (a chat app's mangling) ends at either.
 */
function balancedFrom(text: string, start: number): string | null {
  let depth = 0;
  let inStr: string | null = null;
  let esc = false;
  for (let i = start; i < text.length; i++) {
    const ch = text[i];
    if (inStr) {
      if (esc) esc = false;
      else if (ch === "\\") esc = true;
      else if (ch === '"' || (inStr === "“" && ch === "”")) inStr = null;
      continue;
    }
    if (ch === '"' || ch === "“") inStr = ch;
    else if (ch === "{") depth++;
    else if (ch === "}" && --depth === 0) return text.slice(start, i + 1);
  }
  return null;
}

/**
 * Where an answer may be: the whole text, each ```fenced``` block, then each {...} that starts like a JSON
 * object ("{" then a quote), so a stray brace in the AI's prose can't hide the real answer.
 */
function candidates(text: string): string[] {
  const out: string[] = [text.trim()];
  for (const m of text.matchAll(/```[a-zA-Z]*[ \t]*\r?\n([\s\S]*?)```/g)) out.push(m[1].trim());
  let tries = 0;
  for (const m of text.matchAll(/\{\s*["“]/g)) {
    if (++tries > 200) break;
    const b = balancedFrom(text, m.index!);
    if (b) out.push(b);
  }
  return out;
}

/**
 * JSON as chat apps mangle it, only tried when the plain text doesn't parse. First only the curly quotes that
 * stand where JSON's own quotes go (next to { } [ ] : ,), so curly quotes inside the text stay text; then all.
 * Trailing commas are dropped.
 */
function lenient(s: string, all: boolean): string {
  const quotes = all ? s.replace(/[“”]/g, '"') : s.replace(/([{[,:]\s*)[“”]/g, '$1"').replace(/[“”](\s*[:,}\]])/g, '"$1');
  return quotes.replace(/,\s*([}\]])/g, "$1");
}

function tryParse(s: string): unknown {
  for (const t of [s, lenient(s, false), lenient(s, true)]) {
    try {
      return JSON.parse(t);
    } catch {
      /* next */
    }
  }
  return undefined;
}

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);

/** The answer object in a pasted reply or a file (an object with a "suggestions" list; a bare list works too). */
export function extractAnswer(text: string): { ok: true; json: Record<string, unknown> } | { ok: false; message: string } {
  if (!text.trim()) return { ok: false, message: "Nothing to read: paste the AI's reply, or open the file it gave you." };
  let sawJson = false;
  for (const c of candidates(text)) {
    const v = tryParse(c);
    if (v === undefined) continue;
    sawJson = true;
    if (isObj(v) && Array.isArray(v.suggestions)) return { ok: true, json: v };
    if (Array.isArray(v) && v.some((x) => isObj(x) && "clip_id" in x)) return { ok: true, json: { suggestions: v } };
  }
  return {
    ok: false,
    message: sawJson
      ? 'The reply has JSON, but no AI plan (no "suggestions" list). Ask the AI to answer in the format at the end of README.md.'
      : "No JSON found in the reply. Ask the AI to answer with the JSON block described at the end of README.md.",
  };
}

// ---------- checking it against this folder ----------

export interface ImportItem {
  /** The clip's file name now (it may have been renamed since the export). */
  file: string;
  clipId: string;
  suggestion: AiSuggestion;
  /** Something about this suggestion the person should know (marks ignored, odd score…). */
  notes: string[];
  /** The AI cut part of the owner's IN-OUT away, so the owner's IN and/or OUT were kept. */
  keptOwn?: boolean;
}

/** How far (s) the AI's IN may sit after the owner's, or its OUT before, before it counts as shortening. */
export const SHORTEN_TOLERANCE_SEC = 0.3;

/**
 * The AI trim rule (owner, 2026-12-05; replaces docs/24 items 18-20): the AI may make a clip longer, never shorter.
 * A side it moves inward (IN later, OUT earlier) goes back to the owner's mark, with or without a reason (the
 * reason is only shown as a note). Returns the times to use and which sides were put back.
 */
export function keepOwnMarks(ai: { in: number | null; out: number | null }, own: { in: number; out: number } | null): { in: number | null; out: number | null; restored: ("IN" | "OUT")[] } {
  if (!own) return { ...ai, restored: [] };
  // Each side on its own (round 2 review #3): an answer with only IN (or only OUT) follows the rule too.
  const restored: ("IN" | "OUT")[] = [];
  let tIn = ai.in;
  let tOut = ai.out;
  if (tIn !== null && tIn > own.in + SHORTEN_TOLERANCE_SEC) {
    tIn = own.in;
    restored.push("IN");
  }
  if (tOut !== null && tOut < own.out - SHORTEN_TOLERANCE_SEC) {
    tOut = own.out;
    restored.push("OUT");
  }
  return { in: tIn, out: tOut, restored };
}

/**
 * The marks a suggestion gives when it is accepted (single Accept and Accept the plan): the same "longer, never
 * shorter" rule, against the clip's marks as they are now (round 2 review #3: they may have been widened since the
 * import). Not when the marks are still the automatic whole clip (0 to its full length): then there's nothing of the
 * owner's to keep, and just opening a clip must not change what Accept gives.
 */
export function marksOnAccept(s: AiSuggestion, current: { in: number; action: number | null; out: number }, durationSec: number): { in: number; action: number | null; out: number } {
  const whole = current.in <= 0.001 && Math.abs(current.out - durationSec) <= 0.05;
  const kept = keepOwnMarks({ in: s.in, out: s.out }, whole ? null : current);
  return acceptedMarks({ ...s, in: kept.in, out: kept.out }, current);
}

export interface ImportCheck {
  ok: boolean;
  /** Why nothing can be imported (ok false). */
  message: string | null;
  packageId: string | null;
  items: ImportItem[];
  /** Suggestions that were refused, with the reason ("CLIP_007: …"). */
  refused: string[];
  /** Things about the whole answer (no package_id, older schema…). */
  warnings: string[];
  /** Clips in the package the answer says nothing about. */
  unanswered: string[];
}

const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : typeof v === "string" && v.trim() !== "" && Number.isFinite(Number(v)) ? Number(v) : null);
const r3 = (v: number) => Math.round(v * 1000) / 1000;

/** "CLIP_003", "clip_3", "CLIP-003", "3" → 3. */
export function clipNumber(v: unknown): number | null {
  if (typeof v === "number" && Number.isInteger(v) && v > 0) return v;
  if (typeof v !== "string") return null;
  const m = /^\s*(?:clip[\s_-]*)?0*(\d{1,6})\s*$/i.exec(v);
  return m && Number(m[1]) > 0 ? Number(m[1]) : null;
}

/** Sizes and times that match: the clip is the one that was exported (Explorer keeps the time on copies). */
const sameClip = (a: { size: number; modified: number }, b: { size: number; modified: number }) => a.size === b.size && Math.abs(a.modified - b.modified) < 2000;

/**
 * Checks an answer against this folder's project: which package it answers, whether each clip is still the
 * clip that was sent (size + modified time), and whether its times fit inside the clip. Times outside the clip
 * are dropped (the score, role and reason are kept); a clip that changed or isn't here is refused.
 */
export function checkAnswer(json: Record<string, unknown>, project: ClipProject): ImportCheck {
  const fail = (message: string): ImportCheck => ({ ok: false, message, packageId: null, items: [], refused: [], warnings: [], unanswered: [] });
  const warnings: string[] = [];
  const schema = num(json.schema_version);
  if (schema !== null && schema > AI_SCHEMA_VERSION) return fail(`This AI plan uses a newer format (version ${schema}) than this app reads (${AI_SCHEMA_VERSION}). Update the app, or ask the AI to use the format in README.md.`);
  if (schema === null) warnings.push("The AI plan doesn't say its format version; read as version 1.");

  // Which export it answers.
  const pid = typeof json.package_id === "string" ? json.package_id.trim() : "";
  let record: AiPackageRecord | null = null;
  if (pid) {
    record = project.aiPackages.find((p) => p.id.toLowerCase() === pid.toLowerCase()) ?? null;
    if (!record) {
      return fail(
        project.aiPackages.length
          ? `This AI plan is for "${pid}", which wasn't exported from this folder. Open the folder that package came from, or export this folder again.`
          : `This AI plan is for "${pid}", but this folder has no record of its exports (they were made before this version). Export for AI again and ask the AI about the new package.`,
      );
    }
  } else if (project.aiPackages.length) {
    record = project.aiPackages[project.aiPackages.length - 1];
    warnings.push(`The AI plan doesn't name its package; checked against the latest export, "${record.id}".`);
  } else {
    warnings.push("The AI plan doesn't name its package and this folder has no export on record: matched by clip ID only, without checking the clips.");
  }

  const list = Array.isArray(json.suggestions) ? json.suggestions : [];
  if (!list.length) return fail('The AI plan\'s "suggestions" list is empty.');

  const items: ImportItem[] = [];
  const refused: string[] = [];
  const seen = new Set<number>();
  const byId = new Map<number, ClipEntry>();
  for (const e of project.clips) if (e.clipId !== null) byId.set(e.clipId, e);

  for (const raw of list) {
    if (!isObj(raw)) {
      refused.push("An entry that isn't an object was skipped.");
      continue;
    }
    const n = clipNumber(raw.clip_id);
    if (n === null) {
      refused.push(`An entry with clip_id ${JSON.stringify(raw.clip_id ?? null)} was skipped (not a clip ID like "CLIP_001").`);
      continue;
    }
    const id = clipIdText(n);
    if (seen.has(n)) {
      refused.push(`${id}: given twice; the first one is used.`);
      continue;
    }
    seen.add(n);
    const sent = record?.clips[id];
    if (record && !sent) {
      refused.push(`${id}: not in ${record.id}.`);
      continue;
    }
    // The clip as it is now: by its stable ID, else (renamed and re-numbered never happens) by fingerprint.
    const entry = byId.get(n) ?? (sent ? project.clips.find((c) => sameClip(c, sent)) : undefined);
    if (!entry) {
      refused.push(`${id}: that clip isn't in this folder anymore.`);
      continue;
    }
    if (sent && !sameClip(entry, sent)) {
      refused.push(`${id}: ${entry.file} has changed since the export (a different file now).`);
      continue;
    }
    const notes: string[] = [];
    const dur = sent?.durationSec && sent.durationSec > 0 ? sent.durationSec : null;
    const inside = (t: number | null) => t === null || (t >= -0.05 && (dur === null || t <= dur + 0.05));
    let tIn = num(raw.in_sec);
    let tAct = num(raw.action_sec);
    let tOut = num(raw.out_sec);
    if (!inside(tIn) || !inside(tOut) || (tIn !== null && tOut !== null && tOut - tIn < 0.1)) {
      notes.push("its IN/OUT don't fit inside the clip, so they were ignored");
      tIn = null;
      tOut = null;
    }
    if (!inside(tAct)) {
      notes.push("its ACTION is outside the clip, so it was ignored");
      tAct = null;
    }
    const clamp = (t: number | null) => (t === null ? null : r3(Math.min(dur ?? t, Math.max(0, t))));
    let score = num(raw.score);
    if (score !== null && (score < 0 || score > 10)) {
      notes.push(`score ${score} isn't 0-10, so it was left out`);
      score = null;
    }
    let position = num(raw.sequence_position);
    if (position !== null && (!Number.isInteger(position) || position < 1)) position = null;
    const roleText = typeof raw.role === "string" ? raw.role.trim().toLowerCase().slice(0, 24) : "";
    const role = roleText || (position === null && tIn === null ? "skip" : "");
    if (role && !ANSWER_ROLES.includes(role)) notes.push(`role "${role}" isn't one of the usual ones`);
    if (role === "skip") position = null;
    const reason = typeof raw.reason === "string" ? raw.reason.trim().replace(/\s+/g, " ").slice(0, 400) : "";
    const label = aiLabel(raw.label);
    // The trim rule: only for clips in the montage, against the owner's marks as they are now.
    const why = typeof raw.shorten_reason === "string" ? raw.shorten_reason.trim().replace(/\s+/g, " ").slice(0, 400) : "";
    const own = role !== "skip" && entry.marks ? entry.marks : null;
    const kept = keepOwnMarks({ in: tIn, out: tOut }, own);
    if (kept.restored.length) notes.push(`it shortened your cut, so your ${kept.restored.join(" and ")} ${kept.restored.length > 1 ? "were" : "was"} kept`);
    const shortened = kept.restored.length > 0;
    // The song (R4 A): where the clip starts in it, and the strong hit its ACTION lands on (seconds in the song).
    const songTime = (v: unknown) => {
      const t = num(v);
      return role !== "skip" && t !== null && t >= 0 && t <= 3600 ? r3(t) : null;
    };
    const songIn = songTime(raw.song_in_sec);
    const payoffOn = songTime(raw.payoff_on_sec);
    items.push({
      file: entry.file,
      clipId: id,
      notes,
      ...(kept.restored.length ? { keptOwn: true } : {}),
      suggestion: { in: clamp(kept.in), action: clamp(tAct), out: clamp(kept.out), score, position, role, reason, label, ...(shortened && why ? { shortenReason: why } : {}), ...(songIn !== null ? { songIn } : {}), ...(payoffOn !== null ? { payoffOn } : {}), package: record?.id ?? pid, state: "new" },
    });
  }
  const unanswered = record ? Object.keys(record.clips).filter((id) => !seen.has(clipNumber(id) ?? -1)) : [];
  if (!items.length) {
    return { ok: false, message: "None of the suggestions could be used (see below).", packageId: record?.id ?? (pid || null), items, refused, warnings, unanswered };
  }
  return { ok: true, message: null, packageId: record?.id ?? (pid || null), items, refused, warnings, unanswered };
}

/**
 * The AI's optional short name for a clip (docs/20 item 20): one line, at most AI_LABEL_MAX characters (cut at a
 * word, never mid-word when there's a space to cut at). Not a string: none.
 */
export function aiLabel(v: unknown): string {
  if (typeof v !== "string") return "";
  const t = v.replace(/\s+/g, " ").trim();
  if (t.length <= AI_LABEL_MAX) return t;
  const cut = t.slice(0, AI_LABEL_MAX + 1);
  const at = cut.lastIndexOf(" ");
  return (at > AI_LABEL_MAX / 2 ? cut.slice(0, at) : t.slice(0, AI_LABEL_MAX)).trim();
}

/**
 * The project with the answer's suggestions on its clips. An import replaces the earlier import (and its plan): a
 * clip the answer doesn't mention loses an older suggestion that was still waiting, and (round 2 review 2b) one
 * accepted from an earlier answer to this same package, so it leaves the montage. Its marks stay as they are.
 * Accepted / rejected suggestions of other packages stay as history (they're outside the new plan anyway).
 */
export function applyImport(project: ClipProject, items: ImportItem[]): ClipProject {
  const by = new Map(items.map((i) => [i.file, i.suggestion]));
  const pkg = items[0]?.suggestion.package ?? null;
  return {
    ...project,
    clips: project.clips.map((c) => {
      const s = by.get(c.file);
      if (s) return { ...c, suggestion: s };
      if (c.suggestion?.state === "new") return { ...c, suggestion: null };
      return c.suggestion?.state === "accepted" && c.suggestion.package === pkg ? { ...c, suggestion: null } : c;
    }),
  };
}

/** The marks an accepted suggestion gives: its times where it has them, the clip's own where it doesn't. */
export function acceptedMarks(s: AiSuggestion, current: { in: number; action: number | null; out: number }): { in: number; action: number | null; out: number } {
  let tIn = s.in ?? current.in;
  let tOut = s.out ?? current.out;
  if (tOut <= tIn) {
    tIn = current.in;
    tOut = current.out;
  }
  return { in: tIn, action: s.action ?? current.action, out: tOut };
}
