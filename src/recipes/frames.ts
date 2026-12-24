// Frames and images: Frame slice / Frame stitch, sprite sheet slicer, image to JPEG, icon previews.
// Replaces FrameSlicer.bat, FrameStitcher.bat, SpriteSheet_Grid_Slicer.bat, PNG_to_JPEG.bat and
// SPS_Icon_Preview_Resizer.ps1.

import { infoNotice } from "./sourceCaps";
import { basename, stem } from "../shared/output";
import type { JobSpec, Recipe } from "./types";

/** "30000/1001" stays a fraction (exact); "30/1" becomes "30". */
export function cleanRate(r: string | null | undefined): string | null {
  if (!r || r === "0/0") return null;
  const [a, b] = r.split("/");
  return b === undefined || b === "1" ? a : r;
}

// ---------------- Frame slice ----------------

export const frameSlice: Recipe = {
  id: "frame-slice",
  section: "utilities",
  name: "Frame slice (video to PNG frames)",
  hidden: true,
  shortName: "Frame slice",
  summary: "Split a video into numbered PNG frames plus its sound, to edit frames by hand and stitch them back.",
  help:
    "Makes <name>_FrameSlicer_Project beside the video: Frames\\00001.png..., Audio\\audio.wav (first audio track, " +
    "if any) and project_info.txt (name, frame rate, audio yes/no), which Frame stitch reads.",
  accepts: ["mp4", "mov", "mkv", "avi", "webm", "m4v", "wmv"],
  inputMode: "batch",
  defaultPattern: "{name}_{prefix}",
  options: [],
  build(input, _o, probe) {
    const name = stem(input.path);
    const ext = input.path.slice(input.path.lastIndexOf("."));
    // The BAT read "NN fps" from FFmpeg's banner (the average frame rate), 30 if not found.
    const fps = cleanRate(probe?.video?.avgFrameRate) ?? cleanRate(probe?.video?.rFrameRate) ?? "30";
    const hasAudio = (probe?.audio.length ?? 0) > 0;
    return [
      {
        // FrameSlicer.bat's two FFmpeg runs as one (frames, then the WAV as a second output).
        args: ["-i", input.path, "-fps_mode", "passthrough", "-start_number", "1"],
        output: {
          prefix: "FrameSlicer_Project",
          ext: "",
          folder: "Frames\\%05d.png",
          extra: hasAudio ? [{ args: ["-vn", "-map", "0:a:0", "-acodec", "pcm_s16le"], file: "Audio\\audio.wav" }] : [],
        },
        sideFiles: [
          { name: "project_info.txt", content: `SOURCE_NAME=${name}\r\nSOURCE_EXT=${ext}\r\nFPS=${fps}\r\nHAS_AUDIO=${hasAudio ? 1 : 0}\r\n` },
        ],
        note: hasAudio ? `Frames at ${fps} fps + audio.wav` : `Frames at ${fps} fps (no audio in this video)`,
      },
    ];
  },
};

// ---------------- Frame stitch ----------------

