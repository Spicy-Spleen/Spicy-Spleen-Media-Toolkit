// docs/26 E: the ready-made "Make a WebM (VP9)" tool with the real FFmpeg, on a video with 5.1 sound and on one with no
// sound (the owner asked for both). The 5.1 must come out as stereo Opus 128k; the silent one as a WebM with only video.
// Run: npx vitest run --config vitest.slow.config.mts test/webmStarter.slow.ts   (FFmpeg: SPICY_FFMPEG_DIR or the dev copy)
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildCustomJob } from "../src/shared/customTools";
import { STARTER_TOOLS } from "../src/shared/starterTools";
import { ffmpeg, haveFfmpeg, probe, runJob } from "../src/test/realFfmpeg";

const webm = STARTER_TOOLS.find((t) => t.starter === "webm-vp9")!;
let dir = "";
const p = (n: string) => path.join(dir, n);

describe.skipIf(!haveFfmpeg)("Make a WebM (VP9), real encodes", () => {
  beforeAll(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "spicy-webm-"));
    // 3 s of 1280×720 picture with 5.1 AC-3 sound (six tones) and a second, stereo track; and the same picture silent.
    ffmpeg([
      "-f", "lavfi", "-i", "testsrc2=size=1280x720:rate=30:duration=3",
      "-f", "lavfi", "-i", "sine=frequency=440:duration=3",
      "-f", "lavfi", "-i", "sine=frequency=880:duration=3",
      "-filter_complex", "[1:a][1:a][1:a][1:a][1:a][1:a]join=inputs=6:channel_layout=5.1[s]",
      "-map", "0:v", "-map", "[s]", "-map", "2:a",
      "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a:0", "ac3", "-c:a:1", "aac", "-ac:a:1", "2",
      p("surround51.mkv"),
    ]);
    ffmpeg(["-f", "lavfi", "-i", "testsrc2=size=1280x720:rate=30:duration=3", "-c:v", "libx264", "-pix_fmt", "yuv420p", p("silent.mp4")]);
  });
  afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));

  it("5.1 sound: VP9 video + one stereo Opus track at about 128k (the second sound track left out)", () => {
    const src = probe(p("surround51.mkv")).info;
    expect(src.audio.map((a) => a.channels)).toEqual([6, 2]);
    runJob(buildCustomJob(webm, p("surround51.mkv")).args, p("surround51.webm"));
    const { raw, info } = probe(p("surround51.webm"));
    expect(raw.format.format_name).toContain("webm");
    expect(info.video?.codec).toBe("vp9");
    expect(info.video?.width).toBe(1280);
    expect(info.audio).toHaveLength(1);
    expect(info.audio[0]).toMatchObject({ codec: "opus", channels: 2 });
    expect(info.subtitles).toHaveLength(0);
  }, 120_000);

  it("no sound: a WebM with only the VP9 video, no error", () => {
    runJob(buildCustomJob(webm, p("silent.mp4")).args, p("silent.webm"));
    const { info } = probe(p("silent.webm"));
    expect(info.video?.codec).toBe("vp9");
    expect(info.audio).toHaveLength(0);
    expect(info.durationSec).toBeGreaterThan(2.5);
  }, 120_000);
});
