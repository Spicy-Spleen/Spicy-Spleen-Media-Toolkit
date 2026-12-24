// MP4 data tracks (docs/25 steps 2 and 3): copying them with -map 0 breaks FFmpeg's MP4 writer ("Could not find tag for
// codec none"), so Add subtitles and Remove sound leave them out with -map -0:d? and say so on the row. Two kinds come
// back by themselves and get no note: the timecode track ("tmcd", rebuilt from the video's timecode) and the chapter
// track ("text", rebuilt from the file's chapters; checked with a real MP4 with chapters).
import type { ProbeInfo } from "../shared/probe";
import type { Notice } from "./types";

/** The data tracks that are really lost by -map -0:d? (not a timecode, not the chapters). */
export function lostDataTracks(probe: ProbeInfo | null): { tag: string | null; handler: string | null }[] {
  return (probe?.dataStreams ?? []).filter((d) => d.tag !== "tmcd" && !(d.tag === "text" && (probe?.chapters ?? 0) > 0));
}

/** The row note for lost data tracks, or none. */
export function lostDataNotice(probe: ProbeInfo | null): Notice | null {
  const lost = lostDataTracks(probe);
  if (!lost.length) return null;
  const what = lost.map((d) => d.handler || d.tag || "data").join(", ");
  return { level: "info", text: `The data track (${what}) isn't copied: only video, sound, subtitles, fonts, chapters and cover art are.` };
}
