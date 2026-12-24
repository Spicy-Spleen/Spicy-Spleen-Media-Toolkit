import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { gatherKodiFiles } from "./gather";

// docs/14 R1: a subtitle belongs to a video only when the video's whole name is followed by "." (or ends there).
const dirs: string[] = [];
afterEach(() => {
  while (dirs.length) fs.rmSync(dirs.pop()!, { recursive: true, force: true });
});
function folderWith(names: string[]): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "gather-"));
  dirs.push(dir);
  for (const n of names) fs.writeFileSync(path.join(dir, n), "");
  return dir;
}
const sidecarNames = (r: ReturnType<typeof gatherKodiFiles>, video: string) => r.files.find((f) => path.basename(f.path) === video)!.sidecars!.map((s) => path.basename(s)).sort();

describe("subtitles travel with the right video", () => {
  it("Episode 1.mkv does not take Episode 10.srt or Episode 11.en.srt", () => {
    const dir = folderWith(["Episode 1.mkv", "Episode 1.srt", "Episode 10.mkv", "Episode 10.srt", "Episode 11.mkv", "Episode 11.en.srt"]);
    const r = gatherKodiFiles([dir]);
    expect(sidecarNames(r, "Episode 1.mkv")).toEqual(["Episode 1.srt"]);
    expect(sidecarNames(r, "Episode 10.mkv")).toEqual(["Episode 10.srt"]);
    expect(sidecarNames(r, "Episode 11.mkv")).toEqual(["Episode 11.en.srt"]);
  });
  it("language tags still travel: Ep 04.mkv keeps Ep 04.en.srt and Ep 04.forced.eng.ass", () => {
    const dir = folderWith(["Ep 04.mkv", "Ep 04.en.srt", "Ep 04.forced.eng.ass"]);
    expect(sidecarNames(gatherKodiFiles([dir]), "Ep 04.mkv")).toEqual(["Ep 04.en.srt", "Ep 04.forced.eng.ass"]);
  });
  it("no subtitle is claimed by two videos", () => {
    const dir = folderWith(["Show - 1.mkv", "Show - 10.mkv", "Show - 10.srt"]);
    const r = gatherKodiFiles([dir]);
    expect(sidecarNames(r, "Show - 1.mkv")).toEqual([]);
    expect(sidecarNames(r, "Show - 10.mkv")).toEqual(["Show - 10.srt"]);
  });
});

describe("R7 #10: one video-extension list", () => {
  it("KODI_VIDEO matches only a real extension at the end, from the shared list", async () => {
    const { KODI_VIDEO, KODI_VIDEO_EXTS } = await import("./gather");
    for (const e of KODI_VIDEO_EXTS) expect(KODI_VIDEO.test(`Show.${e}`)).toBe(true);
    expect(KODI_VIDEO.test("Showmkv")).toBe(false);
    expect(KODI_VIDEO.test("Show.flv")).toBe(false);
    expect(KODI_VIDEO.test("Show.mkv.srt")).toBe(false);
  });
});

// docs/12 F3: look deeper, and never skip silently.
describe("F3: deep folders", () => {
  const deep = (levels: number, video = "Show.S01E01.mkv") => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "gather-"));
    dirs.push(root);
    let d = root;
    for (let i = 1; i <= levels; i++) {
      d = path.join(d, `L${i}`);
      fs.mkdirSync(d);
    }
    fs.writeFileSync(path.join(d, video), "");
    return root;
  };
  it("finds a video 8 levels below the dropped folder", () => {
    const r = gatherKodiFiles([deep(8)]);
    expect(r.files).toHaveLength(1);
    expect(r.tooDeep).toBe(0);
  });
  it("a folder at level 9 is not searched, and is counted", () => {
    const root = deep(9);
    fs.writeFileSync(path.join(root, "Top.S01E02.mkv"), "");
    const r = gatherKodiFiles([root]);
    expect(r.files.map((f) => path.basename(f.path))).toEqual(["Top.S01E02.mkv"]);
    expect(r.tooDeep).toBe(1);
  });
  it("videos past the limit are counted, not silently dropped", async () => {
    const { MAX_VIDEOS } = await import("../../shared/kodiNaming/limits");
    const names = Array.from({ length: MAX_VIDEOS + 3 }, (_, i) => `Show.S01E${String(i + 1).padStart(4, "0")}.mkv`);
    const r = gatherKodiFiles([folderWith(names)]);
    expect(r.files).toHaveLength(MAX_VIDEOS);
    expect(r.overLimit).toBe(3);
  });
});
