// Proves where every surround channel ends up for each "Sound" option, on synthetic files.
//
// Each source speaker plays a tone on its own for one second (FL, then FR, FC, LFE, ...), in
// "5.1", "5.1(side)" and "7.1". Every Sound option is run through the app's real recipe and
// FFmpeg, then each one-second slice of the output is measured per output channel. The result
// is the downmix matrix in dB, checked against what each option promises.
//
// Usage: npm run build && node test/audio-check.js "<empty-or-new test folder>" "<folder with ffmpeg.exe>"
// Files are written to a new timestamped subfolder; nothing is overwritten.

const path = require("node:path");
const fs = require("node:fs");
const { execFileSync, spawnSync } = require("node:child_process");

const appDir = path.join(__dirname, "..");
const [baseDir, bin] = process.argv.slice(2);
if (!baseDir || !bin) {
  console.error('Usage: node test/audio-check.js "<test folder>" "<ffmpeg bin folder>"');
  process.exit(2);
}
const FFMPEG = path.join(bin, "ffmpeg.exe");
const FFPROBE = path.join(bin, "ffprobe.exe");
const { compressHevc } = require(path.join(appDir, "dist/electron/recipes/compressHevc.js"));
const { resolveOptions } = require(path.join(appDir, "dist/electron/recipes/options.js"));
const { parseProbe } = require(path.join(appDir, "dist/electron/shared/probe.js"));
const { channelsOf, CLEARER_VOICES_GAIN_DB: CLEARER_DB } = require(path.join(appDir, "dist/electron/shared/audioLayouts.js"));

const dir = path.join(baseDir, new Date().toISOString().replace(/[:.]/g, "-"));
fs.mkdirSync(dir, { recursive: true });

const AMP = 0.5;
const REF_DB = 20 * Math.log10(AMP / Math.SQRT2); // RMS of the source tone, about -9.03 dBFS
const SILENT = -45; // below this (relative dB) a channel counts as silent

const run = (exe, args) => execFileSync(exe, args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], maxBuffer: 64 << 20 });
/** FFmpeg prints filter statistics on stderr, also when it succeeds. */
const runErr = (exe, args) => {
  const r = spawnSync(exe, args, { encoding: "utf8", maxBuffer: 64 << 20 });
  if (r.status !== 0) throw new Error(`${exe} failed: ${String(r.stderr).slice(-400)}`);
  return String(r.stderr);
};
const probe = (file) => parseProbe(JSON.parse(run(FFPROBE, ["-v", "error", "-show_format", "-show_streams", "-of", "json", file])));

/** Makes a source: tiny video + one tone per speaker, one speaker at a time (flac keeps the layout). */
function makeSource(layout) {
  const names = channelsOf(layout, null);
  const exprs = names
    .map((n, i) => `${AMP}*sin(2*PI*${n.startsWith("LFE") ? 80 : 1000}*t)*between(t,${i},${i + 1})`)
    .join("|");
  const file = path.join(dir, `source ${layout}.mkv`);
  run(FFMPEG, [
    "-v", "error", "-n",
    "-f", "lavfi", "-i", `color=c=gray:s=160x90:r=10:d=${names.length}`,
    "-f", "lavfi", "-i", `aevalsrc=exprs='${exprs}':c=${layout}:s=48000:d=${names.length}`,
    "-map", "0:v", "-map", "1:a", "-c:v", "libx264", "-preset", "ultrafast", "-c:a", "flac", file,
  ]);
  return { file, names };
}

/** RMS (dB, relative to the source tone) of each output channel during each source speaker's second. */
function measure(file, sourceCount) {
  const rows = [];
  for (let i = 0; i < sourceCount; i++) {
    const err = runErr(FFMPEG, [
      "-hide_banner", "-ss", String(i + 0.3), "-t", "0.4", "-i", file, "-map", "0:a:0",
      "-af", "astats=measure_overall=none:measure_perchannel=RMS_level", "-f", "null", "-",
    ]);
    const levels = [...err.matchAll(/RMS level dB: (-?[\d.]+|-inf)/g)].map((m) => (m[1] === "-inf" ? -200 : Number(m[1]) - REF_DB));
    if (levels.length === 0) throw new Error(`No levels measured in ${file}`);
    rows.push(levels);
  }
  return rows;
}

const FORMATS = [
  { key: "stereo", label: "Stereo (standard downmix)", options: { audioFormat: "stereo" } },
  { key: "dialogue", label: "Clearer voices", options: { audioFormat: "dialogue" } },
  { key: "surround-mp4", label: "Surround, smaller (MP4 → AAC 384k)", options: { audioFormat: "surround" } },
  { key: "surround-mkv", label: "Surround, smaller (MKV → Opus 384k)", options: { audioFormat: "surround", container: "mkv" } },
  { key: "copy", label: "Keep original", options: { audioFormat: "copy" } },
];

