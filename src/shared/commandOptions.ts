// The curated option list for the My Tools command rows (docs/06_Command_Options_Draft.md, stage 5a).
// One entry per common FFmpeg option: a friendly name, a one-line explanation, how its value is
// edited, and any position notes or warnings. Options not listed here still get a row (raw name,
// text box): nothing in a command ever becomes uneditable. Pure data plus small lookups.

/** How a row's value is edited. "dropdown" choices may depend on the encoder (see `byEncoder`). */
export type ValueType = "dropdown" | "number" | "text" | "time" | "toggle";

/** [value, label] */
export type Choice = [string, string];

export interface OptionInfo {
  /** The option as written in docs/06, e.g. "-c:v". */
  option: string;
  /** Other spellings that mean the same, e.g. "-vcodec", "-codec:v". Matched exactly. */
  aliases?: string[];
  /** Also matches this option with any stream specifier after it, e.g. "-b:a:0" for "-b:a". */
  anyStream?: boolean;
  group: "timing" | "tracks" | "codecs" | "quality" | "picture" | "audio" | "filters" | "file" | "performance";
  name: string;
  explain: string;
  type: ValueType;
  /** Takes no value (on/off rows: present = on). */
  flag?: boolean;
  /** Fixed dropdown choices; the current value is always added if it is not among them. */
  choices?: Choice[];
  /** Choices per encoder (codec name of the matching track kind); the first matching key wins. */
  byEncoder?: { encoders: string[]; choices: Choice[]; recommended?: string }[];
  /**
   * The value with the orange "Recommended" label: only where there is a clear general default
   * (none where it genuinely depends on the video or the goal).
   */
  recommended?: string;
  /** Which encoder `byEncoder` and `encoderChoices` look at. */
  kind?: "video" | "audio" | "subtitle";
  /** A dropdown that also allows typing another value ("custom" in docs/06). */
  custom?: boolean;
  /** Shown beside the row when the option sits BEFORE -i (it then applies to reading the input). */
  inputNote?: string;
  /** Shown beside the row when the option sits after -i (it applies to the new file). */
  outputNote?: string;
  /** Only works before -i (an added row goes there). */
  inputOnly?: boolean;
  /** Switches with a negative name ("No subtitles"): what switching the row off means. */
  offMeaning?: string;
  /** Always shown beside the row. */
  warning?: string;
  /** Explanation for one chosen value, shown instead of `explain` while that value is set. */
  valueExplain?: Record<string, string>;
  /**
   * Values that only work with some encoders (checked with real FFmpeg, scripts/check-options.js):
   * `only` = offered only with these encoders; `not` = not offered with these. Applies when the
   * command names an encoder the app knows; otherwise every value is offered.
   */
  valueFit?: Record<string, { only?: string[]; not?: string[] }>;
  /** Filters and parameter strings: one text row, never split (stage 5a rule 4). */
  wholeText?: boolean;
  /** Hint for number rows, e.g. typical range. */
  hint?: string;
}

// ---------------- encoders ----------------

/** Video encoders the dropdown can offer (value, label); only detected ones are shown. */
// Labels say what the encoder makes and what runs it: "libx265 (H.265, CPU)".
export const VIDEO_ENCODERS: Choice[] = [
  ["copy", "copy (no re-encode)"],
  ["libx264", "libx264 (H.264, CPU)"],
  ["libx265", "libx265 (H.265, CPU)"],
  ["h264_nvenc", "h264_nvenc (H.264, NVIDIA)"],
  ["hevc_nvenc", "hevc_nvenc (H.265, NVIDIA)"],
  ["h264_amf", "h264_amf (H.264, AMD)"],
  ["hevc_amf", "hevc_amf (H.265, AMD)"],
  ["h264_qsv", "h264_qsv (H.264, Intel)"],
  ["hevc_qsv", "hevc_qsv (H.265, Intel)"],
  ["libvpx-vp9", "libvpx-vp9 (VP9, CPU)"],
  ["libsvtav1", "libsvtav1 (AV1, CPU)"],
  ["prores_ks", "prores_ks (ProRes, CPU)"],
];

