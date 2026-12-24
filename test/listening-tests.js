// Listening tests for the stereo downmix (owner's request, 2026-11-21):
//  A. A loud 30-second scene from a real 5.1 file: old stereo (the BATs' -ac 2) vs new stereo
//     (LFE + clip-safe) vs clearer voices. The loudest 30 s outside the intro/credits is found
//     automatically with FFmpeg's loudness meter (ebur128).
//  B. A synthetic 5.1 test: noise bursts moving FL → C → FR → SR → SL, a bass sweep on the LFE,
//     a loud passage that overloads the old downmix, and the same passage 30 dB quieter.
// New/clearer filters are exactly what the app uses (taken from the recipe / shared functions).
//
// Usage: npm run build && node test/listening-tests.js "<real 5.1 video>" "<ffmpeg bin folder>" "<output folder>" [skipStart skipEnd]
// The output folder must not exist yet; nothing is overwritten.

const path = require("node:path");
const fs = require("node:fs");
const { execFileSync, spawnSync } = require("node:child_process");

const appDir = path.join(__dirname, "..");
const [source, bin, outDir, skipStartArg, skipEndArg] = process.argv.slice(2);
if (!source || !bin || !outDir) {
  console.error('Usage: node test/listening-tests.js "<real 5.1 video>" "<ffmpeg bin folder>" "<output folder>" [skipStart skipEnd]');
  process.exit(2);
}
// PART=A or PART=B makes only that part (into an existing folder; files are still never overwritten).
const PART = process.env.PART ?? "AB";
if (fs.existsSync(outDir) && PART === "AB") {
  console.error(`"${outDir}" already exists. Move or rename it first; nothing is overwritten.`);
  process.exit(1);
}
fs.mkdirSync(outDir, { recursive: true });

const FFMPEG = path.join(bin, "ffmpeg.exe");
const FFPROBE = path.join(bin, "ffprobe.exe");
const { compressHevc } = require(path.join(appDir, "dist/electron/recipes/compressHevc.js"));
const { resolveOptions } = require(path.join(appDir, "dist/electron/recipes/options.js"));
const { parseProbe } = require(path.join(appDir, "dist/electron/shared/probe.js"));
const { channelsOf, clearerVoicesPan, stereoDownmixFilter, FLOAT_MIX } = require(path.join(appDir, "dist/electron/shared/audioLayouts.js"));

const run = (args) => execFileSync(FFMPEG, ["-v", "error", "-n", ...args], { stdio: ["ignore", "inherit", "inherit"] });
const stderrOf = (args) => String(spawnSync(FFMPEG, ["-hide_banner", ...args], { encoding: "utf8", maxBuffer: 256 << 20 }).stderr);
const measure = (file) => {
  const err = stderrOf(["-i", file, "-map", "0:a:0", "-af", "aformat=sample_fmts=flt,astats=measure_perchannel=none:measure_overall=Peak_level+RMS_level", "-f", "null", "-"]);
  return { peak: Number((/Peak level dB: (-?[\d.]+)/.exec(err) ?? [])[1]), rms: Number((/RMS level dB: (-?[\d.]+)/.exec(err) ?? [])[1]) };
};
const guide = [];
const say = (line = "") => {
  console.log(line);
  guide.push(line);
};

