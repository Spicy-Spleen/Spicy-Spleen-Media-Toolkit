// docs/27 #9: Voice effects. The owner's filter graphs are checked word for word against his message (docs/27), the
// way other recipes are checked against their BAT.
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { describe, expect, it } from "vitest";
import { expandPaths } from "../main/files";
import { parseCommand } from "../shared/customTools";
import { friendlyError } from "../shared/errors";
import { DEFAULT_OUTPUT, plannedOutput } from "../shared/output";
import { parseProbe } from "../shared/probe";
import { missingLibraries } from "../shared/requirements";
import { getRecipe } from ".";
import { resolveOptions, sameOptions } from "./options";
import { voiceEffectCommand, voiceEffects, voiceGraph, VOICE_EFFECTS } from "./voiceEffects";

// Copied from docs/27_Last_Round.md, item 9, with PRE and TAIL written out.
const PRE = "aformat=sample_rates=44100:channel_layouts=mono";
const TAIL = "aformat=channel_layouts=stereo,loudnorm=I=-17:TP=-2:LRA=11,alimiter=limit=0.84:level=false,aformat=sample_rates=44100";
const OWNER: Record<string, [string, string, string]> = {
  android: ["Android", "A clean voice with a faint digital double", "[0:a]PRE,aformat=channel_layouts=stereo,apad=pad_dur=0.15,asplit=2[d][w];[w]rubberband=pitch=1.012,adelay=9|14,highpass=f=200,volume=-10dB[wl];[d][wl]amix=inputs=2:normalize=0,TAIL[out]"],
  rogue: ["Rogue signal", "Close and clear, with a darker voice behind it", "[0:a]PRE,aformat=channel_layouts=stereo,apad=pad_dur=0.9,asplit=2[d][w];[w]rubberband=pitch=0.8:formant=preserved,adelay=14|23,volume=0.22[l];[d][l]amix=inputs=2:normalize=0:duration=longest,highpass=f=80,lowpass=f=7500,aecho=0.8:0.25:18:0.15,TAIL[out]"],
  swarm: ["Swarm", "Many voices speaking as one", "[0:a]PRE,apad=pad_dur=1,asplit=3[a][b][c];[a]rubberband=pitch=0.74[x];[b]adelay=28[y];[c]rubberband=pitch=0.58,adelay=55,volume=0.8[z];[x][y][z]amix=inputs=3:duration=longest,highpass=f=120,lowpass=f=5000,aphaser=type=t:speed=0.3,aecho=0.8:0.35:40:0.2,TAIL[out]"],
  cosmic: ["Cosmic", "Huge and deep, in a giant hall", "[0:a]PRE,aformat=channel_layouts=stereo,apad=pad_dur=2.5,asplit=3[a][b][c];[b]rubberband=pitch=0.5,lowpass=f=400,volume=0.8[s];[c]rubberband=pitch=2.0,highpass=f=1500,volume=0.35[h];[a][s][h]amix=inputs=3:normalize=0,aecho=0.8:0.6:90|170|290|430|610:0.40|0.32|0.25|0.18|0.12,extrastereo=m=1.4,TAIL[out]"],
  machine: ["Machine", "The classic robot voice", "[0:a]PRE,apad=pad_dur=0.5,rubberband=pitch=0.85,aeval='val(0)*(0.35+0.65*sin(2*PI*48*t))',highpass=f=150,aecho=0.8:0.4:25:0.3,TAIL[out]"],
  radio: ["Radio", "A crackly transmission", "[0:a]PRE,apad=pad_dur=0.3,highpass=f=320,lowpass=f=3400,acrusher=bits=7:mix=0.45:mode=log,volume=1.6[v];anoisesrc=color=pink:amplitude=0.035:sample_rate=44100,highpass=f=900,lowpass=f=6000[n];[v][n]amix=inputs=2:duration=first:weights=1 1,TAIL[out]"],
};
const expand = (s: string) => s.replace("PRE", PRE).replace("TAIL", TAIL);

const audioProbe = (channels = 1) => parseProbe({ format: { duration: "4.0" }, streams: [{ codec_type: "audio", codec_name: "mp3", channels }] });
const videoProbe = (withSound = true) =>
  parseProbe({
    format: { duration: "12.345678" },
    streams: [{ codec_type: "video", codec_name: "h264", width: 1280, height: 720 }, ...(withSound ? [{ codec_type: "audio", codec_name: "aac", channels: 2 }] : [])],
  });

