// Inspect section (supplement "Inspect section"): drop a file, read what is inside it and clues
// about where it came from; a deep scan adds picture and sound analysis. "Copy report for AI"
// copies the whole report with a short request in front. "Raw details" is the container and
// streams report that Utilities → File info used to show (merged here 2026-11-24). Reports are
// saved as text and JSON only on "Save report" (or with Settings → "Always save Inspect reports").

import { useEffect, useMemo, useRef, useState, type DragEvent } from "react";
import { getRecipe } from "../../../recipes";
import type { InspectResult } from "../../../shared/ipc";
import { clock, probeJsonToCopy, type Finding } from "../../../shared/inspect";
import { basename } from "../../../shared/output";
import { bitrateSteps, momentClock, momentTimeline, playsInApp, type MomentTimeline } from "../../../shared/inspectMoment";
import { ChompBar } from "../components/ChompBar";
import { MomentPicture, MomentTrack } from "../components/InspectMoment";
import { Icon } from "../components/Icon";
import { isWebpMessage, NewerFfmpeg } from "../components/NewerFfmpeg";

const ANY = [
  "mp4", "mkv", "avi", "mov", "webm", "m4v", "wmv", "flv", "mpg", "mpeg", "ts", "mts", "m2ts", "vob", "ogv", "3gp", "mxf",
  "mp3", "m4a", "aac", "wav", "flac", "opus", "ogg", "mka", "ac3", "webp", "gif",
];

const LEVEL_ICON: Record<Finding["level"], string> = { warn: "warn", note: "warn", good: "checkCircle", info: "search" };

interface Props {
  ffmpegReady: boolean;
  /** A file sent from elsewhere (the wizard's "I'm not sure"). */
  open?: { path: string; n: number } | null;
  /** Open a tool with this file (the suggested tools). */
  onOpenTool: (recipeId: string, file: string, reason: string) => void;
}

