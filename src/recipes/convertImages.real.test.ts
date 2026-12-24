// Convert images with the real FFmpeg, checked with ffprobe and by reading pixels back (docs/25 step 2).
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { spawnSync } from "node:child_process";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { FFMPEG, ffmpeg, haveFfmpeg, probe, runJob } from "../test/realFfmpeg";
import { expandTree } from "../main/files";
import { DEFAULT_OUTPUT, plannedOutput, resolveCollision } from "../shared/output";
import { convertImages } from "./convertImages";
import { thumbnail } from "../main/engine/probe";
import { resolveOptions } from "./options";

let dir = "";
const p = (...n: string[]) => path.join(dir, ...n);
/** One pixel as [r, g, b, a]. */
const pixel = (file: string, x: number, y: number) =>
  Array.from(spawnSync(FFMPEG!, ["-v", "error", "-i", file, "-vf", `format=rgba,crop=1:1:${x}:${y}`, "-f", "rawvideo", "-"]).stdout as Buffer);
/** Converts one picture as the queue would (planned name, no overwriting); returns the output path. */
const convert = (file: string, o: Record<string, unknown>, root?: string, taken = new Set<string>()) => {
  const [job] = convertImages.build({ path: file, ...(root ? { root } : {}) }, resolveOptions(convertImages, o as never), probe(file).info);
  const out = resolveCollision(plannedOutput(file, job.output, DEFAULT_OUTPUT), "number", (x) => fs.existsSync(x), taken).path;
  fs.mkdirSync(path.dirname(out), { recursive: true });
  runJob(job.args, out);
  return { out, job };
};
const near = (got: number[], want: number[], tol = 12) => got.every((v, i) => Math.abs(v - want[i]) <= tol);

