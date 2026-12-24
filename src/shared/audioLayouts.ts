// Surround channel layouts: which speaker each channel is, so downmixes use every channel
// correctly whether a file says "5.1" (back surrounds) or "5.1(side)" (side surrounds).
// Names and orders are FFmpeg's (`ffmpeg -layouts`).

export const LAYOUT_CHANNELS: Record<string, string[]> = {
  mono: ["FC"],
  stereo: ["FL", "FR"],
  "2.1": ["FL", "FR", "LFE"],
  "3.0": ["FL", "FR", "FC"],
  "3.0(back)": ["FL", "FR", "BC"],
  "4.0": ["FL", "FR", "FC", "BC"],
  quad: ["FL", "FR", "BL", "BR"],
  "quad(side)": ["FL", "FR", "SL", "SR"],
  "3.1": ["FL", "FR", "FC", "LFE"],
  "5.0": ["FL", "FR", "FC", "BL", "BR"],
  "5.0(side)": ["FL", "FR", "FC", "SL", "SR"],
  "4.1": ["FL", "FR", "FC", "LFE", "BC"],
  "5.1": ["FL", "FR", "FC", "LFE", "BL", "BR"],
  "5.1(side)": ["FL", "FR", "FC", "LFE", "SL", "SR"],
  "6.0": ["FL", "FR", "FC", "BC", "SL", "SR"],
  "6.0(front)": ["FL", "FR", "FLC", "FRC", "SL", "SR"],
  hexagonal: ["FL", "FR", "FC", "BL", "BR", "BC"],
  "6.1": ["FL", "FR", "FC", "LFE", "BC", "SL", "SR"],
  "6.1(back)": ["FL", "FR", "FC", "LFE", "BL", "BR", "BC"],
  "6.1(front)": ["FL", "FR", "LFE", "FLC", "FRC", "SL", "SR"],
  "7.0": ["FL", "FR", "FC", "BL", "BR", "SL", "SR"],
  "7.0(front)": ["FL", "FR", "FC", "FLC", "FRC", "SL", "SR"],
  "7.1": ["FL", "FR", "FC", "LFE", "BL", "BR", "SL", "SR"],
  "7.1(wide)": ["FL", "FR", "FC", "LFE", "BL", "BR", "FLC", "FRC"],
  "7.1(wide-side)": ["FL", "FR", "FC", "LFE", "FLC", "FRC", "SL", "SR"],
  octagonal: ["FL", "FR", "FC", "BL", "BR", "BC", "SL", "SR"],
};

/** FFmpeg's default layout for a channel count, used when a file states no layout. */
const DEFAULT_FOR_COUNT: Record<number, string> = { 1: "mono", 2: "stereo", 3: "2.1", 4: "4.0", 5: "5.0", 6: "5.1", 7: "6.1", 8: "7.1" };

/** The channel names in order, or null when the layout is unknown and the count has no default. */
export function channelsOf(layout: string | null, count: number | null): string[] | null {
  if (layout && LAYOUT_CHANNELS[layout]) return LAYOUT_CHANNELS[layout];
  const guess = count ? DEFAULT_FOR_COUNT[count] : undefined;
  return guess ? LAYOUT_CHANNELS[guess] : null;
}

export function isSurround(channels: number | null): boolean {
  return (channels ?? 0) > 2;
}

/**
 * Loudness match for "Clearer voices" (owner, 2026-11-21: it sounded worse only because it was
 * quieter). Measured over a whole real episode (Cowboy Bebop 01, ebur128 integrated loudness),
 * the balanced weights below were 7.6 dB (English 5.1) and 7.9 dB (Japanese 5.1) quieter than
 * the Stereo mix; +7.7 dB brings them level. The clip guard then catches any peak.
 */
export const CLEARER_VOICES_GAIN_DB = 7.7;