/** Same speaker, allowing the side↔back relabel Opus/AAC make for 5.1(side). */
function sameSpeaker(src, out, outNames) {
  if (src === out) return true;
  const twin = { SL: "BL", SR: "BR", BL: "SL", BR: "SR" }[src];
  return twin === out && !outNames.includes(src);
}

const fmt = (db) => (db < SILENT ? "   —  " : `${db >= 0 ? "+" : ""}${db.toFixed(1)}`.padStart(6));
let failures = 0;
const report = [];
const log = (line = "") => {
  console.log(line);
  report.push(line);
};
const check = (ok, msg) => {
  if (!ok) {
    failures++;
    log(`    FAIL ${msg}`);
  }
};

for (const layout of ["5.1", "5.1(side)", "7.1"]) {
  const src = makeSource(layout);
  const srcProbe = probe(src.file);
  log(`\n=== Source ${layout}: ${src.names.join(" ")} (probed as ${srcProbe.audio[0].channelLayout})`);

  for (const f of FORMATS) {
    const opts = resolveOptions(compressHevc, { ...f.options, preset: "ultrafast" });
    const spec = compressHevc.build({ path: src.file }, opts, srcProbe)[0];
    const out = path.join(dir, `${layout} - ${f.key}.${spec.output.ext}`);
    run(FFMPEG, ["-v", "error", "-n", ...spec.args, out]);
    const outProbe = probe(out);
    const a = outProbe.audio[0];
    const outNames = channelsOf(a.channelLayout, a.channels) ?? [...Array(a.channels)].map((_, i) => `c${i}`);
    const m = measure(out, src.names.length);

    log(`\n  ${f.label}: ${a.codec.toUpperCase()} ${a.channelLayout ?? a.channels + " ch"}, .${spec.output.ext}${spec.warnings?.length ? "  [" + spec.warnings.join("; ") + "]" : ""}`);
    log(`    source → ${outNames.map((n) => n.padStart(6)).join("")}   (dB relative to the source tone; — = silent)`);
    src.names.forEach((n, i) => log(`    ${n.padEnd(6)} → ${m[i].map(fmt).join("")}`));

    // ---- what each option promises ----
    const at = (i, name) => m[i][outNames.indexOf(name)];
    src.names.forEach((n, i) => {
      const heard = m[i].filter((d) => d > SILENT).length;
      if (f.key === "stereo") {
        // Owner 2026-11-21: the BATs' -ac 2 mix (front 0 dB, centre and surrounds -3 dB) plus LFE at -6 dB.
        const h = Math.SQRT1_2;
        const expected = { FL: [1, 0], FR: [0, 1], FC: [h, h], LFE: [0.5, 0.5], BL: [h, 0], SL: [h, 0], BR: [0, h], SR: [0, h] }[n];
        ["FL", "FR"].forEach((side, s) => {
          const want = expected[s] ? 20 * Math.log10(expected[s]) : null;
          const got = at(i, side);
          if (want === null) check(got < SILENT, `${layout} stereo: ${n} leaks into ${side}`);
          else check(Math.abs(got - want) < 1.0, `${layout} stereo: ${n}→${side} is ${got.toFixed(1)} dB, expected ${want.toFixed(1)} dB`);
        });
      } else if (f.key === "dialogue") {
        const surround = src.names.filter((x) => ["SL", "BL"].includes(x)).length;
        const expected = {
          FL: [0.25, 0], FR: [0, 0.25], FC: [0.45, 0.45], LFE: [0.12, 0.12],
          BL: [0.18 / surround, 0], SL: [0.18 / surround, 0], BR: [0, 0.18 / surround], SR: [0, 0.18 / surround],
        }[n];
        ["FL", "FR"].forEach((side, s) => {
          // Balance weights, raised by CLEARER_VOICES_GAIN_DB to match Stereo's loudness.
          const want = expected[s] ? 20 * Math.log10(expected[s]) + CLEARER_DB : null;
          const got = at(i, side);
          if (want === null) check(got < SILENT, `${layout} clearer voices: ${n} leaks into ${side}`);
          else check(Math.abs(got - want) < 1.0, `${layout} clearer voices: ${n}→${side} is ${got.toFixed(1)} dB, expected ${want.toFixed(1)} dB`);
        });
      } else {
        // Surround and Keep original: each speaker stays on the same speaker, at full level, alone.
        const target = outNames.findIndex((o) => sameSpeaker(n, o, outNames));
        check(target >= 0, `${layout} ${f.key}: no output speaker for ${n}`);
        if (target >= 0) {
          check(Math.abs(m[i][target]) < 1.0, `${layout} ${f.key}: ${n}→${outNames[target]} is ${m[i][target].toFixed(1)} dB, expected 0`);
          check(heard === 1, `${layout} ${f.key}: ${n} also heard on other speakers`);
        }
        check(a.channels === src.names.length, `${layout} ${f.key}: ${a.channels} channels out, expected ${src.names.length}`);
      }
    });
  }
}

