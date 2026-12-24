import { describe, expect, it } from "vitest";
import { buildCandidates, isGplBuild, locateFfmpeg, parseVersion } from "./ffmpegLocator";

const FF_OUT = `ffmpeg version 2026-07-27-git-a757b708ae-full_build-www.gyan.dev Copyright (c) 2000-2026 the FFmpeg developers
built with gcc 16.1.0 (Rev2, Built by MSYS2 project)
configuration: --enable-gpl --enable-version3 --enable-static`;
const PROBE_OUT = `ffprobe version 2026-07-27-git-a757b708ae-full_build-www.gyan.dev Copyright (c) 2007-2026`;

describe("buildCandidates", () => {
  it("checks settings, then bin beside the app, then PATH", () => {
    const c = buildCandidates({
      settingsPath: "D:\\Video Tools\\ffmpeg.exe",
      appDirs: ["E:\\Apps\\SpicySpleen"],
      pathEnv: "C:\\Windows;\"F:\\ff bin\";;",
    });
    expect(c).toEqual([
      { ffmpegPath: "D:\\Video Tools\\ffmpeg.exe", source: "settings" },
      { ffmpegPath: "E:\\Apps\\SpicySpleen\\bin\\ffmpeg.exe", source: "beside-app" },
      { ffmpegPath: "C:\\Windows\\ffmpeg.exe", source: "path" },
      { ffmpegPath: "F:\\ff bin\\ffmpeg.exe", source: "path" },
    ]);
  });

  it("accepts a folder in settings and drops duplicates", () => {
    const c = buildCandidates({ settingsPath: "D:\\ff\\bin", appDirs: [], pathEnv: "d:\\FF\\bin" });
    expect(c).toEqual([{ ffmpegPath: "D:\\ff\\bin\\ffmpeg.exe", source: "settings" }]);
  });
});

describe("version parsing", () => {
  it("reads the version token and GPL flag", () => {
    expect(parseVersion(FF_OUT, "ffmpeg")).toBe("2026-07-27-git-a757b708ae-full_build-www.gyan.dev");
    expect(parseVersion(PROBE_OUT, "ffprobe")).toBe("2026-07-27-git-a757b708ae-full_build-www.gyan.dev");
    expect(parseVersion("garbage", "ffmpeg")).toBeNull();
    expect(isGplBuild(FF_OUT)).toBe(true);
    expect(isGplBuild("configuration: --enable-version3")).toBe(false);
  });
});

describe("locateFfmpeg", () => {
  it("skips a saved path that is broken and falls back to PATH", async () => {
    const files = new Set(["D:\\old\\ffmpeg.exe", "C:\\ff\\ffmpeg.exe", "C:\\ff\\ffprobe.exe"]);
    const status = await locateFfmpeg(
      { settingsPath: "D:\\old\\ffmpeg.exe", appDirs: ["E:\\App"], pathEnv: "C:\\ff" },
      {
        fileExists: (p) => files.has(p),
        runVersion: async (exe) => (exe.endsWith("ffprobe.exe") ? PROBE_OUT : FF_OUT),
      },
    );
    expect(status.ok).toBe(true);
    if (!status.ok) return;
    expect(status.source).toBe("path");
    expect(status.ffprobePath).toBe("C:\\ff\\ffprobe.exe");
    expect(status.gpl).toBe(true);
  });

  it("explains what it checked when nothing works", async () => {
    const status = await locateFfmpeg(
      { appDirs: ["E:\\App"], pathEnv: "C:\\Windows" },
      { fileExists: () => false, runVersion: async () => "" },
    );
    expect(status.ok).toBe(false);
    if (status.ok) return;
    expect(status.checked).toEqual([
      { path: "E:\\App\\bin\\ffmpeg.exe", source: "beside-app", problem: "not found" },
    ]);
  });
});
