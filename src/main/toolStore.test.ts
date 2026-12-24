import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { isTrusted, type CustomTool } from "../shared/customTools";
import { ToolStore } from "./toolStore";

const dirs: string[] = [];
const store = () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), "spicy-tools-"));
  dirs.push(d);
  return new ToolStore(path.join(d, "tools"));
};
afterEach(() => dirs.splice(0).forEach((d) => fs.rmSync(d, { recursive: true, force: true })));

const draft = (over: Partial<CustomTool> = {}): CustomTool => ({
  version: 1,
  id: "",
  name: "Deinterlace fix",
  description: "",
  notes: "",
  color: "blue",
  args: ["-i", "{input}", "-vf", "yadif", "{output}"],
  outputExt: "mp4",
  ...over,
});

describe("My Tools storage", () => {
  it("saves, confirms, and a changed command needs confirming again", () => {
    const s = store();
    const saved = s.save(draft());
    if (!saved.ok) throw new Error(saved.message);
    expect(s.list()).toHaveLength(1);
    expect(isTrusted(s.trust(saved.tool.id, JSON.stringify(saved.tool.args))!)).toBe(true);
    // Notes only: still confirmed.
    s.save({ ...s.get(saved.tool.id)!, notes: "for old VHS rips" });
    expect(isTrusted(s.get(saved.tool.id)!)).toBe(true);
    // A different command: not confirmed any more.
    s.save({ ...s.get(saved.tool.id)!, args: ["-i", "{input}", "-vf", "bwdif", "{output}"] });
    expect(isTrusted(s.get(saved.tool.id)!)).toBe(false);
    // The window cannot confirm arguments other than the saved ones.
    expect(s.trust(saved.tool.id, JSON.stringify(["-i", "{input}", "{output}"]))).toBeNull();
  });

  it("refuses bad tools and duplicate names; imports become new, unconfirmed tools", () => {
    const s = store();
    expect(s.save(draft({ args: ["-i", "{input}", "-y", "{output}"] })).ok).toBe(false);
    const first = s.save(draft());
    expect(first.ok).toBe(true);
    expect(s.save(draft()).ok).toBe(false); // same name
    const imp = s.importTool({ ...draft(), id: first.ok ? first.tool.id : "x", trustedArgs: JSON.stringify(draft().args) });
    if (!imp.ok) throw new Error(imp.message);
    expect(imp.tool.name).toBe("Deinterlace fix (2)");
    expect(imp.tool.id).not.toBe(first.ok && first.tool.id);
    expect(isTrusted(imp.tool)).toBe(false);
    s.remove(imp.tool.id);
    expect(s.list()).toHaveLength(1);
  });
});
