// What the app knows about a file, read from `ffprobe -show_format -show_streams -of json`.
// parseProbe is pure so it can be unit-tested with saved ffprobe output.

import { normalizeLanguage } from "./languages";

export interface AudioTrack {
  /** Position among audio streams (0 = first audio track), as used in -map 0:a:N. */
  index: number;
  codec: string;
  channels: number | null;
  /** FFmpeg's layout name, e.g. "5.1" or "5.1(side)"; null if the file does not say. */
  channelLayout: string | null;
  /** Bits per second, from the stream or (MKV) its BPS tag; null if unknown. */
  bitRate: number | null;
  /** True when bitRate was measured from packet sizes (variable bitrate, an average). */
  bitRateMeasured?: boolean;
  sampleRate: number | null;
  /** ISO 639-2 code, normalised from whatever the file says ("English" → "eng"); null if none. */
  language: string | null;
  /** The tag exactly as the file has it, e.g. "English". */
  languageRaw: string | null;
  title: string | null;
}

export interface SubtitleTrack {
  /** Position among subtitle streams, as used in -map 0:s:N. */
  index: number;
  codec: string;
  language: string | null;
  languageRaw: string | null;
  title: string | null;
  /** Number of subtitle lines (MKV NUMBER_OF_FRAMES statistics tag); null if unknown. */
  lines: number | null;
  /** Titled Signs, Songs or Forced: only on-screen text, not the dialogue. */
  signsOnly: boolean;
  /** PGS / DVD / DVB pictures. MP4 cannot hold these as text (spec pitfall). */
  imageBased: boolean;
  /** Switched on by default (disposition default). */
  isDefault?: boolean;
}

export interface ProbeInfo {
  durationSec: number | null;
  sizeBytes: number | null;
  bitRate: number | null;
  formatName: string | null;
  video: {
    codec: string;
    /** Dolby Vision's own MP4 tag (dvh1, dvhe): copied as it is. Only set when it is. */
    dolbyVision?: true;
    /** Its place among the video streams when it isn't the first (cover art stored before it). */
    order?: number;
    width: number | null;
    height: number | null;
    fps: number | null;
    /** Total frames, from the stream or MKV statistics; null if unknown. */
    frames: number | null;
    /** Video bits per second, from the stream or (MKV) its BPS tag; null if unknown. May be stale in re-muxed MKVs. */
    bitRate?: number | null;
    pixFmt: string | null;
    /** r_frame_rate exactly as ffprobe gives it, e.g. "15/1" (written to _animation_fps.txt). */
    rFrameRate: string | null;
    /** avg_frame_rate as ffprobe gives it, e.g. "30000/1001" (the "fps" FFmpeg prints). */
    avgFrameRate?: string | null;
    /**
     * The picture has transparency: a pixel format with alpha (yuva420p, rgba...), or a VP8/VP9
     * WebM tagged alpha_mode=1 (FFmpeg reports those as yuv420p unless libvpx decodes them).
     */
    alpha?: boolean;
    /** ffprobe's field_order says interlaced (tt/bb/tb/bt). */
    interlaced?: boolean;
    /** HDR transfer (PQ / HLG). */
    hdr?: boolean;
    title: string | null;
    language: string | null;
    languageRaw: string | null;
  } | null;
  audio: AudioTrack[];
  subtitles: SubtitleTrack[];
  /** Attached files (MKV), e.g. fonts for styled ASS subtitles. Index is among attachments (-map 0:t:N). */
  attachments: { index: number; filename: string | null; mimetype: string | null; isFont: boolean }[];
  /** The file has embedded cover art (an attached picture listed as a video stream). */
  coverArt: boolean;
  /** The file has chapters (Prologue, Part 1...). */
  chapters: number;
  /** The container's own title tag (players often show it instead of the file name). */
  title: string | null;
  /** An animated WebP (known from the file itself), and whether this FFmpeg can read it (docs/36). */
  webpAnimated?: { readable: boolean };
  /** Data tracks (MP4 timecode "tmcd", GoPro "gpmd"…): codec tag or handler name. */
  dataStreams?: { tag: string | null; handler: string | null }[];
  /** Folder items (Frame stitch projects, icon folders): what the app found inside. */
  folder?: {
    /** PNG files inside, relative paths with backslashes, sorted (Icon previews). */
    files?: string[];
    /** A Frame slice project: project_info.txt and the frame scan. */
    project?: FrameProject;
  };
}

