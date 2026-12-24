// Tools the user's FFmpeg build cannot run (spec 10, Option A step 4), with the fix in plain words.

import type { FfmpegStatus } from "../../../shared/ipc";
import { missingEncoders, missingLibraries } from "../../../shared/requirements";
import { Icon } from "./Icon";

export function MissingEncoders({ status }: { status: FfmpegStatus | null }) {
  if (!status?.ok) return null;
  const missing = [...missingEncoders(status.encoders), ...missingLibraries(status.configuration)];
  if (!missing.length) return null;
  return (
    <div className="missing-encoders">
      <p className="missing-title">
        <Icon name="warn" size={16} /> This FFmpeg build is missing {missing.length === 1 ? "one part" : `${missing.length} parts`} some tools need
      </p>
      <ul>
        {missing.map((m) => (
          <li key={m.encoder}>
            <strong>{m.what}</strong>: {m.tools.join(", ")} won't work.
          </li>
        ))}
      </ul>
      <p className="muted">Fix: download a "full" FFmpeg build and use Locate ffmpeg.exe. Everything else works as it is.</p>
    </div>
  );
}
