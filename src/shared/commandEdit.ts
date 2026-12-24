// Editing helpers for the command rows (stage 5c): rows switched off stay in place ("off" rows,
// re-ticking puts the option back where it was), the "+ Add option" list with sensible default
// values, and the run-time channel check. Pure, so it is tested without the window.

import type { Notice } from "../recipes/types";
import { ENCODER_SPECIFIC, encoderFamily, GPU_ENCODER_OF, OPTION_INFO, QUALITY_OPTIONS, optionInfo, type OptionInfo } from "./commandOptions";
import { encodeValue, encoderChoices, encoderOf, parseRows, rowsOfArgs, type CommandRow, type Detected } from "./commandRows";
import { EDITOR_TEXT } from "./editorText";
import type { ProbeInfo } from "./probe";

// ---------------- rows switched off ----------------

/** A row taken out of the command while editing: shown greyed where it was until the editor closes. */
export interface OffRow {
  id: number;
  option: string;
  /** Its value (none for on/off switches). */
  value?: string;
  /**
   * What it came after on screen: a row (rowKey), another off row ("off:<id>"), or null when it
   * was the first. Following the chain puts rows back in their old order, whatever order they
   * are switched back on in.
   */
  after: string | null;
}

/** Identity of a row inside one command: kind, option and occurrence. */
export const rowKey = (r: CommandRow) => `${r.kind}|${r.option ?? ""}|${r.occurrence}`;
const offKey = (o: OffRow) => `off:${o.id}`;

const editable = (r: CommandRow) => r.kind !== "program" && r.kind !== "app";

let offIds = 0;

/** The rows to show, with off rows placed after what they followed. */
export function withOffRows(rows: CommandRow[], offs: OffRow[]): ({ row: CommandRow; index: number } | { off: OffRow })[] {
  const shown: ({ row: CommandRow; index: number } | { off: OffRow })[] = [];
  const placed = new Set<number>();
  const push = (key: string | null) => {
    for (const o of offs) {
      if (o.after !== key || placed.has(o.id)) continue;
      placed.add(o.id);
      shown.push({ off: o });
      push(offKey(o));
    }
  };
  const anchored = (o: OffRow): boolean => {
    if (o.after === null) return true;
    if (o.after.startsWith("off:")) {
      const prev = offs.find((x) => offKey(x) === o.after);
      return !!prev && anchored(prev);
    }
    return rows.some((r) => rowKey(r) === o.after);
  };
  push(null);
  rows.forEach((row, index) => {
    if (!editable(row)) return;
    if (row.kind === "output") {
      // Off rows whose anchor is gone (e.g. typed away) go just before the output.
      for (const o of offs) {
        if (placed.has(o.id) || anchored(o)) continue;
        placed.add(o.id);
        shown.push({ off: o });
        push(offKey(o));
      }
    }
    shown.push({ row, index });
    push(rowKey(row));
  });
  for (const o of offs) if (!placed.has(o.id)) shown.push({ off: o });
  return shown;
}

/** Takes a row out of the text and remembers where it was (it stays on screen, greyed). */
export function switchOff(text: string, row: CommandRow, offs: OffRow[]): { text: string; offs: OffRow[] } | null {
  const rows = parseRows(text);
  const now = rows.find((r) => rowKey(r) === rowKey(row));
  if (!now || !now.option || (now.kind !== "option" && now.kind !== "flag")) return null;
  // What it follows on screen (a row or an off row).
  const shown = withOffRows(rows, offs);
  const at = shown.findIndex((x) => "row" in x && x.row === now);
  const prev = at > 0 ? shown[at - 1] : undefined;
  const after = prev ? ("off" in prev ? offKey(prev.off) : rowKey(prev.row)) : null;
  // Remove the row and the spaces before it (or after it, at the start of a line).
  let a = now.start;
  let b = now.end;
  while (a > 0 && (text[a - 1] === " " || text[a - 1] === "\t")) a--;
  if (a === 0 || text[a - 1] === "\n") {
    a = now.start;
    while (b < text.length && (text[b] === " " || text[b] === "\t")) b++;
  }
  const off: OffRow = { id: ++offIds, option: now.option, ...(now.kind === "option" ? { value: now.value } : {}), after };
  // Off rows that followed this row now follow it as an off row.
  const key = rowKey(now);
  return { text: text.slice(0, a) + text.slice(b), offs: [...offs.map((o) => (o.after === key ? { ...o, after: offKey(off) } : o)), off] };
}

