// End-to-end check of the real engine and queue (no window), on a folder of COPIES of videos.
// It encodes, cancels and re-runs, and writes outputs into that folder.
// Usage: npm run build && node test/engine-check.js "<folder of test clips>" "<folder with ffmpeg.exe>"
// The folder needs a few short clips plus one file named "Long clip..." of a minute or more.
const path = require("node:path");
const fs = require("node:fs");
const appDir = path.join(__dirname, "..");
const [clips, bin] = process.argv.slice(2);
if (!clips || !bin) {
  console.error('Usage: node test/engine-check.js "<clips folder>" "<ffmpeg bin folder>"');
  process.exit(2);
}
const { JobQueue } = require(path.join(appDir, "dist/electron/main/queue.js"));
const { expandPaths } = require(path.join(appDir, "dist/electron/main/files.js"));
const { probeFile } = require(path.join(appDir, "dist/electron/main/engine/probe.js"));
const { SHRINK_ACCEPTS } = require(path.join(appDir, "dist/electron/recipes/compressHevc.js"));
const { DEFAULT_OUTPUT } = require(path.join(appDir, "dist/electron/shared/output.js"));

const ff = { ok: true, ffmpegPath: path.join(bin, "ffmpeg.exe"), ffprobePath: path.join(bin, "ffprobe.exe") };
const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);
let state;
let waiters = [];
const q = new JobQueue(() => ff, () => new Set(["cpu"]), (s) => {
  state = s;
  waiters = waiters.filter((w) => !w());
});
const until = (cond) => new Promise((r) => waiters.push(() => (cond() ? (r(), true) : false)));
const idle = () => until(() => !state.running && !state.jobs.some((j) => j.status === "waiting"));
const partials = () => fs.readdirSync(clips).filter((f) => f.includes(".partial."));
let fail = 0;
const check = (ok, msg) => {
  console.log(ok ? "  PASS" : "  FAIL", msg);
  if (!ok) fail++;
};

(async () => {
  const exp = expandPaths([clips], SHRINK_ACCEPTS);
  const originals = new Map(exp.files.map((f) => [f, fs.statSync(f).mtimeMs]));
  const files = [];
  for (const [i, p] of exp.files.entries()) files.push({ fileId: "f" + i, path: p, probe: await probeFile(ff.ffprobePath, p) });
  const longClip = files.find((f) => f.path.includes("Long clip"));
  const batch = files.filter((f) => f !== longClip);

  log("1) Folder batch,", batch.length, "files, default settings (Animation, Smaller, CPU)");
  let res = q.start({ recipeId: "compress-hevc", options: {}, output: DEFAULT_OUTPUT, files: batch });
  check(res.ok && res.added === batch.length, `queued ${JSON.stringify(res)}`);
  await idle();
  for (const j of state.jobs) {
    log(`   ${j.status.padEnd(8)} ${path.basename(j.inputPath)} -> ${path.basename(j.outputPath)} ${j.inputSize} -> ${j.outputSize} ${j.message ?? ""}`);
    if (j.status !== "done") console.log(q.log(j.id).split("\n").slice(-8).join("\n"));
  }
  check(state.jobs.every((j) => j.status === "done"), "every file converted");
  check(state.jobs.every((j) => fs.existsSync(j.outputPath)), "outputs exist with BAT names");
  check(partials().length === 0, "no .partial files left");

  const subsOut = state.jobs.find((j) => j.inputPath.includes("Two audio"));
  const p2 = await probeFile(ff.ffprobePath, subsOut.outputPath);
  check(p2.video.codec === "hevc" && p2.audio.length === 1 && p2.audio[0].channels === 2 && p2.subtitles[0]?.codec === "mov_text",
    `two-audio file: hevc + 1 stereo AAC (first track) + mov_text subs -> ${p2.video.codec}, ${p2.audio.length} audio, ${p2.subtitles.map((s) => s.codec)}`);

  log("2) Cancel mid-encode, queue continues");
  q.clearFinished();
  const short = batch.find((f) => f.path.includes("Episode 01"));
  // Use a new output name pattern so the short file is not skipped.
  const out2 = { ...DEFAULT_OUTPUT, pattern: "{prefix}_{name}_cancelrun.{ext}" };
  res = q.start({ recipeId: "compress-hevc", options: {}, output: out2, files: [longClip, { ...short, fileId: "short2" }] });
  check(res.ok && res.added === 2, "queued long clip + one short file");
  await until(() => state.jobs[0].status === "running" && (state.jobs[0].percent ?? 0) > 3);
  log(`   long clip at ${state.jobs[0].percent.toFixed(1)}%, speed ${state.jobs[0].speed}x; partial exists: ${partials().length === 1}`);
  check(partials().length === 1, "encode writes to a .partial file");
  q.cancelJob(state.jobs[0].id);
  await idle();
  check(state.jobs[0].status === "cancelled", `long clip cancelled (${state.jobs[0].message})`);
  check(!fs.existsSync(state.jobs[0].outputPath), "no finished-looking output for the cancelled file");
  check(partials().length === 0, "no .partial left after cancel");
  check(state.jobs[1].status === "done", "queue went on to the next file");

  log("3) Re-run the finished batch: everything skipped");
  q.clearFinished();
  res = q.start({ recipeId: "compress-hevc", options: {}, output: DEFAULT_OUTPUT, files: batch.map((f) => ({ ...f, fileId: f.fileId + "b" })) });
  check(res.ok && res.added === 0 && res.skipped === batch.length, `re-run result ${JSON.stringify(res)}`);

  log("4) Adding the folder again skips the app's own outputs");
  const exp2 = expandPaths([clips], SHRINK_ACCEPTS);
  check(exp2.files.length === exp.files.length && exp2.skippedOwnOutputs >= batch.length, `found ${exp2.files.length}, skipped own outputs ${exp2.skippedOwnOutputs}`);

  log("5) Originals untouched");
  check([...originals].every(([f, m]) => fs.statSync(f).mtimeMs === m), "original modified dates unchanged");

  console.log(fail ? `\n${fail} CHECK(S) FAILED` : "\nALL CHECKS PASSED");
  process.exit(fail ? 1 : 0);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
