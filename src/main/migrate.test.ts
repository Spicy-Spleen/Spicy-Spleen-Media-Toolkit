import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { PRESET_VERSION, SETTINGS_VERSION, upgradePreset, upgradeSettings } from "./migrate";
import { PresetStore } from "./presets";
import { SettingsStore } from "./settings";

const dirs: string[] = [];
const temp = () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), "sps-migrate-"));
  dirs.push(d);
  return d;
};
afterEach(() => {
  for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true });
});

describe("file versions", () => {
  it("upgrades a Milestone 1 settings file (no version, 'crf')", () => {
    const old = { ffmpegPath: "D:\ff", ui: { recipeOptions: { "compress-hevc": { content: "video", crf: 30 } } } };
    const up = upgradeSettings(old);
    expect(up.version).toBe(SETTINGS_VERSION);
    expect(up.ffmpegPath).toBe("D:\ff");
    expect((up.ui as any).recipeOptions["compress-hevc"]).toEqual({ content: "video", quality: "smaller", quality_number: 30 });
  });

  it("upgrades an unversioned preset file", () => {
    expect(upgradePreset({ recipeId: "compress-hevc", name: "x", options: { crf: 31 } })).toEqual({
      version: PRESET_VERSION,
      recipeId: "compress-hevc",
      name: "x",
      options: { quality_number: 31 },
    });
  });

  it("leaves files from a newer app version alone, keeping fields it does not know", () => {
    const newer = { version: 99, somethingNew: { a: 1 }, ui: { recipeOptions: { "compress-hevc": { crf: 1 } } } };
    expect(upgradeSettings(newer)).toBe(newer);
    const dir = temp();
    fs.writeFileSync(path.join(dir, "settings.json"), JSON.stringify(newer));
    const store = new SettingsStore(dir);
    store.save({ ffmpegPath: "E:\ff" });
    const written = JSON.parse(fs.readFileSync(path.join(dir, "settings.json"), "utf8"));
    expect(written.version).toBe(99);
    expect(written.somethingNew).toEqual({ a: 1 });
  });

  it("writes the version into new settings and preset files", () => {
    const dir = temp();
    new SettingsStore(dir).save({ ffmpegPath: "x" });
    expect(JSON.parse(fs.readFileSync(path.join(dir, "settings.json"), "utf8")).version).toBe(SETTINGS_VERSION);
    const presets = new PresetStore(path.join(dir, "presets"));
    presets.save("compress-hevc", "P", { content: "cartoon" });
    const file = fs.readdirSync(path.join(dir, "presets"))[0];
    expect(JSON.parse(fs.readFileSync(path.join(dir, "presets", file), "utf8")).version).toBe(PRESET_VERSION);
  });

  it("version 2: drops saved name patterns that were only a tool's default (old or current), keeps real choices", () => {
    const v1 = {
      version: 1,
      ui: {
        outputs: {
          "webp-rebuild": { destination: "same", pattern: "{prefix}.{ext}", collision: "skip" }, // old default
          "compress-hevc": { destination: "subfolder", pattern: "{prefix}_{name}.{ext}" }, // current default
          "audio-extract": { destination: "same", pattern: "{name} (audio).{ext}" }, // the user's own
        },
      },
    };
    const up = upgradeSettings(v1) as any;
    expect(up.version).toBe(SETTINGS_VERSION);
    expect(up.ui.outputs["webp-rebuild"]).toEqual({ destination: "same", collision: "skip" });
    expect(up.ui.outputs["compress-hevc"]).toEqual({ destination: "subfolder" });
    expect(up.ui.outputs["audio-extract"].pattern).toBe("{name} (audio).{ext}");
  });

  it("reads an old preset file through the upgrade", () => {
    const dir = path.join(temp(), "presets");
    fs.mkdirSync(dir);
    fs.writeFileSync(path.join(dir, "old.json"), JSON.stringify({ recipeId: "compress-hevc", name: "Old", options: { crf: 29 } }));
    expect(new PresetStore(dir).list("compress-hevc")[0].options).toEqual({ quality_number: 29 });
  });
});