export interface FrameProject {
  sourceName: string;
  /** FPS exactly as written in project_info.txt ("30", "29.97" or "30000/1001"). */
  fps: string;
  hasAudio: boolean;
  /** Audio\audio.wav exists. */
  audioFile: boolean;
  /** Frames 00001.png onward without a gap. */
  frames: number;
  /** The first missing number when more frames follow the gap (they would be left out); else null. */
  gapAt: number | null;
}

const ALPHA_PIX = /^(yuva|rgba|bgra|argb|abgr|gbrap|ya8|ya16|pal8)/;

const IMAGE_SUBTITLE_CODECS = new Set(["hdmv_pgs_subtitle", "dvd_subtitle", "dvb_subtitle", "xsub", "dvb_teletext"]);

/**
 * A single still picture (PNG, JPEG, WebP, BMP, TIFF…), read by FFmpeg's picture readers ("image2", "png_pipe"…):
 * it has no length worth showing (a JPEG says 0.04 s). An animated GIF/WebP is not a still picture.
 */
export function isStillPicture(p: ProbeInfo | null | undefined): boolean {
  if (!p?.video) return false;
  if (p.video.codec === "webp_anim" || (p.video.frames ?? 1) > 1) return false;
  return /^(image2|[a-z0-9]+_pipe)$/.test(p.formatName ?? "") || (p.formatName === "gif" && p.video.frames === 1);
}

export function isImageSubtitle(codec: string): boolean {
  return IMAGE_SUBTITLE_CODECS.has(codec);
}

function num(v: unknown): number | null {
  const n = typeof v === "number" ? v : typeof v === "string" ? parseFloat(v) : NaN;
  return Number.isFinite(n) ? n : null;
}

function rate(v: unknown): number | null {
  if (typeof v !== "string") return null;
  const [a, b] = v.split("/").map(Number);
  if (!Number.isFinite(a) || !Number.isFinite(b) || b === 0 || a === 0) return null;
  return a / b;
}

/**
 * The frame rate FFmpeg writes into a file (its base rate, r_frame_rate). The average rate moves
 * with variable frame rate files, so after-encode checks compare this instead (O6).
 */
export function writtenFps(v: { fps: number | null; rFrameRate: string | null }): number | null {
  return rate(v.rFrameRate) ?? v.fps;
}

/** "und" (undetermined) is what MP4 files carry when no language was ever set: treat it as no tag. */
function language(stream: any): string | null {
  return normalizeLanguage(tag(stream, "language"));
}

const SIGNS = /\b(signs?|songs?|forced|karaoke)\b/i;

const FONT_MIME = /font|truetype|opentype/i;
const FONT_FILE = /\.(ttf|otf|ttc|woff2?)$/i;

function tag(stream: any, key: string): string | null {
  const tags = stream?.tags ?? {};
  for (const k of Object.keys(tags)) if (k.toLowerCase() === key) return String(tags[k]);
  return null;
}

/**
 * The -map for the file's real video. The BATs write "0:v:0"; when the file has cover art that
 * can be listed first and FFmpeg would encode the picture, so "0:V:0" (capital V skips pictures).
 */
export function videoMap(probe: ProbeInfo | null): string {
  return probe?.coverArt ? "0:V:0" : "0:v:0";
}

