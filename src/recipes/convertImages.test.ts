// Utilities → Convert images (docs/25 step 2): commands, notes on the row, and where the pictures go.
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { describe, expect, it } from "vitest";
import { expandTree } from "../main/files";
import { DEFAULT_OUTPUT, plannedOutput, resolveCollision } from "../shared/output";
import { parseProbe } from "../shared/probe";
import { NEEDED_ENCODERS } from "../shared/requirements";
import { convertImages } from "./convertImages";
import { getRecipe } from ".";
import { resolveOptions } from "./options";

const pic = (codec: string, pix: string, extra: Record<string, unknown> = {}) => parseProbe({ streams: [{ codec_type: "video", codec_name: codec, pix_fmt: pix, width: 400, height: 300, ...extra }] });
const build = (o: Record<string, unknown>, probe = pic("png", "rgba"), input: { path: string; root?: string } = { path: "C:\\p\\logo.png" }) =>
  convertImages.build(input, resolveOptions(convertImages, o as never), probe)[0];
const vf = (job: ReturnType<typeof build>) => job.args[job.args.indexOf("-vf") + 1];

describe("Convert images: the command", () => {
  it("JPEG keeps today's quality and puts the picture on white", () => {
    const job = build({ format: "jpeg" });
    expect(job.args).toEqual(expect.arrayContaining(["-frames:v", "1", "-q:v", "2", "-pix_fmt", "yuvj420p"]));
    expect(vf(job)).toBe("format=rgba,split[fg][bg];[bg]lutrgb=r=255:g=255:b=255:a=255[white];[white][fg]overlay=format=auto");
    expect(job.output).toEqual({ prefix: "", ext: "jpg", subfolder: "Converted_Images" });
  });
  it("PNG keeps transparency (RGBA) or writes RGB for an opaque picture", () => {
    expect(build({ format: "png" }).args).toEqual(["-i", "C:\\p\\logo.png", "-frames:v", "1", "-c:v", "png", "-pix_fmt", "rgba", "-update", "1"]);
    expect(build({ format: "png" }, pic("mjpeg", "yuvj420p")).args).toContain("rgb24");
  });
  it("WebP: Smaller file is quality 90, Lossless is lossless", () => {
    expect(build({ format: "webp" }).args).toEqual(expect.arrayContaining(["-c:v", "libwebp", "-lossless", "0", "-quality", "90"]));
    expect(build({ format: "webp", webp: "lossless" }).args).toEqual(expect.arrayContaining(["-c:v", "libwebp", "-lossless", "1"]));
    expect(build({ format: "webp" }).output.ext).toBe("webp");
  });
  it("Make smaller: longest side at most N, never enlarged", () => {
    expect(vf(build({ format: "png", size: "smaller", longest: 800 }))).toBe("scale=w='if(gte(iw,ih),min(iw,800),-1)':h='if(gte(iw,ih),-1,min(ih,800))':flags=lanczos");
  });
  it("Square: shrunk only when bigger, centred on a transparent square", () => {
    expect(vf(build({ format: "webp", size: "square", square: 80 }))).toBe(
      "format=rgba,scale=w='if(gte(iw,ih),min(iw,80),-1)':h='if(gte(iw,ih),-1,min(ih,80))':flags=lanczos,pad=80:80:(ow-iw)/2:(oh-ih)/2:color=black@0,setsar=1",
    );
  });
  it("the square isn't offered for JPEG: greyed out with the reason, and it falls back to Keep size", () => {
    const size = convertImages.options.find((o) => o.id === "size")!;
    expect(size.type === "choice" && size.unavailable?.("square", { format: "jpeg" })).toBe("JPEG can't be see-through: choose PNG or WebP for the square.");
    expect(resolveOptions(convertImages, { format: "jpeg", size: "square" }).size).toBe("keep");
    expect(vf(build({ format: "jpeg", size: "square" }))).not.toContain("pad=");
  });
});

describe("Convert images: 16 bits per colour", () => {
  it("PNG keeps 16 bits (also on the square); the others are 8-bit", () => {
    const deep = pic("png", "rgb48be");
    expect(build({ format: "png" }, deep).args).toEqual(expect.arrayContaining(["-pix_fmt", "rgb48be"]));
    expect(build({ format: "png" }, pic("png", "rgba64be")).args).toEqual(expect.arrayContaining(["-pix_fmt", "rgba64be"]));
    const sq = build({ format: "png", size: "square", square: 64 }, deep);
    expect(vf(sq).startsWith("format=rgba64le,")).toBe(true);
    expect(sq.args).toEqual(expect.arrayContaining(["-pix_fmt", "rgba64be"]));
    expect(build({ format: "png" }, pic("png", "rgb24")).args).toEqual(expect.arrayContaining(["-pix_fmt", "rgb24"]));
  });
  it("WebP Lossless says it can't keep 16 bits; an 8-bit picture says nothing", () => {
    const note = "WebP can't keep 16 bits per color: this picture is saved with 8, so the finest color steps are lost. PNG keeps them.";
    expect(build({ format: "webp", webp: "lossless" }, pic("tiff", "rgb48le")).notices?.map((n) => n.text)).toEqual([note]);
    expect(build({ format: "webp", webp: "lossless" }, pic("png", "rgb24")).notices).toEqual([]);
  });
});

