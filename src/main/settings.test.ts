// The settings file is never lost by overwriting it (docs/25 step 2; the TMDB key that vanished, docs/05).
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { SAVE_FAILED_TEXT, SAVE_REFUSED_TEXT, SettingsStore, type SettingsIo } from "./settings";

let dir: string;
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "ss-settings-"));
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

const file = () => path.join(dir, "settings.json");
const write = (text: string) => fs.writeFileSync(file(), text, "utf8");
const KEY = "abcdef0123456789abcdef0123456789";
const noWait = { wait: () => {} };
const fixedNow = () => new Date(2026, 11, 22, 10, 15, 3);

describe("SettingsStore", () => {
  it("a missing file is normal: defaults, and the first save creates it", () => {
    const s = new SettingsStore(dir);
    expect(s.load()).toEqual({});
    s.save({ ffmpegPath: "x" });
    expect(JSON.parse(fs.readFileSync(file(), "utf8")).ffmpegPath).toBe("x");
    expect(s.takeBrokenNotice()).toBeNull();
  });

  it("every other save keeps the TMDB key", () => {
    const s = new SettingsStore(dir);
    s.save({ tmdbApiKey: KEY });
    s.save({ ui: { recipeOptions: { "compress-hevc": { crf: 20 } } } as never });
    s.save({ hardware: undefined, startersAdded: ["elgato"], trustedCards: ["a"], inspect: { alwaysSave: true } as never });
    s.save({ nameForKodi: { template: "t" } });
    expect(s.load().tmdbApiKey).toBe(KEY);
  });

  it("a byte-order mark (Notepad) is read normally, not treated as broken", () => {
    write(`﻿${JSON.stringify({ version: 2, tmdbApiKey: KEY })}`);
    const s = new SettingsStore(dir);
    expect(s.load().tmdbApiKey).toBe(KEY);
    s.save({ ffmpegPath: "x" });
    expect(s.load().tmdbApiKey).toBe(KEY);
    expect(fs.readdirSync(dir).filter((f) => f.startsWith("settings.broken"))).toEqual([]);
  });

  it("a broken file is kept aside under a dated name before saving, and the user is told once", () => {
    const broken = `{ "tmdbApiKey": "${KEY}", }`; // a trailing comma: not valid JSON
    write(broken);
    let told = 0;
    const s = new SettingsStore(dir, undefined, fixedNow, () => told++);
    expect(s.load()).toEqual({}); // reading alone changes nothing
    expect(fs.readFileSync(file(), "utf8")).toBe(broken);
    s.save({ ffmpegPath: "x" });
    const kept = path.join(dir, "settings.broken-2026-12-22_101503.json");
    expect(fs.readFileSync(kept, "utf8")).toBe(broken); // byte for byte, the key still in it
    expect(JSON.parse(fs.readFileSync(file(), "utf8")).ffmpegPath).toBe("x");
    expect(told).toBe(1);
    const notice = s.takeBrokenNotice();
    expect(notice).toContain("settings.broken-2026-12-22_101503.json");
    expect(s.takeBrokenNotice()).toBeNull();
  });

  it("two broken files kept in the same second both survive", () => {
    const s = new SettingsStore(dir, undefined, fixedNow);
    write("{ broken 1");
    s.save({ ffmpegPath: "a" });
    write("{ broken 2");
    s.save({ ffmpegPath: "b" });
    const kept = fs.readdirSync(dir).filter((f) => f.startsWith("settings.broken")).sort();
    expect(kept).toEqual(["settings.broken-2026-12-22_101503-2.json", "settings.broken-2026-12-22_101503.json"]);
  });

  it("a file locked for a moment is read again, and the key survives", () => {
    write(JSON.stringify({ version: 2, tmdbApiKey: KEY }));
    let fails = 2;
    const io: SettingsIo = {
      ...noWait,
      readFileSync: (f, enc) => {
        if (fails-- > 0) throw Object.assign(new Error("EBUSY: resource busy or locked"), { code: "EBUSY" });
        return fs.readFileSync(f, enc);
      },
    };
    const s = new SettingsStore(dir, io);
    s.save({ ffmpegPath: "x" });
    const saved = JSON.parse(fs.readFileSync(file(), "utf8"));
    expect(saved.tmdbApiKey).toBe(KEY);
    expect(saved.ffmpegPath).toBe("x");
  });

  it("a file that stays locked is never overwritten: the save is refused", () => {
    const original = JSON.stringify({ version: 2, tmdbApiKey: KEY });
    write(original);
    const io: SettingsIo = {
      ...noWait,
      readFileSync: () => {
        throw Object.assign(new Error("EPERM: operation not permitted"), { code: "EPERM" });
      },
    };
    const s = new SettingsStore(dir, io);
    expect(s.load()).toEqual({});
    expect(() => s.save({ ffmpegPath: "x" })).toThrow(/can't be read right now/);
    // The window gets a plain message instead of an error, and nothing changes.
    expect(s.trySave({ tmdbApiKey: "new" })).toBe(SAVE_REFUSED_TEXT);
    expect(fs.readFileSync(file(), "utf8")).toBe(original);
    expect(fs.readdirSync(dir)).toEqual(["settings.json"]);
  });

  it("trySave: saved = null; a file that can't be written gives a plain message and the old file stays", () => {
    write(JSON.stringify({ version: 2, tmdbApiKey: KEY }));
    const s = new SettingsStore(dir);
    expect(s.trySave({ ffmpegPath: "y" })).toBeNull();
    const before = fs.readFileSync(file(), "utf8");
    fs.mkdirSync(`${file()}.tmp`); // the temp file can't be written
    expect(s.trySave({ ffmpegPath: "z" })).toBe(SAVE_FAILED_TEXT);
    expect(fs.readFileSync(file(), "utf8")).toBe(before);
    expect(JSON.parse(before).tmdbApiKey).toBe(KEY);
  });
});
