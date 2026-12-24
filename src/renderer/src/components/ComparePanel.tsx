// Compare (docs/11_Sample_and_Compare.md, mockups 33_3 to 33_5): the original and the samples at the
// same moment, as still pictures pulled by the main process (1c). Views: Side by side (default,
// remembered), Flip, Wipe; zoom 1x/2x/4x with the same panning on every picture and a small map;
// a half-second timeline with ◀ ▶ keys; label pickers for samples A/B. Under each picture a caption
// with its numbers and "× Remove" (owner's drawing, Compare polish 2026-11-26); one short estimate
// line at the bottom. At 1x every picture shows the whole frame (decision 11).

import { useCallback, useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import {
  ESTIMATE_INFO,
  FRAME_MAX_WIDTH,
  captionText,
  compareFootText,
  HDR_LABEL,
  WIDTH_LABEL,
  spotChoices,
  TIMELINE_STEP,
  VFR_NOTE,
  clock,
  lastPosition,
  openingPosition,
  type FrameSide,
  type Letter,
  type SampleView,
} from "../../../shared/sample";
import { Icon } from "./Icon";
import { INITIAL_LOOK, panTo, placement, zoomTo, type Zoom } from "../compareLook";

export type CompareViewKind = "side" | "flip" | "wipe";
const VIEWS: [CompareViewKind, string][] = [
  ["side", "Side by side"],
  ["flip", "Flip"],
  ["wipe", "Wipe"],
];
const ZOOMS: Zoom[] = [1, 2, 4];
/** Room under the pictures for the caption (two lines) and for the hint line when there is one. */
const CAPTION_HEIGHT = 44;
const HINT_HEIGHT = 18;

interface Props {
  view: SampleView;
  kind: CompareViewKind;
  onKind: (k: CompareViewKind) => void;
  /** What the left and right pictures show (the label pickers). */
  picks: [FrameSide, FrameSide];
  onPicks: (p: [FrameSide, FrameSide]) => void;
  onBack: () => void;
  /** "Sample another spot" for these samples (the ones on screen, decision 12). */
  onAnother: (letters: Letter[]) => void;
  onRemove: (letter: Letter) => void;
  /** A sample is being made or the batch runs: no new spot now. */
  busy: boolean;
}

export function ComparePanel({ view, kind, onKind, picks, onPicks, onBack, onAnother, onRemove, busy }: Props) {
  const cmp = view.compare!;
  // The spot switch (owner, 2026-11-26): once a second spot exists, the pictures can show it. A spot
  // can be chosen when every sample on screen has it; otherwise Spot 1.
  const choices = spotChoices(view.samples, picks);
  const [spotIdx, setSpotIdx] = useState(0);
  const usable = choices[spotIdx]?.ok ? spotIdx : 0;
  const spot = choices[usable]?.spot ?? cmp.spot;
  const last = lastPosition(spot.len);
  const [pos, setPos] = useState(() => openingPosition(spot.len));
  // ONE zoom/pan for every picture; a fresh panel (each opening) starts at 1x, centred.
  const [look, setLook] = useState(INITIAL_LOOK);
  const { zoom, pan } = look;
  const setZoom = (z: Zoom) => setLook((l) => zoomTo(l, z));
  const setPan = (p: { x: number; y: number }) => setLook((l) => panTo(l, p));
  const [wipe, setWipe] = useState(0.5);
  const [flipped, setFlipped] = useState(false);
  const [frames, setFrames] = useState<Partial<Record<string, string>>>({});
  const [tonemapped, setTonemapped] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);

  // A new spot (another file) starts at the opening position again.
  useEffect(() => setPos(openingPosition(spot.len)), [spot.start, spot.len]);

  // ---------- the pictures ----------
  // Pulled for both picks at the current moment; the old picture stays until the new one is there.
  const version = view.samples.map((s) => `${s.letter}${s.bytes}`).join("|");
  const request = useRef(0);
  useEffect(() => {
    const n = ++request.current;
    const sides = [...new Set(picks)];
    for (const side of sides) {
      void window.spicy.sampleFrame(side, pos, usable === 1 ? 1 : 0).then((r) => {
        if (n !== request.current) return;
        if (r.ok) {
          setFrames((f) => ({ ...f, [side]: r.dataUrl }));
          if (r.tonemapped) setTonemapped(true);
          setFailed(null);
        } else setFailed(r.message);
      });
    }
  }, [pos, picks[0], picks[1], version, usable]);

  // ---------- sizes: the biggest box of the video's shape that fits (whole frame at 1x) ----------
  const aspect = cmp.width && cmp.height ? cmp.width / cmp.height : 16 / 9;
  const [box, setBox] = useState({ W: 800, H: 400 });
  const observer = useRef<ResizeObserver | null>(null);
  const stageRef = useCallback((el: HTMLDivElement | null) => {
    observer.current?.disconnect();
    if (!el) return;
    const update = () => setBox({ W: el.clientWidth - 16, H: el.clientHeight - 12 });
    update();
    observer.current = new ResizeObserver(update);
    observer.current.observe(el);
  }, []);
  const two = kind === "side";
  const hint =
    kind === "side"
      ? zoom > 1
        ? "Drag a picture to look around; both move together."
        : ""
      : kind === "flip"
        ? `Click the picture or press Space to flip between ${picks[0] === "file" ? "the original" : `sample ${picks[0]}`} and ${picks[1] === "file" ? "the original" : `sample ${picks[1]}`}.`
        : `Drag the blue line to wipe between them${zoom > 1 ? " · drag the picture to look around · the small map shows where you are" : ""}.`;
  const hintShown = !!(hint || failed || cmp.vfr);
  const below = CAPTION_HEIGHT + (hintShown ? HINT_HEIGHT : 0);
  const room = Math.max(40, box.H - below);
  const w = Math.max(80, Math.floor(two ? Math.min((box.W - 8) / 2, room * aspect) : Math.min(box.W, room * aspect)));
  const h = Math.floor(w / aspect);

  // ---------- panning (the same on every picture), wipe line, flip ----------
  const drag = useRef<{ x: number; y: number; pan: { x: number; y: number }; mode: "pan" | "wipe"; moved: boolean } | null>(null);
  const onDown = (e: ReactPointerEvent<HTMLElement>, mode: "pan" | "wipe" = "pan") => {
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current = { x: e.clientX, y: e.clientY, pan, mode, moved: false };
    e.stopPropagation();
  };
  const onMove = (e: ReactPointerEvent<HTMLElement>) => {
    const d = drag.current;
    if (!d) return;
    const dx = e.clientX - d.x;
    const dy = e.clientY - d.y;
    if (Math.abs(dx) + Math.abs(dy) > 3) d.moved = true;
    if (d.mode === "wipe") {
      const r = (e.currentTarget.closest(".cmp-pic") as HTMLElement).getBoundingClientRect();
      setWipe(Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)));
    } else if (zoom > 1) {
      const clamp = (v: number) => Math.min(1, Math.max(0, v));
      setPan({ x: clamp(d.pan.x - dx / (w * (zoom - 1))), y: clamp(d.pan.y - dy / (h * (zoom - 1))) });
    }
  };
  const onUp = () => {
    const d = drag.current;
    drag.current = null;
    if (d && !d.moved && kind === "flip" && d.mode === "pan") setFlipped((f) => !f);
  };

  // ◀ ▶: half a second; Space flips (Flip view). Not while typing or using a menu.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (t.closest("input, select, textarea")) return;
      if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
        e.preventDefault();
        setPos((p) => Math.min(last, Math.max(0, p + (e.key === "ArrowLeft" ? -TIMELINE_STEP : TIMELINE_STEP))));
      } else if (e.key === " " && kind === "flip") {
        e.preventDefault();
        setFlipped((f) => !f);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [kind, last]);

  // ---------- labels ----------
  const sampleLabel = (l: Letter) => view.samples.find((s) => s.letter === l)?.label ?? "";
  // "Original" is a deliberate exception to the wording rule: it contrasts with "Sample" (docs/11).
  // It is always first in the menu.
  const capText = (side: FrameSide) => (side === "file" ? "ORIGINAL" : `SAMPLE ${side} · ${sampleLabel(side)}`);
  /** A preset's colour dot in front of its name (label and caption); none for described settings. */
  const dot = (side: FrameSide) => {
    const p = side === "file" ? null : view.samples.find((s) => s.letter === side)?.preset;
    return p ? <span className={`cmp-dot color-${p.color ?? "orange"}`} aria-hidden="true" /> : null;
  };
  /** The label on a picture: "SAMPLE A · ● Alex" for a preset, else the settings. */
  const capNode = (side: FrameSide) => {
    const p = side === "file" ? null : view.samples.find((s) => s.letter === side)?.preset;
    return p ? (
      <span>
        SAMPLE {side} · {dot(side)}
        {p.name}
      </span>
    ) : (
      capText(side)
    );
  };
  const options: [FrameSide, string][] = [["file", "Original"], ...view.samples.map((s): [FrameSide, string] => [s.letter, `Sample ${s.letter} · ${s.preset ? "● " : ""}${s.label}`])];
  const picker = (index: 0 | 1) => (
    <span className="cmp-cap" onPointerDown={(e) => e.stopPropagation()}>
      {capNode(picks[index])}
      <select
        aria-label={index === 0 ? "Left picture shows" : "Right picture shows"}
        value={picks[index]}
        onChange={(e) => onPicks(index === 0 ? [e.target.value as FrameSide, picks[1]] : [picks[0], e.target.value as FrameSide])}
      >
        {options.map(([v, t]) => (
          <option key={v} value={v}>
            {t}
          </option>
        ))}
      </select>
      <Icon name="chevron" size={12} className="rot90" />
    </span>
  );

  // ---------- the caption under a picture: it follows what the picture shows ----------
  const caption = (side: FrameSide, align: "left" | "right" = "left") => {
    const entry = side === "file" ? null : (view.samples.find((s) => s.letter === side) ?? null);
    const c = captionText(entry, usable, cmp.fileBytes);
    return (
      <div className={`cmp-caption${align === "right" ? " right" : ""}`}>
        <div className="cmp-caption-name">
          <strong>
            {entry?.preset && (
              <>
                Sample {entry.letter} · {dot(side)}
                {entry.preset.name}
              </>
            )}
            {!entry?.preset && c.name}
          </strong>
          {entry && (
            <button className="cmp-remove" onClick={() => onRemove(entry.letter)} disabled={busy} title={busy ? "Wait for the sample to finish." : `Remove sample ${entry.letter}`}>
              <Icon name="x" size={12} /> Remove
            </button>
          )}
        </div>
        <div className="cmp-caption-numbers">{c.numbers}</div>
      </div>
    );
  };

  // ---------- one picture ----------
  const imgStyle = placement(look, w, h);
  const img = (side: FrameSide, top = false) =>
    frames[side] ? (
      <img
        className={`cmp-img${zoom > 1 ? " pixels" : ""}${top ? " cmp-top" : ""}`}
        src={frames[side]}
        alt=""
        draggable={false}
        style={{ ...imgStyle, ...(top ? { clipPath: `inset(0 0 0 ${wipe * 100}%)` } : {}) }}
      />
    ) : null;
  const miniMap = () =>
    zoom > 1 && frames[picks[0]] ? (
      <span
        className="cmp-map"
        title="Where you are: click to look there"
        onPointerDown={(e) => {
          e.stopPropagation();
          const r = e.currentTarget.getBoundingClientRect();
          const half = 0.5 / zoom;
          const to = (v: number) => Math.min(1, Math.max(0, (v - half) / (1 - 2 * half)));
          setPan({ x: to((e.clientX - r.left) / r.width), y: to((e.clientY - r.top) / r.height) });
        }}
      >
        <img src={frames[picks[0]]} alt="" draggable={false} />
        <i style={{ left: `${pan.x * (1 - 1 / zoom) * 100}%`, top: `${pan.y * (1 - 1 / zoom) * 100}%`, width: `${100 / zoom}%`, height: `${100 / zoom}%` }} />
      </span>
    ) : null;
  const picProps = { style: { width: w, height: h }, onPointerDown: (e: ReactPointerEvent<HTMLDivElement>) => onDown(e), onPointerMove: onMove, onPointerUp: onUp };

  const shown = flipped ? picks[1] : picks[0];
  const pictures =
    kind === "side" ? (
      <>
        <div className="cmp-col" style={{ width: w }}>
          <div className={`cmp-pic${zoom > 1 ? " grab" : ""}`} {...picProps}>
            {img(picks[0])}
            {picker(0)}
          </div>
          {caption(picks[0])}
        </div>
        <div className="cmp-col" style={{ width: w }}>
          <div className={`cmp-pic${zoom > 1 ? " grab" : ""}`} {...picProps}>
            {img(picks[1])}
            {picker(1)}
            {miniMap()}
          </div>
          {caption(picks[1])}
        </div>
      </>
    ) : kind === "flip" ? (
      <div className="cmp-col" style={{ width: w }}>
        <div className="cmp-pic flip" {...picProps}>
          {img(shown)}
          <span className="cmp-cap" onPointerDown={(e) => e.stopPropagation()}>
            {capNode(shown)}
          </span>
          {miniMap()}
        </div>
        {caption(shown)}
      </div>
    ) : (
      <div className="cmp-col" style={{ width: w }}>
        <div className={`cmp-pic${zoom > 1 ? " grab" : ""}`} {...picProps}>
          {img(picks[0])}
          {img(picks[1], true)}
          {picker(0)}
          <span className="cmp-cap-right">{picker(1)}</span>
          <span className="cmp-divider" style={{ left: `${wipe * 100}%` }} />
          <span className="cmp-handle" style={{ left: `${wipe * 100}%` }} onPointerDown={(e) => onDown(e, "wipe")} onPointerMove={onMove} onPointerUp={onUp} title="Drag to wipe">
            ⇔
          </span>
          {miniMap()}
        </div>
        <div className="cmp-caption-pair">
          {caption(picks[0])}
          {caption(picks[1], "right")}
        </div>
      </div>
    );

  // ---------- the estimate and "Sample another spot" ----------
  const onScreen = [...new Set(picks.filter((p): p is Letter => p !== "file"))];
  const targets = (onScreen.length ? onScreen : view.samples.map((s) => s.letter)).filter((l) => view.samples.some((s) => s.letter === l));
  const targetEntries = view.samples.filter((s) => targets.includes(s.letter));
  const whole = targetEntries.some((s) => s.spots.some((p) => p.whole));
  // Each sample on screen that can still get a second spot gets it (a sample that already has one
  // keeps it; the new one goes at that same spot).
  const canTargets = targetEntries.filter((s) => s.another.ok).map((s) => s.letter);
  const blocked = canTargets.length ? undefined : targetEntries.find((s) => !s.another.ok);
  const canAdd = !whole && canTargets.length > 0;
  const foot = useMemo(() => compareFootText(targetEntries), [view.samples, targets.join("")]);

  const where = spot.whole ? "the whole file" : `${Math.round(spot.len)} s from ${clock(spot.start)}`;
  return (
    <section className="panel bracketed compare-panel">
      <div className="panel-header">
        <h2 className="cmp-title" title={`${view.fileName ?? ""} · ${where}`}>
          Sample and compare <span className="muted-strong cmp-name">· {view.fileName}</span>
          <span className="muted-strong cmp-where">· {where}</span>
        </h2>
        <div className="header-actions">
          <button className="btn btn-ghost" onClick={onBack}>
            ← Back to settings
          </button>
        </div>
      </div>
      <div className="cmp-bar">
        <span className="cmp-label">View</span>
        <div className="segmented cmp-seg">
          {VIEWS.map(([k, t]) => (
            <button key={k} className={`segment${kind === k ? " selected" : ""}`} onClick={() => onKind(k)}>
              {t}
            </button>
          ))}
        </div>
        <span className="cmp-label">Zoom</span>
        <div className="segmented cmp-seg">
          {ZOOMS.map((z) => (
            <button key={z} className={`segment${zoom === z ? " selected" : ""}`} onClick={() => setZoom(z)}>
              {z}x
            </button>
          ))}
        </div>
        <span className="cmp-spacer" />
        {choices.length > 1 && (
          <>
            <span className="cmp-label">Spot</span>
            <div className="segmented cmp-seg">
              {choices.map((c) => (
                <button
                  key={c.index}
                  className={`segment${usable === c.index ? " selected" : ""}`}
                  disabled={!c.ok}
                  title={c.reason ?? `${Math.round(c.spot.len)} s from ${clock(c.spot.start)} in the original`}
                  onClick={() => setSpotIdx(c.index)}
                >
                  {c.index + 1} · {clock(c.spot.start)}
                </button>
              ))}
            </div>
          </>
        )}
      </div>
      <div className="cmp-stage" ref={stageRef}>
        {(cmp.hdr || tonemapped || (cmp.width ?? 0) > FRAME_MAX_WIDTH) && (
          <div className="cmp-labels">
            {(cmp.hdr || tonemapped) && <span className="cmp-hdr">{HDR_LABEL}</span>}
            {(cmp.width ?? 0) > FRAME_MAX_WIDTH && <span className="cmp-hdr">{WIDTH_LABEL}</span>}
          </div>
        )}
        <div className="cmp-pics">{pictures}</div>
        {hintShown && (
          <div className="cmp-hint">
            {failed ? <span className="cmp-failed">This picture could not be made: {failed}</span> : hint}
            {cmp.vfr ? ` ${VFR_NOTE}` : ""}
          </div>
        )}
      </div>
      <div className="cmp-time">
        <span className="cmp-clock">
          {Math.floor(pos / 60)}:{(pos % 60).toFixed(1).padStart(4, "0")} / {clock(spot.len)}
        </span>
        <input
          type="range"
          min={0}
          max={last}
          step={TIMELINE_STEP}
          value={pos}
          onChange={(e) => setPos(Number(e.target.value))}
          aria-label="Moment in the sample"
        />
        <span className="cmp-label">◀ ▶ keys: half a second · at {clock(spot.start + pos)} in the original</span>
      </div>
      <div className="cmp-foot">
        <div className="cmp-est">
          {foot && (
            <span className="cmp-foot-line">
              {foot.text}
              {foot.info && (
                <span className="notice-detail cmp-info" title={ESTIMATE_INFO}>
                  ⓘ
                </span>
              )}
              {foot.caution && <span className="cmp-muted">{foot.caution}</span>}
            </span>
          )}
          {view.message && (
            <span className="cmp-message">
              <Icon name="info" size={14} /> {view.message}
            </span>
          )}
        </div>
        <span className="cmp-spacer" />
        {!whole && (
          <>
            {blocked && !busy && <span className="cmp-reason">{blocked.another.ok ? "" : blocked.another.reason}</span>}
            <button
              className="btn btn-outline"
              onClick={() => onAnother(canTargets)}
              disabled={busy || !canAdd}
              title={blocked && !blocked.another.ok ? blocked.another.reason : canTargets.length > 1 ? `Samples ${canTargets.join(" and ")} at a second spot` : undefined}
            >
              Sample another spot
            </button>
          </>
        )}
      </div>
    </section>
  );
}
