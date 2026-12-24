// File-format versions for settings.json and preset files, and the upgrades between them.
// Every file the app writes carries "version". When loading an older file, the upgrade steps
// below run in order. A file from a NEWER app version is read as-is and never rewritten in a
// way that drops what this version doesn't understand (unknown fields are kept).
//
// History:
//   0 (no "version" field) — Milestones 0-1. Shrink's quality number was stored as "crf".
//   1 — Milestone 2. "crf" became "quality_number" (it is CQ/QP for GPU encoders).
//   2 — Milestone 4. A tool's name pattern is only saved when the user changed it; patterns that
//       were just a tool's default are dropped, so a changed default reaches everyone
//       (Rebuild's default became {prefix}_rebuilt.{ext}).
//   3 (settings) / 2 (presets) — docs/26 C. Prepare for Upload's default became "general" (Plays anywhere). Its
//       saved choices without a target (or with the old "elgato") had YouTube, so they get target "youtube".
//   4 (settings) / 3 (presets) — docs/34 C3. Shrink's starting quality for live action became Balanced. Live action
//       saved without a quality had Smallest, so it gets quality "smaller".
//   5 (settings) / 4 (presets) — docs/35. Balanced and Highest work on graphics cards. Until then a card always used
//       Smallest there, whatever was saved, so those saved choices get quality "smaller" (Custom stays).

import { getRecipe } from "../recipes";
import type { OptionValues } from "../recipes/types";
import { DEFAULT_PATTERN } from "../shared/output";

export const SETTINGS_VERSION = 5;
export const PRESET_VERSION = 4;

/** docs/26 C: saved Prepare for Upload choices from before keep YouTube, the default they were made with. */
function keepOldUploadTarget(recipeId: string, o: OptionValues): OptionValues {
  return recipeId === "publish-upload" && (o.target === undefined || o.target === "elgato") ? { ...o, target: "youtube" } : o;
}

/** docs/34 C3: live action saved in Shrink without a quality keeps Smallest, the default it was made with. */
function keepOldShrinkQuality(recipeId: string, o: OptionValues): OptionValues {
  return recipeId === "compress-hevc" && o.content === "video" && o.quality === undefined ? { ...o, quality: "smaller" } : o;
}

/** docs/35: Shrink choices saved with a graphics card showed and used Smallest, unless Custom; they keep it. */
function keepOldGpuQuality(recipeId: string, o: OptionValues): OptionValues {
  const gpu = o.encoder === "nvenc" || o.encoder === "amf" || o.encoder === "qsv";
  if (recipeId !== "compress-hevc" || !gpu) return o;
  return o.quality === "balanced" || o.quality === "higher" || (o.quality === undefined && o.content === "video") ? { ...o, quality: "smaller" } : o;
}

/** Defaults tools had before; a saved pattern equal to one of these was never the user's choice. */
const OLD_DEFAULT_PATTERNS: Record<string, string[]> = { "webp-rebuild": ["{prefix}.{ext}"] };

/** Upgrades one tool's saved option values from `from` to the current version. */
export function upgradeOptions(recipeId: string, options: OptionValues, from: number): OptionValues {
  let o = { ...options };
  if (from < 1 && recipeId === "compress-hevc" && "crf" in o) {
    const { crf, ...rest } = o;
    o = { ...rest, quality_number: crf };
  }
  return o;
}

function versionOf(data: Record<string, unknown>): number {
  return typeof data.version === "number" && Number.isInteger(data.version) ? data.version : 0;
}

type Outputs = Record<string, Record<string, unknown>>;

/** Upgrades a parsed settings.json object. */
export function upgradeSettings(data: Record<string, unknown>): Record<string, unknown> {
  const from = versionOf(data);
  if (from >= SETTINGS_VERSION) return data;
  const out: Record<string, unknown> = { ...data, version: SETTINGS_VERSION };
  const ui = data.ui as { recipeOptions?: Record<string, OptionValues>; outputs?: Outputs } | undefined;
  if (!ui) return out;
  const next: Record<string, unknown> = { ...ui };
  if (ui.recipeOptions) {
    const upgraded: Record<string, OptionValues> = {};
    for (const [id, opts] of Object.entries(ui.recipeOptions)) {
      upgraded[id] = upgradeOptions(id, opts, from);
      if (from < 3) upgraded[id] = keepOldUploadTarget(id, upgraded[id]);
      if (from < 4) upgraded[id] = keepOldShrinkQuality(id, upgraded[id]);
      if (from < 5) upgraded[id] = keepOldGpuQuality(id, upgraded[id]);
    }
    next.recipeOptions = upgraded;
  }
  if (from < 2 && ui.outputs) {
    const outputs: Outputs = {};
    for (const [id, o] of Object.entries(ui.outputs)) {
      const defaults = [getRecipe(id)?.defaultPattern ?? DEFAULT_PATTERN, ...(OLD_DEFAULT_PATTERNS[id] ?? [])];
      const { pattern, ...rest } = o;
      outputs[id] = typeof pattern === "string" && !defaults.includes(pattern) ? o : rest;
    }
    next.outputs = outputs;
  }
  out.ui = next;
  return out;
}

/** Upgrades a parsed preset file object. */
export function upgradePreset(data: Record<string, unknown>): Record<string, unknown> {
  const from = versionOf(data);
  if (from >= PRESET_VERSION) return data;
  const recipeId = String(data.recipeId);
  let options = upgradeOptions(recipeId, (data.options ?? {}) as OptionValues, from);
  if (from < 2) options = keepOldUploadTarget(recipeId, options);
  if (from < 3) options = keepOldShrinkQuality(recipeId, options);
  if (from < 4) options = keepOldGpuQuality(recipeId, options);
  return { ...data, version: PRESET_VERSION, options };
}