export const frameStitch: Recipe = {
  id: "frame-stitch",
  section: "utilities",
  name: "Frame stitch (PNG frames to video)",
  hidden: true,
  shortName: "Frame stitch",
  summary: "Turn a Frame slice project (after editing its frames) back into an MP4 with its original sound.",
  help:
    "Add the project folders. A high-quality H.264 MP4 (CRF 16), at the frame rate in project_info.txt, with audio.wav " +
    "as AAC 192k if the video had sound. Output <project>\\Output\\<name>_stitched.mp4.",
  accepts: ["png"],
  inputMode: "batch",
  folderInputs: "frame-project",
  defaultPattern: "{prefix}_stitched.{ext}",
  options: [],
  build(input, _o, probe) {
    const folder = input.path;
    const project = probe?.folder?.project;
    const output = { prefix: project?.sourceName ?? stem(folder), ext: "mp4", subfolder: `${basename(folder)}\\Output` };
    if (!project) return [{ args: [], output, nothing: "This folder isn't a Frame slice project (it has no project_info.txt and no Frames\\00001.png)." }];
    if (project.gapAt !== null) {
      // The BAT silently stopped at the first missing frame; the app says so instead.
      const pad = String(project.gapAt).padStart(5, "0");
      return [{ args: [], output, nothing: `Frame ${project.gapAt} (${pad}.png) wasn't found, so the frames after it would be left out. Put it back, or renumber the frames, and try again.` }];
    }
    const v = probe?.video;
    const odd = !!v?.width && !!v?.height && (v.width % 2 === 1 || v.height % 2 === 1);
    const evenSize = odd ? ["-vf", "pad=ceil(iw/2)*2:ceil(ih/2)*2"] : [];
    const frames = ["-framerate", project.fps, "-start_number", "1", "-i", `${folder}\\Frames\\%05d.png`];
    const video = ["-frames:v", String(project.frames), ...evenSize, "-c:v", "libx264", "-crf", "16", "-pix_fmt", "yuv420p"];
    const withAudio = project.hasAudio && project.audioFile;
    return [
      {
        // FrameStitcher.bat: with audio.wav when the project has sound, otherwise silent.
        args: withAudio
          ? [...frames, "-i", `${folder}\\Audio\\audio.wav`, "-map", "0:v:0", "-map", "1:a:0", ...video, "-c:a", "aac", "-b:a", "192k", "-shortest"]
          : [...frames, ...video, "-an"],
        output,
        warnings: [
          ...(odd ? [`Frames are ${v!.width}×${v!.height}: one black pixel row/column is added (MP4 needs even sizes)`] : []),
          ...(project.hasAudio && !project.audioFile ? ["Audio\\audio.wav is missing: the video will be silent"] : []),
        ],
        note: `${project.frames} frames at ${project.fps} fps${withAudio ? " + audio" : ""}`,
      },
    ];
  },
};

// ---------------- Sprite sheet ----------------

export const spriteSlice: Recipe = {
  id: "sprite-slice",
  section: "streamdeck",
  name: "Sprite sheet slicer",
  shortName: "Cut image grid",
  tagline: "Cuts one image full of small pictures into separate PNG files.",
  summary: "Cut one image full of small pictures (a grid) into separate PNGs, row by row.",
  help:
    "Set the columns and rows. Each cell becomes <name>_001.png, _002.png... in <name>_Sprites beside the image. " +
    "Cells are the image size divided by the grid, or a fixed size (1024×1024 unless you change it).",
  accepts: ["png", "jpg", "jpeg", "webp", "bmp", "gif", "tif", "tiff"],
  inputMode: "batch",
  defaultPattern: "{name}_{n}.{ext}",
  options: [
    { id: "cols", type: "number", label: "Columns", min: 1, max: 64, step: 1, default: 5 },
    { id: "rows", type: "number", label: "Rows", min: 1, max: 64, step: 1, default: 5 },
    {
      id: "tile",
      type: "choice",
      label: "Cell size",
      display: "segmented",
      choices: [
        ["auto", "Fit the grid", "Image size ÷ columns and rows"],
        ["custom", "Fixed size"],
      ],
      default: "auto",
    },
    { id: "tileW", type: "number", label: "Cell width (px)", min: 1, max: 16384, step: 1, default: 1024, showIf: (o) => o.tile === "custom" },
    { id: "tileH", type: "number", label: "Cell height (px)", min: 1, max: 16384, step: 1, default: 1024, showIf: (o) => o.tile === "custom" },
  ],
  build(input, o, probe) {
    const cols = Number(o.cols ?? 5);
    const rows = Number(o.rows ?? 5);
    const W = probe?.video?.width ?? null;
    const H = probe?.video?.height ?? null;
    const sub = `${stem(input.path)}_Sprites`;
    const output = { prefix: "", ext: "png", subfolder: sub };
    let tw: number;
    let th: number;
    const warnings: string[] = [];
    const infos: string[] = [];
    if (o.tile === "custom" || !W || !H) {
      tw = Number(o.tileW ?? 1024);
      th = Number(o.tileH ?? 1024);
      if (W && H && (cols * tw > W || rows * th > H)) {
        return [{ args: [], output, nothing: `The grid (${cols * tw}×${rows * th}) is bigger than the image (${W}×${H}). Check the columns, rows and cell size.` }];
      }
    } else {
      tw = Math.floor(W / cols);
      th = Math.floor(H / rows);
      if (tw < 1 || th < 1) return [{ args: [], output, nothing: "The image is too small for that many columns or rows." }];
      const right = W % cols, bottom = H % rows;
      if (right || bottom) {
        const strips =
          right && bottom
            ? right === bottom
              ? `a ${right}-pixel strip along the right and bottom edges is`
              : `a ${right}-pixel strip along the right edge and a ${bottom}-pixel strip along the bottom edge are`
            : right
              ? `a ${right}-pixel strip along the right edge is`
              : `a ${bottom}-pixel strip along the bottom edge is`;
        infos.push(`This image doesn't divide evenly into ${cols}×${rows} cells, so ${strips} left out.`);
      }
    }
    const jobs: JobSpec[] = [];
    let n = 0;
    for (let r = 1; r <= rows; r++) {
      for (let c = 1; c <= cols; c++) {
        n++;
        // SpriteSheet_Grid_Slicer.bat, one run per cell.
        jobs.push({
          args: ["-i", input.path, "-vf", `crop=${tw}:${th}:${(c - 1) * tw}:${(r - 1) * th}`, "-frames:v", "1"],
          output: { ...output, n: String(n).padStart(3, "0") },
          warnings,
          notices: infos.flatMap(infoNotice),
          note: `${rows * cols} pictures (${tw}×${th}) in ${sub}`,
        });
      }
    }
    return jobs;
  },
};