/** Puts an off row back where it was. */
export function switchOn(text: string, off: OffRow, offs: OffRow[]): { text: string; offs: OffRow[] } {
  const rows = parseRows(text);
  const piece = off.option + (off.value !== undefined ? " " + encodeValue(off.value) : "");
  // Follow the chain back to the nearest row that is in the command.
  let anchor = off.after;
  const seen = new Set<string>();
  while (anchor?.startsWith("off:") && !seen.has(anchor)) {
    seen.add(anchor);
    anchor = offs.find((o) => offKey(o) === anchor)?.after ?? null;
  }
  let next: string;
  const anchorRow = anchor === null ? undefined : rows.find((r) => rowKey(r) === anchor);
  const first = rows.find(editable);
  const out = rows.find((r) => r.kind === "output");
  if (anchor === null && first) next = text.slice(0, first.start) + piece + " " + text.slice(first.start);
  else if (anchorRow) next = text.slice(0, anchorRow.end) + " " + piece + text.slice(anchorRow.end);
  else if (out) next = text.slice(0, out.start) + piece + " " + text.slice(out.start);
  else {
    const end = text.trimEnd().length;
    next = text.slice(0, end) + " " + piece + text.slice(end);
  }
  // Off rows that followed it now follow the row it became.
  const back = parseRows(next).filter((r) => r.option === off.option && (off.value === undefined || r.value === off.value));
  const key = back.length ? rowKey(back.find((r) => !rows.some((x) => rowKey(x) === rowKey(r) && x.value === r.value)) ?? back[back.length - 1]) : null;
  const rest = offs.filter((o) => o.id !== off.id).map((o) => (o.after === offKey(off) ? { ...o, after: key ?? off.after } : o));
  return { text: next, offs: rest };
}

// ---------------- "+ Add option" ----------------

export interface AddChoice {
  info: OptionInfo;
  /** What is written into the command (with a stream specifier where one is needed). */
  option: string;
  fit: "fits" | "general" | "other";
  /**
   * Why it is held back behind "Show all options" (stage 5d): it is for another encoder than the
   * command's, or for hardware this PC doesn't have, e.g. "AMD only, not detected".
   */
  hidden?: string;
}

/** The encoders an option is for, or null when it isn't tied to encoders. */
function encodersFor(info: OptionInfo): string[] | null {
  if (info.byEncoder) return [...new Set(info.byEncoder.flatMap((g) => g.encoders))];
  return ENCODER_SPECIFIC[info.option] ?? null;
}

/** Is this encoder in the user's FFmpeg (and, for a graphics card, did its test pass)? Unknown list: yes. */
function onThisPC(enc: string, detected: Detected): boolean {
  if (!detected.encoders?.length) return true;
  if (!detected.encoders.includes(enc)) return false;
  const gpu = GPU_ENCODER_OF[enc];
  return !gpu || !!detected.gpu?.[gpu]?.ok;
}

function hiddenReason(info: OptionInfo, fit: AddChoice["fit"], venc: string | undefined, detected: Detected): string | undefined {
  const encs = encodersFor(info);
  if (!encs) return undefined;
  const T = EDITOR_TEXT.addOption;
  const families = [...new Set(encs.map(encoderFamily))];
  const base = families.length === 1 ? T.only(families[0]) : T.forFamilies(families.join(", "));
  if (!encs.some((e) => onThisPC(e, detected))) return `${base}, ${T.notDetected}`;
  if (fit === "other") return `${base}; ${T.commandUses(venc ?? "")}`;
  return undefined;
}

/** Options that may appear more than once, so they are offered even when present. */
const REPEATABLE = new Set(["-map", "-metadata", "-metadata:s", "-disposition"]);
const WRITE_AS: Record<string, string> = { "-metadata:s": "-metadata:s:a:0", "-disposition": "-disposition:a:0" };

/**
 * The curated options to offer, the ones that fit the command's encoder first, then general
 * ones, then options for other encoders. Options already in the command are left out (except
 * repeatable ones such as -map). `search` matches the name, the option or the explanation.
 */
export function addOptionList(rows: CommandRow[], search = "", detected: Detected = {}): AddChoice[] {
  const present = new Set(rows.map((r) => r.info?.option).filter(Boolean));
  const venc = encoderOf(rows, "video");
  const aenc = encoderOf(rows, "audio");
  const q = search.trim().toLowerCase();
  const out: AddChoice[] = [];
  for (const info of OPTION_INFO) {
    if (present.has(info.option) && !REPEATABLE.has(info.option)) continue;
    if (q && !`${info.name} ${info.option} ${info.explain}`.toLowerCase().includes(q)) continue;
    const fit = fitOf(info, venc, aenc);
    const hidden = hiddenReason(info, fit, venc, detected);
    out.push({ info, option: WRITE_AS[info.option] ?? info.option, fit, ...(hidden ? { hidden } : {}) });
  }
  const order = { fits: 0, general: 1, other: 2 };
  return out.sort((a, b) => order[a.fit] - order[b.fit]);
}

function fitOf(info: OptionInfo, venc: string | undefined, aenc: string | undefined): AddChoice["fit"] {
  const enc = info.kind === "audio" ? aenc : venc;
  if (info.byEncoder) {
    if (!enc || enc === "copy" || enc === "none") return "general";
    if (info.byEncoder.some((g) => g.encoders.includes(enc))) return "fits";
    const known = OPTION_INFO.some((o) => o.byEncoder?.some((g) => g.encoders.includes(enc)));
    return known ? "other" : "general";
  }
  const q = QUALITY_OPTIONS[info.option];
  if (q) {
    if (!venc || venc === "copy" || venc === "none") return "general";
    if (q.includes(venc)) return "fits";
    return Object.values(QUALITY_OPTIONS).some((l) => l.includes(venc)) ? "other" : "general";
  }
  return "general";
}

