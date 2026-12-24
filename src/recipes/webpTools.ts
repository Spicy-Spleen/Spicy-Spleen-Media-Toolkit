// Stream Deck → WebP tools: extract frames, rebuild, change loop count.
// Replaces SPS_WebP_Extract_Frames.bat, SPS_WebP_Rebuild_PlayOnce.bat and
// SPS_WebP_Change_Loop_Count.bat.

import { basename } from "../shared/output";
import type { JobSpec, Recipe } from "./types";

// ---------------- Extract frames ----------------

export const webpExtractFrames: Recipe = {
  id: "webp-extract-frames",
  section: "streamdeck",
  name: "Extract frames",
  hidden: true,
  shortName: "Extract frames",
  summary: "Save every frame of an animated WebP (or a video) as numbered PNGs, to edit them and rebuild.",
  help:
    "Writes <name>_frames\\frame_000001.png... plus _animation_fps.txt holding the frame rate, which Rebuild " +
    "reads. Every frame is kept as it is (no frames added or dropped).",
  accepts: ["webp", "gif", "apng", "mp4", "mov", "mkv", "webm", "avi", "m4v"],
  inputMode: "batch",
  defaultPattern: "{name}_frames",
  options: [],
  build(input, _o, probe) {
    // SPS_WebP_Extract_Frames.bat: the fps note is ffprobe's r_frame_rate, 15 if unknown.
    const fps = probe?.video?.rFrameRate ?? "15";
    return [
      {
        args: ["-i", input.path, "-fps_mode", "passthrough"],
        output: { prefix: "", ext: "", folder: "frame_%06d.png" },
        sideFiles: [{ name: "_animation_fps.txt", content: `${fps}\r\n` }],
        progress: { by: "time" },
      },
    ];
  },
};

// ---------------- Rebuild ----------------

const FPS = "__FPS__";

export const webpRebuild: Recipe = {
  id: "webp-rebuild",
  section: "streamdeck",
  name: "Rebuild WebP from frames",
  hidden: true,
  shortName: "Rebuild",
  tagline: "Turns a folder of frames you edited back into an animated WebP.",
  summary: "Turn a _frames folder (from Extract frames) back into an animated WebP, lossless, at its original frame rate.",
  help:
    "Add the <name>_frames folders themselves. Output <name>_rebuilt.webp next to the folder (never over the original), lossless, quality 100, at the " +
    "frame rate in _animation_fps.txt (15 if missing). Play once and stop, or loop continuously.",
  accepts: ["png"],
  inputMode: "batch",
  folderInputs: "frames-folder",
  // The BAT wrote <name>.webp, overwriting the original WebP the frames came from (it used -y).
  // The app never overwrites, so the rebuilt file gets its own name.
  defaultPattern: "{prefix}_rebuilt.{ext}",
  options: [
    {
      id: "loop",
      type: "choice",
      label: "Playback",
      display: "segmented",
      choices: [
        ["once", "Play once and stop", "Stays on the last frame"],
        ["forever", "Loop continuously"],
      ],
      default: "once",
    },
  ],
  build(input, o) {
    const folder = input.path;
    const name = basename(folder).replace(/_frames$/i, "");
    return [
      {
        // SPS_WebP_Rebuild_PlayOnce.bat, without -y.
        args: [
          "-framerate", FPS,
          "-i", `${folder}\\frame_%06d.png`,
          "-vcodec", "libwebp",
          "-lossless", "1",
          "-quality", "100",
          "-compression_level", "6",
          "-loop", o.loop === "forever" ? "0" : "1",
          "-an",
        ],
        output: { prefix: name, ext: "webp" },
        fillFromFile: { path: `${folder}\\_animation_fps.txt`, placeholder: FPS, fallback: "15" },
        progress: { by: "time" },
      },
    ];
  },
};

// ---------------- Change loop count ----------------

export const webpLoopCount: Recipe = {
  id: "webp-loop-count",
  section: "streamdeck",
  name: "Change loop count",
  shortName: "Loop count",
  tagline: "Sets how many times a finished key animation plays: forever, or a number you choose.",
  summary: "Make animated WebP keys loop continuously or play a set number of times, without recompressing them.",
  help:
    "Changes only the loop setting inside each file: frames, size, timing and image quality stay exactly the same. " +
    "Copies go to SPS_Loop_Outputs\\LoopForever and \\Play3Times (or your count) beside the originals.",
  accepts: ["webp"],
  noFfmpeg: true,
  inputMode: "batch",
  defaultPattern: "{name}.{ext}",
  options: [
    {
      id: "mode",
      type: "choice",
      label: "Make",
      choices: [
        ["both", "Both: loop continuously and play 3 times (default)"],
        ["forever", "Loop continuously"],
        ["three", "Play 3 times, then stop"],
        ["custom", "Custom number of plays"],
      ],
      default: "both",
    },
    {
      id: "plays",
      type: "number",
      label: "Number of plays",
      min: 1,
      max: 65535,
      step: 1,
      default: 2,
      showIf: (o) => o.mode === "custom",
      help: "Total times the animation plays, then it stops on its last frame (if the player honors it).",
    },
  ],
  build(input, o, probe) {
    if (probe?.video && !probe.webpAnimated && probe.video.codec !== "webp_anim") {
      return [{ args: [], output: { prefix: "", ext: "webp" }, nothing: "This WebP isn't animated, so it has no loop count to change." }];
    }
    const counts = o.mode === "forever" ? [0] : o.mode === "three" ? [3] : o.mode === "custom" ? [Number(o.plays ?? 2)] : [0, 3];
    return counts.map(
      (count): JobSpec => {
        const label = count === 0 ? "LoopForever" : `Play${count}Times`;
        return {
          args: [],
          native: { kind: "webp-loop", count },
          output: { prefix: "", ext: "webp", subfolder: `SPS_Loop_Outputs\\${label}` },
          label: count === 0 ? "loop continuously" : `play ${count}×`,
        };
      },
    );
  },
};
