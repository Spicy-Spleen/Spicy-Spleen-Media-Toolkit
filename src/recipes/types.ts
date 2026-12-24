// The recipe format from spec section 5. A recipe declares its options and has a pure
// build() that turns one input file plus chosen options into FFmpeg argument lists.
// build() never touches the disk or runs anything, which is what makes recipes testable.

import type { ProbeInfo } from "../shared/probe";

export type OptionValue = string | number | boolean | number[];
export type OptionValues = Record<string, OptionValue>;

/** Video encoders. "cpu" is software x265; the others are GPU encoders found by the hardware test. */
export type EncoderId = "cpu" | "nvenc" | "amf" | "qsv";
export const ENCODER_IDS: EncoderId[] = ["cpu", "nvenc", "amf", "qsv"];

interface BaseOption {
  id: string;
  label: string;
  /** Shown as a tooltip and on the help page. */
  help?: string;
  /** Hidden in the collapsed Advanced panel. */
  advanced?: boolean;
  /** The control under its label, at full width: for choices too long to read beside it (docs/30). */
  stacked?: boolean;
  /** Only shown (and only used) when this returns true. */
  showIf?: (o: OptionValues) => boolean;
  /** A short line shown under the control, computed from the other options. */
  note?: (o: OptionValues) => string | null;
}

export interface ChoiceOption extends BaseOption {
  type: "choice";
  /** [value, label, small description] */
  choices: [string, string, string?][];
  default: string;
  /** The starting choice when it depends on the other options (Shrink's Quality); `default` is then only the fallback. */
  defaultFrom?: (o: OptionValues) => string;
  /** How the UI draws it. Defaults to a dropdown. "list" = radio list with a hint under each choice. */
  display?: "dropdown" | "segmented" | "list";
  /** The choice to mark as recommended. */
  recommended?: string;
  /** Choices that only make sense when the files have something, e.g. surround audio. Hidden otherwise. */
  requires?: Partial<Record<string, "surroundAudio">>;
  /** Returns a reason when a choice cannot be used with the other options (it is then greyed out). */
  unavailable?: (value: string, o: OptionValues) => string | null;
  /** Labels that depend on other options (e.g. kb/s per content type); same values as `choices`. */
  choicesFrom?: (o: OptionValues) => [string, string, string?][];
  /** A short addition after a choice's label, worked out from the files in the list ("· 96 kb/s (same as your file)"). */
  detail?: (value: string, o: OptionValues, probes: ProbeInfo[]) => string | null;
}

export interface NumberOption extends BaseOption {
  type: "number";
  min: number;
  max: number;
  step?: number;
  default?: number;
  /** Default computed from other options, e.g. the quality table. */
  defaultFrom?: (o: OptionValues) => number;
  /** Label computed from other options, e.g. "Quality number (CRF)" vs "(CQ)". */
  labelFrom?: (o: OptionValues) => string;
  /**
   * Typing a value here switches another option to a given value (e.g. Quality → "Custom"),
   * and choosing any other value for that option clears this one back to its default.
   * Changing any option listed in `resetOn` also clears it (its meaning changed).
   * While the other option has that value, the number also shows right under it, with `line` below (docs/34).
   */
  overrides?: { option: string; value: string; resetOn?: string[]; line?: string };
}

export interface ToggleOption extends BaseOption {
  type: "toggle";
  default: boolean;
}

export interface EncoderOption extends BaseOption {
  type: "encoder";
  default: EncoderId;
}

/** A list of track positions chosen from the tracks the file scan found (spec type audioTrack). */
export interface TrackListOption extends BaseOption {
  type: "trackList";
  kind: "audio" | "subtitle";
  default: number[];
}

/**
 * Tick boxes: one or more of the choices, and every ticked one makes its own file from each input (Voice effects,
 * docs/28 #5). The value is the ticked ids joined with commas ("android,radio"), so a single choice saved before
 * ("radio") opens with that one ticked. "" = none ticked: Start is gray and says `none`.
 */
export interface MultiOption extends BaseOption {
  type: "multi";
  /** [value, label, small description] */
  choices: [string, string, string?][];
  default: string;
  none: string;
  /** What one choice is called ("effect"), for "tick another effect". */
  noun: string;
}

export type RecipeOption = MultiOption | ChoiceOption | NumberOption | ToggleOption | EncoderOption | TrackListOption;

