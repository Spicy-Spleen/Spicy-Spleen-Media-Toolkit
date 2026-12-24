// Makes 30-second listening samples from a real surround file: one per Sound option, and for
// "Surround, smaller" each bitrate in both AAC (MP4) and Opus (MKV). The video is copied
// unchanged, so only the sound differs between samples. Audio settings come from the app's
// real recipe.
//
// Usage: npm run build && node test/listening-samples.js "<surround video>" "<folder with ffmpeg.exe>" [start seconds]
// Samples go to a new folder next to the video; nothing is overwritten.

const path = require("node:path");
const fs = require("node:fs");
const { execFileSync } = require("node:child_process");

const appDir = path.join(__dirname, "..");
const [source, bin, startArg] = process.argv.slice(2);
if (!source || !bin) {
  console.error('Usage: node test/listening-samples.js "<surround video>" "<ffmpeg bin folder>" [start seconds]');
  process.exit(2);
}
const FFMPEG = path.join(bin, "ffmpeg.exe");
const FFPROBE = path.join(bin, "ffprobe.exe");
const { compressHevc } = require(path.join(appDir, "dist/electron/recipes/compressHevc.js"));
const { resolveOptions } = require(path.join(appDir, "dist/electron/recipes/options.js"));
const { parseProbe } = require(path.join(appDir, "dist/electron/shared/probe.js"));

const probe = parseProbe(JSON.parse(execFileSync(FFPROBE, ["-v", "error", "-show_format", "-show_streams", "-of", "json", source], { encoding: "utf8", maxBuffer: 64 << 20 })));
const track = probe.audio.find((t) => (t.channels ?? 0) > 2);
if (!track) {
  console.error("This file has no surround audio track.");
  process.exit(1);
}
const LENGTH = 30;
const start = startArg !== undefined ? Number(startArg) : Math.max(0, Math.floor((probe.durationSec ?? LENGTH * 2) / 2 - LENGTH / 2));
const outDir = path.join(path.dirname(source), `Listening samples - ${path.parse(source).name}`);
if (fs.existsSync(outDir)) {
  console.error(`"${outDir}" already exists. Move or rename it first; nothing is overwritten.`);
  process.exit(1);
}
fs.mkdirSync(outDir);

const SAMPLES = [
  ["Stereo", { audioFormat: "stereo" }],
  ["Clearer voices", { audioFormat: "dialogue" }],
  ["Surround AAC 192k", { audioFormat: "surround", surroundBitrate: "192k" }],
  ["Surround AAC 256k", { audioFormat: "surround", surroundBitrate: "256k" }],
  ["Surround AAC 320k", { audioFormat: "surround", surroundBitrate: "320k" }],
  ["Surround AAC 384k", { audioFormat: "surround", surroundBitrate: "384k" }],
  ["Surround Opus 192k", { audioFormat: "surround", surroundBitrate: "192k", container: "mkv" }],
  ["Surround Opus 256k", { audioFormat: "surround", surroundBitrate: "256k", container: "mkv" }],
  ["Surround Opus 320k", { audioFormat: "surround", surroundBitrate: "320k", container: "mkv" }],
  ["Surround Opus 384k", { audioFormat: "surround", surroundBitrate: "384k", container: "mkv" }],
  ["Keep original", { audioFormat: "copy" }],
];

/** Replaces the recipe's video encoding with a plain copy and cuts 30 seconds. */
function sampleArgs(args) {
  const out = [];
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === "-i") out.push("-ss", String(start), "-t", String(LENGTH), "-i", args[++i]);
    else if (a === "-map" && args[i + 1] === "0:v:0") {
      out.push("-map", "0:v:0", "-c:v", "copy");
      i++;
    }
    else if (["-c:v", "-preset", "-crf", "-tune", "-x265-params", "-pix_fmt"].includes(a)) i++;
    else out.push(a);
  }
  return out;
}

const lines = [
  `Source: ${path.basename(source)}`,
  `Track ${track.index + 1}: ${track.codec.toUpperCase()} ${track.channelLayout ?? track.channels + " ch"}${track.bitRate ? `, ${Math.round(track.bitRate / 1000)} kb/s` : ""}`,
  `Samples: ${LENGTH} s from ${start} s. Video copied unchanged, so only the sound differs.`,
  "",
];
SAMPLES.forEach(([label, options], n) => {
  const opts = resolveOptions(compressHevc, { ...options, subtitles: "none" });
  const spec = compressHevc.build({ path: source, fileOptions: { audioTracks: [track.index] } }, opts, probe)[0];
  const file = path.join(outDir, `${n + 1} - ${label}.${spec.output.ext}`);
  execFileSync(FFMPEG, ["-v", "error", "-n", ...sampleArgs(spec.args), file], { stdio: "inherit" });
  const a = parseProbe(JSON.parse(execFileSync(FFPROBE, ["-v", "error", "-show_format", "-show_streams", "-of", "json", file], { encoding: "utf8" }))).audio[0];
  const line = `${String(n + 1).padStart(2)}. ${label.padEnd(20)} ${a.codec.toUpperCase().padEnd(6)} ${(a.channelLayout ?? a.channels + " ch").padEnd(10)} ${path.basename(file)}`;
  lines.push(line);
  console.log(line);
});
fs.writeFileSync(path.join(outDir, "What each sample is.txt"), lines.join("\r\n") + "\r\n", "utf8");
console.log(`\nSamples in: ${outDir}`);
