// Starter tools in My Tools. Elgato Marketplace (moved out of Publish) must still be the encode of
// SPS_Elgato_Marketplace_Video_Converter.bat exactly, without its -y.

import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { batFfmpegArgs, IN } from "../../test/batArgs";
import { ToolStore } from "../main/toolStore";
import { buildWithChanges } from "./cardChanges";
import { buildCustomJob, customRecipe, isTrusted, TOOL_COLORS, validateTool } from "./customTools";
import { shortSideFilter } from "./fitPicture";
import { parseProbe } from "./probe";
import { STARTER_PRESETS, STARTER_TOOLS } from "./starterTools";
import { PresetStore } from "../main/presets";
import { getRecipe } from "../recipes";
import { resolveOptions } from "../recipes/options";

const engineFlags = new Set(["-hide_banner", "-n"]);
const elgato = STARTER_TOOLS.find((t) => t.starter === "elgato-marketplace")!;

describe("Starter tool: Elgato Marketplace", () => {
  it("= SPS_Elgato_Marketplace_Video_Converter.bat (without its -y)", () => {
    const b = batFfmpegArgs("SPS_Elgato_Marketplace_Video_Converter.bat");
    expect(b.hadOverwriteFlag).toBe(true);
    expect(buildCustomJob(elgato, IN).args).toEqual(b.args.filter((a) => !engineFlags.has(a)));
    expect(elgato.outputExt).toBe("mp4");
  });

  it("is a valid tool, already confirmed, and says it does not run the rules check", () => {
    expect(validateTool(elgato)).toEqual([]);
    expect(isTrusted(elgato)).toBe(true);
    expect(elgato.description).toContain("Does not check the result against the Marketplace rules");
  });
});

const dirs: string[] = [];
afterEach(() => dirs.splice(0).forEach((d) => fs.rmSync(d, { recursive: true, force: true })));
const store = () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), "spicy-starters-"));
  dirs.push(d);
  return new ToolStore(path.join(d, "tools"));
};

describe("Adding starter tools", () => {
  it("adds each starter once, confirmed and marked as supplied", () => {
    const s = store();
    const added = s.addStarters(STARTER_TOOLS, []);
    expect(added).toEqual(["elgato-marketplace", "webm-vp9", "vertical-shorts", "short-gif", "make-1080p", "even-loudness"]);
    const t = s.list().find((x) => x.starter === "elgato-marketplace")!;
    expect(isTrusted(t)).toBe(true);
    // Starting again adds nothing new.
    expect(s.addStarters(STARTER_TOOLS, added)).toEqual(added);
    expect(s.list()).toHaveLength(6);
  });

  it("a deleted starter is not added again", () => {
    const s = store();
    const added = s.addStarters(STARTER_TOOLS, []);
    for (const t of s.list()) s.remove(t.id);
    s.addStarters(STARTER_TOOLS, added);
    expect(s.list()).toHaveLength(0);
  });

  it("can be edited: stays marked as supplied; a changed command needs confirming", () => {
    const s = store();
    s.addStarters(STARTER_TOOLS, []);
    const t = s.list().find((x) => x.starter === "elgato-marketplace")!;
    // The editor sends the tool without its starter mark.
    const { starter: _s, ...edited } = t;
    const r = s.save({ ...edited, notes: "my notes" });
    expect(r.ok && r.tool.starter).toBe("elgato-marketplace");
    expect(isTrusted(s.get(t.id)!)).toBe(true);
    s.save({ ...edited, args: t.args.map((a) => (a === "18" ? "20" : a)) });
    expect(isTrusted(s.get(t.id)!)).toBe(false);
    expect(s.get(t.id)!.starter).toBe("elgato-marketplace");
  });

  it("a user's tool with the same name is left alone", () => {
    const s = store();
    s.save({ ...elgato, id: "", starter: undefined, trustedArgs: null });
    s.addStarters(STARTER_TOOLS, []);
    expect(s.list().map((t) => t.name).sort()).toEqual([
      "Elgato Marketplace video", "Elgato Marketplace video (supplied)", "Even out a video's loudness", "Make a WebM (VP9)", "Make it 1080p",
      "Short GIF", "Vertical video for Shorts",
    ]);
  });
});

