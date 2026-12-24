// The Langolier progress bar (app.css "Batch bar: the chomp loop"): a blue fill, film-frame food and the chomping
// mascot. Decoration only. With Windows "Show animations" off (prefers-reduced-motion) the mouth stays closed, the
// food is hidden and nothing slides.

import { useCallback, useRef, useState, type CSSProperties } from "react";

/** px between the film frames on the bar (app.css --food-step). */
const FOOD_SPACING = (14 * 40) / 24;

/**
 * How many film frames fill the bar's track: its width in spacings plus two past the end (hidden), updated whenever
 * the track changes size (window resized, full screen).
 */
export function useFoodCount(): [(el: HTMLDivElement | null) => void, number] {
  const [count, setCount] = useState(16);
  const observer = useRef<ResizeObserver | null>(null);
  const ref = useCallback((el: HTMLDivElement | null) => {
    observer.current?.disconnect();
    observer.current = null;
    if (!el) return;
    const update = () => setCount(Math.ceil(el.clientWidth / FOOD_SPACING) + 2);
    update();
    observer.current = new ResizeObserver(update);
    observer.current.observe(el);
  }, []);
  return [ref, count];
}

/** The bar on its own: `percent` 0-100; `chomping` while the work runs. */
export function ChompBar({ percent, chomping }: { percent: number; chomping: boolean }) {
  const [trackRef, foodCount] = useFoodCount();
  const pct = Math.max(0, Math.min(100, Math.round(percent)));
  return (
    <div ref={trackRef} className={`batch-track${chomping ? " chomping" : ""}`}>
      <div className="batch-fill" style={{ width: `${pct}%` }} />
      <span className="chomp-foods" aria-hidden="true" style={{ "--chomp-x": `max(-6px, calc(${pct}% - 24px))` } as CSSProperties}>
        {Array.from({ length: foodCount }, (_, j) => (
          <span key={j} className="chomp-food" style={{ "--d": j + 1 } as CSSProperties} />
        ))}
      </span>
      <span className="chomp-mascot" aria-hidden="true" style={{ left: `max(-6px, calc(${pct}% - 24px))` }} />
    </div>
  );
}
