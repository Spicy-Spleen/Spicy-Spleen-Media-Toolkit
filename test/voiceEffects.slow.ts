// docs/27 #9: all six voice effects with the real FFmpeg on a mono sound file, a stereo sound file, a video and a
// video with no sound (the owner asked for these four). Sound files: stereo 44.1 kHz MP3 (or WAV), a little longer than
// the input (the effects' tails). Videos: the picture copied untouched and an AAC voice exactly as long as the video.
// Run: npx vitest run --config vitest.slow.config.mts test/voiceEffects.slow.ts   (FFmpeg: SPICY_FFMPEG_DIR or the dev copy)
import { spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { voiceEffects, VOICE_EFFECTS } from "../src/recipes/voiceEffects";
import { FFMPEG, ffmpeg, haveFfmpeg, probe, runJob } from "../src/test/realFfmpeg";

let dir = "";
const p = (n: string) => path.join(dir, n);
const build = (file: string, o: Record<string, string>) => voiceEffects.build({ path: p(file) }, o, probe(p(file)).info);
/** Mean volume in dB (volumedetect), to be sure the result is not silent. */
const loud = (file: string) => {
  const r = spawnSync(FFMPEG!, ["-hide_banner", "-i", file, "-map", "0:a", "-af", "volumedetect", "-f", "null", "-"], { encoding: "utf8" });
  return Number(/mean_volume: (-?[\d.]+) dB/.exec(r.stderr)?.[1] ?? -999);
};

describe.skipIf(!haveFfmpeg)("Voice effects, real FFmpeg", () => {
  beforeAll(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "spicy-voice-"));
    // A voice-like test sound: a 160 Hz tone with a syllable rhythm (tremolo), 3 s.
    const voice = "sine=frequency=160:duration=3,tremolo=f=4:d=0.8";
    ffmpeg(["-f", "lavfi", "-i", voice, "-ac", "1", "-ar", "48000", p("mono.wav")]);
    ffmpeg(["-f", "lavfi", "-i", voice, "-ac", "2", "-c:a", "libmp3lame", "-b:a", "128k", p("stereo.mp3")]);
    ffmpeg(["-f", "lavfi", "-i", "testsrc2=size=640x360:rate=30:duration=4", "-f", "lavfi", "-i", "sine=frequency=160:duration=3",
      "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac", "-ac", "2", p("video.mp4")]);
    ffmpeg(["-f", "lavfi", "-i", "testsrc2=size=640x360:rate=30:duration=4", "-c:v", "libx264", "-pix_fmt", "yuv420p", p("silent.mp4")]);
  });
  afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));

  for (const e of VOICE_EFFECTS) {
    it(`${e.label}: mono WAV → MP3, stereo MP3 → WAV, video → MP4 with picture copied, silent video skipped`, () => {
      // Mono sound file → MP3 (default).
      const [a] = build("mono.wav", { effect: e.id });
      const outA = p(`mono_${e.id}.mp3`);
      runJob(a.args, outA);
      const ia = probe(outA).info;
      expect(ia.audio[0]).toMatchObject({ codec: "mp3", channels: 2 });
      expect(ia.durationSec!).toBeGreaterThan(3);
      expect(loud(outA)).toBeGreaterThan(-40);

      // Stereo sound file → WAV.
      const [b] = build("stereo.mp3", { effect: e.id, format: "wav" });
      const outB = p(`stereo_${e.id}.wav`);
      runJob(b.args, outB);
      const ib = probe(outB).info;
      expect(ib.audio[0]).toMatchObject({ codec: "pcm_s16le", channels: 2 });
      expect(probe(outB).raw.streams[0].sample_rate).toBe("44100");
      expect(loud(outB)).toBeGreaterThan(-40);

      // Video → same type, picture copied, AAC voice as long as the video (4 s, though the sound is 3 s).
      const [c] = build("video.mp4", { effect: e.id });
      expect(c.output.ext).toBe("mp4");
      const outC = p(`video_${e.id}.mp4`);
      runJob(c.args, outC);
      const src = probe(p("video.mp4")).raw;
      const { raw, info } = probe(outC);
      expect(info.video?.codec).toBe("h264");
      const vs = (r: any) => r.streams.find((s: any) => s.codec_type === "video");
      expect(vs(raw).nb_frames).toBe(vs(src).nb_frames);
      expect(info.audio).toHaveLength(1);
      expect(info.audio[0]).toMatchObject({ codec: "aac", channels: 2 });
      const as = raw.streams.find((s: any) => s.codec_type === "audio");
      expect(Math.abs(Number(as.duration) - 4)).toBeLessThan(0.1);
      expect(Math.abs(info.durationSec! - 4)).toBeLessThan(0.1);

      // Video with no sound → skipped, nothing to run.
      const [d] = build("silent.mp4", { effect: e.id });
      expect(d.nothing).toBe("This video has no sound, so there's no voice to change.");
    }, 120_000);
  }
});