/**
 * "Clearer voices" downmix: the centre (dialogue) channel is weighted most, fronts less,
 * surrounds and LFE lightly. Every channel contributes.
 * Balance per side (before the loudness gain): centre 0.45, front 0.25, front-centre 0.18,
 * surrounds 0.18 shared, back-centre 0.09, LFE 0.12 shared; each side sums to 1, then everything
 * is raised by CLEARER_VOICES_GAIN_DB. Use with CLIP_GUARD after it.
 */
export function clearerVoicesPan(channels: string[]): string {
  const left = new Map<number, number>();
  const right = new Map<number, number>();
  const add = (m: Map<number, number>, i: number, w: number) => m.set(i, (m.get(i) ?? 0) + w);

  const idx = (names: string[]) => channels.map((c, i) => (names.includes(c) ? i : -1)).filter((i) => i >= 0);
  const leftSurrounds = idx(["SL", "BL", "TFL", "TBL"]);
  const rightSurrounds = idx(["SR", "BR", "TFR", "TBR"]);
  const lfes = idx(["LFE", "LFE2"]);

  channels.forEach((c, i) => {
    switch (c) {
      case "FC":
      case "TC":
      case "TBC":
        add(left, i, 0.45);
        add(right, i, 0.45);
        break;
      case "FL":
        add(left, i, 0.25);
        break;
      case "FR":
        add(right, i, 0.25);
        break;
      case "FLC":
        add(left, i, 0.18);
        break;
      case "FRC":
        add(right, i, 0.18);
        break;
      case "BC":
        add(left, i, 0.09);
        add(right, i, 0.09);
        break;
    }
  });
  for (const i of leftSurrounds) add(left, i, 0.18 / leftSurrounds.length);
  for (const i of rightSurrounds) add(right, i, 0.18 / rightSurrounds.length);
  for (const i of lfes) {
    add(left, i, 0.12 / lfes.length);
    add(right, i, 0.12 / lfes.length);
  }

  const gain = Math.pow(10, CLEARER_VOICES_GAIN_DB / 20);
  const expr = (m: Map<number, number>) => {
    const total = [...m.values()].reduce((a, b) => a + b, 0);
    const scale = (total > 1 ? 1 / total : 1) * gain;
    return [...m.entries()]
      .sort(([a], [b]) => a - b)
      .map(([i, w]) => `${(w * scale).toFixed(4)}*c${i}`)
      .join("+");
  };
  return `pan=stereo|FL=${expr(left)}|FR=${expr(right)}`;
}

/**
 * The limiter after the stereo downmix: only peaks that would pass -1 dBFS are turned down.
 * level=0 switches off alimiter's "auto level" (on by default), which would change the loudness
 * of everything, quiet scenes included. latency=1 keeps the sound in sync with the picture.
 */
export const CLIP_GUARD = "alimiter=limit=0.891:attack=5:release=100:level=0:latency=1";

/** Put before any downmix so the mixing happens in floating point (no chopping past full scale). */
export const FLOAT_MIX = "aformat=sample_fmts=fltp";

/** LFE gain per side in the standard downmix (-6 dB). Both sides together give the LFE at 0 dB. */
export const STANDARD_LFE = 0.5;

/**
 * Standard stereo downmix (owner, 2026-11-21): the same mix FFmpeg's `-ac 2` makes (the BATs'),
 * so normal and quiet scenes sound the same — fronts 1.0, centre and surrounds 0.707 (-3 dB) —
 * plus the LFE at 0.5 (-6 dB) per side, which `-ac 2` leaves out. No overall turn-down; the
 * limiter only catches peaks the sum would push over the top. Returns the whole filter chain.
 */