// ---------------- A. Loud scene from the real file ----------------
if (PART.includes("A")) {
  const probe = parseProbe(JSON.parse(execFileSync(FFPROBE, ["-v", "error", "-show_format", "-show_streams", "-show_chapters", "-of", "json", source], { encoding: "utf8", maxBuffer: 64 << 20 })));
  const track = probe.audio.find((t) => (t.channels ?? 0) > 2);
  if (!track) throw new Error("No surround track in the source.");
  const dur = probe.durationSec;
  const skipStart = Number(skipStartArg ?? 140); // Bebop: prologue + opening credits end at 139 s
  const skipEnd = Number(skipEndArg ?? Math.max(0, dur - 130)); // Bebop: ending credits start at 1356.7 s

  console.log(`Measuring loudness of track ${track.index + 1} (takes a moment)...`);
  const err = stderrOf(["-i", source, "-map", `0:a:${track.index}`, "-af", "ebur128=framelog=info", "-f", "null", "-"]);
  const points = [...err.matchAll(/t:\s*([\d.]+)\s+TARGET:.*?S:\s*(-?[\d.]+)/g)].map((m) => ({ t: Number(m[1]), s: Number(m[2]) }));
  let best = { start: skipStart, lufs: -Infinity };
  for (let start = skipStart; start + 30 <= skipEnd; start += 1) {
    const win = points.filter((p) => p.t >= start + 3 && p.t <= start + 30);
    if (win.length < 50) continue;
    // Average of short-term loudness in energy terms.
    const lufs = 10 * Math.log10(win.reduce((a, p) => a + Math.pow(10, p.s / 10), 0) / win.length);
    if (lufs > best.lufs) best = { start, lufs };
  }

  const names = channelsOf(track.channelLayout, track.channels);
  const opts = resolveOptions(compressHevc, { subtitles: "none", chapters: false, keepTitles: true });
  const base = compressHevc.build({ path: source, fileOptions: { audioTracks: [track.index] } }, opts, probe)[0].args;
  // Same command for all three, video copied; only the audio filter differs.
  const cmd = (filter) => {
    const out = [];
    for (let i = 0; i < base.length; i++) {
      const a = base[i];
      if (a === "-i") out.push("-ss", String(best.start), "-t", "30", "-i", base[++i]);
      else if (a === "-map" && base[i + 1] === "0:v:0") out.push("-map", "0:v:0", "-c:v", "copy"), i++;
      else if (["-c:v", "-preset", "-crf", "-tune", "-x265-params", "-pix_fmt"].includes(a)) i++;
      else if (a === "-filter:a:0") i++; // replaced below
      else out.push(a);
    }
    return filter ? [...out.slice(0, out.indexOf("-ar") + 2), "-filter:a:0", filter, ...out.slice(out.indexOf("-ar") + 2)] : out;
  };
  const files = [
    ["A1 - Bebop - OLD stereo (BAT -ac 2).mp4", null],
    ["A2 - Bebop - NEW stereo (LFE + clip-safe).mp4", `${FLOAT_MIX},${stereoDownmixFilter(names)}`],
    ["A3 - Bebop - NEW clearer voices.mp4", `${FLOAT_MIX},${clearerVoicesPan(names)}`],
  ];
  const mm = Math.floor(best.start / 60), ss = String(best.start % 60).padStart(2, "0");
  say("A. COWBOY BEBOP 01, LOUD SCENE");
  say(`   ${mm}:${ss} to ${Math.floor((best.start + 30) / 60)}:${String((best.start + 30) % 60).padStart(2, "0")}, the loudest 30 seconds outside the intro and credits`);
  say(`   (average short-term loudness ${best.lufs.toFixed(1)} LUFS), track ${track.index + 1}, ${track.channelLayout}. Video copied, AAC 128k as the app makes it.`);
  for (const [name, filter] of files) {
    const f = path.join(outDir, name);
    run([...cmd(filter), f]);
    const m = measure(f);
    say(`   ${name.padEnd(48)} peak ${m.peak.toFixed(1).padStart(5)} dBFS, average ${m.rms.toFixed(1)} dB`);
  }
  say("   Compare A1 with A2 for bass (the LFE is now included) and for harshness on the loudest hits;");
  say("   A3 is the dry, dialogue-forward option.");
  say();
}