export const AUDIO_ENCODERS: Choice[] = [
  ["copy", "copy (no re-encode)"],
  ["aac", "aac (AAC)"],
  ["libmp3lame", "libmp3lame (MP3)"],
  ["libopus", "libopus (Opus)"],
  ["flac", "flac (FLAC, lossless)"],
  ["pcm_s16le", "pcm_s16le (WAV, uncompressed)"],
  ["ac3", "ac3 (AC-3)"],
];

export const SUBTITLE_ENCODERS: Choice[] = [
  ["copy", "copy (unchanged)"],
  ["mov_text", "mov_text (MP4 text)"],
  ["srt", "srt (SRT)"],
  ["ass", "ass (ASS)"],
];

/** GPU encoders and the hardware test that must have passed for them (HardwareStatus.encoders). */
export const GPU_ENCODER_OF: Record<string, "nvenc" | "amf" | "qsv"> = {
  h264_nvenc: "nvenc",
  hevc_nvenc: "nvenc",
  av1_nvenc: "nvenc",
  h264_amf: "amf",
  hevc_amf: "amf",
  av1_amf: "amf",
  h264_qsv: "qsv",
  hevc_qsv: "qsv",
  av1_qsv: "qsv",
};

const X264 = ["libx264"];
const X265 = ["libx265"];
const NVENC = ["h264_nvenc", "hevc_nvenc", "av1_nvenc"];
const AMF = ["h264_amf", "hevc_amf", "av1_amf"];
const QSV = ["h264_qsv", "hevc_qsv", "av1_qsv"];
const SPEEDS: Choice[] = ["ultrafast", "superfast", "veryfast", "faster", "fast", "medium", "slow", "slower", "veryslow"].map((v) => [v, v]);

// ---------------- the list ----------------

