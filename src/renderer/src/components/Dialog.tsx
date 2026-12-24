// A plain dialog (title, close button, Escape closes), and the "Only run commands you understand
// or trust" confirmation used by custom tools and by tool cards with advanced changes.

import { useEffect, type ReactNode } from "react";
import { EDITOR_TEXT } from "../../../shared/editorText";

export function Dialog({ title, children, onClose, className }: { title: string; children: ReactNode; onClose: () => void; className?: string }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  return (
    <div className="modal-backdrop" onMouseDown={onClose}>
      <div className={`modal bracketed${className ? ` ${className}` : ""}`} role="dialog" aria-label={title} onMouseDown={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <h2>{title}</h2>
          <button className="icon-btn" onClick={onClose} aria-label="Close">
            ✕
          </button>
        </div>
        <div className="modal-body">{children}</div>
      </div>
    </div>
  );
}

/** Asks before a command runs for the first time (and again whenever it changes). */
export function ConfirmCommand({ command, intro, onAnswer }: { command: string; intro: ReactNode; onAnswer: (ok: boolean) => void }) {
  return (
    <Dialog title={EDITOR_TEXT.confirm.title} onClose={() => onAnswer(false)}>
      <p>{intro}</p>
      <pre className="confirm-command">{command}</pre>
      <p className="muted">{EDITOR_TEXT.confirm.footer}</p>
      <div className="modal-actions">
        <button className="btn btn-outline" onClick={() => onAnswer(false)}>
          {EDITOR_TEXT.confirm.cancel}
        </button>
        <button className="btn btn-primary" onClick={() => onAnswer(true)}>
          {EDITOR_TEXT.confirm.ok}
        </button>
      </div>
    </Dialog>
  );
}
