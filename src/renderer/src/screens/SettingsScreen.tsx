import { useEffect, useState } from "react";
import type { TmdbKeyStatus } from "../../../shared/ipc";
import { ENCODER_LABEL } from "../../../recipes/compressHevc";
import type { FfmpegSource, FfmpegStatus, GpuEncoder, HardwareStatus } from "../../../shared/ipc";
import { Dialog } from "../components/Dialog";
import { Icon } from "../components/Icon";
import { MissingEncoders } from "../components/MissingEncoders";
import { DriverTooOld } from "../components/CardStatus";
import { GPU_NAME } from "../../../shared/graphicsCard";
import { DOWNLOAD_TEXT, RECOMMENDED_FFMPEG, RECOMMENDED_FFMPEG_ZIP } from "../../../shared/ffmpegVersions";
import { CLIP_HISTORY_CLEARED } from "../../../shared/clipCutter/ipcTypes";

const SOURCE_LABEL: Record<FfmpegSource, string> = {
  settings: "Your saved location",
  "beside-app": "The bin folder beside the app",
  path: "The Windows PATH",
};

interface Props {
  status: FfmpegStatus | null;
  setStatus: (s: FfmpegStatus) => void;
  hardware: HardwareStatus | null | "testing";
  onRetest: () => void;
}

function ReadyText({ state }: { state: boolean | "checking" }) {
  if (state === "checking") return <span className="muted">Checking…</span>;
  return state ? <span className="hw-ok">Ready</span> : <span className="hw-no">Not available</span>;
}

