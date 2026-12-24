// A text box that is resized by dragging its whole bottom edge, not only the corner (docs/05).

import { useRef, type ReactNode, type TextareaHTMLAttributes } from "react";

interface Props extends TextareaHTMLAttributes<HTMLTextAreaElement> {
  wrapClassName?: string;
  /** Inside the box, under the text (Clip Cutter's note: the counter); the edge to drag is below it. */
  footer?: ReactNode;
  /** While dragging: the text's real height (within the CSS min and max), and the edge being dragged. */
  onHeight?: (height: number, edge: HTMLElement) => void;
}

export function ResizableTextarea({ wrapClassName, footer, onHeight, ...props }: Props) {
  const box = useRef<HTMLTextAreaElement>(null);
  const startDrag = (e: React.PointerEvent<HTMLDivElement>) => {
    const el = box.current;
    if (!el) return;
    e.preventDefault();
    const handle = e.currentTarget;
    handle.setPointerCapture(e.pointerId);
    const startY = e.clientY;
    const startH = el.getBoundingClientRect().height;
    const move = (ev: PointerEvent) => {
      el.style.height = `${Math.max(60, startH + ev.clientY - startY)}px`;
      onHeight?.(el.getBoundingClientRect().height, handle);
    };
    const up = () => {
      handle.removeEventListener("pointermove", move);
      handle.removeEventListener("pointerup", up);
      handle.removeEventListener("pointercancel", up);
    };
    handle.addEventListener("pointermove", move);
    handle.addEventListener("pointerup", up);
    handle.addEventListener("pointercancel", up);
  };
  return (
    <div className={`resizable-box${wrapClassName ? ` ${wrapClassName}` : ""}`}>
      <textarea ref={box} {...props} />
      {footer}
      <div className="resize-edge" onPointerDown={startDrag} title="Drag to make the box taller or shorter" aria-hidden="true" />
    </div>
  );
}
