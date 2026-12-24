// Voice effects (docs/27 #9, owner 2026-12-23): the owner's own finished voice effects from his game mod, tested by
// him in FFmpeg 6.1 and tuned by ear. The filter graphs below are his, word for word: don't change the numbers.
// (Don't add c=same to Machine's aeval: it crashed FFmpeg 6.1.)
//
// A sound file gives a new sound file (MP3 by default, or WAV). A video gives a copy with the picture copied, not
// re-encoded, and the new voice as AAC, exactly as long as the video. Never overwritten: Voice Effects\<name>_<Effect>.<ext>.
//
// Always 192k for MP3 and AAC (docs/28 #4), never capped at the file's own bitrate as in the other Audio tools: the
// effects add new sound (echo, stereo, noise), and a 64 kb/s cap lost much of the treble above 9 kHz.

import { videoMap, type ProbeInfo } from "../shared/probe";
import { commandLine } from "../shared/queue";
import { SHRINK_ACCEPTS } from "./compressHevc";
import { ticked } from "./options";
import type { OptionValues, Recipe } from "./types";

const PRE = "aformat=sample_rates=44100:channel_layouts=mono";
const TAIL = "aformat=channel_layouts=stereo,loudnorm=I=-17:TP=-2:LRA=11,alimiter=limit=0.84:level=false,aformat=sample_rates=44100";

export interface VoiceEffect {
  id: string;
  label: string;
  /** The one short line under it in the list. */
  line: string;
  /** Everything up to (not including) TAIL[out]. */
  graph: string;
  /** Uses the rubberband filter (librubberband), which not every FFmpeg build has. */
  rubberband: boolean;
}

export const VOICE_EFFECTS: VoiceEffect[] = [
  {
    id: "android",
    label: "Android",
    line: "A clean voice with a faint digital double",
    graph: `[0:a]${PRE},aformat=channel_layouts=stereo,apad=pad_dur=0.15,asplit=2[d][w];[w]rubberband=pitch=1.012,adelay=9|14,highpass=f=200,volume=-10dB[wl];[d][wl]amix=inputs=2:normalize=0`,
    rubberband: true,
  },
  {
    id: "rogue",
    label: "Rogue signal",
    line: "Close and clear, with a darker voice behind it",
    graph: `[0:a]${PRE},aformat=channel_layouts=stereo,apad=pad_dur=0.9,asplit=2[d][w];[w]rubberband=pitch=0.8:formant=preserved,adelay=14|23,volume=0.22[l];[d][l]amix=inputs=2:normalize=0:duration=longest,highpass=f=80,lowpass=f=7500,aecho=0.8:0.25:18:0.15`,
    rubberband: true,
  },
  {
    id: "swarm",
    label: "Swarm",
    line: "Many voices speaking as one",
    graph: `[0:a]${PRE},apad=pad_dur=1,asplit=3[a][b][c];[a]rubberband=pitch=0.74[x];[b]adelay=28[y];[c]rubberband=pitch=0.58,adelay=55,volume=0.8[z];[x][y][z]amix=inputs=3:duration=longest,highpass=f=120,lowpass=f=5000,aphaser=type=t:speed=0.3,aecho=0.8:0.35:40:0.2`,
    rubberband: true,
  },
  {
    id: "cosmic",
    label: "Cosmic",
    line: "Huge and deep, in a giant hall",
    graph: `[0:a]${PRE},aformat=channel_layouts=stereo,apad=pad_dur=2.5,asplit=3[a][b][c];[b]rubberband=pitch=0.5,lowpass=f=400,volume=0.8[s];[c]rubberband=pitch=2.0,highpass=f=1500,volume=0.35[h];[a][s][h]amix=inputs=3:normalize=0,aecho=0.8:0.6:90|170|290|430|610:0.40|0.32|0.25|0.18|0.12,extrastereo=m=1.4`,
    rubberband: true,
  },
  {
    id: "machine",
    label: "Machine",
    line: "The classic robot voice",
    graph: `[0:a]${PRE},apad=pad_dur=0.5,rubberband=pitch=0.85,aeval='val(0)*(0.35+0.65*sin(2*PI*48*t))',highpass=f=150,aecho=0.8:0.4:25:0.3`,
    rubberband: true,
  },
  {
    id: "radio",
    label: "Radio",
    line: "A crackly transmission",
    graph: `[0:a]${PRE},apad=pad_dur=0.3,highpass=f=320,lowpass=f=3400,acrusher=bits=7:mix=0.45:mode=log,volume=1.6[v];anoisesrc=color=pink:amplitude=0.035:sample_rate=44100,highpass=f=900,lowpass=f=6000[n];[v][n]amix=inputs=2:duration=first:weights=1 1`,
    rubberband: false,
  },
];

/** The ticked effects, in the list's order (docs/28 #5). Nothing chosen yet = Android; "" = none ticked. */
export const chosenEffects = (v: unknown): VoiceEffect[] => VOICE_EFFECTS.filter((e) => ticked(v ?? "android").includes(e.id));

/** The owner's full filter graph for one effect: graph + TAIL[out]. `end` goes after TAIL (a video's padding). */
export const voiceGraph = (e: VoiceEffect, end = "") => `${e.graph},${TAIL}${end}[out]`;

