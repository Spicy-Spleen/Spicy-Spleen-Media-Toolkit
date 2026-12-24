import { useEffect, useRef, type RefObject } from "react";

/**
 * Escape for a whole editor (docs/36 #7). Not while a window or list on top of it is open (Escape closes that first), nor
 * when the editor isn't on screen, nor when a field used the key itself (it calls preventDefault).
 */
export function useEscape(editor: RefObject<HTMLElement | null>, onEscape: () => void) {
  const latest = useRef(onEscape);
  latest.current = onEscape;
  useEffect(() => {
    let somethingOpen = false;
    // Seen before anything reacts to the key: by the time the second listener runs, that window may already be gone.
    const before = (e: KeyboardEvent) => {
      if (e.key === "Escape") somethingOpen = !!document.querySelector(".modal-backdrop, .cmd-add-picker");
    };
    const after = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.repeat || e.defaultPrevented || somethingOpen || !editor.current?.offsetParent) return;
      latest.current();
    };
    window.addEventListener("keydown", before, true);
    window.addEventListener("keydown", after);
    return () => {
      window.removeEventListener("keydown", before, true);
      window.removeEventListener("keydown", after);
    };
  }, []);
}