/** Starting values for added options (everything else: the first choice, or empty). */
const DEFAULTS: Record<string, string> = {
  "-ss": "00:00:00",
  "-to": "00:01:00",
  "-t": "00:00:10",
  "-frames:v": "1",
  "-stream_loop": "1",
  "-loop": "1",
  "-fs": "50M",
  "-map": "0",
  "-map_metadata": "0",
  "-map_chapters": "0",
  "-c": "copy",
  "-c:a": "aac",
  "-c:s": "mov_text",
  "-b:v": "5M",
  "-maxrate": "8M",
  "-bufsize": "16M",
  "-level": "4.1",
  "-pix_fmt": "yuv420p",
  "-g": "250",
  "-r": "30",
  "-s": "1280x720",
  "-aspect": "16:9",
  "-fps_mode": "cfr",
  "-b:a": "192k",
  "-q:a": "2",
  "-ac": "2",
  "-ar": "48000",
  "-vf": "scale=1280:-2",
  "-af": "loudnorm",
  "-x265-params": "aq-mode=3",
  "-movflags": "+faststart",
  "-metadata": "title=My video",
  "-metadata:s": "language=eng",
  "-disposition": "default",
  "-avoid_negative_ts": "make_zero",
  "-hwaccel": "auto",
  "-threads": "0",
  "-strict": "experimental",
  "-cq": "28",
  "-qp": "28",
  "-global_quality": "25",
};
const CRF_BY_ENCODER: Record<string, string> = { libx264: "23", libx265: "28", "libvpx-vp9": "31", libsvtav1: "35", "libaom-av1": "30" };
const PREFERRED = ["medium", "p4", "balanced", "8", "high", "main", "vbr", "cqp"];

/** A sensible starting value for an added option; undefined for on/off switches. */
export function defaultValue(info: OptionInfo, rows: CommandRow[], detected: Detected): string | undefined {
  if (info.flag) return undefined;
  const venc = encoderOf(rows, "video");
  if (info.option === "-crf") return CRF_BY_ENCODER[venc ?? ""] ?? "23";
  if (info.option === "-c:v") return encoderChoices("video", detected).find((c) => c.value !== "copy")?.value ?? "copy";
  if (info.byEncoder) {
    const enc = info.kind === "audio" ? encoderOf(rows, "audio") : venc;
    const group = info.byEncoder.find((g) => enc && g.encoders.includes(enc)) ?? info.byEncoder[0];
    const values = group.choices.map(([v]) => v);
    return PREFERRED.find((p) => values.includes(p)) ?? values[0];
  }
  return DEFAULTS[info.option] ?? info.choices?.[0]?.[0] ?? "";
}

/** The curated entry of an off row or an option name, for its title. */
export const infoOf = (option: string) => optionInfo(option);

// ---------------- before running: tracks the command needs ----------------

/**
 * The plain-words reason to skip a file when the command maps a track of the first input that the
 * file doesn't have, e.g. "-map 0:v:0" on an audio-only file. Maps ending in "?" are optional and
 * never count; nothing is said without a scan.
 */
export function missingTrack(args: string[], probe: ProbeInfo | null): string | null {
  if (!probe) return null;
  const T = EDITOR_TEXT.missingTrack;
  for (const r of rowsOfArgs(args)) {
    if (r.kind !== "option" || r.option !== "-map" || !r.value || r.value.endsWith("?")) continue;
    const m = /^0:([vas])(?::(\d+))?$/.exec(r.value);
    if (!m) continue;
    const kind = m[1] as "v" | "a" | "s";
    const has = kind === "v" ? (probe.video ? 1 : 0) : kind === "a" ? probe.audio.length : probe.subtitles.length;
    const index = m[2] === undefined ? 0 : parseInt(m[2], 10);
    if (has === 0) return kind === "v" ? T.video : kind === "a" ? T.audio : T.subtitles;
    if (index >= has && kind !== "v") return T.nth(kind === "a" ? "audio" : "subtitle", index + 1, has);
  }
  return null;
}

// ---------------- run time: channels ----------------

/**
 * A warning for a file's row when the command asks for more audio channels (-ac) than your file
 * has, with the fix "Use N channels" (sets that command row to your file's count). The user can
 * still run it (it is only a warning).
 */
export function channelWarnings(args: string[], probe: ProbeInfo | null): Notice[] {
  const ac = rowsOfArgs(args).filter((r) => r.kind === "option" && r.info?.option === "-ac");
  if (!ac.length || !probe?.audio.length) return [];
  const known = probe.audio.map((a) => a.channels ?? 0);
  if (known.some((c) => !c)) return [];
  const source = Math.max(...known);
  const row = ac[ac.length - 1];
  const asked = parseInt(row.value ?? "", 10);
  if (!Number.isFinite(asked) || asked <= source) return [];
  return [
    {
      level: "warning",
      text: EDITOR_TEXT.channelsAbove(asked, source),
      fix: { label: `Use ${source} channel${source === 1 ? "" : "s"}`, row: { option: row.option!, occurrence: row.occurrence, value: String(source) } },
    },
  ];
}
