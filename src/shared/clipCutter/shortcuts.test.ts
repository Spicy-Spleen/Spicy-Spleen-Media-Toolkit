// Clip Cutter shortcut line and "All shortcuts" panel (owner 2026-12-22).
import { describe, expect, it } from "vitest";
import { isTypingTarget, SHORT_LINE, shortcutGroups } from "./shortcuts";

describe("Clip Cutter shortcuts", () => {
  it("the line under the screen shows only these six, in this order", () => {
    expect(SHORT_LINE.map((s) => `${s.keys.join("+")} ${s.word}`)).toEqual(["Space play", "I start", "O end", "Enter keep", "M maybe", "X reject"]);
  });

  it("the panel has the groups Play, Mark, Decide, Other, with every key the screen handles", () => {
    const groups = shortcutGroups(true);
    expect(groups.map((g) => g.name)).toEqual(["Play", "Mark", "Decide", "Other"]);
    const keys = groups.flatMap((g) => g.shortcuts.map((s) => s.keys.join("+")));
    for (const k of ["Space", "←+→", "Shift+← / →", "I", "O", "Shift+A", "A", "Ctrl+Z", "K", "Delete", "Enter", "M", "X", "↑+↓", "1–9", "L", "E", "Esc", "Win+H"]) {
      expect(keys).toContain(k);
    }
  });

  it("K moment (and removing a moment) stay hidden until the AI items are shown", () => {
    const all = (showAi: boolean) => shortcutGroups(showAi).flatMap((g) => g.shortcuts.map((s) => s.keys.join("+")));
    expect(all(false)).not.toContain("K");
    expect(all(false)).not.toContain("Delete");
    expect(all(true)).toContain("K");
    expect(SHORT_LINE.some((s) => s.keys.includes("K"))).toBe(false);
  });

  it("typing (or dictating) in the clip note's text box, the label or any text box never triggers a shortcut", () => {
    expect(isTypingTarget({ tagName: "TEXTAREA" })).toBe(true); // the clip note
    expect(isTypingTarget({ tagName: "INPUT", type: "text" })).toBe(true); // the label
    expect(isTypingTarget({ tagName: "INPUT" })).toBe(true);
    expect(isTypingTarget({ tagName: "DIV", isContentEditable: true })).toBe(true);
    // A checkbox, button or the page itself keeps the keys working.
    expect(isTypingTarget({ tagName: "INPUT", type: "checkbox" })).toBe(false);
    expect(isTypingTarget({ tagName: "BUTTON" })).toBe(false);
    expect(isTypingTarget({ tagName: "BODY" })).toBe(false);
    expect(isTypingTarget(null)).toBe(false);
  });
});
