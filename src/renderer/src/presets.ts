// Saved presets in the window: every save, rename, colour change and delete goes through here,
// and then tells every screen that shows presets to read the list again.
//
// Why: tool screens stay mounted in the background, so a Preset dropdown loaded its list once,
// when the app started. A preset saved later (from the wizard, My Tools or another tool) was
// missing from it, and the dropdown said "Custom settings" instead of the preset's name.

import { sameOptions } from "../../recipes/options";
import type { OptionValues, Recipe } from "../../recipes/types";
import type { UserPreset } from "../../shared/ipc";
import type { RowChange } from "../../shared/commandRows";

type Result = { ok: true } | { ok: false; message: string };

const listeners = new Set<() => void>();

/** Calls `fn` whenever any preset is saved, renamed, recoloured or deleted. Returns the unsubscribe. */
export function onPresetsChanged(fn: () => void): () => void {
  listeners.add(fn);
  return () => void listeners.delete(fn);
}

function changed(): void {
  for (const fn of [...listeners]) fn();
}

export async function savePreset(recipeId: string, name: string, options: OptionValues, changes?: RowChange[]): Promise<Result> {
  const r = await window.spicy.presetSave(recipeId, name, options, changes?.length ? changes : undefined);
  if (r.ok) changed();
  return r;
}

export async function updatePreset(
  recipeId: string,
  name: string,
  change: { name?: string; color?: string | null; description?: string | null; options?: OptionValues; changes?: RowChange[] | null },
): Promise<Result> {
  const r = await window.spicy.presetUpdate(recipeId, name, change);
  if (r.ok) changed();
  return r;
}

export async function deletePreset(recipeId: string, name: string): Promise<void> {
  await window.spicy.presetDelete(recipeId, name);
  changed();
}

export const listPresets = (recipeId: string): Promise<UserPreset[]> => window.spicy.presetsList(recipeId);
export const listAllPresets = (): Promise<UserPreset[]> => window.spicy.presetsAll();

export interface PresetEntry {
  /** "b:…" for a built-in preset, "u:<name>" for one of the user's own. */
  key: string;
  name: string;
  options: OptionValues;
  user: boolean;
}

/**
 * The Preset row only where it helps (docs/31 #2): a tool with one setting or none (Advanced not counted) has nothing
 * worth saving. With a preset of the user's own saved for it, the row stays.
 */
export function showsPresetRow(recipe: Recipe, ownPresets: number): boolean {
  return ownPresets > 0 || recipe.options.filter((o) => !o.advanced).length > 1;
}

/** The dropdown key of one of the user's presets. */
export const userPresetKey = (name: string) => `u:${name}`;

/**
 * Which preset the dropdown shows for these settings. Several presets can hold the same settings
 * (e.g. a saved "Animation, smallest" and the built-in "Animation · recommended"):
 * the one just picked (dropdown, My Tools card, Start or the wizard's save) wins while it still
 * matches; otherwise the user's own preset before a built-in. No match → undefined ("Custom settings").
 */
export function choosePreset(recipe: Recipe, entries: PresetEntry[], chosen: OptionValues, picked: string | null): PresetEntry | undefined {
  const matching = entries.filter((e) => sameOptions(recipe, e.options, chosen));
  return matching.find((e) => e.key === picked) ?? matching.find((e) => e.user) ?? matching[0];
}

/**
 * The user's own preset the settings were changed away from: it was picked (dropdown, My Tools,
 * Start, wizard) and the settings no longer match it or any other preset. The Preset row then
 * offers "Update" and "Save as new". Built-in presets are never returned: they can't be updated.
 */
export function editedPreset(recipe: Recipe, entries: PresetEntry[], chosen: OptionValues, picked: string | null): PresetEntry | undefined {
  if (choosePreset(recipe, entries, chosen, picked)) return undefined;
  return entries.find((e) => e.user && e.key === picked);
}