export const OPTION_INFO: OptionInfo[] = [
  // Timing and trimming
  {
    option: "-ss", group: "timing", name: "Start at", type: "time",
    explain: "Skips to this time before converting (e.g. 00:01:30).",
    inputNote: "Before -i: fast. Exact when re-encoding; with copy it may start slightly earlier.",
    outputNote: "After -i: reads from the start and drops everything before this point (slower).",
  },
  {
    option: "-to", group: "timing", name: "End at", type: "time",
    explain: "Stops at this time in the source.",
  },
  {
    option: "-t", group: "timing", name: "Length", type: "time",
    explain: "Only processes this much time.",
  },
  {
    option: "-frames:v", aliases: ["-vframes"], group: "timing", name: "Number of frames", type: "number",
    explain: "Limits the video to this many frames (1 = a single picture).",
  },
  { option: "-shortest", group: "timing", name: "Stop at shortest track", type: "toggle", flag: true, explain: "Ends the file when the shortest track ends." },
  {
    option: "-stream_loop", group: "timing", name: "Repeat your file", type: "number",
    explain: "Plays your file this many extra times (-1 = forever).",
    inputOnly: true, outputNote: "Only works before -i.",
  },
  { option: "-loop", group: "timing", name: "Loop picture", type: "dropdown", choices: [["1", "On"], ["0", "Off"]], explain: "Before -i: 1 repeats a still image as video. (For GIF output, -loop sets how often it replays.)" },
  {
    option: "-fs", group: "timing", name: "Maximum file size", type: "text",
    explain: "Stops writing at about this size (e.g. 50M).",
    warning: "The file stops at about this size: the rest of the video is cut off, not squeezed in.",
  },

  // Choosing tracks
  {
    option: "-map", group: "tracks", name: "Include track", type: "dropdown", custom: true,
    explain: "Picks which tracks go into the new file. A leading minus leaves out a track an earlier row picked.",
    choices: [["0:v", "All video"], ["0:v:0", "First video"], ["0:a?", "All audio"], ["0:a:0", "First audio"], ["0:s?", "All subtitles"], ["0", "Everything"]],
  },
  { option: "-vn", group: "tracks", name: "No video", type: "toggle", flag: true, explain: "Leaves out all video.", offMeaning: "Off: video is kept" },
  { option: "-an", group: "tracks", name: "No audio", type: "toggle", flag: true, explain: "Leaves out all audio.", offMeaning: "Off: audio is kept" },
  { option: "-sn", group: "tracks", name: "No subtitles", type: "toggle", flag: true, explain: "Leaves out all subtitles.", offMeaning: "Off: subtitles are kept" },
  { option: "-dn", group: "tracks", name: "No data tracks", type: "toggle", flag: true, explain: "Leaves out data tracks such as timecodes.", offMeaning: "Off: data tracks are kept" },
  { option: "-map_metadata", group: "tracks", name: "Copy file info", type: "dropdown", choices: [["0", "Copy"], ["-1", "Remove"]], custom: true, explain: "0 copies the file's info (title, tags and other details); -1 doesn't copy it." },
  { option: "-map_chapters", group: "tracks", name: "Chapters", type: "dropdown", choices: [["0", "Keep"], ["-1", "Remove"]], custom: true, explain: "0 keeps chapter markers; -1 removes them." },
  { option: "-ignore_unknown", group: "tracks", name: "Skip unknown tracks", type: "toggle", flag: true, explain: "When copying, skips tracks of a type FFmpeg doesn't know instead of failing." },

  // Codecs
  { option: "-c", aliases: ["-codec"], group: "codecs", name: "All tracks", type: "dropdown", choices: [["copy", "Copy"]], custom: true, explain: "copy keeps the chosen tracks as they are: fast, no extra quality loss." },
  { option: "-c:v", aliases: ["-vcodec", "-codec:v"], anyStream: true, group: "codecs", kind: "video", name: "Video codec", type: "dropdown", choices: VIDEO_ENCODERS, recommended: "libx264", explain: "How the video is compressed." },
  { option: "-c:a", aliases: ["-acodec", "-codec:a"], anyStream: true, group: "codecs", kind: "audio", name: "Audio codec", type: "dropdown", choices: AUDIO_ENCODERS, recommended: "aac", explain: "How the audio is compressed." },
  { option: "-c:s", aliases: ["-scodec", "-codec:s"], anyStream: true, group: "codecs", kind: "subtitle", name: "Subtitle format", type: "dropdown", choices: SUBTITLE_ENCODERS, explain: "How subtitles are stored." },

  // Video quality and size
  { option: "-crf", group: "quality", name: "Quality (lower = better)", type: "number", hint: "H.264 about 18-28, H.265 about 20-34", explain: "Lower numbers look better and make bigger files." },
  { option: "-cq", group: "quality", name: "Quality, NVIDIA", type: "number", explain: "NVIDIA's quality target, like CRF: lower = better quality, bigger file." },
  { option: "-qp", group: "quality", name: "Fixed quality", type: "number", explain: "Uses one fixed quantizer instead of aiming for a bitrate; lower = better, bigger." },
  { option: "-global_quality", group: "quality", name: "Quality, Intel", type: "number", explain: "Quality number for Intel encoders; lower is better." },
  {
    option: "-rc", group: "quality", kind: "video", name: "Rate control (GPU)", type: "dropdown", custom: true,
    explain: "How the encoder balances bitrate and quality.",
    byEncoder: [
      { encoders: NVENC, choices: [["vbr", "vbr"], ["cbr", "cbr"], ["constqp", "constqp"]] },
      { encoders: AMF, choices: [["cqp", "cqp"], ["cbr", "cbr"], ["vbr_peak", "vbr_peak"], ["vbr_latency", "vbr_latency"], ["qvbr", "qvbr"]] },
    ],
  },
  { option: "-b:v", anyStream: true, group: "quality", name: "Video bitrate", type: "text", explain: "Target video bitrate (data per second), e.g. 8M. Higher usually means a bigger file." },
  { option: "-maxrate", anyStream: true, group: "quality", name: "Maximum bitrate", type: "text", explain: "Upper limit on the video data rate." },
  { option: "-bufsize", anyStream: true, group: "quality", name: "Bitrate buffer", type: "text", explain: "Rate-control buffer; bigger allows short bitrate peaks. Twice the max bitrate is common." },
  {
    option: "-preset", anyStream: true, group: "quality", kind: "video", name: "Encoding speed", type: "dropdown", custom: true,
    explain: "Slower takes longer and usually compresses better (varies by encoder).",
    byEncoder: [
      { encoders: [...X264, ...X265], choices: SPEEDS, recommended: "slow" },
      { encoders: NVENC, choices: ["p1", "p2", "p3", "p4", "p5", "p6", "p7"].map((v) => [v, v] as Choice) },
      { encoders: QSV, choices: ["veryfast", "faster", "fast", "medium", "slow", "slower", "veryslow"].map((v) => [v, v] as Choice) },
      { encoders: ["libsvtav1"], choices: Array.from({ length: 14 }, (_, i) => [String(i), String(i)] as Choice) },
    ],
  },
  {
    // AMD's speed setting (Shrink uses it); not in docs/06, added so AMD commands get a dropdown.
    option: "-quality", group: "quality", kind: "video", name: "Encoding speed (AMD)", type: "dropdown", custom: true,
    explain: "AMD speed setting: quality is slowest, speed is fastest.",
    byEncoder: [{ encoders: AMF, choices: [["speed", "speed"], ["balanced", "balanced"], ["quality", "quality"]] }],
  },
  {
    option: "-tune", anyStream: true, group: "quality", kind: "video", name: "Tune for content", type: "dropdown", custom: true,
    explain: "Adjusts the encoder for a kind of content or goal, e.g. animation or low delay.",
    byEncoder: [
      { encoders: X264, choices: [["film", "film"], ["animation", "animation"], ["grain", "grain"], ["stillimage", "stillimage"], ["fastdecode", "fastdecode"], ["zerolatency", "zerolatency"]] },
      { encoders: X265, choices: [["animation", "animation"], ["grain", "grain"], ["fastdecode", "fastdecode"], ["zerolatency", "zerolatency"]] },
      { encoders: NVENC, choices: [["hq", "hq"], ["ll", "ll"], ["ull", "ull"], ["lossless", "lossless"]] },
    ],
  },
  {
    option: "-profile:v", aliases: ["-profile"], group: "quality", kind: "video", name: "Compatibility profile", type: "dropdown", custom: true,
    explain: "Limits codec features to a set more devices support.",
    byEncoder: [
      { encoders: ["libx264", "h264_nvenc", "h264_amf", "h264_qsv"], choices: [["baseline", "baseline"], ["main", "main"], ["high", "high"]], recommended: "high" },
      { encoders: ["libx265", "hevc_nvenc", "hevc_amf", "hevc_qsv"], choices: [["main", "main"], ["main10", "main10"]] },
    ],
  },
  { option: "-level", aliases: ["-level:v"], group: "quality", name: "Compatibility level", type: "text", explain: "Caps resolution, frame rate and bitrate for a device level (e.g. 4.1)." },
  {
    option: "-pix_fmt", anyStream: true, group: "quality", name: "Color format", type: "dropdown", custom: true,
    explain: "yuv420p is the most widely supported; 10-bit holds more shades (less banding); yuva adds transparency where supported.",
    choices: [["yuv420p", "yuv420p"], ["yuv420p10le", "yuv420p10le"], ["yuva420p", "yuva420p"], ["yuva444p10le", "yuva444p10le"]],
    recommended: "yuv420p",
    // x265 and NVIDIA reject transparency; x264 silently drops it; NVIDIA H.264 rejects 10-bit.
    // ProRes cannot store 4:2:0 (FFmpeg silently makes it 4:2:2 10-bit).
    valueFit: { yuv420p: { not: ["prores_ks"] }, yuv420p10le: { not: ["h264_nvenc", "prores_ks"] }, yuva420p: { only: ["libvpx-vp9"] }, yuva444p10le: { only: ["prores_ks"] } },
  },
  { option: "-g", anyStream: true, group: "quality", name: "Keyframe interval", type: "number", explain: "Frames between keyframes (full pictures); shorter makes seeking easier but the file bigger." },
  { option: "-x265-params", group: "quality", name: "Extra x265 settings", type: "text", wholeText: true, explain: "Advanced x265 settings in one string." },

  // Picture shape and timing
  {
    option: "-r", anyStream: true, group: "picture", name: "Frame rate", type: "dropdown", custom: true,
    explain: "Frames per second of the new file.",
    choices: [["24", "24"], ["25", "25"], ["30", "30"], ["50", "50"], ["60", "60"]],
    inputNote: "Before -i: treats your file as this frame rate, ignoring its own timing; this can speed it up or slow it down.",
    outputNote: "After -i: the new file's frame rate; when re-encoding, frames are dropped or repeated to fit.",
  },
  { option: "-s", anyStream: true, group: "picture", name: "Size", type: "text", explain: "Picture size, e.g. 1280x720. Can stretch the picture." },
  { option: "-aspect", anyStream: true, group: "picture", name: "Display shape", type: "text", explain: "Shape the player shows, e.g. 16:9. Doesn't resize pixels." },
  { option: "-fps_mode", aliases: ["-vsync"], anyStream: true, group: "picture", name: "Frame timing", type: "dropdown", custom: true, choices: [["cfr", "cfr"], ["vfr", "vfr"], ["passthrough", "passthrough"], ["auto", "auto"]], explain: "cfr makes timing constant, which editors prefer.",
    valueExplain: {
      cfr: "Constant: adds or drops frames to keep an even rate (editors prefer this).",
      vfr: "Variable: keeps the timing as it varies.",
      passthrough: "Keeps your file's timestamps exactly.",
      auto: "FFmpeg chooses for the file type.",
    } },

  // Audio
  {
    option: "-b:a", anyStream: true, group: "audio", name: "Audio bitrate", type: "dropdown", custom: true,
    explain: "Audio bitrate (data per second), e.g. 192k. Going above your file's own bitrate can't restore lost quality.",
    choices: [["64k", "64k"], ["96k", "96k"], ["128k", "128k"], ["160k", "160k"], ["192k", "192k"], ["256k", "256k"], ["320k", "320k"]],
  },
  { option: "-q:a", aliases: ["-aq", "-qscale:a"], group: "audio", name: "Audio quality (variable)", type: "number", explain: "Quality-based audio; for MP3, 0 is best, 9 smallest." },
  { option: "-ac", anyStream: true, group: "audio", name: "Channels", type: "dropdown", custom: true, choices: [["1", "1 (mono)"], ["2", "2 (stereo)"], ["6", "6 (5.1)"]], explain: "1 mono, 2 stereo, 6 for 5.1 surround.", valueFit: { "6": { not: ["libmp3lame"] } } },
  { option: "-ar", anyStream: true, group: "audio", name: "Sample rate", type: "dropdown", custom: true, choices: [["44100", "44100"], ["48000", "48000"]], recommended: "48000", explain: "Audio samples per second; 48000 is standard for video.", valueFit: { "44100": { not: ["libopus"] } } },

  // Filters: always one text row (rule 4)
  { option: "-vf", aliases: ["-filter:v"], group: "filters", name: "Video filters", type: "text", wholeText: true, explain: "Changes to the picture, e.g. resize, crop, deinterlace." },
  { option: "-af", aliases: ["-filter:a"], group: "filters", name: "Audio filters", type: "text", wholeText: true, explain: "Changes to the sound, e.g. volume, loudness." },
  { option: "-filter_complex", aliases: ["-lavfi"], group: "filters", name: "Combined filters", type: "text", wholeText: true, explain: "Filters that combine tracks or chain several steps together." },

  // File and tags
  { option: "-f", group: "file", name: "File format", type: "text", explain: "Forces the file type instead of guessing from the name." },
  { option: "-movflags", group: "file", name: "MP4 layout", type: "dropdown", custom: true, choices: [["+faststart", "+faststart"]], recommended: "+faststart", explain: "+faststart lets online video start playing sooner." },
  { option: "-tag:v", group: "file", name: "Video tag", type: "dropdown", custom: true, choices: [["hvc1", "hvc1"], ["hev1", "hev1"]], explain: "hvc1 lets Apple players (iPhone, QuickTime) open HEVC video in MP4 and MOV. Only for HEVC." },
  { option: "-metadata", group: "file", name: "Set a tag", type: "text", explain: "Writes a tag, e.g. title=My video." },
  { option: "-metadata:s", anyStream: true, group: "file", name: "Track tag", type: "text", explain: "Tags one track, e.g. language=eng." },
  { option: "-disposition", anyStream: true, group: "file", name: "Default track", type: "dropdown", custom: true, choices: [["default", "default"], ["0", "0 (none)"]], explain: "Marks this track as the one players should pick first." },
  { option: "-avoid_negative_ts", group: "file", name: "Fix start timing", type: "dropdown", custom: true, choices: [["make_zero", "make_zero"], ["auto", "auto"]], explain: "make_zero fixes timing at the start of cut clips.", valueExplain: { make_zero: "Shifts the timing so the new file starts at 0." } },

  // Performance and compatibility
  { option: "-hwaccel", group: "performance", name: "GPU decoding", type: "dropdown", custom: true, choices: [["auto", "auto"], ["cuda", "cuda"], ["d3d11va", "d3d11va"], ["qsv", "qsv"]], explain: "Uses the graphics card to read your file.", inputOnly: true, outputNote: "Only works before -i." },
  { option: "-threads", group: "performance", name: "CPU threads", type: "number", explain: "How many CPU threads (parallel workers) to use; 0 lets FFmpeg choose." },
  { option: "-strict", group: "performance", name: "Allow experimental", type: "dropdown", custom: true, choices: [["experimental", "experimental"], ["normal", "normal"]], explain: "Allows features FFmpeg marks experimental." },
];

