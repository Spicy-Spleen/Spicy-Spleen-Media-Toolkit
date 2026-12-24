import { describe, expect, it } from "vitest";
import { parseProbe } from "./probe";
import { clipsFolder, inspectTarget, PROBES_PER_FOLDER, readyText, startItem, toRead, wizardPaths, wizardProbes, type StartItem } from "./startFiles";
import { wizardStep } from "./wizard";

const dirname = (p: string) => p.slice(0, p.lastIndexOf("\\"));
const probe = parseProbe({ streams: [{ codec_type: "video", codec_name: "h264" }, { codec_type: "audio", codec_name: "aac" }, { codec_type: "audio", codec_name: "aac" }] });
const read = (item: StartItem, ok = true): StartItem => ({ ...item, probes: Object.fromEntries(toRead(item).map((f) => [f, ok ? probe : null])), reading: 0 });

describe("Start: a dropped folder stays a folder", () => {
  it("a show folder with only season folders is one folder item holding the episodes", () => {
    const found = ["D:\\Show\\Season 1\\e1.mkv", "D:\\Show\\Season 1\\e2.mkv", "D:\\Show\\Season 2\\e1.mkv"];
    expect(startItem("D:\\Show", found)).toMatchObject({ path: "D:\\Show", folder: true, inside: found });
  });
  it("a file is a file; nothing usable gives no item", () => {
    expect(startItem("D:\\a.mp4", ["D:\\a.mp4"])).toMatchObject({ folder: false, inside: ["D:\\a.mp4"] });
    expect(startItem("D:\\notes.txt", [])).toBeNull();
    expect(startItem("D:\\Empty", [])).toBeNull();
  });
  it("a folder holding one file is still a folder", () => {
    expect(startItem("D:\\One", ["D:\\One\\a.mp4"])?.folder).toBe(true);
  });
  it("reads at most a few files of a big folder", () => {
    const big = startItem("D:\\Big", Array.from({ length: 50 }, (_, i) => `D:\\Big\\${i}.mkv`))!;
    expect(toRead(big)).toHaveLength(PROBES_PER_FOLDER);
  });
  it("the questions use the files inside: tracks, and MKV when they are all MP4", () => {
    const folder = read(startItem("D:\\Clips", ["D:\\Clips\\a.mp4", "D:\\Clips\\sub\\b.MP4"])!);
    expect(wizardPaths([folder])).toEqual(["D:\\Clips\\a.mp4", "D:\\Clips\\sub\\b.MP4"]);
    expect(wizardProbes([folder])).toHaveLength(2);
    const remux = wizardStep({ goal: "remux" }, { gpus: [], probes: wizardProbes([folder]), paths: wizardPaths([folder]) });
    expect(remux.kind === "result" && remux.result.options.target).toBe("mkv");
    const tracks = wizardStep({ goal: "shrink", content: "video", look: "smaller" }, { gpus: [], probes: wizardProbes([folder]), paths: wizardPaths([folder]) });
    expect(tracks.kind === "question" && tracks.question.id).toBe("tracks");
  });
  it("Inspect takes the first file it can read; Clip Cutter opens the first folder", () => {
    const bad = read(startItem("D:\\x.mp4", ["D:\\x.mp4"])!, false);
    const folder = read(startItem("D:\\Clips", ["D:\\Clips\\a.mp4"])!);
    expect(inspectTarget([bad, folder])).toBe("D:\\Clips\\a.mp4");
    expect(inspectTarget([bad])).toBe("D:\\x.mp4");
    expect(clipsFolder([bad, folder], dirname)).toBe("D:\\Clips");
    expect(clipsFolder([bad], dirname)).toBe("D:");
    expect(clipsFolder([], dirname)).toBeNull();
  });
  it("the Files heading counts every usable file: 1 file ready, 3 files ready", () => {
    const one = startItem("D:\\a.mp4", ["D:\\a.mp4"])!;
    const show = startItem("D:\\Show", ["D:\\Show\\S1\\e1.mkv", "D:\\Show\\S1\\e2.mkv"])!;
    expect(readyText([one])).toBe("1 file ready");
    expect(readyText([one, show])).toBe("3 files ready");
    // A file dropped on its own and inside its dropped folder counts once.
    expect(readyText([one, show, startItem("D:\\Show\\S1\\E1.mkv", ["D:\\Show\\S1\\E1.mkv"])!])).toBe("3 files ready");
  });
});
