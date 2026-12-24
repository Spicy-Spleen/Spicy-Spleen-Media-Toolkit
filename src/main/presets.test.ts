import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { compressHevc } from "../recipes/compressHevc";
import { resolveOptions } from "../recipes/options";
import { setPcLimits } from "../recipes/pcLimits";
import { buildWithChanges } from "../shared/cardChanges";
import { failureReason, HARDWARE_TEST, hardwareTestArgs, stillValid, tryEncoder } from "./engine/hardware";
import { PresetStore } from "./presets";

const dirs: string[] = [];
const tempDir = () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), "sps-presets-"));
  dirs.push(d);
  return path.join(d, "presets");
};
afterEach(() => {
  for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true });
});

describe("presets", () => {
  it("saves, lists per tool, refuses duplicate names, deletes", () => {
    const store = new PresetStore(tempDir());
    expect(store.save("compress-hevc", "Anime: tiny / fast?", { content: "cartoon", audioPick: [1] })).toEqual({ ok: true });
    expect(store.save("other-tool", "X", {})).toEqual({ ok: true });
    expect(store.save("compress-hevc", "anime: TINY / fast?", {})).toMatchObject({ ok: false });
    expect(store.save("compress-hevc", "   ", {})).toMatchObject({ ok: false });

    const list = store.list("compress-hevc");
    expect(list.map((p) => p.name)).toEqual(["Anime: tiny / fast?"]);
    expect(list[0].options).toEqual({ content: "cartoon", audioPick: [1] });
    expect(list[0].file).not.toMatch(/[:/?]/);

    store.remove("compress-hevc", "Anime: tiny / fast?");
    expect(store.list("compress-hevc")).toEqual([]);
    expect(store.list("other-tool")).toHaveLength(1);
  });

  it("ignores broken files and a missing folder", () => {
    const dir = tempDir();
    const store = new PresetStore(dir);
    expect(store.list("compress-hevc")).toEqual([]);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, "broken.json"), "{ not json");
    expect(store.list("compress-hevc")).toEqual([]);
  });
});

