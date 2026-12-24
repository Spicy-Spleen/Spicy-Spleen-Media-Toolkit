// Builds the user guide for the release (release-extras/, copied beside the .exe):
//   Spicy Spleen User Guide.md   docs/guide/User_Guide.md + "Reference for AI assistants", generated
//                               from the recipes themselves so every option, default and FFmpeg
//                               command is exactly what the app does
//   Spicy Spleen User Guide.pdf  the same, printed by Electron (scripts/guide-pdf.js)
// Run after `npm run build`:  node scripts/build-guide.js

const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

const root = path.join(__dirname, "..");
const dist = path.join(root, "dist", "electron");
const { RECIPES } = require(path.join(dist, "recipes", "index.js"));
const { resolveOptions } = require(path.join(dist, "recipes", "options.js"));
const { parseProbe } = require(path.join(dist, "shared", "probe.js"));
const { version } = require(path.join(root, "package.json"));

// A typical file for the example commands: 1920×1080 H.264 at 23.976 fps, one stereo AAC track (English), English SRT subtitles.
const SAMPLE = parseProbe({
  format: { duration: "1440", size: "1000000000", format_name: "matroska,webm" },
  streams: [
    { index: 0, codec_type: "video", codec_name: "h264", width: 1920, height: 1080, avg_frame_rate: "24000/1001", r_frame_rate: "24000/1001", pix_fmt: "yuv420p" },
    { index: 1, codec_type: "audio", codec_name: "aac", channels: 2, channel_layout: "stereo", sample_rate: "48000", tags: { language: "eng" } },
    { index: 2, codec_type: "subtitle", codec_name: "subrip", tags: { language: "eng" } },
  ],
});

