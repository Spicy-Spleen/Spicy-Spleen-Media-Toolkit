// The "poop" bug (polish round, stage 1): a preset saved in the wizard showed "Custom settings"
// in the tool's Preset dropdown. Tool screens stay mounted, so the dropdown had read its list once,
// before the preset existed. Every save now tells the open screens to read the list again.

import { afterEach, describe, expect, it } from "vitest";
import { getRecipe, RECIPES } from "../../recipes";
import { sameOptions } from "../../recipes/options";
import type { OptionValues } from "../../recipes/types";
import type { UserPreset } from "../../shared/ipc";
import { parseProbe } from "../../shared/probe";
import { wizardStep, type WizardContext, type WizardResult } from "../../shared/wizard";
import { choosePreset, deletePreset, editedPreset, listPresets, onPresetsChanged, savePreset, showsPresetRow, updatePreset, userPresetKey, type PresetEntry } from "./presets";

/** A stand-in for the main process's preset store. */
function fakeStore() {
  const presets: UserPreset[] = [];
  (globalThis as unknown as { window: unknown }).window = {
    spicy: {
      presetsList: async (id: string) => presets.filter((p) => p.recipeId === id),
      presetSave: async (recipeId: string, name: string, options: OptionValues) => {
        presets.push({ recipeId, name, options, file: `${recipeId}_${name}.json` });
        return { ok: true };
      },
      presetUpdate: async (recipeId: string, name: string, change: { name?: string; color?: string; options?: OptionValues }) => {
        const p = presets.find((x) => x.recipeId === recipeId && x.name === name);
        if (!p) return { ok: false, message: "gone" };
        if (change.name) p.name = change.name;
        if (change.color) p.color = change.color;
        if (change.options) p.options = change.options;
        return { ok: true };
      },
      presetDelete: async (recipeId: string, name: string) => {
        const i = presets.findIndex((x) => x.recipeId === recipeId && x.name === name);
        if (i >= 0) presets.splice(i, 1);
      },
    },
  };
}
afterEach(() => delete (globalThis as { window?: unknown }).window);

/** What a Preset dropdown shows for these options: the matching preset's name, or "Custom settings". */
const dropdownLabel = (recipeId: string, list: UserPreset[], chosen: OptionValues) =>
  list.find((p) => sameOptions(getRecipe(recipeId)!, p.options, chosen))?.name ?? "Custom settings";

const flush = () => new Promise((r) => setTimeout(r, 0));

