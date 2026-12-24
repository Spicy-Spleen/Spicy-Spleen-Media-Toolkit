/**
 * Clip Cutter keyboard shortcuts, in one place: the short line under the screen and the "All shortcuts" panel both
 * read this list (owner 2026-12-22). The keys themselves are handled in ClipCutterScreen's onKey.
 */

export interface Shortcut {
  /** Drawn as small keys, one per entry ("Shift" + "A" = two keys). */
  keys: string[];
  /** What it does, in a few words. */
  word: string;
  /** An AI item (docs/24 B1 tweak): listed only once the AI items are shown. */
  ai?: boolean;
}

export interface ShortcutGroup {
  name: "Play" | "Mark" | "Decide" | "Other";
  shortcuts: Shortcut[];
}

/** The six on the line under the screen, in this order. */
export const SHORT_LINE: Shortcut[] = [
  { keys: ["Space"], word: "play" },
  { keys: ["I"], word: "start" },
  { keys: ["O"], word: "end" },
  { keys: ["Enter"], word: "keep" },
  { keys: ["M"], word: "maybe" },
  { keys: ["X"], word: "reject" },
];

const GROUPS: ShortcutGroup[] = [
  {
    name: "Play",
    shortcuts: [
      { keys: ["Space"], word: "Play / pause" },
      { keys: ["←", "→"], word: "One frame back / forward" },
      { keys: ["Shift", "← / →"], word: "One second back / forward" },
    ],
  },
  {
    name: "Mark",
    shortcuts: [
      { keys: ["I"], word: "Start (IN) here" },
      { keys: ["O"], word: "End (OUT) here" },
      { keys: ["Shift", "A"], word: "ACTION here" },
      { keys: ["A"], word: "Start and end around ACTION" },
      { keys: ["Ctrl", "Z"], word: "Undo the last mark" },
      { keys: ["K"], word: "Add a moment here (for the AI)", ai: true },
      { keys: ["Delete"], word: "Remove the selected moment", ai: true },
    ],
  },
  {
    name: "Decide",
    shortcuts: [
      { keys: ["Enter"], word: "Keep, then next clip" },
      { keys: ["M"], word: "Maybe, then next clip" },
      { keys: ["X"], word: "Reject, then next clip" },
      { keys: ["↑", "↓"], word: "Previous / next clip" },
    ],
  },
  {
    name: "Other",
    shortcuts: [
      { keys: ["1–9"], word: "Tags on / off" },
      { keys: ["L"], word: "Type a label (Enter there: keep, then next clip)" },
      { keys: ["E"], word: "Cut this clip Precise" },
      { keys: ["S"], word: "Save the frame on screen as a picture (PNG)" },
      { keys: ["Esc"], word: "Leave a text box (the keys work again)" },
      { keys: ["Win", "H"], word: "Talk instead of typing (Windows voice typing, in a text box)" },
    ],
  },
];

/** Every shortcut in its group; the AI ones only when the AI items are shown. */
export function shortcutGroups(showAi: boolean): ShortcutGroup[] {
  return GROUPS.map((g) => ({ ...g, shortcuts: g.shortcuts.filter((s) => showAi || !s.ai) }));
}

/**
 * True when a key press goes to a box you type in (a text input, the clip note's text box, anything editable): then
 * the Clip Cutter shortcuts stay quiet, also for dictation (Windows voice typing sends its text to the same box). A
 * checkbox, radio or button keeps the keys working (docs/19 #11).
 */
export function isTypingTarget(t: { tagName?: string; type?: string; isContentEditable?: boolean } | null | undefined): boolean {
  if (!t) return false;
  const tag = (t.tagName ?? "").toUpperCase();
  if (tag === "TEXTAREA" || t.isContentEditable) return true;
  return tag === "INPUT" && !["checkbox", "radio", "button"].includes((t.type ?? "text").toLowerCase());
}
