// Undo and redo for the My Tools command editor (stage 5c): Ctrl+Z, Ctrl+Y and Ctrl+Shift+Z.
// Row changes and typing in the command box share one history. Typing is grouped: keys pressed
// within a second of each other undo together. There is no Undo button: Cancel reverts to saved.

import { useCallback, useRef, useState, type KeyboardEvent } from "react";
import type { OffRow } from "../../shared/commandEdit";

export interface EditorState {
  text: string;
  /** The output file type (custom tools; tool cards keep the tool's). */
  ext: string;
  /** Rows switched off while editing (shown greyed where they were). */
  offs: OffRow[];
}

const TYPING_GROUP_MS = 1000;

export function useCommandHistory(initial: EditorState) {
  const [state, setState] = useState(initial);
  const current = useRef(initial);
  const past = useRef<EditorState[]>([]);
  const future = useRef<EditorState[]>([]);
  const lastTyping = useRef(0);

  /** A new state. `typing`: from the command box (grouped with other typing close in time). */
  const change = useCallback((patch: Partial<EditorState>, opts: { typing?: boolean } = {}) => {
    const next = { ...current.current, ...patch };
    const now = Date.now();
    const grouped = opts.typing && now - lastTyping.current < TYPING_GROUP_MS;
    if (!grouped) past.current.push(current.current);
    if (past.current.length > 300) past.current.shift();
    future.current = [];
    lastTyping.current = opts.typing ? now : 0;
    current.current = next;
    setState(next);
  }, []);

  const undo = useCallback(() => {
    const prev = past.current.pop();
    if (!prev) return;
    future.current.push(current.current);
    lastTyping.current = 0;
    current.current = prev;
    setState(prev);
  }, []);

  const redo = useCallback(() => {
    const next = future.current.pop();
    if (!next) return;
    past.current.push(current.current);
    lastTyping.current = 0;
    current.current = next;
    setState(next);
  }, []);

  /**
   * Put on the editor's outer element (onKeyDownCapture). A row's own text box keeps its normal
   * undo while it is being typed in; everywhere else Ctrl+Z / Ctrl+Y use this history.
   */
  const onKeyDown = useCallback(
    (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.altKey) return;
      const t = e.target as HTMLElement;
      if (t.tagName === "INPUT" && t.closest(".cmd-row")) return;
      if (t.tagName === "INPUT" && !t.closest(".cmd-rows-wrap") && t.id !== "tool-cmd" && t.id !== "card-cmd") return; // name, description…
      if (t.tagName === "TEXTAREA" && t.id !== "tool-cmd" && t.id !== "card-cmd") return; // notes
      const k = e.key.toLowerCase();
      if (k === "z" && !e.shiftKey) {
        e.preventDefault();
        undo();
      } else if (k === "y" || (k === "z" && e.shiftKey)) {
        e.preventDefault();
        redo();
      }
    },
    [undo, redo],
  );

  return { state, change, undo, redo, onKeyDown };
}