// ---------------- Image to JPEG ----------------

export const imageToJpeg: Recipe = {
  id: "image-to-jpeg",
  section: "utilities",
  name: "Images to JPEG",
  // docs/25 step 2: replaced by Convert images; hidden (a preset still opens it).
  hidden: true,
  shortName: "Image → JPEG",
  summary: "Convert PNG, BMP, TIFF, WebP and GIF pictures to high-quality JPEGs (e.g. for thumbnails).",
  help: "JPEG quality 2 (near the best), into a JPG_Output folder beside the pictures. Animated pictures give their first frame.",
  accepts: ["png", "bmp", "tif", "tiff", "webp", "gif", "jpg", "jpeg"],
  inputMode: "batch",
  defaultPattern: "{name}.{ext}",
  options: [],
  build(input, _o, probe) {
    return [
      {
        // PNG_to_JPEG.bat.
        args: ["-i", input.path, "-frames:v", "1", "-q:v", "2", "-pix_fmt", "yuvj420p"],
        output: { prefix: "", ext: "jpg", subfolder: "JPG_Output" },
        warnings: probe?.video?.alpha ? ["Transparent areas become black: JPEG has no transparency"] : [],
      },
    ];
  },
};

// ---------------- Icon previews ----------------

export const iconPreviews: Recipe = {
  id: "icon-previews",
  section: "utilities",
  name: "Icon previews",
  // docs/25 step 2: replaced by Convert images (Fit on a transparent square); hidden (a preset still opens it).
  hidden: true,
  shortName: "Icon previews",
  summary: "Make small preview copies of every PNG icon in a folder (and its subfolders), centered on a transparent square.",
  help:
    "Add icon folders. Each PNG is shrunk to fit (never stretched) on a transparent 80×80 square, keeping the same " +
    "names and subfolders, in <folder>_Guide_Previews_80px beside it.",
  accepts: ["png"],
  inputMode: "batch",
  folderInputs: "image-folder",
  defaultPattern: "{n}.{ext}",
  options: [{ id: "size", type: "number", label: "Size (px)", min: 16, max: 1024, step: 1, default: 80 }],
  build(input, o, probe) {
    const size = Number(o.size ?? 80);
    const root = `${basename(input.path)}_Guide_Previews_${size}px`;
    const files = probe?.folder?.files ?? [];
    if (!files.length) return [{ args: [], output: { prefix: "", ext: "png", subfolder: root }, nothing: "No PNG files were found in this folder." }];
    const filter = `format=rgba,scale=${size}:${size}:force_original_aspect_ratio=decrease:flags=lanczos,pad=${size}:${size}:(ow-iw)/2:(oh-ih)/2:color=black@0,setsar=1`;
    return files.map((rel): JobSpec => {
      const i = rel.lastIndexOf("\\");
      const dir = i >= 0 ? rel.slice(0, i) : "";
      return {
        // SPS_Icon_Preview_Resizer.ps1's arguments for each PNG.
        args: ["-i", `${input.path}\\${rel}`, "-map", "0:v:0", "-vf", filter, "-frames:v", "1", "-c:v", "png", "-pix_fmt", "rgba", "-update", "1"],
        output: { prefix: "", ext: "png", n: stem(rel), subfolder: dir ? `${root}\\${dir}` : root },
        progress: { by: "time" },
        note: `${files.length} icon${files.length === 1 ? "" : "s"} → ${root}`,
      };
    });
  },
};
