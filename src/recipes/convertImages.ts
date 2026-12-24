// Utilities → Convert images (docs/25 step 2, owner 2026-12-22): one tool in place of Image → JPEG and Icon previews
// (both hidden, same ids, presets still open them). Pictures to JPEG, PNG or WebP; keep the size, make smaller, or
// fit on a transparent square. Never enlarges a small picture (on the square it is centred instead).
//
// Checked with the owner's FFmpeg (2026-07 build) on 2026-12-22:
// - A phone photo with a rotation tag (EXIF orientation) comes out upright by itself (FFmpeg turns it on decoding).
// - A transparent picture to JPEG shows the colour hidden under the see-through areas (red in the test), not black
//   as Image → JPEG's warning said; here it is put on white first.
// - An animated WebP is read (codec "webp_anim"); animated GIF/WebP/APNG give their first frame (-frames:v 1).
// - Folders: their subfolders are taken too and the layout is kept below Converted_Images (files.ts expandTree, which
//   never goes into a Converted_Images folder, so a second run doesn't pick up the first one's pictures).

import type { ProbeInfo } from "../shared/probe";
import { dirname } from "../shared/output";
import type { Notice, Recipe } from "./types";
import { OWN_OUTPUT_FOLDERS } from "./outputPrefixes";

/** The folder the converted pictures go in (beside the picture, or in the folder that was added). */
export const CONVERTED_FOLDER = OWN_OUTPUT_FOLDERS[0];

const FORMATS: Record<string, { ext: string; name: string }> = {
  jpeg: { ext: "jpg", name: "JPEG" },
  png: { ext: "png", name: "PNG" },
  webp: { ext: "webp", name: "WebP" },
};

/** Longest side at most n pixels; a smaller picture is left as it is. */
const fitWithin = (n: number) => `scale=w='if(gte(iw,ih),min(iw,${n}),-1)':h='if(gte(iw,ih),-1,min(ih,${n}))':flags=lanczos`;

const LOSSLESS_CODECS = ["png", "apng", "bmp", "tiff", "gif", "qoi", "pam", "ppm"];
/** A picture kept without loss: PNG, BMP, TIFF, GIF…, or a lossless WebP (which FFmpeg reads as ARGB). */
const isLosslessSource = (p: ProbeInfo | null) =>
  !!p?.video && (LOSSLESS_CODECS.includes(p.video.codec) || (p.video.codec.startsWith("webp") && /^(argb|bgra|rgba)$/.test(p.video.pixFmt ?? "")));
/** 16 bits per colour: rgb48, rgba64, gray16, ya16 (big or little endian). */
const isDeepPicture = (p: ProbeInfo | null) => /^(rgb48|bgr48|rgba64|bgra64|gray16|ya16)/.test(p?.video?.pixFmt ?? "");
const isAnimated = (p: ProbeInfo | null) => !!p?.video && (p.video.codec === "webp_anim" || p.video.codec === "apng" || (p.video.frames ?? 1) > 1);

