// First run without FFmpeg (spec section 10, Option A; docs/36: easy setup). One recommended version as a direct
// download; the app then finds the unzipped folder by itself when its window gets focus again. "Locate ffmpeg.exe" stays
// for any other place. The found page tests the graphics card and says which tools a partial build cannot run.

import { useEffect, useRef, useState } from "react";
import mascot from "../../../../assets/icon_256.png";
import type { FfmpegStatus, HardwareStatus } from "../../../shared/ipc";
import { DOWNLOAD_TEXT, RECOMMENDED_FFMPEG, RECOMMENDED_FFMPEG_ZIP } from "../../../shared/ffmpegVersions";
import { cardSummary } from "../../../shared/graphicsCard";
import { FFMPEG_DOWNLOAD_URL } from "../../../shared/links";
import { DriverTooOld } from "../components/CardStatus";
import { Icon } from "../components/Icon";
import { MissingEncoders } from "../components/MissingEncoders";

interface Props {
  /** This page is on screen: only then does it look for the download. */
  active: boolean;
  hardware: HardwareStatus | null | "testing";
  status: FfmpegStatus | null;
  setStatus: (s: FfmpegStatus) => void;
  onDone: () => void;
}

export function SetupScreen({ active, hardware, status, setStatus, onDone }: Props) {
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  /** One look at a time; `asked`: the user pressed Check again, so "nothing found" is said too. */
  const looking = useRef(false);
  const recheck = async (asked: boolean) => {
    if (looking.current) return;
    looking.current = true;
    setBusy(true);
    try {
      const s = await window.spicy.ffmpegRecheck();
      setStatus(s);
      if (s.ok) setNotice(null);
      else if (s.download) setNotice(DOWNLOAD_TEXT[s.download]);
      else setNotice(asked ? "Not found yet. Did you unzip it into Downloads, Documents or the Desktop? If it's somewhere else, use Locate ffmpeg.exe." : null);
    } finally {
      looking.current = false;
      setBusy(false);
    }
  };
  const locate = async () => {
    looking.current = true; // the file window closing gives this window focus too
    setBusy(true);
    setNotice(null);
    try {
      const result = await window.spicy.ffmpegLocate();
      if (result) {
        setStatus(result.current);
        if (result.saveError) setNotice(`That FFmpeg works, but it couldn't be saved. ${result.saveError}`);
        else if (!result.picked.ok) setNotice(`That file did not work: ${result.picked.checked[0]?.problem ?? result.picked.reason}.`);
      }
    } finally {
      looking.current = false;
      setBusy(false);
    }
  };

  const found = status?.ok === true;
  const waiting = active && status !== null && !found;
  useEffect(() => {
    if (!waiting) return;
    const onFocus = () => void recheck(false);
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, [waiting]);
  const card = hardware && hardware !== "testing" ? cardSummary(hardware) : null;

  return (
    <div className="tool-screen setup-screen">
      <div className="setup-hero">
        <img src={mascot} alt="" className="setup-mascot" />
        <div>
          <h1>{found ? "FFMPEG FOUND" : "ONE-TIME SETUP"}</h1>
          <p className="setup-lead">
            {found
              ? "Everything is ready. You won't see this screen again."
              : "Spicy Spleen does its converting with FFmpeg, a free program that you download once. The app doesn't include it, so you choose which copy it uses."}
          </p>
        </div>
      </div>

      {found && status.ok ? (
        <section className="panel bracketed setup-panel">
          <div className="panel-body">
            <dl className="facts">
              <dt>Version</dt>
              <dd className="strong">{status.version}</dd>
              <dt>ffmpeg.exe</dt>
              <dd className="mono">{status.ffmpegPath}</dd>
              <dt>Graphics card</dt>
              <dd className="setup-card" role="status">
                {!card ? (
                  <span className="muted">Testing your graphics card… You can start using the app already.</span>
                ) : card.ready ? (
                  <span className="hw-ok">Your graphics card is ready: {card.ready}</span>
                ) : (
                  <span>Shrink will use the CPU. {card.why}</span>
                )}
                {card?.driverTooOld && hardware && hardware !== "testing" && <DriverTooOld hardware={hardware} />}
              </dd>
            </dl>
            <MissingEncoders status={status} />
          </div>
          <div className="panel-actions">
            <button className="btn btn-primary" onClick={onDone}>
              <Icon name="play" size={16} /> Start using the app
            </button>
          </div>
        </section>
      ) : (
        <section className="panel bracketed setup-panel">
          <div className="panel-body">
            <ol className="setup-steps">
              <li>
                <span className="setup-num">1</span>
                <div className="setup-step-text">
                  <strong>Download FFmpeg {RECOMMENDED_FFMPEG}.</strong>
                  <span className="muted">
                    It's free, about 252 MB, and tested with this app. When it's done, right-click the file and choose <b>Extract All</b>.
                  </span>
                  <a className="setup-other" href={FFMPEG_DOWNLOAD_URL} target="_blank" rel="noreferrer">
                    Use another version
                  </a>
                </div>
                <a className="btn btn-primary" href={RECOMMENDED_FFMPEG_ZIP} target="_blank" rel="noreferrer">
                  <Icon name="download" size={16} /> Download FFmpeg {RECOMMENDED_FFMPEG}
                </a>
              </li>
              <li>
                <span className="setup-num">2</span>
                <div className="setup-step-text">
                  <strong>Come back here. The app finds it by itself.</strong>
                  <span className="muted">
                    It looks in Downloads, Documents and on the Desktop. Unzipped it somewhere else? Press Locate and pick{" "}
                    <code>ffmpeg.exe</code> in its <code>bin</code> folder.
                  </span>
                </div>
                <button className="btn btn-outline" onClick={locate} disabled={busy}>
                  <Icon name="folder" size={16} /> Locate ffmpeg.exe…
                </button>
              </li>
            </ol>
            <p className="muted setup-alt">
              Or put a folder named <code>bin</code> holding ffmpeg.exe and ffprobe.exe beside SpicySpleen.exe, then press Check again.
            </p>
            {notice && <p className="notice">{notice}</p>}
            {status && !status.ok && status.checked.length > 0 && (
              <details className="setup-checked">
                <summary>Places checked ({status.checked.length})</summary>
                <ul className="checked">
                  {status.checked.map((c) => (
                    <li key={c.path}>
                      <span className="mono">{c.path}</span> — {c.problem}
                    </li>
                  ))}
                </ul>
              </details>
            )}
          </div>
          <div className="panel-actions">
            <button className="btn btn-outline" onClick={() => void recheck(true)} disabled={busy}>
              <Icon name="retry" size={16} /> Check again
            </button>
          </div>
        </section>
      )}
    </div>
  );
}