export function InspectScreen({ ffmpegReady, open, onOpenTool }: Props) {
  const [file, setFile] = useState<string | null>(null);
  const [result, setResult] = useState<Extract<InspectResult, { ok: true }> | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<"quick" | "deep" | null>(null);
  const [progress, setProgress] = useState<{ percent: number | null; stage: string } | null>(null);
  const [dragging, setDragging] = useState(false);
  const [copied, setCopied] = useState<string | null>(null);
  const [showFull, setShowFull] = useState(false);
  const [showRaw, setShowRaw] = useState(false);
  /** Where the current report was saved; null = not saved yet. */
  const [savedTo, setSavedTo] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  /** docs/27 #10: the file's picture (top left), the line's time, and a counter for each release of the line. */
  const [thumb, setThumb] = useState<string | null>(null);
  const [moment, setMoment] = useState(0);
  const [released, setReleased] = useState(0);
  const latest = useRef<string | null>(null);

  useEffect(() => window.spicy.onInspectProgress(setProgress), []);
  useEffect(() => {
    if (open && ffmpegReady) void inspect(open.path);
  }, [open?.n, ffmpegReady]);

  const inspect = async (p: string) => {
    if (busy === "deep") await window.spicy.inspectCancel();
    setFile(p);
    latest.current = p;
    setThumb(null);
    setMoment(0);
    setResult(null);
    setError(null);
    setSavedTo(null);
    setSaveError(null);
    setBusy("quick");
    const r = await window.spicy.inspectQuick(p);
    setBusy(null);
    if (r.ok) {
      took(r);
      const raw = JSON.parse(r.probeJson) as { format?: { duration?: string }; streams?: { codec_type?: string; disposition?: { attached_pic?: number } }[] };
      if (raw.streams?.some((x) => x.codec_type === "video" && !x.disposition?.attached_pic)) {
        void window.spicy.thumbnail(p, Number(raw.format?.duration) || null).then((th) => latest.current === p && setThumb(th));
      }
    } else setError(r.message);
  };
  const took = (r: Extract<InspectResult, { ok: true }>) => {
    setResult(r);
    setSavedTo(r.savedTo);
    setSaveError(r.saveError ?? null);
  };
  const save = async () => {
    if (!file) return;
    const s = await window.spicy.inspectSave(file);
    setSavedTo(s.savedTo);
    setSaveError(s.saveError ?? null);
  };

  const deep = async () => {
    if (!file) return;
    setBusy("deep");
    setProgress({ percent: 0, stage: "Starting" });
    const r = await window.spicy.inspectDeep(file);
    setBusy(null);
    setProgress(null);
    if (r.ok) took(r);
    else if (!r.cancelled) setError(r.message);
  };

  const onDrop = (e: DragEvent) => {
    e.preventDefault();
    setDragging(false);
    const p = Array.from(e.dataTransfer.files).map((f) => window.spicy.pathForFile(f)).find(Boolean);
    if (p) void inspect(p);
  };
  const choose = async () => {
    const res = await window.spicy.pickFiles(ANY);
    if (res?.files[0]) void inspect(res.files[0]);
  };
  const copy = async (what: "ai" | "details" | "ffprobe" | "full") => {
    if (!result) return;
    await navigator.clipboard.writeText({ ai: result.aiText, details: result.details, ffprobe: probeJsonToCopy(result.probeJson), full: result.text }[what]);
    setCopied(what);
    setTimeout(() => setCopied(null), 2000);
  };

  const r = result?.report;
  const d = r?.deep;
  /** What the file holds, for the picture and the moment line (from ffprobe's JSON). */
  const media = useMemo(() => {
    if (!result) return null;
    const raw = JSON.parse(result.probeJson) as { streams?: { codec_type?: string; codec_name?: string; pix_fmt?: string; disposition?: { attached_pic?: number } }[] };
    const v = raw.streams?.find((x) => x.codec_type === "video" && !x.disposition?.attached_pic);
    return { video: !!v, sound: !!raw.streams?.some((x) => x.codec_type === "audio"), inPlayer: !!v && playsInApp(result.report.file.path, v.codec_name, v.pix_fmt), timeline: momentTimeline(result.probeJson) };
  }, [result]);
  const tl = media?.timeline;
  const hasGraph = !!d && (d.bitrate.length > 1 || !!result?.spectrum);
  const moveLine = (t: number) => setMoment(t);
  const releaseLine = (t: number) => {
    setMoment(t);
    setReleased((n) => n + 1);
  };
  // A fixed order reads better than "most serious first" across topics.
  const ORDER = ["Privacy", "Picture", "Sound", "Origin", "Dates", "Structure"];
  const topics = r ? [...new Set(r.findings.map((f) => f.topic))].sort((a, b) => ORDER.indexOf(a) - ORDER.indexOf(b)) : [];

  return (
    <div
      className={`tool-screen inspect-screen${dragging ? " dragging" : ""}`}
      onDragOver={(e) => {
        e.preventDefault();
        setDragging(true);
      }}
      onDragLeave={(e) => {
        if (e.currentTarget === e.target) setDragging(false);
      }}
      onDrop={onDrop}
    >
      <div className="page-heading">
        <span className="page-heading-icon">
          <Icon name="search" size={34} />
        </span>
        <h1>INSPECT</h1>
        <span className="page-heading-divider" />
        <span className="page-heading-sub">Explore what's inside a media file, and clues to where it came from.</span>
      </div>

      <section className="panel bracketed inspect-bar">
        <div className="inspect-bar-body">
          {/* docs/27 #10: the file's picture, top left, the size of the tools' file rows; sound files get the sound icon. */}
          <div className="thumb inspect-thumb">
            {thumb ? <img src={thumb} alt="" /> : <Icon name={media && !media.video ? "audio" : file ? "film" : "download"} size={28} />}
          </div>
          <div className="inspect-file">
            {file ? (
              <>
                <strong title={file}>{basename(file)}</strong>
                <span className="muted">{busy === "quick" ? "Reading…" : savedTo ? `Report saved: ${basename(savedTo)}` : ""}</span>
              </>
            ) : (
              <span className="muted">Drop a video or audio file anywhere here, or choose one.</span>
            )}
          </div>
          <div className="inspect-actions">
            <button className="btn btn-outline" onClick={() => void choose()} disabled={!ffmpegReady || busy !== null}>
              <Icon name="fileAdd" /> Choose file
            </button>
            {r && busy !== "deep" && !d && (
              <button className="btn btn-primary" onClick={() => void deep()} title="Reads the whole file: interlacing, black bars, real frame rate, loudness, audio quality, bitrate graph">
                <Icon name="search" /> Deep scan
              </button>
            )}
            {busy === "deep" && (
              <button className="btn btn-outline" onClick={() => void window.spicy.inspectCancel()}>
                Cancel scan
              </button>
            )}
            <button
              className="btn btn-ai"
              onClick={() => void copy("ai")}
              disabled={!r}
              title="Copies the full report, with a short request for your AI in front. Folder paths are left out."
            >
              <CopyLabel text="Copy report for AI" copied={copied === "ai"} />
            </button>
            <button
              className="btn btn-outline"
              onClick={() => void save()}
              disabled={!r || !!savedTo || busy !== null}
              title="Saves this report as a .txt and a .json file in Documents\SpicySpleen Reports"
            >
              <Icon name="download" /> {savedTo ? "Saved" : "Save report"}
            </button>
            <button className="btn btn-ghost" onClick={() => void window.spicy.inspectOpenReports()}>
              <Icon name="folder" /> Reports folder
            </button>
          </div>
        </div>
        {busy === "deep" && progress && (
          <div className="inspect-progress">
            <ChompBar percent={progress.percent ?? 0} chomping />
            <span className="muted">
              {progress.stage}
              {progress.percent !== null ? ` · ${Math.round(progress.percent)}%` : ""}
            </span>
          </div>
        )}
      </section>

      {error && (
        <div className="notice notice-error">
          {error} {isWebpMessage(error) && <NewerFfmpeg />}
        </div>
      )}
      {saveError && <p className="notice notice-error">{saveError}</p>}

      {!r && !busy && !error && (
        <section className="panel bracketed">
          <div className="panel-body inspect-empty">
            <Icon name="download" size={40} />
            <p>Drop a file to inspect it</p>
            <p className="muted">
              The quick report is instant: tracks, settings, dates and where the file came from. A deep scan then reads the whole file for picture
              and sound problems.
            </p>
          </div>
        </section>
      )}

      {r && (
        <div className="inspect-results">
          <div className="inspect-grid">
            <div className="inspect-main">
              <section className="panel bracketed">
                <div className="panel-header">
                  <h2>
                    <Icon name="search" /> What we found
                  </h2>
                  {!d && <span className="muted">Deep scan adds picture and sound checks</span>}
                </div>
                <div className="panel-body">
                  {topics.map((t) => (
                    <div key={t} className="finding-group">
                      <h3>{t}</h3>
                      <ul className="findings">
                        {r.findings
                          .filter((f) => f.topic === t)
                          .map((f, i) => (
                            <li key={i} className={`finding finding-${f.level}`}>
                              <Icon name={LEVEL_ICON[f.level]} size={16} />
                              <div>
                                <span>{f.text}</span>
                                {f.detail && <span className="finding-detail">{f.detail}</span>}
                              </div>
                            </li>
                          ))}
                      </ul>
                    </div>
                  ))}
                  <p className="muted inspect-caveat">Dates and software tags are clues, not proof: they can be edited or removed, and sites such as YouTube strip most of them.</p>
                </div>
              </section>

            </div>

            <div className="inspect-side">
              {r.suggestions.length > 0 && (
                <section className="panel bracketed">
                  <div className="panel-header">
                    <h2>
                      <Icon name="star" /> Try these tools
                    </h2>
                  </div>
                  <div className="panel-body start-presets">
                    {r.suggestions.map((s) => (
                      <button key={s.recipeId} className="start-preset suggestion" onClick={() => onOpenTool(s.recipeId, r.file.path, s.reason)}>
                        <span>{getRecipe(s.recipeId)?.shortName ?? s.label}</span>
                        <span className="muted">{s.reason}</span>
                      </button>
                    ))}
                  </div>
                </section>
              )}
              <section className="panel bracketed">
                <div className="panel-header">
                  <h2>File</h2>
                </div>
                <div className="panel-body">
                  <dl className="inspect-facts">
                    <dt>Size</dt>
                    <dd>{(r.file.sizeBytes / 1024 ** 2).toFixed(1)} MB</dd>
                    <dt>Length</dt>
                    <dd>{r.probe?.format?.duration ? clock(Number(r.probe.format.duration)) : "—"}</dd>
                    <dt>Created</dt>
                    <dd>{r.file.dates.created?.slice(0, 19).replace("T", " ")}</dd>
                    <dt>Modified</dt>
                    <dd>{r.file.dates.modified?.slice(0, 19).replace("T", " ")}</dd>
                    {r.dateClues.slice(0, 6).map((c) => (
                      <FactRow key={c.location + c.key} label={`${c.key}`} value={`${c.value} (${c.location})`} />
                    ))}
                  </dl>
                </div>
              </section>
            </div>
          </div>

          {/* docs/28 #1: one box for the graphs and the video, the full width, below both columns. The graphs are
              as tall as the video picture beside them (never less than their least height; docs/30 #10), and the text about each
              is under it, so the box fits without scrolling. */}
          {d && (media?.video || hasGraph) && (
            <section className="panel bracketed look-closer">
              <div className="panel-header">
                <h2>Look closer</h2>
                {hasGraph && media?.video && <span className="muted">Click or drag on the graphs to move the line.</span>}
              </div>
              <div className={`panel-body look-body${media?.video ? "" : " no-video"}`}>
                <div className="look-graphs">
                  {d.bitrate.length > 1 && (
                    <div className="look-graph">
                      <div className="look-heading">
                        <h3>Video bitrate over time</h3>
                        <span className="muted">
                          average {Math.round(d.bitrate.reduce((a, b) => a + b, 0) / d.bitrate.length)} kb/s · highest {Math.max(...d.bitrate)} kb/s
                        </span>
                      </div>
                      <MomentTrack t={moment} total={tl!.total} onMove={moveLine} onRelease={releaseLine} className="bitrate-track">
                        <BitrateGraph values={d.bitrate} cuts={d.cuts} timeline={tl!} />
                      </MomentTrack>
                    </div>
                  )}
                  {result.spectrum && (
                    <div className="look-graph look-graph-sound">
                      <div className="look-heading">
                        <h3>Sound spectrum</h3>
                        <span className="muted">{d.ceilingHz ? `reaches about ${(d.ceilingHz / 1000).toFixed(1)} kHz` : ""}</span>
                      </div>
                      <MomentTrack t={moment} total={tl!.total} onMove={moveLine} onRelease={releaseLine} className="spectrum">
                        {/* The picture covers only the time the sound plays, on the same axis as the bitrate graph. */}
                        <img
                          src={result.spectrum}
                          alt="Spectrum of the first audio track"
                          draggable={false}
                          style={tl!.audio ? { left: `${(tl!.audio.start / tl!.total) * 100}%`, width: `${((tl!.audio.end - tl!.audio.start) / tl!.total) * 100}%` } : undefined}
                        />
                        {d.sampleRate && (
                          <>
                            <span className="spectrum-label" style={{ top: 0 }}>
                              {(d.sampleRate / 2000).toFixed(0)} kHz
                            </span>
                            {d.sampleRate / 2 > 16000 && (
                              <span className="spectrum-line" style={{ top: `${(1 - 16000 / (d.sampleRate / 2)) * 100}%` }}>
                                16 kHz
                              </span>
                            )}
                            <span className="spectrum-label" style={{ bottom: 0 }}>
                              0 Hz
                            </span>
                          </>
                        )}
                      </MomentTrack>
                    </div>
                  )}
                  {media?.video && !media.sound && (
                    <div>
                      <div className="look-heading">
                        <h3>Sound spectrum</h3>
                      </div>
                      <p className="inspect-nosound">This video has no sound, so there's no sound spectrum.</p>
                    </div>
                  )}
                </div>
                {media?.video && (
                  <div className="look-side">
                    <MomentPicture file={r.file.path} t={moment} released={released} inPlayer={media.inPlayer} />
                    <p className="muted moment-caption">Video at {momentClock(moment)}</p>
                  </div>
                )}
                {result.spectrum && (
                  <p className="muted look-note">Time runs left to right, pitch bottom to top, brightness is loudness. A hard flat edge near the top means the sound was once a smaller lossy file.</p>
                )}
              </div>
            </section>
          )}

          <section className="panel bracketed inspect-raw">
            <div className="panel-header">
              <h2 title="Every track, setting and chapter, as ffprobe reads it">Raw details</h2>
              <span className="muted">Every track, setting and chapter, as ffprobe reads it</span>
              <div className="header-actions">
                <button className="btn btn-outline" onClick={() => void copy("details")}>
                  <CopyLabel text="Copy raw details" copied={copied === "details"} />
                </button>
                <button className="btn btn-outline" onClick={() => void copy("ffprobe")} title="ffprobe's own data, for experts and other programs">
                  <CopyLabel text="Copy ffprobe data (JSON)" copied={copied === "ffprobe"} />
                </button>
                <button className="btn btn-outline btn-show" onClick={() => setShowRaw((v) => !v)}>
                  {showRaw ? "Hide" : "Show"}
                </button>
              </div>
            </div>
            {showRaw && (
              <div className="panel-body">
                <pre className="report-text">{result.details}</pre>
              </div>
            )}
          </section>

          <section className="panel bracketed inspect-raw">
            <div className="panel-header">
              <h2>Full report</h2>
              <div className="header-actions">
                <button className="btn btn-outline" onClick={() => void copy("full")}>
                  <CopyLabel text="Copy full report" copied={copied === "full"} />
                </button>
                <button className="btn btn-outline btn-show" onClick={() => setShowFull((v) => !v)}>
                  {showFull ? "Hide" : "Show"}
                </button>
              </div>
            </div>
            {showFull && (
              <div className="panel-body">
                <pre className="report-text">{result.text}</pre>
              </div>
            )}
          </section>
        </div>
      )}
    </div>
  );
}