export const AUDIO_ONLY_ACCEPTS = ["mp3", "wav", "m4a", "aac", "flac", "ogg", "opus", "wma", "mka", "aif", "aiff"];
/** Videos keep their file type when it can hold AAC; anything else becomes MKV (it holds any picture). */
const KEEPS_TYPE = ["mp4", "m4v", "mov", "mkv"];

const RATE = "192k";
/** Results go into this folder beside the recordings, like the other tools that make their own folder (docs/28 #4). */
export const VOICE_FOLDER = "Voice Effects";

const soundArgs = (format: unknown) => (format === "wav" ? ["-c:a", "pcm_s16le"] : ["-c:a", "libmp3lame", "-b:a", RATE]);

/** The command Command Builder starts from: the sound-file version of the chosen effect (the only one ticked) and format. */
export function voiceEffectCommand(o: OptionValues): { name: string; command: string; ext: string } {
  const e = chosenEffects(o.effect)[0] ?? VOICE_EFFECTS[0];
  const args = ["-i", "{input}", "-filter_complex", voiceGraph(e), "-map", "[out]", ...soundArgs(o.format), "{output}"];
  return { name: `Voice effect: ${e.label}`, command: commandLine("ffmpeg", args), ext: o.format === "wav" ? "wav" : "mp3" };
}

const isVideo = (path: string, probe: ProbeInfo | null) => (probe ? !!probe.video : !AUDIO_ONLY_ACCEPTS.includes(ext(path)));
const ext = (path: string) => path.toLowerCase().split(".").pop() ?? "";

export const voiceEffects: Recipe = {
  id: "audio-voice-effects",
  section: "audio",
  name: "Voice effects",
  shortName: "Voice effects",
  tagline: "Turns a voice recording into a character. Works best without music.",
  summary: "Turn a voice recording into a character: Android, Radio, Swarm and more. Works best on a voice alone, without music.",
  help:
    "Six effects, tuned by ear. Tick one or more: each makes its own file from each recording. A sound file becomes <name>_<Effect>.mp3 (or .wav). A video keeps its picture exactly " +
    "(copied, not re-encoded) and gets the new voice as AAC, as long as the video: <name>_<Effect>, the same file type " +
    "(MP4, MOV, MKV) or MKV for other types. Results go into a \"Voice Effects\" folder beside your recordings. Only the first sound track is used; subtitles and other tracks are left out. " +
    "Every effect but Radio needs FFmpeg's rubberband filter (in \"full\" builds).",
  accepts: [...SHRINK_ACCEPTS, ...AUDIO_ONLY_ACCEPTS],
  inputMode: "batch",
  defaultPattern: "{name}_{prefix}.{ext}",
  options: [
    {
      id: "effect",
      type: "multi",
      label: "Effect",
      choices: VOICE_EFFECTS.map((e) => [e.id, e.label, e.line] as [string, string, string]),
      default: "android",
      none: "Tick at least one effect.",
      noun: "effect",
      help: "Each ticked effect makes its own file from each recording.",
    },
    {
      id: "format",
      type: "choice",
      label: "Sound files",
      display: "segmented",
      choices: [
        ["mp3", "MP3", "Plays almost anywhere"],
        ["wav", "WAV", "Uncompressed, for editing"],
      ],
      default: "mp3",
      help: "What a sound file is saved as. A video keeps its picture and gets the new voice as AAC.",
    },
  ],
  build(input, o, probe) {
    const video = isVideo(input.path, probe);
    const source = ext(input.path);
    const type = video ? (KEEPS_TYPE.includes(source) ? source : "mkv") : o.format === "wav" ? "wav" : "mp3";
    const effects = chosenEffects(o.effect);
    const outputOf = (e: VoiceEffect) => ({ prefix: e.label.replace(/\s+/g, ""), ext: type, subfolder: VOICE_FOLDER });
    if (probe && probe.audio.length === 0 && effects.length) {
      // Said once for the file, however many effects are ticked.
      return [{ args: [], output: outputOf(effects[0]), nothing: video ? "This video has no sound, so there's no voice to change." : "This file has no sound." }];
    }
    return effects.map((e) => {
      const job = { output: outputOf(e), label: e.label, progress: { by: "time" as const } };
      if (!video) return { ...job, args: ["-i", input.path, "-filter_complex", voiceGraph(e), "-map", "[out]", ...soundArgs(o.format)] };
      // A video: the voice is padded with silence and cut to exactly the video's length (the effects add a tail).
      const d = probe?.durationSec;
      const length = d && d > 0 ? ["-t", d.toFixed(3)] : ["-shortest"];
      return {
        ...job,
        args: [
          "-i", input.path,
          "-filter_complex", voiceGraph(e, ",apad"),
          "-map", videoMap(probe),
          "-map", "[out]",
          "-c:v", "copy",
          "-c:a", "aac",
          "-b:a", RATE,
          ...length,
          ...(["mp4", "m4v", "mov"].includes(type) ? ["-movflags", "+faststart"] : []),
        ],
      };
    });
  },
};