export const convertImages: Recipe = {
  id: "convert-images",
  section: "utilities",
  name: "One picture or whole folders, to JPEG, PNG or WebP.",
  shortName: "Convert images",
  tagline: "One picture or whole folders, to JPEG, PNG or WebP.",
  summary: "Convert pictures to JPEG, PNG or WebP, at the same size, smaller, or centered on a transparent square. Whole folders too.",
  help:
    "Takes PNG, JPEG, WebP, GIF, BMP and TIFF. Add whole folders: subfolders are included and the folder layout is kept, " +
    "in a Converted_Images folder (beside single pictures, or inside the folder you added). Small pictures are never " +
    "enlarged. Photos with a rotation tag come out upright. Animated pictures give their first frame.",
  accepts: ["png", "jpg", "jpeg", "webp", "gif", "bmp", "tif", "tiff"],
  inputMode: "batch",
  folderTree: true,
  defaultPattern: "{name}.{ext}",
  options: [
    {
      id: "format",
      type: "choice",
      label: "File type",
      display: "segmented",
      choices: [
        ["jpeg", "JPEG", "Photos, smallest"],
        ["png", "PNG", "Every pixel kept"],
        ["webp", "WebP", "Small, see-through"],
      ],
      default: "jpeg",
    },
    {
      id: "webp",
      type: "choice",
      label: "WebP",
      display: "segmented",
      choices: [
        ["smaller", "Smaller file", "Quality 90"],
        ["lossless", "Lossless", "Every pixel kept"],
      ],
      default: "smaller",
      showIf: (o) => o.format === "webp",
    },
    {
      id: "size",
      type: "choice",
      label: "Size",
      display: "list",
      choices: [
        ["keep", "Keep size"],
        ["smaller", "Make smaller", "Longest side at most this many pixels"],
        ["square", "Fit on a transparent square", "Centered, with see-through edges"],
      ],
      default: "keep",
      unavailable: (v, o) => (v === "square" && o.format === "jpeg" ? "JPEG can't be see-through: choose PNG or WebP for the square." : null),
      help: "None of them makes a small picture bigger: on the square it is centered instead.",
    },
    { id: "longest", type: "number", label: "Longest side (px)", min: 16, max: 16384, step: 1, default: 1920, showIf: (o) => o.size === "smaller" },
    { id: "square", type: "number", label: "Square size (px)", min: 16, max: 4096, step: 1, default: 512, showIf: (o) => o.size === "square" },
  ],
  build(input, o, probe) {
    const format = FORMATS[String(o.format)] ? String(o.format) : "jpeg";
    const { ext } = FORMATS[format];
    const size = String(o.size);
    const square = size === "square" && format !== "jpeg";
    // The layout below the folder that was added: <root>\Converted_Images\<subfolders>\<name>.<ext>.
    const rel = input.root ? dirname(input.path).slice(input.root.replace(/\\+$/, "").length).replace(/^\\+/, "") : "";
    const output = { prefix: "", ext, subfolder: rel ? `${CONVERTED_FOLDER}\\${rel}` : CONVERTED_FOLDER, ...(input.root ? { from: input.root } : {}) };

    const alpha = !!probe?.video?.alpha;
    // 16 bits per colour (PNG/TIFF from photo editors): PNG keeps them, everything else is 8-bit.
    const deep = isDeepPicture(probe);
    const keepDeep = deep && format === "png";
    const steps: string[] = [];
    if (size === "smaller") steps.push(fitWithin(Number(o.longest ?? 1920)));
    if (square) {
      const n = Number(o.square ?? 512);
      steps.push(keepDeep ? "format=rgba64le" : "format=rgba", fitWithin(n), `pad=${n}:${n}:(ow-iw)/2:(oh-ih)/2:color=black@0`, "setsar=1");
    }
    let vf = steps.join(",");
    // JPEG: on white, so see-through areas don't show the colour hidden under them.
    if (format === "jpeg") vf = `${vf ? `${vf},` : ""}format=rgba,split[fg][bg];[bg]lutrgb=r=255:g=255:b=255:a=255[white];[white][fg]overlay=format=auto`;

    const codec =
      format === "jpeg"
        ? ["-q:v", "2", "-pix_fmt", "yuvj420p"] // PNG_to_JPEG.bat's quality
        : format === "png"
          ? ["-c:v", "png", "-pix_fmt", keepDeep ? (alpha || square ? "rgba64be" : "rgb48be") : alpha || square ? "rgba" : "rgb24"]
          : o.webp === "lossless"
            ? ["-c:v", "libwebp", "-lossless", "1"]
            : ["-c:v", "libwebp", "-lossless", "0", "-quality", "90"];

    const notices: Notice[] = [];
    if (format === "jpeg" && alpha) notices.push({ level: "info", text: "JPEG can't keep transparency: see-through areas become white." });
    const lossy = format === "jpeg" || (format === "webp" && o.webp !== "lossless");
    if (lossy && probe?.video) {
      notices.push({
        level: "info",
        text: isLosslessSource(probe)
          ? `Some quality is lost: ${format === "jpeg" ? "JPEG" : "WebP Smaller file"} is compressed. To keep every pixel, choose ${format === "jpeg" ? "PNG or WebP Lossless" : "Lossless"}.`
          : "This picture was already compressed: saving it compressed again loses a little more quality.",
      });
    }
    if (deep && format === "webp" && o.webp === "lossless")
      notices.push({ level: "info", text: "WebP can't keep 16 bits per color: this picture is saved with 8, so the finest color steps are lost. PNG keeps them." });
    if (isAnimated(probe)) notices.push({ level: "info", text: "Animated picture: only the first frame is kept." });

    return [
      {
        args: ["-i", input.path, ...(vf ? ["-vf", vf] : []), "-frames:v", "1", ...codec, "-update", "1"],
        output,
        progress: { by: "time" },
        notices,
      },
    ];
  },
};