/**
 * Quality options and the encoders that read each one (editor rules 4 and 6). They are not
 * interchangeable: the app never turns one into another; it only warns when the command's
 * encoder ignores the one written. Encoders missing from every list get no warning.
 */
export const QUALITY_OPTIONS: Record<string, string[]> = {
  "-crf": [...X264, ...X265, "libvpx-vp9", "libsvtav1", "libaom-av1"],
  "-cq": NVENC,
  "-qp": [...X264, ...X265, ...NVENC],
  "-global_quality": QSV,
};

/** Typical range per encoder for a quality number (shown under the box). */
export const QUALITY_HINTS: { option: string; encoders: string[]; hint: string }[] = [
  { option: "-crf", encoders: X264, hint: "H.264: about 18-28" },
  { option: "-crf", encoders: X265, hint: "H.265: about 20-34" },
  { option: "-crf", encoders: ["libvpx-vp9"], hint: "VP9: about 15-35 (with -b:v 0)" },
  { option: "-crf", encoders: ["libsvtav1", "libaom-av1"], hint: "AV1: about 20-40" },
  { option: "-cq", encoders: NVENC, hint: "NVIDIA: about 19-32 (with -rc vbr)" },
  { option: "-global_quality", encoders: QSV, hint: "Intel: about 18-30" },
];