describe("Convert images: what the row says", () => {
  const texts = (job: ReturnType<typeof build>) => job.notices?.map((n) => n.text) ?? [];
  it("JPEG from a transparent picture: becomes white; quality lost", () => {
    expect(texts(build({ format: "jpeg" }))).toEqual([
      "JPEG can't keep transparency: see-through areas become white.",
      "Some quality is lost: JPEG is compressed. To keep every pixel, choose PNG or WebP Lossless.",
    ]);
  });
  it("a JPEG compressed again says so; PNG and WebP Lossless say nothing", () => {
    expect(texts(build({ format: "webp" }, pic("mjpeg", "yuvj420p")))).toEqual(["This picture was already compressed: saving it compressed again loses a little more quality."]);
    expect(texts(build({ format: "png" }, pic("mjpeg", "yuvj420p")))).toEqual([]);
    expect(texts(build({ format: "webp", webp: "lossless" }))).toEqual([]);
    expect(texts(build({ format: "webp" }))).toEqual(["Some quality is lost: WebP Smaller file is compressed. To keep every pixel, choose Lossless."]);
  });
  it("animated pictures: first frame only, and it says so", () => {
    const first = "Animated picture: only the first frame is kept.";
    expect(texts(build({ format: "png" }, pic("gif", "bgra", { nb_frames: "5" })))).toContain(first);
    expect(texts(build({ format: "png" }, pic("webp_anim", "argb")))).toContain(first);
    expect(texts(build({ format: "png" }, pic("png", "rgba")))).not.toContain(first);
  });
});

describe("Convert images: where the pictures go", () => {
  it("beside a single picture, in Converted_Images", () => {
    expect(plannedOutput("C:\\p\\logo.png", build({ format: "jpeg" }).output, DEFAULT_OUTPUT)).toBe("C:\\p\\Converted_Images\\logo.jpg");
  });
  it("from a folder: inside that folder, keeping the layout below it", () => {
    const job = build({ format: "webp" }, pic("png", "rgba"), { path: "D:\\icons\\set A\\small\\star.png", root: "D:\\icons" });
    expect(job.output).toEqual({ prefix: "", ext: "webp", subfolder: "Converted_Images\\set A\\small", from: "D:\\icons" });
    expect(plannedOutput("D:\\icons\\set A\\small\\star.png", job.output, DEFAULT_OUTPUT)).toBe("D:\\icons\\Converted_Images\\set A\\small\\star.webp");
    expect(plannedOutput("D:\\icons\\set A\\small\\star.png", job.output, { ...DEFAULT_OUTPUT, destination: "folder", folder: "E:\\out" })).toBe("E:\\out\\Converted_Images\\set A\\small\\star.webp");
  });
  it("logo.png and logo.jpg in one folder both survive (the second gets a number)", () => {
    const taken = new Set<string>();
    const out = ["C:\\p\\logo.png", "C:\\p\\logo.jpg"].map((f) => resolveCollision(plannedOutput(f, build({ format: "jpeg" }, pic("png", "rgb24"), { path: f }).output, DEFAULT_OUTPUT), "number", () => false, taken).path);
    expect(out).toEqual(["C:\\p\\Converted_Images\\logo.jpg", "C:\\p\\Converted_Images\\logo (2).jpg"]);
  });
  it("a folder tree: subfolders included, the tool's own output folder never entered", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ss-tree-"));
    try {
      for (const f of ["a.png", "b.txt", "sub\\c.jpg", "sub\\deeper\\d.webp", "Converted_Images\\a.jpg", "Converted_Images\\set\\b.webp", "Converted_Images\\notes.txt", "sub\\Converted_Images\\c.jpg", "x.partial.png"]) {
        fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true });
        fs.writeFileSync(path.join(dir, f), "x");
      }
      const r = expandTree([dir], convertImages.accepts);
      expect(r.files.map((f) => path.relative(dir, f))).toEqual(["a.png", "sub\\c.jpg", "sub\\deeper\\d.webp"]);
      expect(new Set(Object.values(r.roots!))).toEqual(new Set([dir]));
      // Every picture the app made is counted, also deeper in its folder (docs/30 #2): 3 of them, and the .partial.
      expect(r.skippedOwnOutputs).toBe(4);
      expect(r.skippedOtherTypes).toBe(1);
      // A single file has no root.
      expect(expandTree([path.join(dir, "a.png")], convertImages.accepts).roots).toEqual({});
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("Convert images replaces Image → JPEG and Icon previews", () => {
  it("the old two stay (same ids) but are hidden", () => {
    expect(getRecipe("image-to-jpeg")?.hidden).toBe(true);
    expect(getRecipe("icon-previews")?.hidden).toBe(true);
    expect(getRecipe("convert-images")?.hidden).toBeFalsy();
  });
  it("WebP is listed among what each FFmpeg part is needed for", () => {
    expect(NEEDED_ENCODERS.find((r) => r.encoder === "libwebp")?.tools).toContain("Convert images (WebP)");
  });
});

describe("still pictures on the row", () => {
  it("a JPEG, PNG or one-frame GIF is a still picture (no length shown); a video or animated GIF is not", async () => {
    const { isStillPicture } = await import("../shared/probe");
    const still = (format_name: string, codec: string, extra: Record<string, unknown> = {}) =>
      isStillPicture(parseProbe({ format: { format_name, duration: "0.04" }, streams: [{ codec_type: "video", codec_name: codec, ...extra }] }));
    expect(still("image2", "mjpeg")).toBe(true);
    expect(still("png_pipe", "png")).toBe(true);
    expect(still("gif", "gif", { nb_frames: "1" })).toBe(true);
    expect(still("gif", "gif", { nb_frames: "5" })).toBe(false);
    expect(still("webp_pipe", "webp_anim")).toBe(false);
    expect(still("mov,mp4,m4a,3gp,3g2,mj2", "h264")).toBe(false);
  });
});