// ---------------- B. Synthetic 5.1 test ----------------
if (PART.includes("B")) {
  // Channel order for "5.1": FL FR FC LFE BL BR. Bursts in the order the owner asked: FL, C, FR, SR, SL.
  const fade = (a, b) => `between(t,${a},${b})*min(1,(t-${a})*20)*min(1,(${b}-t)*20)`;
  const noise = (a, b) => `0.25*(random(0)*2-1)*${fade(a, b)}`;
  const chord = (amp, a, b) => `${amp}*(0.4*sin(2*PI*110*t)+0.3*sin(2*PI*165*t)+0.3*sin(2*PI*220*t))*${fade(a, b)}`;
  const loud = (a, b) => `${chord(0.9, a, b)}+${chord(0.9 * 0.0316, a + 6, b + 6)}`;
  const sweep = `0.8*sin(2*PI*(20*(t-11)+10*(t-11)*(t-11)))*${fade(11, 16)}`; // 20 → 120 Hz over 5 s
  const lfeLoud = (amp, a, b) => `${amp}*sin(2*PI*55*t)*${fade(a, b)}`;
  const exprs = [
    `${noise(0.5, 2)}+${loud(17, 22)}`, // FL
    `${noise(4.5, 6)}+${loud(17, 22)}`, // FR
    `${noise(2.5, 4)}+${loud(17, 22)}`, // FC
    `${sweep}+${lfeLoud(0.9, 17, 22)}+${lfeLoud(0.9 * 0.0316, 23, 28)}`, // LFE
    `${noise(8.5, 10)}+${loud(17, 22)}`, // BL = surround left
    `${noise(6.5, 8)}+${loud(17, 22)}`, // BR = surround right
  ].join("|");
  const src = path.join(outDir, "B0 - synthetic 5.1 source (reference, 5.1).mka");
  run(["-f", "lavfi", "-i", `aevalsrc=exprs='${exprs}':c=5.1:s=48000:d=29`, "-af", "lowpass=f=6000", "-c:a", "flac", src]);
  const names = channelsOf("5.1", 6);
  const files = [
    ["B1 - synthetic - OLD stereo (BAT -ac 2).m4a", ["-ac", "2"]],
    ["B2 - synthetic - NEW stereo (LFE + clip-safe).m4a", ["-filter:a:0", `${FLOAT_MIX},${stereoDownmixFilter(names)}`, "-ac", "2"]],
    ["B3 - synthetic - NEW clearer voices.m4a", ["-filter:a:0", `${FLOAT_MIX},${clearerVoicesPan(names)}`, "-ac", "2"]],
  ];
  say("B. SYNTHETIC 5.1 TEST (29 seconds)");
  say("    0.5 -  2.0 s  noise burst, front left      → left");
  say("    2.5 -  4.0 s  noise burst, centre          → middle");
  say("    4.5 -  6.0 s  noise burst, front right     → right");
  say("    6.5 -  8.0 s  noise burst, surround right  → right, a little quieter (-3 dB)");
  say("    8.5 - 10.0 s  noise burst, surround left   → left, a little quieter (-3 dB)");
  say("   11.0 - 16.0 s  bass sweep 20 → 120 Hz on the LFE only: SILENT in B1 (old mix drops the LFE), audible in B2/B3");
  say("   17.0 - 22.0 s  loud chord on every speaker at once + 55 Hz on the LFE: overloads the old mix");
  say("   23.0 - 28.0 s  the same chord 30 dB quieter: should sound the same in B1 and B2 (B2 adds the LFE bass note)");
  for (const [name, extra] of files) {
    const f = path.join(outDir, name);
    run(["-i", src, "-map", "0:a:0", "-c:a", "aac", "-b:a", "128k", ...extra, "-ar", "48000", f]);
    const m = measure(f);
    say(`   ${name.padEnd(48)} peak ${m.peak.toFixed(1).padStart(5)} dBFS, average ${m.rms.toFixed(1)} dB`);
  }
  // The old mix before AAC, where the overload happens.
  const pre = path.join(outDir, "B1x - OLD stereo before encoding (float, for measuring).wav");
  run(["-i", src, "-map", "0:a:0", "-ac", "2", "-c:a", "pcm_f32le", pre]);
  say(`   Old mix before encoding peaks at ${measure(pre).peak.toFixed(1)} dBFS (over 0 = overload; what you then hear depends on the encoder and player).`);
  say("   B0 is the 5.1 source itself; your player downmixes it its own way, so use B1-B3 to compare the app's mixes.");
}

const guideFile = path.join(outDir, PART === "AB" ? "What to compare.txt" : `What to compare - part ${PART}.txt`);
fs.writeFileSync(guideFile, guide.join("\r\n") + "\r\n", "utf8");
console.log(`\nAll files in: ${outDir}`);