/**
 * Options only some encoders read (stage 5d conflict warnings): the quality options plus AMD's
 * speed setting and GPU rate control. With another known encoder FFmpeg ignores them.
 */
export const ENCODER_SPECIFIC: Record<string, string[]> = { ...QUALITY_OPTIONS, "-quality": AMF, "-rc": [...NVENC, ...AMF] };

/**
 * Options that belong to the new file. Before -i they apply to reading the input instead (or
 * fail), so the row warns (stage 5d). Options that also make sense before -i are not listed.
 */
export const OUTPUT_ONLY = new Set([
  "-map", "-c", "-c:v", "-c:a", "-c:s", "-crf", "-cq", "-qp", "-global_quality", "-rc", "-preset", "-quality", "-tune",
  "-b:v", "-maxrate", "-bufsize", "-profile:v", "-level", "-pix_fmt", "-g", "-x265-params", "-fps_mode", "-b:a", "-q:a",
  "-vf", "-af", "-movflags", "-tag:v", "-metadata", "-metadata:s", "-disposition", "-map_metadata", "-map_chapters", "-fs",
  "-shortest", "-avoid_negative_ts", "-aspect",
]);

/** Which company or chip family runs an encoder, for "+ Add option" reasons. */
export function encoderFamily(enc: string): string {
  if (enc.endsWith("_nvenc")) return "NVIDIA";
  if (enc.endsWith("_amf")) return "AMD";
  if (enc.endsWith("_qsv")) return "Intel";
  if (enc === "libx264") return "x264";
  if (enc === "libx265") return "x265";
  if (enc === "libvpx-vp9") return "VP9";
  if (enc === "libsvtav1" || enc === "libaom-av1") return "AV1";
  return enc;
}

