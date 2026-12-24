// What the app needs from the user's FFmpeg build (spec section 10, Option A, step 4): the
// optional encoders its tools use, and which tools are unavailable when one is missing.
// FFmpeg's own encoders (AAC, ProRes, PNG, MP4 text subtitles...) are in every build.

export interface EncoderNeed {
  encoder: string;
  /** Plain name for people. */
  what: string;
  /** Tools (or parts of tools) that cannot run without it. */
  tools: string[];
}

export const NEEDED_ENCODERS: EncoderNeed[] = [
  { encoder: "libx265", what: "HEVC (x265)", tools: ["Shrink on the CPU"] },
  { encoder: "libx264", what: "H.264 (x264)", tools: ["Prepare for Upload"] },
  { encoder: "libvpx-vp9", what: "VP9 (libvpx)", tools: ["Transparent WebM"] },
  { encoder: "libwebp", what: "WebP (libwebp)", tools: ["Stream Deck screensavers, slices and buttons", "Convert images (WebP)"] },
  { encoder: "libopus", what: "Opus (libopus)", tools: ["Transparent WebM sound", "Add sound", "Shrink's Surround sound in MKV"] },
  { encoder: "libmp3lame", what: "MP3 (LAME)", tools: ["Extract audio as MP3", "Normalize MP3"] },
];

/**
 * Filters from optional libraries (docs/27 #9), found in FFmpeg's "configuration:" line. Listed beside the
 * missing encoders, with the same fix. Unknown configuration: nothing is listed.
 */
export const NEEDED_LIBRARIES: (EncoderNeed & { flag: string })[] = [
  { encoder: "librubberband", flag: "--enable-librubberband", what: "Rubber Band (the rubberband filter)", tools: ["Voice effects (all but Radio)"] },
];

export function missingLibraries(configuration: string | undefined): EncoderNeed[] {
  if (!configuration) return [];
  return NEEDED_LIBRARIES.filter((n) => !configuration.includes(n.flag)).map(({ flag: _f, ...need }) => need);
}

/** Encoder names from `ffmpeg -hide_banner -encoders` (lines like " V....D libx264   libx264 H.264..."). */
export function parseEncoders(stdout: string): string[] {
  const out: string[] = [];
  let started = false;
  for (const line of stdout.split(/\r?\n/)) {
    if (/^\s*-{3,}/.test(line)) {
      started = true;
      continue;
    }
    const m = /^\s*[VAS][.A-Z]{5}\s+(\S+)/.exec(line);
    if (started && m) out.push(m[1]);
  }
  return out;
}

/** The needed encoders this build lacks; empty when everything is there (or the list is unknown). */
export function missingEncoders(encoders: string[] | undefined): EncoderNeed[] {
  if (!encoders || encoders.length === 0) return [];
  const have = new Set(encoders);
  return NEEDED_ENCODERS.filter((n) => !have.has(n.encoder));
}