export function stereoDownmixFilter(channels: string[]): string {
  const left = new Map<number, number>();
  const right = new Map<number, number>();
  const add = (m: Map<number, number>, i: number, w: number) => m.set(i, (m.get(i) ?? 0) + w);
  const minus3 = Math.SQRT1_2;
  channels.forEach((c, i) => {
    switch (c) {
      case "FL":
        add(left, i, 1);
        break;
      case "FR":
        add(right, i, 1);
        break;
      case "FC":
      case "TC":
      case "TBC":
        add(left, i, minus3);
        add(right, i, minus3);
        break;
      case "FLC":
      case "SL":
      case "BL":
      case "TFL":
      case "TBL":
        add(left, i, minus3);
        break;
      case "FRC":
      case "SR":
      case "BR":
      case "TFR":
      case "TBR":
        add(right, i, minus3);
        break;
      case "BC":
        add(left, i, 0.5);
        add(right, i, 0.5);
        break;
      case "LFE":
      case "LFE2":
        add(left, i, STANDARD_LFE);
        add(right, i, STANDARD_LFE);
        break;
    }
  });
  const expr = (m: Map<number, number>) =>
    [...m.entries()]
      .sort(([a], [b]) => a - b)
      .map(([i, w]) => `${w.toFixed(4)}*c${i}`)
      .join("+");
  return `pan=stereo|FL=${expr(left)}|FR=${expr(right)},${CLIP_GUARD}`;
}

/** Standard bitrates in kb/s. */
const BITRATE_STEPS = [64, 96, 128, 160, 192, 224, 256, 320, 384, 448, 512, 640];

/**
 * Never encode above the source track's own bitrate: "256k" chosen for a 192 kb/s source → "192k".
 * The cap is the largest standard step no more than 5% above the source. The 5% allows for
 * variable bitrate: Bebop's 192k Opus tracks measure 194-196 kb/s on average and stay at 192k.
 */
export function capBitrate(chosen: string, sourceBps: number | null): string {
  const chosenK = parseInt(chosen, 10);
  if (!sourceBps || !Number.isFinite(chosenK)) return chosen;
  const limitK = (sourceBps / 1000) * 1.05;
  const fitting = BITRATE_STEPS.filter((s) => s <= limitK);
  const step = fitting.length ? fitting[fitting.length - 1] : BITRATE_STEPS[0];
  return step < chosenK ? `${step}k` : chosen;
}

/** Layouts libopus accepts (Vorbis channel order). */
const OPUS_LAYOUTS = new Set(["mono", "stereo", "3.0", "quad", "5.0", "5.1", "6.1", "7.1"]);
/** Side-surround layouts Opus refuses; relabelling them to the back variant moves no sound. */
const OPUS_RELABEL: Record<string, string> = { "5.1(side)": "5.1", "5.0(side)": "5.0", "quad(side)": "quad" };

/**
 * How to keep a surround track for Opus: as is, after a pure relabel (filter), or not at all
 * (null: the caller uses AAC instead).
 */
export function opusPlan(layout: string | null, count: number | null): { filter: string | null } | null {
  const l = layout ?? (count ? DEFAULT_FOR_COUNT[count] : undefined);
  if (!l) return null;
  if (OPUS_LAYOUTS.has(l)) return { filter: layout ? null : `channelmap=channel_layout=${l}` };
  if (OPUS_RELABEL[l]) return { filter: `channelmap=channel_layout=${OPUS_RELABEL[l]}` };
  return null;
}

/** Audio codecs MP4 holds reliably when copied unchanged. Anything else switches that file to MKV. */
export const MP4_SAFE_AUDIO = new Set(["aac", "mp3", "ac3", "eac3", "alac"]);

/** Audio codec names as people know them (one table for every tool). */
const CODEC_NAME: Record<string, string> = {
  aac: "AAC", opus: "Opus", ac3: "AC3", eac3: "E-AC3", dts: "DTS", truehd: "TrueHD", flac: "FLAC", mp3: "MP3", vorbis: "Vorbis", alac: "ALAC", mp2: "MP2", wmav2: "WMA",
};
export const codecName = (c: string): string => CODEC_NAME[c] ?? (c.startsWith("pcm_") ? "PCM" : c.toUpperCase());