/** -hwaccel values and the hardware test that must have passed ("any" = any GPU test). */
export const HWACCEL_NEEDS: Record<string, "nvenc" | "amf" | "qsv" | "any" | null> = {
  auto: null,
  cuda: "nvenc",
  qsv: "qsv",
  d3d11va: "any",
};

/**
 * Options the app sets or removes itself: never shown as rows (docs/06). Value-taking ones are
 * in APP_WITH_VALUE. They still keep their place in the text, so the text round-trips.
 */
export const APP_FLAGS = new Set(["-y", "-n", "-hide_banner", "-nostats", "-stats"]);
export const APP_WITH_VALUE = new Set(["-progress", "-loglevel", "-v"]);

/**
 * Options known to take NO value (so the next word is not read as their value). Everything else
 * that starts with "-" is read as taking the next word, unless that word looks like another option.
 */
export const KNOWN_FLAGS = new Set([
  ...APP_FLAGS,
  "-vn", "-an", "-sn", "-dn", "-shortest", "-ignore_unknown", "-copyts", "-start_at_zero", "-re",
  "-nostdin", "-stdin", "-accurate_seek", "-noaccurate_seek", "-benchmark", "-copy_unknown",
  "-autorotate", "-noautorotate", "-autoscale", "-noautoscale", "-dump", "-hex", "-report",
]);