/**
 * A note on a file's row, at one of the owner's levels (docs/10_Notes_and_warnings.md). Silent: the
 * app did what the user expects, so there is no notice at all. "info": the app did something the
 * user probably didn't expect (quiet, one line, no button). "warning": the user's choice will cause
 * a problem (orange, with a fix button "Use …" that changes the tool's settings).
 */
export interface Notice {
  level: "info" | "warning";
  text: string;
  /** More help, shown behind an ⓘ on the note (e.g. what to start from instead). */
  detail?: string;
  /**
   * The "Use …" button: its label and what it changes, like doing it by hand: `set` = the tool's
   * option values; `row` = one row of the command (cards and pasted commands, e.g. -ac 2).
   */
  fix?: { label: string; set?: OptionValues; row?: { option: string; occurrence?: number; value: string } };
}

/** Choices made for one file only, e.g. its audio track when it has no English audio. */
export interface FileOptions {
  /** Audio track positions (0 = first). An empty list means "no audio". */
  audioTracks?: number[];
  /** Subtitle track positions. An empty list means "no subtitles". */
  subtitleTracks?: number[];
}

/** One SRT file to add to a video (Subtitles → Add to a video, docs/25 step 2). */
export interface SubtitleFile {
  path: string;
  /** ISO 639-2 code, or null = "Not set" (written as "und"). */
  language: string | null;
  /** The track's name players show ("SDH", "Forced"); "" = none. */
  label: string;
  forced: boolean;
  /** The file isn't UTF-8 or UTF-16: the Windows code page it is read as ("CP1252"), passed as -sub_charenc. */
  charset: string | null;
  /** The user chose the code page (it then no longer follows the language). */
  charsetPicked?: boolean;
  /** Found when the file was added: empty, or not an SRT. The row says so and Start waits. */
  problem?: string | null;
}

export interface RecipeInput {
  path: string;
  fileOptions?: FileOptions;
  /** "pair" tools: the second file chosen for this row (e.g. the replacement audio). */
  second?: string;
  /** Subtitles → Add to a video: the SRT files for this video, in order. */
  subtitles?: SubtitleFile[];
  /** The folder this file was found in when a whole folder was added (Convert images keeps the layout below it). */
  root?: string;
}