/** A copy button's words: "Copied" takes the same room, so the button keeps its width (docs/30 #9). */
function CopyLabel({ text, copied }: { text: string; copied: boolean }) {
  return (
    <span className="copy-label">
      <span className={copied ? "off" : undefined}>{text}</span>
      <span className={copied ? undefined : "off"}>Copied</span>
    </span>
  );
}

function FactRow({ label, value }: { label: string; value: string }) {
  return (
    <>
      <dt title={label}>{label}</dt>
      <dd>{value}</dd>
    </>
  );
}

/**
 * kb/s per second as a filled step line, scene cuts as faint ticks, on the file's time axis (docs/27 #10): each second
 * is drawn across its own real span, so the moment line sits at the same time here and on the sound spectrum.
 */
function BitrateGraph({ values, cuts, timeline }: { values: number[]; cuts: number[]; timeline: MomentTimeline }) {
  const W = 1000;
  const H = 180;
  const { line, area, max } = bitrateSteps(values, timeline, W, H);
  const x = (t: number) => (Math.min(timeline.total, Math.max(0, t)) / timeline.total) * W;
  return (
    <>
      <svg className="bitrate-graph" viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" role="img" aria-label="Bitrate over time">
        {cuts.slice(0, 400).map((c, i) => (
          <line key={i} x1={x(c)} x2={x(c)} y1={0} y2={H} className="bitrate-cut" />
        ))}
        <path d={area} className="bitrate-area" />
        <path d={line} className="bitrate-line" />
      </svg>
      {/* Beside the drawing, not in it: the drawing is stretched to any height, its words are not. */}
      <span className="bitrate-axis bitrate-max">{max} kb/s</span>
      <span className="bitrate-axis bitrate-start">0:00</span>
      <span className="bitrate-axis bitrate-end">{clock(timeline.total)}</span>
    </>
  );
}
