// docs/27 #6: Elgato's official XL layout, checked with the real FFmpeg against Elgato's own drawing (not against the
// app's numbers): keys 96 px, columns from 14 every 128, rows from 47 every 135, on the 1024×600 screen.
// 1. A numbered 1536×900 master (each key its own color and number, at Elgato's positions × 1.5) is cut into 32 keys
//    by the app: every tile must be all its own key's color, edge to edge (no gap, no neighbor).
// 2. The app's stencil (black mask) laid over that master: the holes show only key colors, the bars only black.
// 3. The same stencil over a 1024×600 screensaver drawn at Elgato's 1x positions and scaled up 1.5x: the same.
// The pictures are kept (SPS_TEST_DIR, else the temp folder) so they can be looked at.
// Run: npx vitest run --config vitest.slow.config.mts test/xlLayout.slow.ts
import { spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import { deckProfile, keyRects } from "../src/recipes/deckProfiles";
import { resolveOptions } from "../src/recipes/options";
import { deckSliceKeys, stencilJob } from "../src/recipes/streamDeck";
import { parseProbe } from "../src/shared/probe";
import { FFMPEG, ffmpeg, haveFfmpeg } from "../src/test/realFfmpeg";

const dir = path.join(process.env.SPS_TEST_DIR ?? os.tmpdir(), `XL layout check ${new Date().toISOString().replace(/[:.]/g, "-")}`);
const p = (n: string) => path.join(dir, n);
const FONT = "C\\:/Windows/Fonts/arialbd.ttf";

/** Elgato's drawing, at 1x (1024×600). */
const ELGATO = Array.from({ length: 32 }, (_, i) => ({ row: Math.floor(i / 8), col: i % 8, x: 14 + (i % 8) * 128, y: 47 + Math.floor(i / 8) * 135, size: 96 }));
const color = (row: number, col: number) => [40 + col * 28, 50 + row * 55, 220 - col * 12] as const;
const hex = (c: readonly number[]) => `0x${c.map((v) => v.toString(16).padStart(2, "0")).join("")}`;

/** One frame's pixels as RGBA. */
function pixels(file: string, w: number, h: number): Buffer {
  const r = spawnSync(FFMPEG!, ["-v", "error", "-i", file, "-frames:v", "1", "-s", `${w}x${h}`, "-f", "rawvideo", "-pix_fmt", "rgba", "-"], { maxBuffer: 64 << 20 });
  if (r.status !== 0) throw new Error(String(r.stderr));
  return r.stdout;
}
const at = (buf: Buffer, w: number, x: number, y: number) => [buf[(y * w + x) * 4], buf[(y * w + x) * 4 + 1], buf[(y * w + x) * 4 + 2], buf[(y * w + x) * 4 + 3]];
const near = (a: number[], b: readonly number[], tol: number) => a.slice(0, 3).every((v, i) => Math.abs(v - b[i]) <= tol);

/** Boxes drawn on black, with each key's number (1-32) in it. */
function picture(out: string, w: number, h: number, keys: { row: number; col: number; x: number; y: number; size: number }[], scale = 1) {
  const boxes = keys.map((k) => `drawbox=x=${k.x}:y=${k.y}:w=${k.size}:h=${k.size}:color=${hex(color(k.row, k.col))}:t=fill`);
  const numbers = keys.map(
    (k) => `drawtext=fontfile='${FONT}':text='${k.row * 8 + k.col + 1}':fontcolor=white:fontsize=${Math.round(40 * scale)}:x=${k.x + Math.round(10 * scale)}:y=${k.y + Math.round(10 * scale)}`,
  );
  ffmpeg(["-f", "lavfi", "-i", `color=c=black:s=${w}x${h}:d=1`, "-vf", [...boxes, ...numbers].join(","), "-frames:v", "1", out]);
}

describe.skipIf(!haveFfmpeg)("Stream Deck XL: Elgato's official layout lines up (real FFmpeg)", () => {
  const prof = deckProfile("xl-official");
  const truth15 = ELGATO.map((k) => ({ ...k, x: Math.round(k.x * 1.5), y: Math.round(k.y * 1.5), size: 144 }));
  beforeAll(() => {
    fs.mkdirSync(dir, { recursive: true });
    picture(p("master 1536x900 numbered.png"), 1536, 900, truth15, 1.5);
    picture(p("screensaver 1024x600 Elgato.png"), 1024, 600, ELGATO);
    ffmpeg(["-i", p("screensaver 1024x600 Elgato.png"), "-vf", "scale=1536:900:flags=bicubic", p("screensaver scaled to 1536x900.png")]);
    const st = stencilJob(prof, "mask");
    ffmpeg([...st.args, p("stencil 1536x900.png")]);
  });

  it("the app's key positions are Elgato's (×1.5, rounded)", () => {
    expect(keyRects(prof).map((k) => [k.x, k.y])).toEqual(truth15.map((k) => [k.x, k.y]));
  });

  it("cutting the numbered master into 32 keys: each tile is its own key, edge to edge", () => {
    const master = p("master 1536x900 numbered.png");
    const info = parseProbe({ streams: [{ codec_type: "video", codec_name: "png", width: 1536, height: 900 }] });
    const jobs = deckSliceKeys.build({ path: master }, resolveOptions(deckSliceKeys, { profile: "xl-official" }), info);
    expect(jobs).toHaveLength(32);
    fs.mkdirSync(p("keys"), { recursive: true });
    jobs.forEach((j, i) => {
      const out = p(`keys/${j.output.n}.webp`);
      ffmpeg([...j.args, out]);
      const k = truth15[i];
      const px = pixels(out, 144, 144);
      // Corners and edges (2 px in): the key's own color, so no gap and no neighbor is inside the tile.
      for (const [x, y] of [[2, 2], [141, 2], [2, 141], [141, 141], [72, 2], [72, 141], [2, 72], [141, 72], [120, 120]])
        expect(near(at(px, 144, x, y), color(k.row, k.col), 24), `${j.output.n} at ${x},${y}: ${at(px, 144, x, y)}`).toBe(true);
    });
  });

  // Margin from a key edge left out of the check: 2 px on the master; 3 px on the scaled screensaver, whose edges sit on
  // half pixels (70.5…) and are softened by the scaling.
  for (const [what, file, margin] of [
    ["the 1536×900 master", "master 1536x900 numbered.png", 2],
    ["the 1024×600 screensaver scaled up 1.5x", "screensaver scaled to 1536x900.png", 3],
  ] as const) {
    it(`the stencil over ${what}: holes show only keys, bars only black`, () => {
      const st = pixels(p("stencil 1536x900.png"), 1536, 900);
      const pic = pixels(p(file), 1536, 900);
      let holes = 0;
      let bars = 0;
      const keys = truth15;
      const dist = (x: number, y: number) => Math.min(...keys.map((k) => Math.max(k.x - x, x - (k.x + 143), k.y - y, y - (k.y + 143))));
      for (let y = 0; y < 900; y += 3) {
        for (let x = 0; x < 1536; x += 3) {
          const d = dist(x, y);
          if (Math.abs(d) < margin) continue;
          const clear = at(st, 1536, x, y)[3] < 10;
          expect(clear, `stencil at ${x},${y} should be ${d < 0 ? "clear (key)" : "black (gap)"}`).toBe(d < 0);
          const c = at(pic, 1536, x, y);
          if (clear) {
            holes++;
            expect(c[0] + c[1] + c[2], `hole at ${x},${y} shows a key`).toBeGreaterThan(120);
          } else {
            bars++;
            expect(c[0] + c[1] + c[2], `bar at ${x},${y} covers black`).toBeLessThan(40);
          }
        }
      }
      expect(holes).toBeGreaterThan(10000);
      expect(bars).toBeGreaterThan(10000);
      // A picture to look at: the picture with the stencil on top.
      ffmpeg(["-i", p(file), "-i", p("stencil 1536x900.png"), "-filter_complex", "[0][1]overlay", "-frames:v", "1", p(`stencil over ${file}`)]);
    });
  }
});
