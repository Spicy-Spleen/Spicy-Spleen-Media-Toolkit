// docs/27 #7: the Screensaver with the real FFmpeg: both devices, all three fits, both frame rates, on a wide, a
// vertical and a 10 fps video. Each WebP's own chunks are read (FFmpeg can't decode animated WebP back): canvas size,
// frame timing (frames per second from the frame durations), loop count 0 = loops forever. (The pictures themselves
// can't be decoded back by FFmpeg 6.1: look at them in a browser; the fit wording is checked in the unit tests.)
// Run: npx vitest run --config vitest.slow.config.mts test/screensaver.slow.ts   (keeps files in SPS_TEST_DIR if set)
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import { resolveOptions } from "../src/recipes/options";
import { deckScreensaver } from "../src/recipes/streamDeck";
import { ffmpeg, haveFfmpeg, probe } from "../src/test/realFfmpeg";
import { outputFileName } from "../src/shared/output";

const dir = path.join(process.env.SPS_TEST_DIR ?? os.tmpdir(), `Screensaver check ${new Date().toISOString().replace(/[:.]/g, "-")}`);
const p = (n: string) => path.join(dir, n);

/** Canvas size, loop count and frame durations (ms) from an animated WebP's RIFF chunks, plus the first frame's VP8 data offset. */
function readWebp(file: string) {
  const b = fs.readFileSync(file);
  expect(b.toString("ascii", 0, 4)).toBe("RIFF");
  expect(b.toString("ascii", 8, 12)).toBe("WEBP");
  let w = 0;
  let h = 0;
  let loop = -1;
  const durations: number[] = [];
  let at = 12;
  while (at + 8 <= b.length) {
    const id = b.toString("ascii", at, at + 4);
    const size = b.readUInt32LE(at + 4);
    const d = at + 8;
    if (id === "VP8X") {
      w = b.readUIntLE(d + 4, 3) + 1;
      h = b.readUIntLE(d + 7, 3) + 1;
    } else if (id === "ANIM") loop = b.readUInt16LE(d + 4);
    else if (id === "ANMF") durations.push(b.readUIntLE(d + 12, 3));
    at = d + size + (size & 1);
  }
  return { w, h, loop, durations };
}

const VIDEOS = {
  wide: { file: "wide 1920x1080 30fps.mp4", src: "testsrc2=s=1920x1080:r=30:d=2", fps: 30 },
  vertical: { file: "vertical 1080x1920 60fps.mp4", src: "testsrc2=s=1080x1920:r=60:d=2", fps: 60 },
  slow: { file: "slow 1280x720 10fps.mp4", src: "testsrc2=s=1280x720:r=10:d=2", fps: 10 },
} as const;

describe.skipIf(!haveFfmpeg)("Screensaver, real encodes (docs/27 #7)", () => {
  beforeAll(() => {
    fs.mkdirSync(dir, { recursive: true });
    // White pictures (so black bars are easy to find), 2 s each.
    for (const v of Object.values(VIDEOS))
      ffmpeg(["-f", "lavfi", "-i", `${v.src},drawbox=x=0:y=0:w=iw:h=ih:color=white@0.85:t=fill`, "-c:v", "libx264", "-preset", "veryfast", "-pix_fmt", "yuv420p", p(v.file)]);
  });

  const rows: string[] = [];
  for (const device of ["15", "xl"] as const)
    for (const fit of ["fill", "show", "stretch"] as const)
      for (const fps of ["15", "30"] as const)
        for (const [kind, v] of Object.entries(VIDEOS)) {
          it(`${device} · ${fit} · ${fps} fps · ${kind}`, () => {
            const src = p(v.file);
            const [job] = deckScreensaver.build({ path: src }, resolveOptions(deckScreensaver, { device, fit, fps }), probe(src).info);
            const out = p(outputFileName("{name}_{prefix}.{ext}", { ...job.output, name: `${kind}` }));
            ffmpeg([...job.args, out]);
            const r = readWebp(out);
            const [W, H] = device === "xl" ? [1024, 600] : [480, 272];
            expect([r.w, r.h]).toEqual([W, H]);
            expect(r.loop).toBe(0); // 0 = loops forever
            // Frames per second from the durations: 15 or 30, never above the file's own (10 fps stays 10).
            const want = Math.min(Number(fps), v.fps);
            const avgMs = r.durations.reduce((a, b) => a + b, 0) / r.durations.length;
            expect(Math.abs(1000 / avgMs - want)).toBeLessThan(want * 0.08);
            expect(r.durations.length).toBeGreaterThanOrEqual(Math.floor(want * 2) - 2);
            rows.push(`${path.basename(out)}: ${r.w}x${r.h}, ${r.durations.length} frames, ${(1000 / avgMs).toFixed(1)} fps, loop ${r.loop}, ${fs.statSync(out).size} bytes`);
          });
        }

  it("summary (written to the test folder)", () => {
    fs.writeFileSync(p("summary.txt"), rows.join("\n"));
    expect(rows.length).toBe(36);
  });
});