export function SettingsScreen({ status, setStatus, hardware, onRetest }: Props) {
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  const recheck = async () => {
    setBusy(true);
    setNotice(null);
    const s = await window.spicy.ffmpegRecheck();
    setStatus(s);
    if (!s.ok && s.download) setNotice(DOWNLOAD_TEXT[s.download]);
    setBusy(false);
  };

  const locate = async () => {
    setBusy(true);
    setNotice(null);
    try {
      const result = await window.spicy.ffmpegLocate();
      if (result) {
        setStatus(result.current);
        setNotice(
          result.saveError
            ? `That FFmpeg works, but it couldn't be saved. ${result.saveError}`
            : result.picked.ok
              ? "Saved. The app will use this FFmpeg from now on."
              : `That file did not work: ${result.picked.checked[0]?.problem ?? result.picked.reason}. Nothing was changed.`,
        );
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="tool-screen">
      <div className="page-heading">
        <span className="page-heading-icon">
          <Icon name="gear" size={34} />
        </span>
        <h1>SETTINGS</h1>
      </div>

      <div className="settings-stack">
      {/* At a glance: is each engine ready? Details are in the panels below. */}
      <section className="panel bracketed narrow-panel">
        <div className="panel-header">
          <h2>Status</h2>
        </div>
        <div className="panel-body">
          <dl className="hw-list">
            <dt>FFmpeg</dt>
            <dd>
              <ReadyText state={status === null ? "checking" : status.ok} />
            </dd>
            {(["nvenc", "amf", "qsv"] as GpuEncoder[]).map((id) => (
              <div key={id} style={{ display: "contents" }}>
                <dt>{GPU_NAME[id]}</dt>
                <dd>
                  <ReadyText state={hardware === "testing" ? "checking" : hardware === null ? false : hardware.encoders[id].ok} />
                </dd>
              </div>
            ))}
          </dl>
        </div>
      </section>

      <section className="panel bracketed narrow-panel">
        <div className="panel-header">
          <h2>FFmpeg engine</h2>
        </div>
        <div className="panel-body">
          {status === null ? (
            <p className="muted">Looking for FFmpeg…</p>
          ) : status.ok ? (
            <dl className="facts">
              <dt>Version</dt>
              <dd className="strong">{status.version}</dd>
              <dt>ffmpeg.exe</dt>
              <dd className="mono">{status.ffmpegPath}</dd>
              <dt>ffprobe.exe</dt>
              <dd className="mono">{status.ffprobePath}</dd>
              <dt>Found in</dt>
              <dd>{SOURCE_LABEL[status.source]}</dd>
              <dt>License</dt>
              <dd>{status.gpl ? "GPL build (normal for builds with x264 and x265)" : "LGPL build (x264 and x265 may be missing)"}</dd>
            </dl>
          ) : (
            <div>
              <p className="error-text">{status.reason}</p>
              <p className="muted">
                The app does not include FFmpeg. Download FFmpeg {RECOMMENDED_FFMPEG}, unzip it, then press Check again. Or put a{" "}
                <code>bin</code> folder holding ffmpeg.exe and ffprobe.exe beside the app.
              </p>
              {status.checked.length > 0 && (
                <ul className="checked">
                  {status.checked.map((c) => (
                    <li key={c.path}>
                      <span className="mono">{c.path}</span> — {c.problem}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}
          <MissingEncoders status={status} />
          {notice && <p className="notice">{notice}</p>}
        </div>
        <div className="panel-actions">
          {status !== null && !status.ok && (
            <a className="btn btn-outline" href={RECOMMENDED_FFMPEG_ZIP} target="_blank" rel="noreferrer">
              Download FFmpeg {RECOMMENDED_FFMPEG}
            </a>
          )}
          <button className="btn btn-outline" onClick={recheck} disabled={busy}>
            Check again
          </button>
          <button className="btn btn-primary" onClick={locate} disabled={busy}>
            Locate ffmpeg.exe…
          </button>
        </div>
      </section>

      <section className="panel bracketed narrow-panel">
        <div className="panel-header">
          <h2>Graphics cards (GPU)</h2>
        </div>
        <div className="panel-body">
          {hardware === "testing" ? (
            <p className="muted">Testing your graphics card (a one-second test encode per encoder)…</p>
          ) : hardware === null ? (
            <p className="muted">Set up FFmpeg first.</p>
          ) : (
            <>
              <dl className="hw-list">
                {(Object.keys(hardware.encoders) as GpuEncoder[]).map((id) => (
                  <div key={id} style={{ display: "contents" }}>
                    <dt>{ENCODER_LABEL[id]}</dt>
                    <dd>
                      {hardware.encoders[id].ok ? (
                        <span className="hw-ok">Ready: offered as GPU in Shrink{hardware.encoders[id].noBFrames ? " (without B-frames, which this card can't make)" : ""}</span>
                      ) : (
                        <span className="hw-no">Not available: {hardware.encoders[id].reason}</span>
                      )}
                    </dd>
                  </div>
                ))}
              </dl>
              {hardware.encoders.nvenc.driverTooOld && <DriverTooOld hardware={hardware} inSettings />}
              <p className="muted">
                Tested {new Date(hardware.testedAt).toLocaleString()} with this FFmpeg. Re-test after installing a new graphics
                card or driver.{hardware.encoders.qsv.ok ? " The Intel settings haven't been tried on Intel graphics by Spicy Spleen yet: try them on copies first." : ""}
              </p>
            </>
          )}
        </div>
        <div className="panel-actions">
          <button className="btn btn-outline" onClick={onRetest} disabled={hardware === "testing" || hardware === null}>
            Re-test
          </button>
        </div>
      </section>

      <TmdbKeyPanel />

      <InspectPanel />
      <MediaOrganizerPanel />
      <ClipCutterPanel />

      </div>
    </div>
  );
}

/** Name for Kodi's TMDB key: saved in settings.json as before, shown masked, with a Test button. */
function TmdbKeyPanel() {
  const [status, setStatus] = useState<TmdbKeyStatus | null>(null);
  const [typed, setTyped] = useState("");
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null);

  useEffect(() => {
    void window.spicy.tmdbKeyStatus().then(setStatus);
  }, []);

  const save = async (key: string) => {
    setBusy(true);
    try {
      const r = await window.spicy.tmdbKeySave(key);
      // Not saved: keep the status shown (read now, the unreadable file would say "None" for a key that is there).
      if (!r.saveError) setStatus(r);
      if (r.saveError) {
        // Not saved (settings file in use): keep what was typed so Save can simply be pressed again.
        setResult({ ok: false, text: r.saveError });
      } else {
        setTyped("");
        setResult(key ? { ok: true, text: "Saved." } : { ok: true, text: "Key removed. Media Organizer uses TVmaze." });
      }
    } catch {
      setResult({ ok: false, text: "Your settings couldn't be saved. Nothing was changed. Try again in a moment." });
    } finally {
      setBusy(false);
    }
  };
  const test = async () => {
    setBusy(true);
    setResult(null);
    const r = await window.spicy.tmdbKeyTest(typed.trim());
    setResult(r.ok ? { ok: true, text: `The ${typed.trim() ? "typed" : "saved"} key works.` } : { ok: false, text: r.message });
    setBusy(false);
  };

  return (
    <section className="panel bracketed narrow-panel">
      <div className="panel-header">
        <h2>TMDB key (Media Organizer)</h2>
      </div>
      <div className="panel-body">
        <p className="muted">
          Media Organizer looks up episode titles on TMDB, the site Kodi itself uses. TMDB needs a free key of your own (the short "API Key"
          or the long "API Read Access Token" both work). Without one, the app uses TVmaze.
        </p>
        <dl className="facts">
          <dt>Saved key</dt>
          <dd className={status?.hasKey ? "mono" : "muted"}>{status === null ? "Checking…" : status.hasKey ? status.masked : "None: using TVmaze"}</dd>
        </dl>
        <div className="tmdb-key-row">
          <input
            type="password"
            className="tmdb-key-input"
            value={typed}
            placeholder={status?.hasKey ? "Paste a new key to replace it" : "Paste your TMDB key"}
            onChange={(e) => setTyped(e.target.value)}
            spellCheck={false}
            autoComplete="off"
            aria-label="TMDB key"
          />
        </div>
        {result && <p className={result.ok ? "hw-ok" : "error-text"}>{result.text}</p>}
      </div>
      <div className="panel-actions">
        <a className="btn btn-ghost" href="https://www.themoviedb.org/settings/api" target="_blank" rel="noreferrer">
          <Icon name="link" size={16} /> Get a free key
        </a>
        {status?.hasKey && (
          <button className="btn btn-outline" disabled={busy} onClick={() => void save("")}>
            Remove
          </button>
        )}
        <button className="btn btn-outline" disabled={busy || (!typed.trim() && !status?.hasKey)} onClick={() => void test()}>
          Test
        </button>
        <button className="btn btn-primary" disabled={busy || !typed.trim()} onClick={() => void save(typed.trim())}>
          Save
        </button>
      </div>
    </section>
  );
}

/** Inspect: save every report automatically (off by default; owner, 2026-11-24). */
function InspectPanel() {
  const [always, setAlways] = useState<boolean | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    void window.spicy.inspectSettingsLoad().then((s) => setAlways(s.alwaysSave === true));
  }, []);
  return (
    <section className="panel bracketed narrow-panel">
      <div className="panel-header">
        <h2>Inspect</h2>
      </div>
      <div className="panel-body">
        <label className="kodi-check">
          <input
            type="checkbox"
            checked={always === true}
            disabled={always === null}
            onChange={(e) => {
              const on = e.target.checked;
              setAlways(on);
              setError(null);
              // Not saved (settings file in use): put the tick back and say so.
              void window.spicy.inspectSettingsSave({ alwaysSave: on }).then((err) => {
                if (err) {
                  setAlways(!on);
                  setError(err);
                }
              });
            }}
          />
          Always save Inspect reports
        </label>
        {error && <p className="error-text">{error}</p>}
        <p className="muted">When this is off, a report is saved only when you press Save report. Reports go to Documents\SpicySpleen Reports.</p>
      </div>
    </section>
  );
}

/**
 * Media Organizer reminders: "Don't show this reminder again" on the Done screen (DVD order) is
 * remembered; this turns it back on (owner, 2026-11-24).
 */
function MediaOrganizerPanel() {
  const [hidden, setHidden] = useState<boolean | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    void window.spicy.kodiSettingsLoad().then((s) => setHidden(s.hideDvdReminder === true));
  }, []);
  return (
    <section className="panel bracketed narrow-panel">
      <div className="panel-header">
        <h2>Media Organizer</h2>
      </div>
      <div className="panel-body">
        <label className="kodi-check">
          <input
            type="checkbox"
            checked={hidden === false}
            disabled={hidden === null}
            onChange={(e) => {
              const hide = !e.target.checked;
              setHidden(hide);
              setError(null);
              void window.spicy.kodiSettingsSave({ hideDvdReminder: hide }).then((err) => {
                if (err) {
                  setHidden(!hide);
                  setError(err);
                }
              });
            }}
          />
          After renaming in DVD order, remind me to set Kodi's episode order to DVD
        </label>
        {error && <p className="error-text">{error}</p>}
      </div>
    </section>
  );
}

/**
 * Clip Cutter history (owner, 2026-12-04): forgets the recent folders and every saved review (marks,
 * labels, tags). The clips and the cuts on disk are never touched.
 */
function ClipCutterPanel() {
  const [asking, setAsking] = useState(false);
  const [done, setDone] = useState<string | null>(null);
  return (
    <section className="panel bracketed narrow-panel">
      <div className="panel-header">
        <h2>Clip Cutter</h2>
      </div>
      <div className="panel-body">
        <button className="btn btn-outline" onClick={() => setAsking(true)}>
          Clear Clip Cutter history
        </button>
        <p className="muted">{done ?? "Forgets the recent folders and their marks, labels and tags. Your clips and cuts stay where they are."}</p>
      </div>
      {asking && (
        <Dialog title="Clear Clip Cutter history?" onClose={() => setAsking(false)}>
          <p>Clip Cutter forgets the recent folders and the marks, labels and tags of every folder.</p>
          <p>If a folder is open in Clip Cutter, it is closed and its marks, labels and tags are forgotten too.</p>
          <p className="muted">Your clips and cuts are not touched.</p>
          <div className="modal-actions">
            <button className="btn btn-outline" onClick={() => setAsking(false)}>
              Cancel
            </button>
            <button
              className="btn btn-primary"
              onClick={() => {
                setAsking(false);
                window.spicy
                  .clipClearHistory()
                  .then(() => {
                    setDone("Cleared. Clip Cutter starts with no folder open.");
                    window.dispatchEvent(new Event(CLIP_HISTORY_CLEARED));
                  })
                  .catch((err: Error) => setDone(`Couldn't clear it: ${err.message}`));
              }}
            >
              Clear history
            </button>
          </div>
        </Dialog>
      )}
    </section>
  );
}