describe.skipIf(!haveFfmpeg)("Convert images, real FFmpeg", () => {
  beforeAll(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "ss-convert-"));
    // 200×100, see-through everywhere (with red hidden underneath) except an opaque blue box in the middle.
    ffmpeg(["-f", "lavfi", "-i", "color=c=red@0.0:s=200x100,format=rgba[a];color=c=blue:s=100x50,format=rgba[b];[a][b]overlay=50:25:format=auto,format=rgba", "-frames:v", "1", p("trans.png")]);
    // A "phone photo": 200×100, white top half, black bottom half, tagged EXIF orientation 6 (turn 90° clockwise to view).
    ffmpeg(["-f", "lavfi", "-i", "color=c=black:s=200x100,drawbox=x=0:y=0:w=200:h=50:c=white:t=fill", "-frames:v", "1", "-q:v", "2", p("plain.jpg")]);
    const jpg = fs.readFileSync(p("plain.jpg"));
    const tiff = Buffer.from([0x49, 0x49, 0x2a, 0, 8, 0, 0, 0, 1, 0, 0x12, 0x01, 3, 0, 1, 0, 0, 0, 6, 0, 0, 0, 0, 0, 0, 0]);
    const body = Buffer.concat([Buffer.from("Exif\0\0", "latin1"), tiff]);
    const app1 = Buffer.concat([Buffer.from([0xff, 0xe1, (body.length + 2) >> 8, (body.length + 2) & 255]), body]);
    fs.writeFileSync(p("phone.jpg"), Buffer.concat([jpg.subarray(0, 2), app1, jpg.subarray(2)]));
  });
  afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));

  it("a transparent PNG to JPEG: see-through areas white (not the hidden red), the box kept", () => {
    const { out } = convert(p("trans.png"), { format: "jpeg" });
    expect(probe(out).raw.streams[0].codec_name).toBe("mjpeg");
    expect(near(pixel(out, 2, 2), [255, 255, 255, 255])).toBe(true);
    expect(near(pixel(out, 100, 50), [0, 0, 255, 255], 20)).toBe(true);
  });

  it("a transparent PNG to PNG and to both WebPs: transparency kept", () => {
    for (const o of [{ format: "png" }, { format: "webp" }, { format: "webp", webp: "lossless" }]) {
      const { out } = convert(p("trans.png"), o, undefined, new Set());
      expect(pixel(out, 2, 2)[3]).toBe(0);
      expect(near(pixel(out, 100, 50), [0, 0, 255, 255], 20)).toBe(true);
      fs.renameSync(out, `${out}.${o.format}-${"webp" in o ? o.webp : "x"}.checked`);
    }
  });

  it("on a transparent square: centred, never enlarged; Make smaller keeps the shape", () => {
    const big = convert(p("trans.png"), { format: "png", size: "square", square: 80 }).out;
    expect(probe(big).raw.streams[0]).toMatchObject({ width: 80, height: 80 });
    expect(pixel(big, 40, 2)[3]).toBe(0); // the band above the picture is see-through
    expect(near(pixel(big, 40, 40), [0, 0, 255, 255], 20)).toBe(true);
    fs.renameSync(big, `${big}.sq80`);
    const roomy = convert(p("trans.png"), { format: "png", size: "square", square: 400 }).out;
    expect(probe(roomy).raw.streams[0]).toMatchObject({ width: 400, height: 400 });
    expect(near(pixel(roomy, 200, 200), [0, 0, 255, 255], 20)).toBe(true); // 200×100 kept, centred
    expect(pixel(roomy, 140, 200)[3]).toBe(0); // left of the picture: 400-200 = 100 px each side
    fs.renameSync(roomy, `${roomy}.sq400`);
    const small = convert(p("trans.png"), { format: "png", size: "smaller", longest: 50 }).out;
    expect(probe(small).raw.streams[0]).toMatchObject({ width: 50, height: 25 });
  });

  it("a 16-bit PNG stays 16-bit as PNG, with its fine steps (also on the square)", () => {
    // A smooth 16-bit gradient: neighbouring pixels differ by less than one 8-bit step.
    ffmpeg(["-f", "lavfi", "-i", "gradients=s=256x64:c0=0x000000:c1=0x0a0a0a:x0=0:y0=0:x1=255:y1=0,format=rgb48be", "-frames:v", "1", "-pix_fmt", "rgb48be", p("deep.png")]);
    expect(probe(p("deep.png")).info.video?.pixFmt).toBe("rgb48be");
    const { out } = convert(p("deep.png"), { format: "png" });
    expect(probe(out).raw.streams[0].pix_fmt).toBe("rgb48be");
    fs.renameSync(out, `${out}.keep`);
    const sq = convert(p("deep.png"), { format: "png", size: "square", square: 300 }).out;
    expect(probe(sq).raw.streams[0]).toMatchObject({ pix_fmt: "rgba64be", width: 300, height: 300 });
  });

  it("every picture gets a thumbnail on its row, a JPEG too (it gave none with -ss 0.00)", async () => {
    for (const f of ["plain.jpg", "trans.png"]) {
      const url = await thumbnail(FFMPEG!, p(f), probe(p(f)).info.durationSec);
      expect(url?.startsWith("data:image/jpeg;base64,")).toBe(true);
    }
  });

  it("a phone photo with a rotation tag comes out upright", () => {
    const { out } = convert(p("phone.jpg"), { format: "png" });
    expect(probe(out).raw.streams[0]).toMatchObject({ width: 100, height: 200 });
    expect(pixel(out, 10, 100)[0]).toBeLessThan(40); // the white top half is now on the right
    expect(pixel(out, 90, 100)[0]).toBeGreaterThan(215);
  });

  it("a folder tree: layout kept, logo.png and logo.jpg both survive, a second run doesn't pick up the first one's pictures", () => {
    const root = p("tree");
    fs.mkdirSync(p("tree", "sub"), { recursive: true });
    fs.copyFileSync(p("trans.png"), p("tree", "logo.png"));
    fs.copyFileSync(p("plain.jpg"), p("tree", "logo.jpg"));
    fs.copyFileSync(p("trans.png"), p("tree", "sub", "icon.png"));
    const first = expandTree([root], convertImages.accepts);
    const taken = new Set<string>();
    const outs = first.files.map((f) => convert(f, { format: "jpeg" }, first.roots![f], taken).out);
    expect(outs.map((o) => path.relative(root, o)).sort()).toEqual(["Converted_Images\\logo (2).jpg", "Converted_Images\\logo.jpg", "Converted_Images\\sub\\icon.jpg"]);
    const second = expandTree([root], convertImages.accepts);
    expect(second.files.map((f) => path.relative(root, f))).toEqual(first.files.map((f) => path.relative(root, f)));
  });
});
