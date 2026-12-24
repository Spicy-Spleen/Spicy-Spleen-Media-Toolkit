import { CANT_READ_WEBP, GET_NEWER, GET_NEWER_NOTE, NEWER_FFMPEG_ZIP } from "../../../shared/ffmpegVersions";
import { Icon } from "./Icon";

/** The way out of "This FFmpeg can't read animated WebP" (docs/36): a direct download of a newer FFmpeg. */
export function NewerFfmpeg() {
  return (
    <span className="newer-ffmpeg">
      <a className="btn btn-outline btn-small" href={NEWER_FFMPEG_ZIP} target="_blank" rel="noreferrer">
        <Icon name="download" size={14} /> {GET_NEWER}
      </a>
      <span className="muted">{GET_NEWER_NOTE}</span>
    </span>
  );
}

/** A plain error message, with the button when it is the animated WebP one. */
export const isWebpMessage = (message: string | null | undefined) => message === CANT_READ_WEBP;