/** Options that must stay one text row each and can't be stored as row changes when rewritten. */
export const WHOLE_TEXT = new Set(["-vf", "-filter:v", "-af", "-filter:a", "-filter_complex", "-lavfi", "-x265-params", "-x264-params", "-svtav1-params"]);

/** Finds the curated entry for an option as written, e.g. "-b:a:0" → "-b:a", "-vcodec" → "-c:v". */
export function optionInfo(option: string): OptionInfo | undefined {
  for (const o of OPTION_INFO) if (o.option === option || o.aliases?.includes(option)) return o;
  // Stream specifiers: "-c:v:0" → "-c:v", "-metadata:s:a:0" → "-metadata:s", "-disposition:a:0" → "-disposition".
  const parts = option.split(":");
  for (let n = parts.length - 1; n >= 1; n--) {
    const base = parts.slice(0, n).join(":");
    const o = OPTION_INFO.find((x) => x.anyStream && (x.option === base || x.aliases?.includes(base)));
    if (o) return o;
  }
  return undefined;
}

/** The track kind an option's stream specifier names: "-c:a:1" → "audio"; none → undefined. */
export function streamKindOf(option: string): "video" | "audio" | "subtitle" | undefined {
  const m = /^-[^:]+:([vas])\b/.exec(option);
  return m ? ({ v: "video", a: "audio", s: "subtitle" } as const)[m[1] as "v" | "a" | "s"] : undefined;
}

/** Every encoder name on the app's lists (the ones `valueFit` knows about). */
const KNOWN_ENCODERS = new Set([...VIDEO_ENCODERS, ...AUDIO_ENCODERS, ...SUBTITLE_ENCODERS].map(([v]) => v));

/**
 * Whether a dropdown value works with the command's encoder. Unknown or missing encoder: true
 * (the app can't tell, so it doesn't hide anything).
 */
export function fitsEncoder(info: OptionInfo, value: string, encoder: string | undefined): boolean {
  const fit = info.valueFit?.[value];
  if (!fit || !encoder || !KNOWN_ENCODERS.has(encoder)) return true;
  if (fit.only && !fit.only.includes(encoder)) return false;
  if (fit.not?.includes(encoder)) return false;
  return true;
}
