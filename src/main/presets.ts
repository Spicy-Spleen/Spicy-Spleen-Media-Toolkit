// User presets (spec section 5): a JSON file holding a recipe id, a name and option values,
// stored in %APPDATA%\SpicySpleen\presets. A preset can be shared by copying its file.

import * as fs from "node:fs";
import * as path from "node:path";
import type { OptionValues } from "../recipes/types";
import type { UserPreset } from "../shared/ipc";
import type { RowChange } from "../shared/commandRows";
import { PRESET_VERSION, upgradePreset } from "./migrate";
import type { StarterPreset } from "../shared/starterTools";

/** A preset card's description: one line, at most this long (the same as a tool's). */
export const PRESET_DESCRIPTION_MAX = 200;
const cleanDescription = (d: string) => d.replace(/\s+/g, " ").trim().slice(0, PRESET_DESCRIPTION_MAX);

export class PresetStore {
  constructor(private dir: string) {}

  /** One tool's presets, sorted by name. */
  list(recipeId: string): UserPreset[] {
    return this.listAll().filter((p) => p.recipeId === recipeId);
  }

  /** Every tool's presets (for My Tools and Start), sorted by name. */
  listAll(): UserPreset[] {
    let files: string[] = [];
    try {
      files = fs.readdirSync(this.dir).filter((f) => f.toLowerCase().endsWith(".json"));
    } catch {
      return [];
    }
    const out: UserPreset[] = [];
    for (const f of files) {
      try {
        const data = upgradePreset(JSON.parse(fs.readFileSync(path.join(this.dir, f), "utf8")));
        if (typeof data?.recipeId === "string" && typeof data.name === "string" && typeof data.options === "object" && data.options !== null) {
          const color = typeof data.color === "string" ? data.color : undefined;
          const changes = Array.isArray(data.changes) && data.changes.length ? (data.changes as RowChange[]) : undefined;
          const description = typeof data.description === "string" && data.description.trim() ? data.description : undefined;
          const starter = typeof data.starter === "string" ? data.starter : undefined;
          out.push({
            recipeId: data.recipeId,
            name: data.name,
            options: data.options as OptionValues,
            file: f,
            ...(color ? { color } : {}),
            ...(description ? { description } : {}),
            ...(starter ? { starter } : {}),
            ...(changes ? { changes } : {}),
          });
        }
      } catch {
        /* a broken preset file is ignored, not fatal */
      }
    }
    return out.sort((a, b) => a.name.localeCompare(b.name));
  }

  /** Saves a new preset. Refuses a name already used, so an existing preset is never replaced. */
  save(
    recipeId: string,
    name: string,
    options: OptionValues,
    changes?: RowChange[],
    extra: { color?: string; description?: string; starter?: string } = {},
  ): { ok: true } | { ok: false; message: string } {
    const clean = name.trim().slice(0, 60);
    if (!clean) return { ok: false, message: "Give the preset a name." };
    if (this.list(recipeId).some((p) => p.name.toLowerCase() === clean.toLowerCase())) {
      return { ok: false, message: `A preset called "${clean}" already exists.` };
    }
    fs.mkdirSync(this.dir, { recursive: true });
    const base = `${recipeId}_${clean.replace(/[<>:"/\\|?*\u0000-\u001f]/g, "_")}`;
    let file = `${base}.json`;
    for (let n = 2; fs.existsSync(path.join(this.dir, file)); n++) file = `${base} (${n}).json`;
    const description = extra.description ? cleanDescription(extra.description) : "";
    const data = {
      version: PRESET_VERSION,
      recipeId,
      name: clean,
      options,
      ...(changes?.length ? { changes } : {}),
      ...(extra.color ? { color: extra.color } : {}),
      ...(description ? { description } : {}),
      ...(extra.starter ? { starter: extra.starter } : {}),
    };
    fs.writeFileSync(path.join(this.dir, file), JSON.stringify(data, null, 2) + "\n", "utf8");
    return { ok: true };
  }

  /**
   * Ready-made example presets (docs/26 E), like the starter tools: each is added once, the first time an app version
   * that has it starts. A deleted one never comes back, and nothing of the user's is replaced: when the user already
   * has a preset with that name for that tool, the example is left out (and never added later). Returns the ids
   * handled so far (to remember in settings.json "startersAdded").
   */
  addStarters(starters: StarterPreset[], added: string[]): string[] {
    const done = new Set(added);
    for (const s of starters) {
      if (done.has(s.starter)) continue;
      done.add(s.starter);
      this.save(s.recipeId, s.name, s.options, undefined, { color: s.color, description: s.description, starter: s.starter });
    }
    return [...done];
  }

  /**
   * Renames a preset, sets its colour (My Tools) and/or replaces its settings (a tool's "Update").
   * The file keeps its name; whatever is not in `change` is kept. A new name already used by
   * another preset of the same tool is refused.
   */
  update(
    recipeId: string,
    name: string,
    change: { name?: string; color?: string | null; description?: string | null; options?: OptionValues; changes?: RowChange[] | null },
  ): { ok: true } | { ok: false; message: string } {
    const p = this.list(recipeId).find((x) => x.name === name);
    if (!p) return { ok: false, message: `The preset "${name}" no longer exists.` };
    const target = this.fileOf(p);
    if (!target) return { ok: false, message: "That preset file is outside the presets folder." };
    const data = JSON.parse(fs.readFileSync(target, "utf8")) as Record<string, unknown>;
    if (change.name !== undefined) {
      const clean = change.name.trim().slice(0, 60);
      if (!clean) return { ok: false, message: "Give the preset a name." };
      if (this.list(recipeId).some((x) => x.name !== name && x.name.toLowerCase() === clean.toLowerCase())) {
        return { ok: false, message: `A preset called "${clean}" already exists.` };
      }
      data.name = clean;
    }
    if (change.color === null) delete data.color;
    else if (change.color !== undefined) data.color = change.color;
    // An empty description removes it (the card then says what it opens, as before).
    if (change.description !== undefined) {
      const d = change.description === null ? "" : cleanDescription(change.description);
      if (d) data.description = d;
      else delete data.description;
    }
    // Advanced changes: an empty list or null removes them (the card is then as before).
    if (change.changes === null || (change.changes && change.changes.length === 0)) delete data.changes;
    else if (change.changes !== undefined) data.changes = change.changes;
    if (change.options !== undefined) {
      // New settings come from this version of the app, so the file is now this version's format.
      data.options = change.options;
      data.version = PRESET_VERSION;
    }
    fs.writeFileSync(target, JSON.stringify(data, null, 2) + "\n", "utf8");
    return { ok: true };
  }

  private fileOf(p: UserPreset): string | null {
    const target = path.join(this.dir, path.basename(p.file));
    return path.resolve(path.dirname(target)) === path.resolve(this.dir) ? target : null;
  }

  /** Deletes one preset file, only ever inside the presets folder. Called when the user clicks Delete. */
  remove(recipeId: string, name: string): void {
    const p = this.list(recipeId).find((x) => x.name === name);
    if (!p) return;
    const target = this.fileOf(p);
    if (target) fs.unlinkSync(target);
  }
}