export interface JobSpec {
  /** What the finished row suggests when the new file is bigger than the original (Shrink, docs/35 #4). */
  ifBigger?: string;
  /** The button beside it: the next smaller step (docs/36 #8). */
  tryAgain?: { label: string; set: Record<string, string> };
  /** Arguments after the global ones and before the output path. Starts with -i. */
  args: string[];
  /**
   * Output naming: the recipe's pattern (default {prefix}_{name}.{ext}). An empty prefix drops
   * "{prefix}_" (e.g. the MP3 extractor writes name.mp3). `n` fills {n} (e.g. subtitle track
   * number); `subfolder` is created beside the source (e.g. Marketplace_Ready).
   */
  /**
   * output.folder: the output is a FOLDER (e.g. frames) and this is the file name pattern inside
   * it, e.g. "frame_%06d.png". Written to "<folder>.partial" and renamed when finished.
   */
  output: {
    prefix: string;
    ext: string;
    n?: string;
    subfolder?: string;
    /** The folder the output folder is worked out from, instead of the input's own folder (Convert images: the folder added). */
    from?: string;
    folder?: string;
    /**
     * More outputs of the same FFmpeg run, written inside the output folder (needs `folder`):
     * their options, then the path relative to the folder (Frame slice: Audio\audio.wav).
     */
    extra?: { args: string[]; file: string }[];
  };
  /** Small text files written into the output folder (or beside the output file), e.g. the fps note. */
  sideFiles?: { name: string; content: string }[];
  /** Read a value from a text file before running (e.g. the frames folder's fps): replaces placeholder in args. */
  fillFromFile?: { path: string; placeholder: string; fallback: string };
  /** Work done by the app itself instead of FFmpeg (no re-encoding at all). */
  native?: { kind: "webp-loop"; count: number };
  /**
   * How to measure progress. Default: video frames of the source. "time" for outputs without
   * video (audio, subtitles); `fps` when the output frame rate differs (Marketplace: 30).
   */
  progress?: { by: "time" } | { by: "frames"; fps: number };
  /**
   * A measuring pass to run first (two-pass loudness): its stderr JSON (loudnorm print_format=json)
   * replaces `placeholder` in args with measured_I=...:measured_TP=...:measured_LRA=...:measured_thresh=...:offset=...
   */
  measure?: { args: string[]; placeholder: string };
  /**
   * Two passes that must end under a size (Prepare for Upload, size limit; docs/25 step 3): `pass1` (output to NUL)
   * runs first, then `args`. Both hold PASSLOG (the queue puts its two-pass log in a temp folder and removes it after
   * finishing, failing or cancelling) and "-b:v <videoKbps>k". After pass 2 the real size is checked: over the limit,
   * pass 2 runs again lower (at most `tries` in all); still over, the job fails and no file is kept.
   */
  fitSize?: { maxBytes: number; videoKbps: number; pass1: string[]; tries: number; limit: string };
  /** Checked with ffprobe after encoding; the row shows pass/fail (Marketplace). */
  verify?: {
    video?: { codec: string; width: number; height: number; fps: number; pixFmt: string };
    audio?: { codec: string; sampleRate: number; channels: number };
    /** Largest allowed file size (Stream Deck keys: 1 MB). */
    maxBytes?: number;
    /** Badge wording; default "Passed the check" / "Does not meet the rules". */
    passText?: string;
    failText?: string;
  };
  /** Per-file notes shown as badges, e.g. "Image subtitles will be skipped". */
  warnings?: string[];
  /** Per-file notes with a level (docs/10_Notes_and_warnings.md); shown on the row like `warnings`. */
  notices?: Notice[];
  /**
   * The file cannot be converted until the user picks something for it (e.g. it has no
   * English audio). The queue refuses such jobs; the row shows a picker instead of guessing.
   */
  needs?: ("audio" | "subtitles" | "second file" | "subtitle files")[];
  /** Nothing to do for this file (e.g. no text subtitles); shown as the reason, the file is skipped. */
  nothing?: string;
  /** Tools that make several files per input: a short name for this one (e.g. "English"). */
  label?: string;
  /** ...and one note for the whole file (e.g. "1 picture track skipped"). */
  note?: string;
  /** Tracks the app chose by a rule, with the reason, shown on the row so the user can change them. */
  choices?: { audio?: { tracks: number[]; reason: string }; subtitles?: { tracks: number[]; reason: string } };
}

export type FolderKind = "frames-folder" | "frame-project" | "image-folder";

export interface Recipe {
  id: string;
  section: "compress" | "publish" | "streamdeck" | "transparent" | "audio" | "utilities" | "custom";
  name: string;
  summary: string;
  help: string;
  /** Accepted file extensions, lower case, no dot. */
  accepts: string[];
  inputMode: "batch" | "single" | "pair" | "folder" | "none";
  /** The app does this tool's work itself: it runs without FFmpeg, on every version (Change loop count, docs/36). */
  noFfmpeg?: true;
  /** "pair" tools: what the second file per row is. */
  second?: { label: string; accepts: string[] };
  /** Each row holds a list of SRT files (Subtitles → Add to a video); SRTs dropped on the page find their video by name. */
  subtitleInputs?: boolean;
  /** Adding a folder takes its subfolders too, and each file remembers that folder (`RecipeInput.root`). */
  folderTree?: boolean;
  /** Default output name pattern when it is not {prefix}_{name}.{ext}. */
  defaultPattern?: string;
  /**
   * The inputs are folders, not files: "frames-folder" = frame_000001.png... (Extract frames),
   * "frame-project" = a Frame slice project, "image-folder" = any folder of PNGs (Icon previews).
   */
  folderInputs?: FolderKind;
  /** Short name for the tool tabs and the queue, e.g. "Extract audio". */
  shortName?: string;
  /**
   * Hidden (docs/25 step 1, owner 2026-12-22): no tab, and Start, the wizard and the guide don't point to it. The
   * recipe, its id and its tests stay, and a saved preset for it still opens it (its tab then shows).
   */
  hidden?: boolean;
  /** One plain sentence under the tool's heading, where similar tools need telling apart. */
  tagline?: string;
  options: RecipeOption[];
  build(input: RecipeInput, o: OptionValues, probe: ProbeInfo | null): JobSpec[];
}