// ---- Clip-safety: loud passage limited, quiet passage untouched ----
{
  // 0-3 s: every main speaker loud and in step (worst case for a downmix), 3-6 s: the same at -30 dB.
  // No LFE here, so the quiet passage can be compared with the old mix exactly.
  const tone = (amp, from, to) => `${amp}*sin(2*PI*220*t)*between(t,${from},${to})`;
  const ch = (on) => (on ? `${tone(0.9, 0, 3)}+${tone(0.9 * 0.0316, 3, 6)}` : "0");
  const exprs = ["FL", "FR", "FC", "LFE", "BL", "BR"].map((n) => ch(n !== "LFE")).join("|");
  const src = path.join(dir, "source loud-quiet 5.1.mkv");
  run(FFMPEG, ["-v", "error", "-n", "-f", "lavfi", "-i", "color=c=gray:s=160x90:r=10:d=6", "-f", "lavfi", "-i", `aevalsrc=exprs='${exprs}':c=5.1:s=48000:d=6`,
    "-map", "0:v", "-map", "1:a", "-c:v", "libx264", "-preset", "ultrafast", "-c:a", "flac", src]);
  const p = probe(src);
  const newSpec = compressHevc.build({ path: src }, resolveOptions(compressHevc, { preset: "ultrafast" }), p)[0];
  const newOut = path.join(dir, "loud-quiet - new stereo.mp4");
  run(FFMPEG, ["-v", "error", "-n", ...newSpec.args, newOut]);
  // The old (BAT) downmix: the same command without the per-track filter.
  const oldArgs = [];
  for (let i = 0; i < newSpec.args.length; i++) {
    if (newSpec.args[i] === "-filter:a:0") i++;
    else oldArgs.push(newSpec.args[i]);
  }
  const oldOut = path.join(dir, "loud-quiet - old stereo.mp4");
  run(FFMPEG, ["-v", "error", "-n", ...oldArgs, oldOut]);

  // Decode to float (no clipping in the measurement) and read peak and RMS for each passage.
  const stats = (file, from) => {
    const err = runErr(FFMPEG, ["-hide_banner", "-ss", String(from + 0.5), "-t", "2", "-i", file, "-map", "0:a:0",
      "-af", "aformat=sample_fmts=flt,astats=measure_perchannel=none:measure_overall=Peak_level+RMS_level", "-f", "null", "-"]);
    const peak = Number((/Peak level dB: (-?[\d.]+)/.exec(err) ?? [])[1]);
    const rms = Number((/RMS level dB: (-?[\d.]+)/.exec(err) ?? [])[1]);
    return { peak, rms };
  };
  const [oldLoud, newLoud, oldQuiet, newQuiet] = [stats(oldOut, 0), stats(newOut, 0), stats(oldOut, 3), stats(newOut, 3)];
  // The old mix before encoding (float, nothing chopped): this is where it overloads.
  // (-af would run BEFORE -ac 2, so write the downmix to a float WAV first, then measure that.)
  const preWav = path.join(dir, "loud-quiet - old stereo before encoding.wav");
  run(FFMPEG, ["-v", "error", "-n", "-i", src, "-map", "0:a:0", "-ac", "2", "-c:a", "pcm_f32le", preWav]);
  const oldPre = stats(preWav, 0).peak;
  log("\n=== Clip safety (5.1, all main speakers loud together, then the same 30 dB quieter)");
  log(`  Old mix before encoding: peak ${oldPre.toFixed(1)} dBFS (over 0 = overload; what you hear then depends on the encoder/player)`);
  log(`  After AAC, loud passage: old peak ${oldLoud.peak.toFixed(1)} / avg ${oldLoud.rms.toFixed(1)} dB   new peak ${newLoud.peak.toFixed(1)} / avg ${newLoud.rms.toFixed(1)} dB`);
  log(`  New mix wave shape: peak-to-average ${(newLoud.peak - newLoud.rms).toFixed(1)} dB (a clean sine is 3.0; flattened/clipped is lower)`);
  log(`  Quiet passage average:   old ${oldQuiet.rms.toFixed(2)} dB   new ${newQuiet.rms.toFixed(2)} dB`);
  check(oldPre > 3, "the test passage should overload the old downmix");
  check(newLoud.peak <= -0.5, `new downmix peak ${newLoud.peak.toFixed(1)} dBFS, expected at most -0.5`);
  check(newLoud.peak - newLoud.rms > 2.6, "new downmix flattened the wave (distortion)");
  check(Math.abs(newQuiet.rms - oldQuiet.rms) < 0.2, "quiet passage level changed");
}

log(failures ? `\n${failures} CHECK(S) FAILED` : "\nALL AUDIO CHECKS PASSED");
fs.writeFileSync(path.join(dir, "audio-check report.txt"), report.join("\n") + "\n", "utf8");
console.log(`\nFiles and report: ${dir}`);
process.exit(failures ? 1 : 0);
