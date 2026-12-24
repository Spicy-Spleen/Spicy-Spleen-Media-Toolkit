// Makes the app's icon files from the owner's clean transparent mascot (docs/brand/Mascot.png):
//   build/icon.ico           Windows app icon (16-256 px, PNG entries) for the .exe
//   assets/icon.ico          the same, for the window and taskbar
//   assets/icon_256.png      the window icon while developing
//   assets/langolier_128.png the mascot that chomps along the batch progress bar
//   assets/mascot_96.png     the title bar mascot (shown at 40 px; 96 px stays sharp on high-DPI screens)
// To change the artwork later: replace docs/brand/Mascot.png and run this script again.
// Uses FFmpeg for the scaling (no extra packages). Run again whenever the artwork changes:
//   node scripts/make-icons.js <folder with ffmpeg.exe>

const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const root = path.join(__dirname, "..");
const src = path.join(root, "docs", "brand", "Mascot.png");
const bin = process.argv[2];
if (!bin) {
  console.error("Usage: node scripts/make-icons.js <folder with ffmpeg.exe>");
  process.exit(1);
}
const ffmpeg = path.join(bin, "ffmpeg.exe");
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "spicy-icons-"));

/** Scale the mascot into a transparent square of `size` px (lanczos; keeps the shape). */
function square(size, out) {
  const vf = `format=rgba,scale=${size}:${size}:force_original_aspect_ratio=decrease:flags=lanczos,pad=${size}:${size}:(ow-iw)/2:(oh-ih)/2:color=black@0`;
  execFileSync(ffmpeg, ["-v", "error", "-y", "-i", src, "-vf", vf, "-frames:v", "1", out]);
  return fs.readFileSync(out);
}

const sizes = [16, 20, 24, 32, 40, 48, 64, 96, 128, 256];
const pngs = sizes.map((s) => square(s, path.join(tmp, `${s}.png`)));

// ICO file: 6-byte header, 16 bytes per entry, then the PNG data (Windows Vista and later read PNG entries).
const header = Buffer.alloc(6);
header.writeUInt16LE(0, 0);
header.writeUInt16LE(1, 2);
header.writeUInt16LE(sizes.length, 4);
let offset = 6 + 16 * sizes.length;
const entries = sizes.map((s, i) => {
  const e = Buffer.alloc(16);
  e.writeUInt8(s >= 256 ? 0 : s, 0);
  e.writeUInt8(s >= 256 ? 0 : s, 1);
  e.writeUInt8(0, 2);
  e.writeUInt8(0, 3);
  e.writeUInt16LE(1, 4);
  e.writeUInt16LE(32, 6);
  e.writeUInt32LE(pngs[i].length, 8);
  e.writeUInt32LE(offset, 12);
  offset += pngs[i].length;
  return e;
});
fs.mkdirSync(path.join(root, "build"), { recursive: true });
const ico = Buffer.concat([header, ...entries, ...pngs]);
fs.writeFileSync(path.join(root, "build", "icon.ico"), ico); // the .exe (electron-builder)
fs.writeFileSync(path.join(root, "assets", "icon.ico"), ico); // the window and taskbar
fs.copyFileSync(path.join(tmp, "256.png"), path.join(root, "assets", "icon_256.png"));
fs.copyFileSync(path.join(tmp, "128.png"), path.join(root, "assets", "langolier_128.png"));
fs.copyFileSync(path.join(tmp, "96.png"), path.join(root, "assets", "mascot_96.png"));
fs.rmSync(tmp, { recursive: true, force: true });
console.log("Wrote build/icon.ico, assets/icon.ico, assets/icon_256.png, assets/langolier_128.png, assets/mascot_96.png");
