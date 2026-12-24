// Inspect: see the moment (docs/27 #10). A line across the bitrate graph and the sound spectrum (the same real time on
// both), and the video's picture at that moment in a panel beside the graphs. No play button, no sound.
//
// The picture comes from the window's own video player through spicy-media://inspect/ (only the file open in Inspect
// is served), as in Clip Cutter. When the player can't show this video, FFmpeg makes a still when the line is
// released; when that fails too: "No picture for this video type".

import { useEffect, useRef, useState, type ReactNode } from "react";
import { inspectMediaUrl } from "../../../shared/clipCutter/ipcTypes";
import { fractionAt, momentClock, timeAt } from "../../../shared/inspectMoment";

/** A graph with the moment line over it. Click or drag anywhere on it to move the line (on every graph at once). */
export function MomentTrack({
  t,
  total,
  onMove,
  onRelease,
  className,
  children,
}: {
  t: number;
  total: number;
  onMove: (t: number) => void;
  onRelease: (t: number) => void;
  className?: string;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const dragging = useRef(false);
  const at = (clientX: number) => {
    const r = ref.current!.getBoundingClientRect();
    return timeAt((clientX - r.left) / Math.max(1, r.width), total);
  };
  return (
    <div
      ref={ref}
      className={`moment-track${className ? ` ${className}` : ""}`}
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        dragging.current = true;
        e.currentTarget.setPointerCapture(e.pointerId);
        onMove(at(e.clientX));
      }}
      onPointerMove={(e) => {
        if (dragging.current) onMove(at(e.clientX));
      }}
      onPointerUp={(e) => {
        if (!dragging.current) return;
        dragging.current = false;
        onRelease(at(e.clientX));
      }}
      onPointerCancel={() => (dragging.current = false)}
    >
      {children}
      <div className="moment-line" style={{ left: `${fractionAt(t, total) * 100}%` }}>
        <span className={`moment-chip${fractionAt(t, total) > 0.85 ? " left" : ""}`}>{momentClock(t)}</span>
      </div>
    </div>
  );
}

/** The picture at the line's time, in a box of fixed size (nothing moves while it loads). */
export function MomentPicture({ file, t, released, inPlayer }: { file: string; t: number; released: number; inPlayer: boolean }) {
  const video = useRef<HTMLVideoElement>(null);
  const [playerFailed, setPlayerFailed] = useState(false);
  const [still, setStill] = useState<{ src: string | null; at: number } | null>(null);
  const [busy, setBusy] = useState(false);
  const useStills = !inPlayer || playerFailed;

  useEffect(() => {
    setPlayerFailed(false);
    setStill(null);
  }, [file]);

  // The player follows the line while it moves.
  useEffect(() => {
    if (useStills || !video.current) return;
    const v = video.current;
    const target = Math.min(t, Number.isFinite(v.duration) ? Math.max(0, v.duration - 0.05) : t);
    if (Math.abs(v.currentTime - target) > 0.01) v.currentTime = target;
  }, [t, useStills]);

  // Stills: one when the line is released (and the first one at once).
  useEffect(() => {
    if (!useStills) return;
    let gone = false;
    setBusy(true);
    const at = t;
    void window.spicy
      .inspectFrame(file, at)
      .catch(() => null)
      .then((src) => {
        if (gone) return;
        setBusy(false);
        setStill({ src, at });
      });
    return () => {
      gone = true;
    };
  }, [useStills, released, file]);

  return (
    <div className="moment-picture">
      {!useStills ? (
        <video ref={video} src={inspectMediaUrl(file)} muted preload="auto" playsInline onError={() => setPlayerFailed(true)} />
      ) : still?.src ? (
        <img src={still.src} alt="" />
      ) : still && !busy ? (
        <span className="moment-none">No picture for this video type</span>
      ) : (
        <span className="moment-none muted">Getting the picture…</span>
      )}
      {useStills && busy && still?.src && <span className="moment-busy">Getting the picture…</span>}
    </div>
  );
}
