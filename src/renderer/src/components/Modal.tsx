import { useEffect, useState, type ReactNode } from "react";

/** A simple dialog with a title, scrollable text and a Copy button. */
export function TextModal({ title, text, onClose, note, actions }: { title: string; text: string; onClose: () => void; note?: ReactNode; actions?: ReactNode }) {
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const copy = async () => {
    await navigator.clipboard.writeText(text);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };

  return (
    <div className="modal-backdrop" onMouseDown={onClose}>
      <div className="modal bracketed" role="dialog" aria-label={title} onMouseDown={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <h2>{title}</h2>
          <button className="icon-btn" onClick={onClose} aria-label="Close">
            ✕
          </button>
        </div>
        {note && <p className="modal-note">{note}</p>}
        <pre className="modal-text">{text || "(empty)"}</pre>
        <div className="modal-actions">
          {actions}
          <button className="btn btn-outline" onClick={copy}>
            {copied ? "Copied" : "Copy"}
          </button>
          <button className="btn btn-primary" onClick={onClose}>
            Close
          </button>
        </div>
      </div>
    </div>
  );
}