describe("presets in the window", () => {
  it("a dropdown opened before the wizard saved a preset shows that preset's name", async () => {
    fakeStore();
    // The Stream Deck screensaver tab was mounted at start-up and read its (empty) list.
    let list = await listPresets("deck-screensaver");
    const stop = onPresetsChanged(() => void listPresets("deck-screensaver").then((l) => (list = l)));

    // The wizard: 15-key → screensaver, saved as "poop", then Open.
    const step = wizardStep({ goal: "deck", device: "15", make: "screensaver" }, { gpus: [], probes: [] });
    if (step.kind !== "result") throw new Error("expected a result");
    expect((await savePreset(step.result.recipeId, "poop", step.result.options)).ok).toBe(true);
    await flush();
    expect(dropdownLabel("deck-screensaver", list, step.result.options)).toBe("poop");

    // Renaming and deleting (My Tools) reach the dropdown too.
    await updatePreset("deck-screensaver", "poop", { name: "Screensaver for my desk" });
    await flush();
    expect(dropdownLabel("deck-screensaver", list, step.result.options)).toBe("Screensaver for my desk");
    await deletePreset("deck-screensaver", "Screensaver for my desk");
    await flush();
    expect(dropdownLabel("deck-screensaver", list, step.result.options)).toBe("Custom settings");

    stop();
    await savePreset("deck-screensaver", "after", {});
    await flush();
    expect(list).toEqual([]); // unsubscribed: no more reloads
  });

  it("shows the picked preset by name when a built-in holds the same settings", () => {
    // Stage 1 follow-up: "Animated Alex test" (animation, smallest) opened from My Tools showed
    // "Animation · recommended", the first preset with the same settings.
    const shrink = getRecipe("compress-hevc")!;
    const builtIn: PresetEntry = { key: "b:cartoon", name: "Animation · recommended", options: { content: "cartoon" }, user: false };
    const alex: PresetEntry = { key: userPresetKey("Animated Alex test"), name: "Animated Alex test", options: { content: "cartoon", quality: "smaller", encoder: "cpu" }, user: true };
    const other: PresetEntry = { key: userPresetKey("Cartoons"), name: "Cartoons", options: { content: "cartoon" }, user: true };
    const entries = [builtIn, other, alex];
    const opened = { ...alex.options };

    // Opened from My Tools, Start or the wizard (picked), or chosen in the dropdown: that one, by name.
    expect(choosePreset(shrink, entries, opened, alex.key)?.name).toBe("Animated Alex test");
    expect(choosePreset(shrink, entries, opened, other.key)?.name).toBe("Cartoons");
    // Picking the built-in in the dropdown shows the built-in.
    expect(choosePreset(shrink, entries, opened, builtIn.key)?.name).toBe("Animation · recommended");
    // Nothing picked (e.g. remembered settings at start-up): the user's own preset before a built-in.
    expect(choosePreset(shrink, [builtIn, alex], opened, null)?.name).toBe("Animated Alex test");
    // A picked preset that no longer matches (or was renamed away) falls back the same way.
    expect(choosePreset(shrink, [builtIn, alex], opened, userPresetKey("gone"))?.name).toBe("Animated Alex test");
    // Change a setting: "Custom settings" (no match), even with the preset picked.
    expect(choosePreset(shrink, entries, { ...opened, content: "video" }, alex.key)).toBeUndefined();
  });

  it("offers Update / Save as new when my picked preset is changed, and Update keeps name and colour", async () => {
    fakeStore();
    const shrink = getRecipe("compress-hevc")!;
    const builtIn: PresetEntry = { key: "b:cartoon", name: "Animation · recommended", options: { content: "cartoon" }, user: false };
    await savePreset("compress-hevc", "Alex", { content: "cartoon", quality: "smaller" });
    await updatePreset("compress-hevc", "Alex", { color: "green" });
    const entriesNow = async (): Promise<PresetEntry[]> => [
      builtIn,
      ...(await listPresets("compress-hevc")).map((p) => ({ key: userPresetKey(p.name), name: p.name, options: p.options, user: true })),
    ];
    const alex = userPresetKey("Alex");
    const changed = { content: "cartoon", quality: "higher" };

    // Picked and unchanged: shown by name, nothing to update.
    expect(editedPreset(shrink, await entriesNow(), { content: "cartoon", quality: "smaller" }, alex)).toBeUndefined();
    // Changed: Update / Save as new are offered for "Alex".
    expect(editedPreset(shrink, await entriesNow(), changed, alex)?.name).toBe("Alex");
    // A built-in that was changed can't be updated (only Save…).
    expect(editedPreset(shrink, await entriesNow(), changed, "b:cartoon")).toBeUndefined();
    // Nothing picked: plain Custom settings.
    expect(editedPreset(shrink, await entriesNow(), changed, null)).toBeUndefined();

    // Update: the preset now holds the new settings, keeps its name and colour, and is shown again.
    expect((await updatePreset("compress-hevc", "Alex", { options: changed })).ok).toBe(true);
    const after = await listPresets("compress-hevc");
    expect(after).toHaveLength(1);
    expect(after[0]).toMatchObject({ name: "Alex", color: "green", options: changed });
    expect(choosePreset(shrink, await entriesNow(), changed, alex)?.name).toBe("Alex");
    expect(editedPreset(shrink, await entriesNow(), changed, alex)).toBeUndefined();
  });

  it("Save as new keeps the original, and choosing the original again restores its settings", async () => {
    fakeStore();
    const shrink = getRecipe("compress-hevc")!;
    await savePreset("compress-hevc", "Alex", { content: "cartoon", quality: "smaller" });
    const changed = { content: "cartoon", quality: "higher" };
    expect((await savePreset("compress-hevc", "Alex, best", changed)).ok).toBe(true);

    const list = await listPresets("compress-hevc");
    const entries = list.map((p) => ({ key: userPresetKey(p.name), name: p.name, options: p.options, user: true }));
    expect(list.find((p) => p.name === "Alex")?.options).toEqual({ content: "cartoon", quality: "smaller" });
    // The new one is picked and shown by name.
    expect(choosePreset(shrink, entries, changed, userPresetKey("Alex, best"))?.name).toBe("Alex, best");
    // Choosing "Alex" in the dropdown applies its saved options, which match it again.
    const alex = entries.find((e) => e.name === "Alex")!;
    expect(choosePreset(shrink, entries, { ...alex.options }, alex.key)?.name).toBe("Alex");
  });

  it("every wizard result, saved as a preset, matches the settings the tool opens with", () => {
    const tracks = parseProbe({
      streams: [
        { codec_type: "video", codec_name: "h264" },
        { codec_type: "audio", codec_name: "aac", tags: { language: "jpn" } },
        { codec_type: "audio", codec_name: "aac", tags: { language: "eng" } },
        { codec_type: "subtitle", codec_name: "ass", tags: { language: "eng" } },
      ],
    });
    const ctx: WizardContext = { gpus: ["nvenc"], probes: [tracks] };
    // Every path through the wizard.
    const results: WizardResult[] = [];
    const visit = (answers: Record<string, string>) => {
      const step = wizardStep(answers, ctx);
      if (step.kind === "result") results.push(step.result);
      if (step.kind !== "question") return;
      for (const a of step.question.answers) visit({ ...answers, [step.question.id]: a.value });
    };
    visit({});
    expect(results.length).toBeGreaterThan(20);
    for (const r of results) {
      const recipe = getRecipe(r.recipeId)!;
      expect(RECIPES).toContain(recipe);
      // The preset holds r.options; the tool opens with a copy of r.options (the hand-off).
      expect(sameOptions(recipe, r.options, { ...r.options })).toBe(true);
      // And it is told apart from the tool's plain defaults when it differs from them.
      if (!sameOptions(recipe, r.options, {})) expect(dropdownLabel(r.recipeId, [{ recipeId: r.recipeId, name: "p", options: r.options, file: "" }], {})).toBe("Custom settings");
    }
  });
});