const quote = (a) => (/[\s"&|<>^;,]/.test(a) || a === "" ? `"${a.replace(/"/g, '\\"')}"` : a);
// Hidden tools (docs/25 step 1) are left out: the guide never points to them.
const SECTION = { compress: "Shrink", publish: "Prepare for Upload", streamdeck: "Stream Deck", transparent: "Overlays & Stingers", audio: "Audio", utilities: "Utilities" };

function command(recipe, chosen) {
  try {
    const input = { path: "input.mkv", second: recipe.inputMode === "pair" ? "second-file.m4a" : undefined };
    const jobs = recipe.build(input, resolveOptions(recipe, chosen), SAMPLE);
    return jobs
      .filter((j) => j.args && !j.native)
      .slice(0, 2)
      .map((j) => {
        const out = j.output.folder ? `<output folder>\\${j.output.folder}` : `<output>.${j.output.ext}`;
        return `ffmpeg -hide_banner -n ${j.args.map(quote).join(" ")} ${quote(out)}`;
      });
  } catch {
    return [];
  }
}

function optionLines(o) {
  const L = [];
  const where = [o.advanced ? "More options" : null, o.showIf ? "shown only for some choices" : null].filter(Boolean).join(", ");
  let def = o.default;
  if (o.type === "choice" || o.type === "multi") {
    const c = o.choices.find((x) => x[0] === o.default);
    def = c ? `${c[1]} (\`${c[0]}\`)` : o.default;
  } else if (o.type === "toggle") def = o.default ? "on" : "off";
  else if (o.type === "number") def = o.default === undefined ? "from the Quality choice" : o.default;
  else if (o.type === "encoder") def = "CPU (`cpu`)";
  else if (o.type === "trackList") def = "none picked";
  L.push(`- **${o.label}** (\`${o.id}\`, ${o.type}${where ? `, ${where}` : ""}). Default: ${def}.${o.type === "number" && o.min !== undefined ? ` Range ${o.min}-${o.max}.` : ""}`);
  if (o.type === "multi") L.push("  - Tick boxes: one or more, each makes its own file. Saved as ids joined with commas.");
  if (o.type === "choice" || o.type === "multi") for (const [v, label, hint] of o.choices) L.push(`  - \`${v}\` = ${label}${hint ? `: ${hint}` : ""}`);
  if (o.help) L.push(`  - ${o.help.replace(/\n/g, " ")}`);
  return L;
}

const ref = [
  "",
  "---",
  "",
  "## Reference for AI assistants",
  "",
  `Generated from the app's own tool definitions (version ${version}), so it states exactly what the app does. Each tool lists its options with internal ids, every choice and the default, then the FFmpeg command it runs with the default settings on a typical file (1920×1080 H.264 at 23.976 fps, one English stereo AAC track, English SRT subtitles). The app always adds \`-hide_banner -n\` (never overwrite), writes to a \`.partial\` file and renames it when finished; it also adds progress reporting. Commands differ for other files (track choices, surround sound, picture subtitles and so on), and "Show command" on a row shows the exact command for that file.`,
  "",
  "Facts that apply everywhere: originals are never modified; existing outputs are skipped (or numbered, if chosen); one file is converted at a time; the app runs ffmpeg.exe directly with an argument list (no shell, no BAT files); settings are in %APPDATA%\\SpicySpleen\\settings.json and presets in %APPDATA%\\SpicySpleen\\presets; Inspect reports are in Documents\\SpicySpleen Reports.",
];

for (const r of RECIPES.filter((x) => !x.hidden)) {
  ref.push("", `### ${SECTION[r.section]} → ${r.shortName ?? r.name} (\`${r.id}\`)`, "", r.summary, "", r.help, "");
  ref.push(`Input: ${{ batch: "files (or folders of files)", single: "one file", pair: "files, each with a second file chosen on its row", folder: "folders", none: "no input file (makes a file from nothing)" }[r.inputMode]}${r.folderInputs ? ` (folders: ${r.folderInputs})` : ""}. Accepts: ${r.accepts.length ? r.accepts.join(", ") : "-"}. Output name pattern: \`${r.defaultPattern ?? "{prefix}_{name}.{ext}"}\`.`, "");
  if (r.options.length) {
    ref.push("Options:");
    for (const o of r.options) ref.push(...optionLines(o));
    ref.push("");
  }
  const variants =
    r.id === "compress-hevc"
      ? [["Animation, Smallest, CPU (default)", {}], ["Live action, Smallest, CPU", { content: "video", quality: "smaller" }], ["Animation, Smallest, NVIDIA GPU", { encoder: "nvenc" }], ["Live action, Balanced, NVIDIA GPU", { content: "video", encoder: "nvenc" }], ["Animation, Smallest, AMD GPU", { encoder: "amf" }], ["Animation, Smallest, Intel GPU", { encoder: "qsv" }], ["Animation, Balanced, CPU", { quality: "balanced" }], ["Animation, Highest, CPU", { quality: "higher" }], ["Live action, Balanced, CPU", { content: "video", quality: "balanced" }], ["Live action, Highest, CPU", { content: "video", quality: "higher" }]]
      : r.id === "publish-upload"
        ? [["Plays anywhere (default)", {}], ["YouTube", { target: "youtube" }]]
        : [["Default settings", {}]];
  for (const [label, chosen] of variants) {
    const cmds = command(r, chosen);
    if (!cmds.length) continue;
    ref.push(`${label}:`, "", "```", ...cmds, "```", "");
  }
}

// Inspect is not a recipe: its quick look is ffprobe plus reading the start of the file; the deep scan is three runs.
const ins = require(path.join(dist, "shared", "inspect.js"));
ref.push(
  "",
  "### Inspect (not a conversion tool)",
  "",
  "Quick look: `ffprobe -v error -show_format -show_streams -show_chapters -of json <file>`, the file's Windows dates, and the first 8 MB of the file (x264/x265 settings text, MP4 box order). Deep scan: the three runs below (nothing is written except the spectrum picture, saved with the report). Findings are worded as clues, not proof. Reports: Documents\\SpicySpleen Reports\\<name>_Full_Report.txt/.json/_Spectrum.png.",
  "",
  "```",
  `ffmpeg -hide_banner ${ins.deepScanArgs("input.mkv", true, true).map(quote).join(" ")}`,
  `ffmpeg -hide_banner -n ${ins.spectrumArgs("input.mkv", "<report>_Spectrum.png", "<temp>.gray").map(quote).join(" ")}`,
  `ffprobe ${ins.packetArgs("input.mkv").map(quote).join(" ")}`,
  "```",
);

const guide = fs.readFileSync(path.join(root, "docs", "guide", "User_Guide.md"), "utf8").trimEnd();
const full = `${guide}\n${ref.join("\n")}\n`;
const out = path.join(root, "release-extras");
fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(out, { recursive: true });
const md = path.join(out, "Spicy Spleen User Guide.md");
fs.writeFileSync(md, full, "utf8");
console.log(`Wrote ${md}`);

// The PDF: Electron renders the Markdown as a page and prints it.
const electron = require("electron"); // path to electron.exe when required from Node
const env = { ...process.env };
delete env.ELECTRON_RUN_AS_NODE; // set (even empty) it would start Electron as plain Node
const r = spawnSync(electron, [path.join(__dirname, "guide-pdf.js"), md, path.join(out, "Spicy Spleen User Guide.pdf")], { stdio: "inherit", env });
if (r.status !== 0) process.exit(r.status ?? 1);