export function parseProbe(json: unknown): ProbeInfo {
  const data = (json ?? {}) as any;
  const streams: any[] = Array.isArray(data.streams) ? data.streams : [];
  const format = data.format ?? {};

  // Skip cover art (attached_pic) when looking for the real video stream.
  const v = streams.find((s) => s.codec_type === "video" && !s.disposition?.attached_pic);
  const videoOrder = streams.filter((s) => s.codec_type === "video").indexOf(v);
  const audio = streams
    .filter((s) => s.codec_type === "audio")
    .map((s, i): AudioTrack => ({
      index: i,
      codec: String(s.codec_name ?? "unknown"),
      channels: num(s.channels),
      channelLayout: s.channel_layout ? String(s.channel_layout) : null,
      bitRate: num(s.bit_rate) ?? num(tag(s, "bps")) ?? num(tag(s, "bps-eng")),
      sampleRate: num(s.sample_rate),
      language: language(s),
      languageRaw: tag(s, "language"),
      title: tag(s, "title"),
    }));
  const subtitles = streams
    .filter((s) => s.codec_type === "subtitle")
    .map((s, i): SubtitleTrack => {
      const codec = String(s.codec_name ?? "unknown");
      const title = tag(s, "title");
      return {
        index: i,
        codec,
        language: language(s),
        languageRaw: tag(s, "language"),
        title,
        lines: num(tag(s, "number_of_frames")) ?? num(tag(s, "number_of_frames-eng")),
        signsOnly: title !== null && SIGNS.test(title),
        imageBased: isImageSubtitle(codec),
        isDefault: s.disposition?.default === 1,
      };
    });

  return {
    coverArt: streams.some((s) => s.codec_type === "video" && !!s.disposition?.attached_pic),
    durationSec: num(format.duration) ?? num(v?.duration),
    sizeBytes: num(format.size),
    bitRate: num(format.bit_rate),
    formatName: format.format_name ? String(format.format_name) : null,
    video: v
      ? {
          codec: String(v.codec_name ?? "unknown"),
          ...(/^dvh[1e]$/.test(String(v.codec_tag_string ?? "")) ? { dolbyVision: true as const } : {}),
          ...(videoOrder > 0 ? { order: videoOrder } : {}),
          width: num(v.width),
          height: num(v.height),
          fps: rate(v.avg_frame_rate) ?? rate(v.r_frame_rate),
          frames: num(v.nb_frames) ?? num(tag(v, "number_of_frames")) ?? num(tag(v, "number_of_frames-eng")),
          bitRate: num(v.bit_rate) ?? num(tag(v, "bps")) ?? num(tag(v, "bps-eng")),
          pixFmt: v.pix_fmt ? String(v.pix_fmt) : null,
          rFrameRate: typeof v.r_frame_rate === "string" ? v.r_frame_rate : null,
          avgFrameRate: typeof v.avg_frame_rate === "string" && v.avg_frame_rate !== "0/0" ? v.avg_frame_rate : null,
          alpha: ALPHA_PIX.test(String(v.pix_fmt ?? "")) || tag(v, "alpha_mode") === "1",
          interlaced: ["tt", "bb", "tb", "bt"].includes(String(v.field_order ?? "")),
          hdr: ["smpte2084", "arib-std-b67"].includes(String(v.color_transfer ?? "")),
          title: tag(v, "title"),
          language: language(v),
          languageRaw: tag(v, "language"),
        }
      : null,
    audio,
    subtitles,
    attachments: streams
      .filter((s) => s.codec_type === "attachment")
      .map((s, i) => {
        const filename = tag(s, "filename");
        const mimetype = tag(s, "mimetype");
        return { index: i, filename, mimetype, isFont: FONT_MIME.test(mimetype ?? "") || FONT_FILE.test(filename ?? "") };
      }),
    chapters: Array.isArray(data.chapters) ? data.chapters.length : 0,
    title: tag(format, "title"),
    dataStreams: streams
      .filter((s) => s.codec_type === "data")
      .map((s) => ({ tag: typeof s.codec_tag_string === "string" ? s.codec_tag_string : null, handler: tag(s, "handler_name") })),
  };
}