// docs/26 E: ready-made examples in Command Builder.
describe("docs/26 E: ready-made examples", () => {
  const webm = STARTER_TOOLS.find((t) => t.starter === "webm-vp9")!;
  const presetDir = () => {
    const d = fs.mkdtempSync(path.join(os.tmpdir(), "spicy-starter-presets-"));
    dirs.push(d);
    return path.join(d, "presets");
  };

  it("ten cards in all (docs/34 C5 added four), none purple (purple means AI); six colors, so none is used more than twice", () => {
    const colors = [...STARTER_TOOLS.map((t) => t.color), ...STARTER_PRESETS.map((p) => p.color)];
    expect(colors).toHaveLength(10);
    expect(new Set(colors).size).toBe(6);
    for (const c of colors) expect(colors.filter((x) => x === c).length, c).toBeLessThanOrEqual(2);
    expect(colors).not.toContain("purple");
    for (const c of colors) expect(TOOL_COLORS as readonly string[]).toContain(c);
  });

  it("Make a WebM (VP9): first video + first audio, VP9 CRF 30, stereo Opus 128k; valid and confirmed", () => {
    expect(webm.name).toBe("Make a WebM (VP9)");
    expect(buildCustomJob(webm, IN).args).toEqual([
      "-i", IN, "-map", "0:v:0", "-map", "0:a:0?", "-c:v", "libvpx-vp9", "-crf", "30", "-b:v", "0", "-row-mt", "1",
      "-c:a", "libopus", "-b:a", "128k", "-ac", "2",
    ]);
    expect(webm.outputExt).toBe("webm");
    expect(validateTool(webm)).toEqual([]);
    expect(isTrusted(webm)).toBe(true);
  });

  it("the presets: names, tools, settings the tools accept, the cartoon note", () => {
    expect(STARTER_PRESETS.map((p) => [p.recipeId, p.name])).toEqual([
      ["compress-hevc", "1080p cartoon, smallest"],
      ["compress-hevc", "Live action, highest quality"],
      ["publish-upload", "Under 20 MB for Discord"],
      ["audio-voice-effects", "Voice effect: Radio"],
    ]);
    expect(STARTER_PRESETS[0].description).toBe("Great for cartoon Blu-rays at 1080p. For 4K, choose Balanced.");
    for (const p of STARTER_PRESETS) {
      const recipe = getRecipe(p.recipeId)!;
      const resolved = resolveOptions(recipe, p.options);
      for (const [k, v] of Object.entries(p.options)) expect(resolved[k], `${p.name}.${k}`).toBe(v);
    }
    expect(resolveOptions(getRecipe("compress-hevc")!, STARTER_PRESETS[1].options)).toMatchObject({ content: "video", quality: "higher" });
    expect(resolveOptions(getRecipe("publish-upload")!, STARTER_PRESETS[2].options)).toMatchObject({ target: "size", sizeLimit: "discord" });
  });

  it("added once, with color and description; a deleted one never comes back", () => {
    const store = new PresetStore(presetDir());
    const added = store.addStarters(STARTER_PRESETS, ["elgato-marketplace"]);
    expect(added).toEqual(["elgato-marketplace", "preset-cartoon-1080p", "preset-live-action-highest", "preset-discord-20mb", "preset-voice-radio"]);
    const cartoon = store.list("compress-hevc").find((p) => p.name === "1080p cartoon, smallest")!;
    expect(cartoon).toMatchObject({ color: "orange", description: "Great for cartoon Blu-rays at 1080p. For 4K, choose Balanced.", starter: "preset-cartoon-1080p" });
    store.remove("compress-hevc", "1080p cartoon, smallest");
    expect(store.addStarters(STARTER_PRESETS, added)).toEqual(added);
    expect(store.listAll().map((p) => p.name)).toEqual(["Live action, highest quality", "Under 20 MB for Discord", "Voice effect: Radio"]);
  });

  it("nothing of the user's is replaced: a preset with the same name keeps its settings, the example is left out", () => {
    const dir = presetDir();
    const store = new PresetStore(dir);
    expect(store.save("compress-hevc", "Live action, highest quality", { content: "video", quality: "balanced" })).toEqual({ ok: true });
    const before = fs.readFileSync(path.join(dir, fs.readdirSync(dir)[0]), "utf8");
    const added = store.addStarters(STARTER_PRESETS, []);
    expect(added).toContain("preset-live-action-highest");
    const mine = store.list("compress-hevc").filter((p) => p.name === "Live action, highest quality");
    expect(mine).toHaveLength(1);
    expect(mine[0].options).toEqual({ content: "video", quality: "balanced" });
    expect(mine[0].description).toBeUndefined();
    expect(fs.readFileSync(path.join(dir, mine[0].file), "utf8")).toBe(before);
    // And it is not added later either (e.g. after the user renames theirs).
    store.update("compress-hevc", "Live action, highest quality", { name: "Mine" });
    store.addStarters(STARTER_PRESETS, added);
    expect(store.list("compress-hevc").map((p) => p.name).sort()).toEqual(["1080p cartoon, smallest", "Mine"]);
  });

  it("description: old preset files (none) still load; it can be set, changed and removed", () => {
    const dir = presetDir();
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, "compress-hevc_Old.json"), JSON.stringify({ version: 1, recipeId: "compress-hevc", name: "Old", options: { content: "cartoon" }, color: "yellow" }));
    const store = new PresetStore(dir);
    expect(store.list("compress-hevc")[0]).toEqual({ recipeId: "compress-hevc", name: "Old", options: { content: "cartoon" }, file: "compress-hevc_Old.json", color: "yellow" });
    expect(store.update("compress-hevc", "Old", { description: "  For my   anime  " })).toEqual({ ok: true });
    expect(store.list("compress-hevc")[0].description).toBe("For my anime");
    expect(store.update("compress-hevc", "Old", { description: null })).toEqual({ ok: true });
    expect(store.list("compress-hevc")[0]).not.toHaveProperty("description");
    expect(store.list("compress-hevc")[0].options).toEqual({ content: "cartoon" });
  });
});

