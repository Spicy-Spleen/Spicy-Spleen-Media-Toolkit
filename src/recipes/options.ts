// Helpers for option values, shared by the UI and the queue.

import { ENCODER_IDS, type MultiOption, type NumberOption, type OptionValue, type OptionValues, type Recipe, type RecipeOption } from "./types";

/**
 * Fills every option the user has not set (or set to something no longer valid) with its default.
 * Computed defaults (defaultFrom) are filled last, from the other resolved values.
 */
export function resolveOptions(recipe: Recipe, chosen: OptionValues): OptionValues {
  const out: OptionValues = {};
  for (const opt of recipe.options) {
    const v = chosen[opt.id];
    if (v !== undefined && isValid(opt, v)) out[opt.id] = opt.type === "multi" ? joinTicked(opt, ticked(v)) : v;
    else if (opt.type !== "number") out[opt.id] = Array.isArray(opt.default) ? [...opt.default] : opt.default;
    else if (opt.default !== undefined) out[opt.id] = opt.default;
  }
  // A starting choice that depends on the others (only where the user hasn't chosen), and a choice that is
  // unavailable with the other options falls back to its default.
  for (const opt of recipe.options) {
    if (opt.type !== "choice") continue;
    if (opt.defaultFrom && out[opt.id] !== chosen[opt.id]) out[opt.id] = opt.defaultFrom(out);
    if (opt.unavailable?.(String(out[opt.id]), out)) out[opt.id] = opt.defaultFrom?.(out) ?? opt.default;
  }
  for (const opt of recipe.options) {
    if (opt.type === "number" && out[opt.id] === undefined && opt.defaultFrom) out[opt.id] = opt.defaultFrom(out);
  }
  return out;
}

/**
 * True when two sets of choices give the same settings once defaults are filled in. The Preset
 * dropdown uses it to show a preset's name (and "Custom settings" when nothing matches).
 */
export function sameOptions(recipe: Recipe, a: OptionValues, b: OptionValues): boolean {
  return JSON.stringify(resolveOptions(recipe, a)) === JSON.stringify(resolveOptions(recipe, b));
}

/** The ticked ids of a tick-box option's value ("android,radio"). */
export const ticked = (v: unknown): string[] => (typeof v === "string" ? v.split(",").filter(Boolean) : []);
/** The value for these ticked ids, always in the list's own order. */
export const joinTicked = (opt: MultiOption, ids: string[]): string => opt.choices.map(([c]) => c).filter((c) => ids.includes(c)).join(",");
/** A tool with tick boxes (each ticked choice makes its own file), or undefined. */
export const multiOption = (recipe: Recipe): MultiOption | undefined => recipe.options.find((o) => o.type === "multi");

function isValid(opt: RecipeOption, v: unknown): boolean {
  switch (opt.type) {
    case "choice":
      return typeof v === "string" && opt.choices.some(([c]) => c === v);
    case "multi":
      return typeof v === "string" && ticked(v).every((id) => opt.choices.some(([c]) => c === id));
    case "number":
      return typeof v === "number" && Number.isFinite(v) && v >= opt.min && v <= opt.max;
    case "toggle":
      return typeof v === "boolean";
    case "encoder":
      return typeof v === "string" && (ENCODER_IDS as string[]).includes(v);
    case "trackList":
      return Array.isArray(v) && v.every((n) => Number.isInteger(n) && n >= 0);
  }
}

/**
 * Applies one change the way the UI should: editing a number that `overrides` another option
 * switches that option (e.g. Quality → Custom); picking a normal value for that option, or
 * changing an option in `resetOn`, clears the number so it follows its table default again.
 * Picking the overriding value itself (Custom) keeps the number of the step chosen before.
 */
export function applyChange(recipe: Recipe, chosen: OptionValues, id: string, value: OptionValue): OptionValues {
  const next: OptionValues = { ...chosen, [id]: value };
  for (const opt of recipe.options) {
    if (opt.type !== "number" || !opt.overrides) continue;
    const ov = opt.overrides;
    if (opt.id === id) next[ov.option] = ov.value;
    // Choosing Custom itself: the number starts at the step chosen before, not at the default step (docs/34).
    else if (ov.option === id && value === ov.value) next[opt.id] = chosen[opt.id] ?? resolveOptions(recipe, chosen)[opt.id];
    else if (ov.option === id && value !== ov.value) delete next[opt.id];
    else if (ov.resetOn?.includes(id)) {
      delete next[opt.id];
      if (next[ov.option] === ov.value) delete next[ov.option];
    }
  }
  return next;
}

/** The options the UI should show right now (showIf). */
export function visibleOptions(recipe: Recipe, resolved: OptionValues): RecipeOption[] {
  return recipe.options.filter((o) => !o.showIf || o.showIf(resolved));
}

/** The number that stands in for this option's steps right now (Quality on Custom → its quality number), shown right under it. */
export function numberUnder(recipe: Recipe, resolved: OptionValues, option: RecipeOption): NumberOption | undefined {
  return recipe.options.find((o): o is NumberOption => o.type === "number" && o.overrides?.option === option.id && resolved[option.id] === o.overrides.value);
}