// docs/26 C: Prepare for Upload's default became Plays anywhere ("general"). What was saved before keeps YouTube.
describe("Prepare for Upload: saved choices keep what they had", () => {
  it("a preset saved without a target (version 1) keeps YouTube; its other choices stay", async () => {
    const dir = path.join(temp(), "presets");
    fs.mkdirSync(dir);
    // As the app wrote it before docs/26: the user never touched "Made for", so no target was saved.
    fs.writeFileSync(path.join(dir, "publish-upload_Mine.json"), JSON.stringify({ version: 1, recipeId: "publish-upload", name: "Mine", options: { youtubeAudio: "stereo51" } }));
    fs.writeFileSync(path.join(dir, "publish-upload_Size.json"), JSON.stringify({ version: 1, recipeId: "publish-upload", name: "Size", options: { target: "size", sizeLimit: "nitro-basic" } }));
    const store = new PresetStore(dir);
    expect(store.list("publish-upload").map((p) => [p.name, p.options])).toEqual([
      ["Mine", { youtubeAudio: "stereo51", target: "youtube" }],
      ["Size", { target: "size", sizeLimit: "nitro-basic" }],
    ]);
    // What the tool runs: YouTube, as before.
    const { publishUpload } = await import("../recipes/publishUpload");
    const { resolveOptions } = await import("../recipes/options");
    expect(resolveOptions(publishUpload, store.list("publish-upload")[0].options).target).toBe("youtube");
    // A rename leaves the file's old version, so it still reads as YouTube.
    expect(store.update("publish-upload", "Mine", { name: "Mine 2" })).toEqual({ ok: true });
    expect(store.list("publish-upload")[0].options.target).toBe("youtube");
  });

  it("a preset saved now without a target gets the new default", () => {
    const dir = path.join(temp(), "presets");
    const store = new PresetStore(dir);
    expect(store.save("publish-upload", "New", {})).toEqual({ ok: true });
    expect(store.list("publish-upload")[0].options).toEqual({});
  });

  it("remembered settings (settings.json version 2) keep YouTube; other tools are untouched", () => {
    const up = upgradeSettings({ version: 2, ui: { recipeOptions: { "publish-upload": {}, "compress-hevc": { content: "cartoon" } } } }) as any;
    expect(up.version).toBe(SETTINGS_VERSION);
    expect(up.ui.recipeOptions["publish-upload"]).toEqual({ target: "youtube" });
    expect(up.ui.recipeOptions["compress-hevc"]).toEqual({ content: "cartoon" });
    const old = upgradeSettings({ version: 2, ui: { recipeOptions: { "publish-upload": { target: "elgato" } } } }) as any;
    expect(old.ui.recipeOptions["publish-upload"]).toEqual({ target: "youtube" });
    const kept = upgradeSettings({ version: 2, ui: { recipeOptions: { "publish-upload": { target: "general" } } } }) as any;
    expect(kept.ui.recipeOptions["publish-upload"]).toEqual({ target: "general" });
    // Saved by this version: no upgrade, so no target means the new default.
    const now = { version: SETTINGS_VERSION, ui: { recipeOptions: { "publish-upload": {} } } };
    expect(upgradeSettings(now)).toBe(now);
  });
});

describe("docs/34 C3: live action starts on Balanced, but nothing saved before changes", () => {
  const settings = (version: number, o: object) => (upgradeSettings({ version, ui: { recipeOptions: { "compress-hevc": o } } }) as any).ui.recipeOptions["compress-hevc"];
  const preset = (version: number, options: object) => upgradePreset({ version, recipeId: "compress-hevc", name: "x", options }).options;

  it("live action saved without a quality had Smallest and keeps it, in settings and presets", () => {
    expect(settings(3, { content: "video" })).toEqual({ content: "video", quality: "smaller" });
    expect(preset(2, { content: "video", encoder: "nvenc" })).toEqual({ content: "video", encoder: "nvenc", quality: "smaller" });
  });

  it("a picked quality, animation and other tools stay as they are; what this version saves is not touched", () => {
    for (const quality of ["smaller", "balanced", "higher", "custom"]) expect(preset(2, { content: "video", quality })).toEqual({ content: "video", quality });
    expect(settings(3, { content: "cartoon" })).toEqual({ content: "cartoon" });
    expect(settings(3, {})).toEqual({});
    expect(settings(SETTINGS_VERSION, { content: "video" })).toEqual({ content: "video" });
    expect(preset(PRESET_VERSION, { content: "video" })).toEqual({ content: "video" });
    expect(upgradePreset({ version: 2, recipeId: "streamdeck", options: { content: "video" } }).options).toEqual({ content: "video" });
  });
});

describe("docs/35: Balanced and Highest on graphics cards, but nothing saved before changes", () => {
  const settings = (version: number, o: object) => (upgradeSettings({ version, ui: { recipeOptions: { "compress-hevc": o } } }) as any).ui.recipeOptions["compress-hevc"];
  const preset = (version: number, options: object) => upgradePreset({ version, recipeId: "compress-hevc", name: "x", options }).options;

  it("a card used Smallest whatever was saved: those choices keep Smallest, in settings and presets", () => {
    for (const encoder of ["nvenc", "amf", "qsv"]) {
      expect(settings(4, { content: "video", encoder })).toEqual({ content: "video", encoder, quality: "smaller" });
      expect(preset(3, { content: "video", encoder })).toEqual({ content: "video", encoder, quality: "smaller" });
      for (const quality of ["balanced", "higher"]) expect(preset(3, { encoder, quality })).toEqual({ encoder, quality: "smaller" });
    }
  });

  it("the CPU, Custom, animation and what this version saves are not touched", () => {
    for (const quality of ["smaller", "balanced", "higher"]) expect(preset(3, { encoder: "cpu", quality })).toEqual({ encoder: "cpu", quality });
    expect(preset(3, { content: "video" })).toEqual({ content: "video" });
    expect(preset(3, { encoder: "nvenc", quality: "custom", quality_number: 30 })).toEqual({ encoder: "nvenc", quality: "custom", quality_number: 30 });
    expect(settings(4, { encoder: "nvenc" })).toEqual({ encoder: "nvenc" });
    expect(settings(SETTINGS_VERSION, { content: "video", encoder: "nvenc" })).toEqual({ content: "video", encoder: "nvenc" });
    expect(preset(PRESET_VERSION, { encoder: "nvenc", quality: "higher" })).toEqual({ encoder: "nvenc", quality: "higher" });
  });
});