// docs/27 #4: every built-in tool's Preset list has "Recommended settings" (its defaults).
const RECOMMENDED: PresetEntry = { key: "b:recommended", name: "Recommended settings", options: {}, user: false };

describe("Recommended settings", () => {
  const recipe = getRecipe("audio-extract")!;
  it("shows whenever the settings equal the tool's defaults (also when saved explicitly)", () => {
    expect(choosePreset(recipe, [RECOMMENDED], {}, null)?.name).toBe("Recommended settings");
    const defaults = Object.fromEntries(recipe.options.map((o) => [o.id, o.default]));
    expect(choosePreset(recipe, [RECOMMENDED], defaults, null)?.name).toBe("Recommended settings");
  });
  it("a changed setting is Custom settings (no match)", () => {
    expect(choosePreset(recipe, [RECOMMENDED], { aboveSource: true }, null)).toBeUndefined();
  });
  it("the user's own preset with the same settings still wins", () => {
    const mine: PresetEntry = { key: userPresetKey("Mine"), name: "Mine", options: {}, user: true };
    expect(choosePreset(recipe, [RECOMMENDED, mine], {}, null)?.name).toBe("Mine");
    expect(choosePreset(recipe, [RECOMMENDED, mine], {}, RECOMMENDED.key)?.name).toBe("Recommended settings");
  });
});

describe("The Preset row only where it helps (docs/31 #2)", () => {
  const hidden = RECIPES.filter((r) => !r.hidden && r.options.length > 0 && !showsPresetRow(r, 0)).map((r) => r.id);
  it("hidden in the tools with one setting (Advanced not counted)", () => {
    expect(hidden).toEqual(["audio-normalize", "audio-repair-stereo", "change-container", "deck-slice-keys", "alpha-prores"]);
  });
  it("stays with more settings, also when some show only for one choice", () => {
    for (const id of ["compress-hevc", "publish-upload", "convert-images", "webp-loop-count"]) expect(showsPresetRow(getRecipe(id)!, 0), id).toBe(true);
  });
  it("stays when the user has a preset saved for the tool", () => {
    for (const id of hidden) expect(showsPresetRow(getRecipe(id)!, 1), id).toBe(true);
  });
});
