// About and licenses (spec section 10, "Other notices"; owner's licensing decisions 2026-11-22):
// the app's own license (GPL-3.0-or-later), the branding notice (name, mascot and logo are not
// covered by the code license), FFmpeg (not included; the user's own copy, GPL or LGPL build),
// trademarks, third-party packages, and an optional support link.

import { useState } from "react";
import { version } from "../../../../package.json";
import mascot from "../../../../assets/icon_256.png";
import gplText from "../../../../LICENSE?raw";
import thirdParty from "../../../../THIRD_PARTY_NOTICES.txt?raw";
import type { FfmpegStatus } from "../../../shared/ipc";
import { FFMPEG_LEGAL_URL, GPL_URL } from "../../../shared/links";
import { Icon } from "../components/Icon";
import tmdbLogo from "../../../../assets/tmdb_logo_blue_short.svg";
import { CREDITS } from "../../../shared/kodiNaming/credits";

/** Who designed the app, for "How this was made" (owner's exact wording). */
const OWNER_NAME = "Spicy Spleen";

export function AboutScreen({ status }: { status: FfmpegStatus | null }) {
  const [open, setOpen] = useState<"gpl" | "third" | "config" | null>(null);
  const toggle = (k: typeof open) => setOpen(open === k ? null : k);

  return (
    <div className="tool-screen about-screen">
      <div className="page-heading">
        <span className="page-heading-icon">
          <Icon name="info" size={34} />
        </span>
        <h1>ABOUT</h1>
      </div>

      <div className="about-scroll">
        <section className="panel bracketed about-hero">
          <img src={mascot} alt="The Langolier, Spicy Spleen's mascot" className="about-mascot" />
          <div>
            <h2 className="about-name">Spicy Spleen Media Toolkit</h2>
            <p className="muted">Version {version} · Windows · free</p>
            <p>Tools for video, audio, overlays and stingers, images and Stream Deck media.</p>
            {/* Support (owner, 2026-11-25): plain text, no Ko-fi logo, colours or banner. The button asks the main
                process to open the one fixed Ko-fi address in the default browser (src/main/support.ts). */}
            <p>Spicy Spleen Media Toolkit is free. If it saved you time, you can support it on Ko-fi.</p>
            <button className="btn btn-outline support-button" onClick={() => void window.spicy.openSupportPage()}>
              <Icon name="heart" size={16} /> Support on Ko-fi
            </button>
          </div>
        </section>

        <section className="panel bracketed">
          <div className="panel-header">
            <h2>License</h2>
          </div>
          <div className="panel-body about-text">
            <p>
              Spicy Spleen Media Toolkit is free software: you can redistribute it and/or modify it under the terms of the GNU General
              Public License as published by the Free Software Foundation, either version 3 of the License, or (at your option) any
              later version. It comes with ABSOLUTELY NO WARRANTY; see the license for details.
            </p>
            <p>
              <strong>The name and artwork are not part of that license.</strong> The Spicy Spleen name, the Langolier mascot and the
              logo are © Spicy Spleen, all rights reserved. Anyone who distributes a modified version must use their own name and artwork.
            </p>
            <div className="about-buttons">
              <button className="btn btn-outline" onClick={() => toggle("gpl")}>
                {open === "gpl" ? "Hide" : "Show"} the GNU GPL v3
              </button>
              <a className="btn btn-ghost" href={GPL_URL} target="_blank" rel="noreferrer">
                <Icon name="link" size={16} /> gnu.org
              </a>
            </div>
            {open === "gpl" && <pre className="about-license">{gplText}</pre>}
          </div>
        </section>

        <section className="panel bracketed">
          <div className="panel-header">
            <h2>FFmpeg</h2>
          </div>
          <div className="panel-body about-text">
            <p>
              This app uses FFmpeg, a separate program that you download yourself; it is not included and not Spicy Spleen's work. The app
              runs ffmpeg.exe and ffprobe.exe as separate programs. FFmpeg is licensed under the LGPL 2.1 or later; builds that include
              x264 and x265 (most "full" builds) are GPL as a whole. FFmpeg is a trademark of Fabrice Bellard.
            </p>
            {status?.ok ? (
              <dl className="facts">
                <dt>Your copy</dt>
                <dd className="strong">{status.version}</dd>
                <dt>License</dt>
                <dd>{status.gpl ? "GPL build (configured with --enable-gpl)" : "LGPL build"}</dd>
                <dt>Location</dt>
                <dd className="mono">{status.ffmpegPath}</dd>
              </dl>
            ) : (
              <p className="muted">No FFmpeg set up yet.</p>
            )}
            <div className="about-buttons">
              {status?.ok && status.configuration && (
                <button className="btn btn-outline" onClick={() => toggle("config")}>
                  {open === "config" ? "Hide" : "Show"} how your copy was built
                </button>
              )}
              <a className="btn btn-ghost" href={FFMPEG_LEGAL_URL} target="_blank" rel="noreferrer">
                <Icon name="link" size={16} /> FFmpeg license and legal page
              </a>
            </div>
            {open === "config" && status?.ok && <pre className="about-license">{status.configuration}</pre>}
          </div>
        </section>

        <section className="panel bracketed">
          <div className="panel-header">
            <h2>Episode data (Media Organizer)</h2>
          </div>
          <div className="panel-body about-text">
            <p className="about-credit">
              <img src={tmdbLogo} alt="TMDB" className="tmdb-logo" />
              <span>Episode data from TMDB and TVmaze.com</span>
            </p>
            <p>{CREDITS.tmdb.text}</p>
            <p>
              TVmaze data is licensed {CREDITS.tvmaze.licence}. Media Organizer is the only part of the app that uses the internet, and
              only when you use it.
            </p>
            <div className="about-buttons">
              <a className="btn btn-ghost" href={CREDITS.tmdb.url} target="_blank" rel="noreferrer">
                <Icon name="link" size={16} /> themoviedb.org
              </a>
              <a className="btn btn-ghost" href={CREDITS.tvmaze.url} target="_blank" rel="noreferrer">
                <Icon name="link" size={16} /> tvmaze.com
              </a>
            </div>
          </div>
        </section>

        {/* Owner's wording, 2026-11-25. Plain text on purpose: no Claude/Anthropic logo, ™ or colours. */}
        <section className="panel bracketed">
          <div className="panel-header">
            <h2>How this was made</h2>
          </div>
          <div className="panel-body about-text">
            <p>
              Spicy Spleen Media Toolkit was designed by {OWNER_NAME} and built with Claude Code, Anthropic's AI coding tool. Planning, wording
              and design decisions were worked out in conversations with Claude; Claude Code wrote the code, the 600+ tests, and every
              screenshot along the way. Every feature was tested by hand on real files before it shipped.
            </p>
          </div>
        </section>

        <section className="panel bracketed">
          <div className="panel-header">
            <h2>Other software and trademarks</h2>
          </div>
          <div className="panel-body about-text">
            <p>
              Built with Electron (which includes Chromium) and React, all under the MIT license; Chromium's notices are in
              LICENSES.chromium.html beside the app.
            </p>
            <p>
              Stream Deck and Elgato are trademarks of Corsair Memory, Inc.; YouTube is a trademark of Google LLC. Spicy Spleen makes files
              for use with these products and sites; it is not made, endorsed or supported by those companies.
            </p>
            <p>Claude and Claude Code are trademarks of Anthropic, PBC. This app is not affiliated with or endorsed by Anthropic.</p>
            <div className="about-buttons">
              <button className="btn btn-outline" onClick={() => toggle("third")}>
                {open === "third" ? "Hide" : "Show"} third-party licenses
              </button>
            </div>
            {open === "third" && <pre className="about-license">{thirdParty}</pre>}
          </div>
        </section>
      </div>
    </div>
  );
}