describe("hardware test", () => {
  it("encodes one second of black video to nowhere", () => {
    // docs/34 C2: with Shrink's own settings, so a card that passes also works in Shrink.
    expect(hardwareTestArgs("nvenc").join(" ")).toBe(
      "-hide_banner -v error -nostdin -f lavfi -i color=black:s=256x256:d=1 -c:v hevc_nvenc -preset slow -rc vbr -cq 37 -maxrate 30M -bufsize 30M " +
        "-profile:v main -bf 4 -tune hq -spatial-aq 1 -aq-strength 6 -pix_fmt yuv420p -f null -",
    );
    const shrink = (encoder: string) => compressHevc.build({ path: "a.mp4" }, resolveOptions(compressHevc, { encoder }), null)[0].args.join(" ");
    for (const id of ["nvenc", "amf", "qsv"] as const) {
      const args = hardwareTestArgs(id);
      expect(shrink(id)).toContain(args.slice(args.indexOf("-c:v"), args.indexOf("-pix_fmt")).join(" "));
    }
  });

  describe("docs/34 C2: an NVIDIA card without HEVC B-frames (GTX 900 and 10 series)", () => {
    // NVENC's real words, from FFmpeg's nvenc.c.
    const NO_B = "[hevc_nvenc @ 000001] Max B-frames 4 exceed 0\n[hevc_nvenc @ 000001] No capable devices found\nError while opening encoder";
    const card = (answer: (args: string[]) => string | null) => {
      const ran: string[][] = [];
      return { ran, run: async (args: string[]) => (ran.push(args), answer(args) === null ? { ok: true as const } : { ok: false as const, stderr: answer(args)! }) };
    };
    afterEach(() => setPcLimits(null));

    it("only the B-frames fail: Ready, tested again without them", async () => {
      const old = card((a) => (a.includes("-bf") ? NO_B : null));
      expect(await tryEncoder("nvenc", old.run)).toEqual({ ok: true, noBFrames: true });
      expect(old.ran).toHaveLength(2);
      expect(old.ran[1].join(" ")).toBe(old.ran[0].join(" ").replace(" -bf 4", ""));
    });

    it("a newer card is tested once; any other failure stays a failure and isn't tried again", async () => {
      const good = card(() => null);
      expect(await tryEncoder("nvenc", good.run)).toEqual({ ok: true });
      expect(good.ran).toHaveLength(1);
      const none = card(() => "Cannot load nvcuda.dll");
      expect(await tryEncoder("nvenc", none.run)).toEqual({ ok: false, reason: "No compatible graphics card or driver found" });
      expect(none.ran).toHaveLength(1);
      // Without B-frames it fails too: the second reason is the real one.
      const driver = card((a) => (a.includes("-bf") ? NO_B : "The minimum required Nvidia driver for nvenc is 610.00 or newer"));
      expect(await tryEncoder("nvenc", driver.run)).toMatchObject({ ok: false, reason: "NVIDIA driver too old", driverNeeded: "610.00" });
    });

    it("Shrink then leaves out -bf and nothing else, on NVIDIA only; the shown command comes from the same place", () => {
      const cmd = (encoder: string) => buildWithChanges(compressHevc, { path: "a.mp4" }, resolveOptions(compressHevc, { encoder }), null)[0].args.join(" ");
      const before = { nvenc: cmd("nvenc"), cpu: cmd("cpu"), amf: cmd("amf") };
      setPcLimits({ encoders: { nvenc: { ok: true, noBFrames: true } } });
      expect(cmd("nvenc")).toBe(before.nvenc.replace(" -bf 4", ""));
      expect(before.nvenc).toContain(" -bf 4 ");
      expect([cmd("cpu"), cmd("amf")]).toEqual([before.cpu, before.amf]);
      setPcLimits({ encoders: { nvenc: { ok: true } } });
      expect(cmd("nvenc")).toBe(before.nvenc);
    });

    it("a result saved by the old test, or for another FFmpeg, is tested again", () => {
      const saved = { ffmpegPath: "f", ffmpegVersion: "8", testedAt: "", encoders: { nvenc: { ok: true }, amf: { ok: false }, qsv: { ok: false } } };
      expect(stillValid(saved, "f", "8")).toBe(false);
      expect(stillValid({ ...saved, test: HARDWARE_TEST }, "f", "8")).toBe(true);
      expect(stillValid({ ...saved, test: HARDWARE_TEST }, "f", "9")).toBe(false);
      expect(stillValid(undefined, "f", "8")).toBe(false);
    });
  });

  it("docs/34: an NVIDIA driver too old for this FFmpeg says what to do; the other messages stay", () => {
    const say = "NVIDIA driver too old";
    const real =
      "[hevc_nvenc @ 000001f0] Driver does not support the required nvenc API version. Required: 13.1 Found: 12.2\n" +
      "[hevc_nvenc @ 000001f0] The minimum required Nvidia driver for nvenc is 610.00 or newer\n" +
      "[vost#0:0/hevc_nvenc @ 000001f1] Error while opening encoder - maybe incorrect parameters such as bit_rate, rate, width or height.";
    expect(failureReason(real)).toBe(say);
    for (const line of real.split("\n").slice(0, 2)) expect(failureReason(line)).toBe(say);
    expect(failureReason("[hevc_nvenc @ 0x] Cannot load nvcuda.dll")).toBe("No compatible graphics card or driver found");
    expect(failureReason("[hevc_nvenc @ 0x] No NVENC capable devices found")).toBe("No compatible graphics card or driver found");
    expect(failureReason("[hevc_amf @ 0x] the driver is outdated")).toBe("Graphics driver too old or missing");
  });

  it("explains failures in plain words", () => {
    expect(failureReason("[AMF @ 0x] DLL amfrt64.dll failed to open")).toBe("No compatible graphics card or driver found");
    expect(failureReason("Unknown encoder 'hevc_qsv'")).toBe("Not included in this FFmpeg build");
    expect(failureReason("[hevc_qsv @ 0x] Error creating a MFX session: -9.")).toBe("No compatible graphics card or driver found");
  });
});

describe("presets in My Tools", () => {
  it("lists every tool's presets, renames, colours, keeps the options", () => {
    const store = new PresetStore(tempDir());
    store.save("deck-screensaver", "poop", { device: "15" });
    store.save("compress-hevc", "Anime", { content: "cartoon" });
    store.save("compress-hevc", "Films", { content: "video" });
    expect(store.listAll().map((p) => `${p.recipeId}/${p.name}`)).toEqual(["compress-hevc/Anime", "compress-hevc/Films", "deck-screensaver/poop"]);

    expect(store.update("deck-screensaver", "poop", { name: "  Desk screensaver ", color: "green" })).toEqual({ ok: true });
    const [p] = store.list("deck-screensaver");
    expect(p).toMatchObject({ name: "Desk screensaver", color: "green", options: { device: "15" } });

    expect(store.update("compress-hevc", "Anime", { name: "FILMS" })).toMatchObject({ ok: false });
    expect(store.update("compress-hevc", "Anime", { name: " " })).toMatchObject({ ok: false });
    expect(store.update("compress-hevc", "Gone", { name: "x" })).toMatchObject({ ok: false });
    // The same name in another tool is fine; renaming to its own name in other case is fine.
    expect(store.update("compress-hevc", "Anime", { name: "Desk screensaver" })).toEqual({ ok: true });
    expect(store.update("compress-hevc", "Desk screensaver", { name: "desk SCREENSAVER" })).toEqual({ ok: true });

    expect(store.update("deck-screensaver", "Desk screensaver", { color: null })).toEqual({ ok: true });
    expect(store.list("deck-screensaver")[0].color).toBeUndefined();
  });
});

