// Writes THIRD_PARTY_NOTICES.txt: the license of every package shipped inside the app (the
// production dependencies and what they depend on) plus Electron. Chromium's own notices ship
// beside the .exe as LICENSES.chromium.html (Electron's file, kept by the build).
// Run after changing dependencies:  node scripts/third-party-notices.js

const fs = require("node:fs");
const path = require("node:path");

const root = path.join(__dirname, "..");
const nm = path.join(root, "node_modules");
const seen = new Map();

function licenseText(dir) {
  const f = fs.readdirSync(dir).find((n) => /^(licen[cs]e|copying)(\.|$)/i.test(n));
  return f ? fs.readFileSync(path.join(dir, f), "utf8").trim() : null;
}

function add(name) {
  if (seen.has(name)) return;
  const dir = path.join(nm, name);
  const pkg = JSON.parse(fs.readFileSync(path.join(dir, "package.json"), "utf8"));
  seen.set(name, { name, version: pkg.version, license: pkg.license ?? "see text", homepage: pkg.homepage ?? pkg.repository?.url ?? "", text: licenseText(dir) });
  for (const dep of Object.keys(pkg.dependencies ?? {})) add(dep);
}

const app = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8"));
for (const dep of Object.keys(app.dependencies ?? {})) add(dep);
const electron = JSON.parse(fs.readFileSync(path.join(nm, "electron", "package.json"), "utf8"));
seen.set("electron", { name: "electron", version: electron.version, license: electron.license, homepage: "https://www.electronjs.org", text: licenseText(path.join(nm, "electron")) });

const parts = [
  "Spicy Spleen Media Toolkit - third-party software",
  "",
  "The app includes the following open-source software. Chromium's notices (part of Electron) are in",
  "LICENSES.chromium.html beside SpicySpleen.exe. FFmpeg is NOT included: you supply your own copy.",
  "",
];
for (const p of [...seen.values()].sort((a, b) => a.name.localeCompare(b.name))) {
  parts.push("=".repeat(76), `${p.name} ${p.version} (${p.license})`, p.homepage, "-".repeat(76), p.text ?? "(no license file in the package)", "");
}
fs.writeFileSync(path.join(root, "THIRD_PARTY_NOTICES.txt"), parts.join("\n"), "utf8");
console.log(`Wrote THIRD_PARTY_NOTICES.txt (${seen.size} packages: ${[...seen.keys()].join(", ")})`);