// docs/34 C5. What the files are really like is checked with ffprobe (scripts/docs34c-files.cjs).
describe("docs/34 C5: four more examples", () => {
  const four = ["vertical-shorts", "short-gif", "make-1080p", "even-loudness"].map((id) => STARTER_TOOLS.find((t) => t.starter === id)!);
  const cmd = (i: number) => buildCustomJob(four[i], IN).args.join(" ");
  const file = (codec: string, sound = true) =>
    parseProbe({ streams: [{ codec_type: "video", codec_name: codec }, ...(sound ? [{ codec_type: "audio", codec_name: "aac", channels: 2 }] : [])] });
  const job = (i: number, codec = "h264", sound = true) => buildWithChanges(customRecipe(four[i]), { path: IN }, {}, file(codec, sound))[0];

  it("valid, confirmed, one line about what they do, notes on what can go wrong", () => {
    for (const t of four) {
      expect(validateTool(t), t.name).toEqual([]);
      expect(isTrusted(t), t.name).toBe(true);
      expect(t.description.length, t.name).toBeLessThanOrEqual(110);
      expect(t.notes, t.name).toContain("What can go wrong:");
    }
  });

  it("the commands", () => {
    expect(cmd(0)).toContain("-vf scale=1080:1920:force_original_aspect_ratio=increase:flags=lanczos,crop=1080:1920,setsar=1 -c:v libx264");
    expect(cmd(1)).toBe(`-t 5 -i ${IN} -map 0:v:0 -vf fps=12,scale='min(480,iw)':-2:flags=lanczos,split[a][b];[a]palettegen[p];[b][p]paletteuse -loop 0`);
    expect(cmd(2)).toContain(`-vf ${shortSideFilter(1080)} -c:v libx264`);
    for (const i of [0, 2]) expect(cmd(i)).toContain("-c:a aac");
    expect(cmd(3)).toContain("-c:v copy -af aformat=channel_layouts=stereo,loudnorm=I=-16:TP=-1:LRA=11 -c:a aac");
  });

  it("a video without sound: the first three work, the loudness one is skipped with the reason", () => {
    for (const i of [0, 1, 2]) expect(job(i, "h264", false).nothing, four[i].name).toBeUndefined();
    expect(job(3, "h264", false).nothing).toBe("This tool needs audio; this file has no sound.");
    expect(job(3).nothing).toBeUndefined();
  });

  it("the copied picture of an HEVC video gets Apple's tag; H.264 doesn't, and a command you changed runs as written", () => {
    expect(job(3, "hevc").args.join(" ")).toContain("-tag:v hvc1");
    expect(job(3).args).not.toContain("-tag:v");
    expect(job(0, "hevc").args).not.toContain("-tag:v");
    const mine = { ...four[3], starter: undefined };
    expect(buildWithChanges(customRecipe(mine), { path: IN }, {}, file("hevc"))[0].args).not.toContain("-tag:v");
  });

  it("someone who had the first two already gets the four new ones, once", () => {
    const s = store();
    const had = s.addStarters(STARTER_TOOLS.slice(0, 2), []);
    const now = s.addStarters(STARTER_TOOLS, had);
    expect(now).toHaveLength(6);
    expect(s.list()).toHaveLength(6);
    s.remove(s.list().find((t) => t.starter === "short-gif")!.id);
    s.addStarters(STARTER_TOOLS, now);
    expect(s.list().some((t) => t.starter === "short-gif")).toBe(false);
  });
});