describe("Update and Save as new (a tool's Preset row)", () => {
  it("Update overwrites the settings and keeps the name, colour and file", () => {
    const dir = tempDir();
    const store = new PresetStore(dir);
    store.save("compress-hevc", "Alex", { content: "cartoon", quality: "smaller" });
    store.update("compress-hevc", "Alex", { color: "green" });
    const file = store.list("compress-hevc")[0].file;

    expect(store.update("compress-hevc", "Alex", { options: { content: "cartoon", quality: "higher", audio: "all" } })).toEqual({ ok: true });
    const [p] = store.list("compress-hevc");
    expect(p).toMatchObject({ name: "Alex", color: "green", file, options: { content: "cartoon", quality: "higher", audio: "all" } });
    expect(fs.readdirSync(dir)).toHaveLength(1);
    expect(store.update("compress-hevc", "Gone", { options: {} })).toMatchObject({ ok: false });
  });

  it("Save as new leaves the original preset as it was", () => {
    const store = new PresetStore(tempDir());
    store.save("compress-hevc", "Alex", { content: "cartoon" });
    expect(store.save("compress-hevc", "Alex, best", { content: "cartoon", quality: "higher" })).toEqual({ ok: true });
    expect(store.save("compress-hevc", "alex", { content: "video" })).toMatchObject({ ok: false });
    expect(store.list("compress-hevc").map((p) => [p.name, p.options])).toEqual([
      ["Alex", { content: "cartoon" }],
      ["Alex, best", { content: "cartoon", quality: "higher" }],
    ]);
  });

  it("keeps a card's advanced changes, and clearing them makes it a plain card again", () => {
    const store = new PresetStore(tempDir());
    expect(store.save("compress-hevc", "Old card", { content: "video" })).toEqual({ ok: true });
    // A card saved before stage 5b has no changes field at all.
    expect(store.list("compress-hevc")[0]).not.toHaveProperty("changes");
    const changes = [{ op: "set" as const, option: "-crf", value: "30" }];
    expect(store.update("compress-hevc", "Old card", { changes })).toEqual({ ok: true });
    expect(store.list("compress-hevc")[0].changes).toEqual(changes);
    // Renaming or recolouring keeps them.
    expect(store.update("compress-hevc", "Old card", { name: "Card", color: "green" })).toEqual({ ok: true });
    expect(store.list("compress-hevc")[0]).toMatchObject({ name: "Card", color: "green", changes });
    expect(store.update("compress-hevc", "Card", { changes: null })).toEqual({ ok: true });
    expect(store.list("compress-hevc")[0]).not.toHaveProperty("changes");
    expect(store.save("compress-hevc", "New with changes", { content: "cartoon" }, changes)).toEqual({ ok: true });
    expect(store.list("compress-hevc").find((p) => p.name === "New with changes")?.changes).toEqual(changes);
  });
});


// Owner, 2026-11-26: "Change container" was renamed "Change file type". Its id stays
// "change-container", so presets and saved settings made before the rename still load.
describe("renamed tool: Change container → Change file type", () => {
  it("a preset file written before the rename loads under the same tool, and the tool has the new name", async () => {
    const { RECIPES } = await import("../recipes");
    const { resolveOptions } = await import("../recipes/options");
    const dir = tempDir();
    fs.mkdirSync(dir, { recursive: true });
    // As saved by the app before the rename (only the id names the tool).
    fs.writeFileSync(path.join(dir, "change-container_For my editor.json"), JSON.stringify({ recipeId: "change-container", name: "For my editor", options: { target: "mov" } }));
    const [p] = new PresetStore(dir).list("change-container");
    expect(p).toMatchObject({ name: "For my editor", options: { target: "mov" } });
    const tool = RECIPES.find((r) => r.id === p.recipeId)!;
    expect(tool.shortName).toBe("Change file type");
    expect(tool.name).toBe("Same picture, different file type. Takes seconds."); // docs/26 B: the title line
    // Saved tool settings are keyed by the same id and resolve as before.
    expect(resolveOptions(tool, { target: "mkv", aboveSource: true })).toMatchObject({ target: "mkv", aboveSource: true });
  });
});
