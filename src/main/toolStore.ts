// My Tools storage: one JSON file per tool in %APPDATA%\SpicySpleen\tools (like presets). A tool
// file can be shared by exporting it; imported tools always need confirming before their first run.

import * as fs from "node:fs";
import * as path from "node:path";
import { CUSTOM_TOOL_VERSION, readToolFile, validateTool, type CustomTool } from "../shared/customTools";

export class ToolStore {
  constructor(private dir: string) {}

  private file(id: string): string {
    return path.join(this.dir, `${id.replace(/[^A-Za-z0-9_-]/g, "_")}.json`);
  }

  list(): CustomTool[] {
    let files: string[] = [];
    try {
      files = fs.readdirSync(this.dir).filter((f) => f.toLowerCase().endsWith(".json"));
    } catch {
      return [];
    }
    const out: CustomTool[] = [];
    for (const f of files) {
      try {
        const raw = JSON.parse(fs.readFileSync(path.join(this.dir, f), "utf8"));
        const t = readToolFile(raw);
        // A tool keeps its own confirmation (readToolFile drops it for imports).
        if (t && typeof raw.id === "string") {
          out.push({
            ...t,
            id: raw.id,
            trustedArgs: typeof raw.trustedArgs === "string" ? raw.trustedArgs : null,
            ...(typeof raw.starter === "string" ? { starter: raw.starter } : {}),
            created: raw.created,
            modified: raw.modified,
          });
        }
      } catch {
        /* a broken tool file is ignored, not fatal */
      }
    }
    return out.sort((a, b) => a.name.localeCompare(b.name));
  }

  get(id: string): CustomTool | null {
    return this.list().find((t) => t.id === id) ?? null;
  }

  /** Saves a new or edited tool. Changing the command clears its confirmation. */
  save(input: CustomTool): { ok: true; tool: CustomTool } | { ok: false; message: string } {
    const problems = validateTool(input);
    if (problems.length) return { ok: false, message: problems.join(" ") };
    const old = input.id ? this.get(input.id) : null;
    const clash = this.list().find((t) => t.name.trim().toLowerCase() === input.name.trim().toLowerCase() && t.id !== input.id);
    if (clash) return { ok: false, message: `You already have a tool called "${clash.name}".` };
    const now = new Date().toISOString();
    const id = old?.id ?? newId();
    const sameArgs = old && JSON.stringify(old.args) === JSON.stringify(input.args);
    const tool: CustomTool = {
      ...input,
      version: CUSTOM_TOOL_VERSION,
      id,
      name: input.name.trim().slice(0, 60),
      trustedArgs: sameArgs ? old!.trustedArgs ?? null : null,
      // "Supplied with the app" stays with an edited starter (the editor does not send it).
      ...(old?.starter ? { starter: old.starter } : {}),
      created: old?.created ?? now,
      modified: now,
    };
    fs.mkdirSync(this.dir, { recursive: true });
    const target = this.file(id);
    const tmp = `${target}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(tool, null, 2) + "\n", "utf8");
    fs.renameSync(tmp, target);
    return { ok: true, tool };
  }

  /** Records that the user confirmed exactly these arguments ("Only run commands you understand or trust"). */
  trust(id: string, argsJson: string): CustomTool | null {
    const t = this.get(id);
    if (!t || JSON.stringify(t.args) !== argsJson) return null;
    const tool = { ...t, trustedArgs: argsJson };
    fs.writeFileSync(this.file(id), JSON.stringify(tool, null, 2) + "\n", "utf8");
    return tool;
  }

  /** Deletes one tool file, only ever inside the tools folder. Called when the user confirms Delete. */
  remove(id: string): void {
    const target = this.file(id);
    if (path.resolve(path.dirname(target)) === path.resolve(this.dir) && fs.existsSync(target)) fs.unlinkSync(target);
  }

  /**
   * Adds the starter tools not added before (`added` = starter ids already added once, kept in
   * settings). A deleted starter is never added again. Starters come already confirmed.
   * Returns the new list of added starter ids.
   */
  addStarters(starters: CustomTool[], added: string[]): string[] {
    const done = new Set(added);
    const have = this.list();
    for (const s of starters) {
      if (!s.starter || done.has(s.starter)) continue;
      done.add(s.starter);
      if (have.some((t) => t.starter === s.starter)) continue;
      // A tool of the user's with the same name keeps its name; the starter gets "(supplied)".
      const name = have.some((t) => t.name.trim().toLowerCase() === s.name.toLowerCase()) ? `${s.name} (supplied)` : s.name;
      const now = new Date().toISOString();
      const tool: CustomTool = { ...s, name, trustedArgs: JSON.stringify(s.args), created: now, modified: now };
      fs.mkdirSync(this.dir, { recursive: true });
      fs.writeFileSync(this.file(s.id), JSON.stringify(tool, null, 2) + "\n", "utf8");
    }
    return [...done];
  }

  /** Adds an imported tool as a new tool (never over an existing one), unconfirmed. */
  importTool(data: unknown): { ok: true; tool: CustomTool } | { ok: false; message: string } {
    const t = readToolFile(data);
    if (!t) return { ok: false, message: "That file is not a Spicy Spleen tool." };
    let name = t.name.trim() || "Imported tool";
    const names = new Set(this.list().map((x) => x.name.toLowerCase()));
    for (let n = 2; names.has(name.toLowerCase()); n++) name = `${t.name.trim()} (${n})`;
    return this.save({ ...t, id: "", name, trustedArgs: null });
  }
}

function newId(): string {
  return `t${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
}
