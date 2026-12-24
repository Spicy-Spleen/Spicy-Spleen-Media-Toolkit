// Clip Cutter: the new file name from the user's pattern (docs/17 section 4.7).
// Tokens: {game} {date} {time} {label} {tags} {n}. An empty token takes its separator with it,
// so "{game} – {date} {time} – {label}" with no label gives "Halo – 2026-11-29 23-33-22".

export const DEFAULT_NAME_PATTERN = "{game} – {date} {time} – {label}";
export const NAME_TOKENS = ["game", "date", "time", "label", "tags", "n"] as const;
export type NameToken = (typeof NAME_TOKENS)[number];
export type NameValues = Partial<Record<NameToken, string>>;

const INVALID = /[<>:"/\\|?*\u0000-\u001f{}]/g;
/** Text between tokens that is only separators (spaces, dashes, dots, underscores, commas). */
const SEPARATOR_ONLY = /^[\s\-–—_.,·]*$/;
const MAX_NAME = 150;

/** A value safe inside a Windows file name (braces too, so a label can't add a token). */
export function cleanPart(s: string): string {
  return s.replace(INVALID, "_").replace(/\s+/g, " ").trim();
}

/** The file name without extension. Never empty: falls back to the game, then "clip". */
export function buildClipName(pattern: string, values: NameValues): string {
  const p = pattern.trim() || DEFAULT_NAME_PATTERN;
  // Split into [literal, token, literal, token, ..., literal].
  const pieces: { lit: boolean; text: string }[] = [];
  let last = 0;
  for (const m of p.matchAll(/\{(\w+)\}/g)) {
    const tok = m[1] as NameToken;
    if (!(NAME_TOKENS as readonly string[]).includes(tok)) continue; // unknown {word} stays as text
    pieces.push({ lit: true, text: p.slice(last, m.index) });
    pieces.push({ lit: false, text: cleanPart(values[tok] ?? "") });
    last = m.index! + m[0].length;
  }
  pieces.push({ lit: true, text: p.slice(last) });

  // An empty token removes the separator before it (or after it, at the start).
  for (let i = 0; i < pieces.length; i++) {
    const t = pieces[i];
    if (t.lit || t.text) continue;
    const before = pieces[i - 1];
    const after = pieces[i + 1];
    const valueEarlier = pieces.slice(0, i).some((x) => !x.lit && x.text);
    if (valueEarlier && SEPARATOR_ONLY.test(before.text)) before.text = "";
    else if (after && SEPARATOR_ONLY.test(after.text)) after.text = "";
  }
  let name = pieces.map((x) => (x.lit ? x.text.replace(INVALID, "_") : x.text)).join("");
  name = name.replace(/\s+/g, " ").replace(/^[\s\-–—_.,·]+|[\s\-–—_.,·]+$/g, "");
  if (name.length > MAX_NAME) name = name.slice(0, MAX_NAME).replace(/[\s.]+$/, "");
  return name || cleanPart(values.game ?? "") || "clip";
}

/** Tags as they appear in {tags} and in the file's comment: "Kill, Funny". */
export function tagText(tags: string[]): string {
  return tags.join(", ");
}

// ---------- montage cuts (docs/20 B; one place for both, round 2 review #8) ----------

/** "07" (two digits; three above 99). */
export function montageNumber(rank: number, total: number): string {
  return String(rank).padStart(total > 99 ? 3 : 2, "0");
}
/** The start of a montage cut's file name: "07 – ". */
export const montagePrefix = (rank: number, total: number) => `${montageNumber(rank, total)} – `;
/** The montage cut's metadata comment (docs/20 item 12): "Montage #7 of 27 · opener". */
export const montageComment = (rank: number, total: number, role: string) => `Montage #${rank} of ${total}${role ? ` · ${role}` : ""}`;
