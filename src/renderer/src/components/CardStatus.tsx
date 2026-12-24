// What to do when the NVIDIA driver is too old (docs/36 #4, docs/38), in Settings and on the "FFmpeg found" page.

import type { HardwareStatus } from "../../../shared/ipc";
import { RECOMMENDED_FFMPEG, RECOMMENDED_FFMPEG_ZIP } from "../../../shared/ffmpegVersions";
import { driverHelp } from "../../../shared/graphicsCard";
import { Icon } from "./Icon";

export function DriverTooOld({ hardware, inSettings }: { hardware: HardwareStatus; inSettings?: boolean }) {
  const help = driverHelp(hardware.encoders.nvenc.driverNeeded, hardware.ffmpegVersion, inSettings);
  if (!help.download) return <p className="driver-help">{help.text}</p>;
  return (
    <div className="driver-help">
      <span>{help.text}</span>
      <a className="btn btn-outline btn-small" href={RECOMMENDED_FFMPEG_ZIP} target="_blank" rel="noreferrer">
        <Icon name="download" size={14} /> Download FFmpeg {RECOMMENDED_FFMPEG}
      </a>
      <span className="muted">After unzipping, {inSettings ? "press Locate ffmpeg.exe above and choose it." : "choose it in Settings."}</span>
    </div>
  );
}