describe("Voice effects", () => {
  it("is an Audio tool, Android by default, six effects in the owner's order with his lines", () => {
    expect(getRecipe("audio-voice-effects")).toBe(voiceEffects);
    expect(voiceEffects.section).toBe("audio");
    expect(voiceEffects.options.find((o) => o.id === "effect")).toMatchObject({ default: "android", type: "multi" });
    expect(VOICE_EFFECTS.map((e) => [e.id, e.label, e.line])).toEqual(Object.entries(OWNER).map(([id, [l, line]]) => [id, l, line]));
  });

  it("every filter graph is the owner's, word for word (numbers tuned by ear); Machine's aeval has no c=same", () => {
    for (const e of VOICE_EFFECTS) expect(voiceGraph(e)).toBe(expand(OWNER[e.id][2]));
    expect(voiceGraph(VOICE_EFFECTS[4])).not.toContain("c=same");
    expect(VOICE_EFFECTS.filter((e) => !e.rubberband).map((e) => e.id)).toEqual(["radio"]);
  });

  it("a sound file: MP3 192k by default, or WAV; <name>_<Effect>", () => {
    const [mp3] = voiceEffects.build({ path: "D:\\v\\line.wav" }, {}, audioProbe());
    expect(mp3.args).toEqual(["-i", "D:\\v\\line.wav", "-filter_complex", expand(OWNER.android[2]), "-map", "[out]", "-c:a", "libmp3lame", "-b:a", "192k"]);
    expect(mp3.output).toEqual({ prefix: "Android", ext: "mp3", subfolder: "Voice Effects" });
    const [wav] = voiceEffects.build({ path: "D:\\v\\line.mp3" }, { effect: "rogue", format: "wav" }, audioProbe(2));
    expect(wav.args.slice(-2)).toEqual(["-c:a", "pcm_s16le"]);
    expect(wav.output).toEqual({ prefix: "Roguesignal", ext: "wav", subfolder: "Voice Effects" });
  });

  it("a video: picture copied, new voice as AAC, cut to exactly the video's length; MP4 stays MP4, others become MKV", () => {
    const [job] = voiceEffects.build({ path: "D:\\v\\clip.mp4" }, { effect: "radio", format: "wav" }, videoProbe());
    expect(job.args).toEqual([
      "-i", "D:\\v\\clip.mp4",
      "-filter_complex", expand(OWNER.radio[2]).replace("[out]", ",apad[out]"),
      "-map", "0:v:0", "-map", "[out]",
      "-c:v", "copy", "-c:a", "aac", "-b:a", "192k",
      "-t", "12.346",
      "-movflags", "+faststart",
    ]);
    expect(job.output).toEqual({ prefix: "Radio", ext: "mp4", subfolder: "Voice Effects" });
    expect(voiceEffects.build({ path: "D:\\v\\clip.webm" }, {}, videoProbe())[0].output.ext).toBe("mkv");
    expect(voiceEffects.build({ path: "D:\\v\\clip.mkv" }, {}, videoProbe())[0].output.ext).toBe("mkv");
  });

  it("docs/28 #4: MP3 and AAC are always 192k, also for a 64 kb/s file, with no bitrate note; the old setting does nothing", () => {
    const low = parseProbe({ format: { duration: "5" }, streams: [{ codec_type: "audio", codec_name: "mp3", channels: 2, bit_rate: "64000" }] });
    const lowVideo = parseProbe({ format: { duration: "5" }, streams: [{ codec_type: "video", codec_name: "h264" }, { codec_type: "audio", codec_name: "aac", channels: 2, bit_rate: "64000" }] });
    const [mp3] = voiceEffects.build({ path: "D:\\v\\song.mp3" }, {}, low);
    expect(mp3.args.slice(-2)).toEqual(["-b:a", "192k"]);
    expect(mp3.notices).toBeUndefined();
    const [video] = voiceEffects.build({ path: "D:\\v\\clip.mp4" }, {}, lowVideo);
    expect(video.args.join(" ")).toContain("-c:a aac -b:a 192k");
    expect(video.notices).toBeUndefined();
    expect(voiceEffects.build({ path: "D:\\v\\song.mp3" }, { format: "wav" }, low)[0].notices).toBeUndefined();
    // "Allow a higher bitrate" is gone from this tool; a preset saved with it still opens, matches and works.
    expect(voiceEffects.options.some((o) => o.id === "aboveSource")).toBe(false);
    const saved = { effect: "radio", aboveSource: true };
    expect(resolveOptions(voiceEffects, saved)).toEqual(resolveOptions(voiceEffects, { effect: "radio" }));
    expect(sameOptions(voiceEffects, saved, { effect: "radio" })).toBe(true);
  });

  it("docs/28 #4: results go into Voice Effects beside the recording; adding the folder again doesn't pick them up", () => {
    const [job] = voiceEffects.build({ path: "D:\\v\\line.mp3" }, {}, audioProbe());
    expect(plannedOutput("D:\\v\\line.mp3", job.output, { ...DEFAULT_OUTPUT, pattern: voiceEffects.defaultPattern! })).toBe("D:\\v\\Voice Effects\\line_Android.mp3");
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "spicy-voice-folder-"));
    try {
      fs.writeFileSync(path.join(dir, "line.mp3"), "");
      fs.mkdirSync(path.join(dir, "Voice Effects"));
      fs.writeFileSync(path.join(dir, "Voice Effects", "line_Android.mp3"), "");
      expect(expandPaths([dir], voiceEffects.accepts).files).toEqual([path.join(dir, "line.mp3")]);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it("docs/28 #5: every ticked effect makes its own file; one saved choice still means that one; none ticked makes nothing", () => {
    const names = (o: Record<string, string>, file = "D:\\v\\line.mp3", p = audioProbe()) => voiceEffects.build({ path: file }, resolveOptions(voiceEffects, o), p).map((j) => [j.label, plannedOutput(file, j.output, { ...DEFAULT_OUTPUT, pattern: voiceEffects.defaultPattern! })]);
    expect(names({})).toEqual([["Android", "D:\\v\\Voice Effects\\line_Android.mp3"]]);
    expect(names({ effect: "radio" })).toEqual([["Radio", "D:\\v\\Voice Effects\\line_Radio.mp3"]]);
    expect(names({ effect: "radio,android,rogue" }).map(([l]) => l)).toEqual(["Android", "Rogue signal", "Radio"]);
    expect(names({ effect: "android,radio" }, "D:\\v\\clip.mov", videoProbe()).map(([, p]) => p)).toEqual(["D:\\v\\Voice Effects\\clip_Android.mov", "D:\\v\\Voice Effects\\clip_Radio.mov"]);
    expect(names({ effect: "" })).toEqual([]);
    // The order they were ticked in doesn't matter (a preset still matches); an unknown id falls back to Android.
    expect(sameOptions(voiceEffects, { effect: "radio,android" }, { effect: "android,radio" })).toBe(true);
    expect(resolveOptions(voiceEffects, { effect: "radio,gone" }).effect).toBe("android");
    // Every job's command is the one that effect makes alone.
    const both = voiceEffects.build({ path: "D:\\v\\line.mp3" }, { effect: "android,radio" }, audioProbe());
    expect(both[1].args).toEqual(voiceEffects.build({ path: "D:\\v\\line.mp3" }, { effect: "radio" }, audioProbe())[0].args);
    // A silent video is skipped once, not once per effect.
    expect(voiceEffects.build({ path: "D:\\v\\silent.mp4" }, { effect: "android,radio" }, videoProbe(false))).toHaveLength(1);
  });

  it("a video with no sound is skipped with a plain reason", () => {
    const [job] = voiceEffects.build({ path: "D:\\v\\silent.mp4" }, {}, videoProbe(false));
    expect(job.nothing).toBe("This video has no sound, so there's no voice to change.");
  });

  it("Change it in Command Builder: the chosen effect's command, which Command Builder reads back exactly", () => {
    for (const e of VOICE_EFFECTS) {
      const { name, command, ext } = voiceEffectCommand({ effect: e.id });
      expect(ext).toBe("mp3");
      expect(name).toBe(`Voice effect: ${e.label}`);
      const parsed = parseCommand(command);
      expect(parsed.error).toBeUndefined();
      expect(parsed.args).toEqual(["-i", "{input}", "-filter_complex", voiceGraph(e), "-map", "[out]", "-c:a", "libmp3lame", "-b:a", "192k", "{output}"]);
      expect(parsed.outputExt).toBe(""); // {output}: the type comes with the command (ext), not from a file name
    }
    expect(voiceEffectCommand({ effect: "radio", format: "wav" })).toMatchObject({ name: "Voice effect: Radio", ext: "wav" });
  });

  it("no rubberband in this FFmpeg: said in plain words, on Settings and when an effect fails", () => {
    expect(missingLibraries("--enable-gpl --enable-librubberband --enable-libx264")).toEqual([]);
    expect(missingLibraries("--enable-gpl --enable-libx264").map((m) => m.tools)).toEqual([["Voice effects (all but Radio)"]]);
    expect(missingLibraries(undefined)).toEqual([]);
    expect(friendlyError("[AVFilterGraph @ 0x1] No such filter: 'rubberband'", 1)).toContain("no rubberband filter");
  });
});
