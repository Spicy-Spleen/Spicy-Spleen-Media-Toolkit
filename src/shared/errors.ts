// Turns FFmpeg's log into a plain sentence with a suggested fix (raw log stays one click away).

import { EDITOR_TEXT } from "./editorText";

/** "Stream map '0:v:0' matches no streams": the file lacks a track the command needs. */
function missingStream(log: string): string | null {
  const m = /Stream map '\d+:([vas])[^']*' matches no streams/i.exec(log);
  if (!m) return null;
  return m[1] === "v" ? EDITOR_TEXT.missingTrack.video : m[1] === "a" ? EDITOR_TEXT.missingTrack.audio : EDITOR_TEXT.missingTrack.subtitles;
}

const RULES: [RegExp, string][] = [
  [/No space left on device/i, "The disk is full. Free some space or choose another Save to folder."],
  [/Permission denied|Access is denied/i, "Windows would not let the app write here. The folder may be read-only, or the file is open in another program."],
  [/Subtitle encoding currently only possible from text to text|bitmap to bitmap/i, "These subtitles are pictures, which MP4 cannot hold. Set Subtitles to None."],
  [/Unknown encoder|Encoder .* not found/i, "Your FFmpeg build does not include the needed encoder. A \"full\" build is recommended."],
  [/does not contain any stream|Output file .* does not contain any stream/i, "This file has no video picture to convert."],
  [/Invalid data found when processing input|moov atom not found|EBML header parsing failed/i, "This file looks damaged or incomplete, so FFmpeg could not read it."],
  [/No such file or directory/i, "The file or folder could not be found. It may have been moved, renamed or disconnected."],
  [/already exists/i, "The output file already exists, and the app never overwrites files."],
  // Mostly seen with My Tools (the user's own commands).
  [/Unrecognized option '([^']+)'|Option (\S+) not found/i, "FFmpeg doesn't know one of the options in the command (a typo, or an option from another FFmpeg version). The log names it."],
  [/No such filter: 'rubberband'/i, "Your FFmpeg has no rubberband filter, which this voice effect needs to change the pitch (Radio works without it). A \"full\" FFmpeg build has it."],
  [/No such filter: '([^']+)'|Filter not found/i, "The command uses a filter this FFmpeg doesn't have (a typo, or a filter from a newer version or another build)."],
  [/Error (parsing|initializing) (a |the )?filter|Invalid filter|Error reinitializing filters|Failed to configure (input|output) pad/i, "The -vf / -af / -filter_complex part of the command has a mistake. The log shows which filter."],
  [/Unable to find a suitable output format|Unable to choose an output format/i, "FFmpeg can't tell what kind of file to write. Check the output file type (for example mp4)."],
  [/Could not write header|incorrect codec parameters|codec not currently supported in container/i, "The chosen codecs can't go into this file type. Try another output file type (MKV holds almost anything) or other codecs."],
  [/Filtering and streamcopy cannot be used together/i, "A track is copied unchanged (copy), so it can't be filtered. Choose an encoder for it, or remove the filter."],
  [/Invalid argument/i, "FFmpeg rejected a value in the command (a number, a size or a name it can't use). The log shows which."],
];

export function friendlyError(log: string, code: number | null): string {
  const missing = missingStream(log);
  if (missing) return missing;
  for (const [re, msg] of RULES) if (re.test(log)) return msg;
  return `FFmpeg stopped with an error${code !== null ? ` (code ${code})` : ""}. Open the log for details.`;
}

/** The last few meaningful lines of the log, for the row's error view. */
export function logTail(log: string, lines = 8): string {
  return log
    .split(/\r?\n/)
    .map((l) => l.trimEnd())
    .filter((l) => l && !/^\s*(frame|size)=/.test(l))
    .slice(-lines)
    .join("\n");
}
