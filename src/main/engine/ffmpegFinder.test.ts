// docs/36 #2: the downloaded FFmpeg is found by itself, quickly and only where it may look.
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { findDownloadedFfmpeg } from "./ffmpegFinder";

let home = "";
beforeEach(() => (home = fs.mkdtempSync(path.join(os.tmpdir(), "spicy-find-"))));
afterEach(() => fs.rmSync(home, { recursive: true, force: true }));
const put = (...files: string[]) => {
  for (const f of files) {
    fs.mkdirSync(path.dirname(path.join(home, f)), { recursive: true });
    fs.writeFileSync(path.join(home, f), "x");
  }
};
const both = (dir: string) => put(`${dir}/ffmpeg.exe`, `${dir}/ffprobe.exe`);
const find = (limits?: { folders: number; ms: number }) => findDownloadedFfmpeg(["Downloads", "Documents", "Desktop"].map((d) => path.join(home, d)), limits);
const exes = async () => (await find()).exes.map((e) => path.relative(home, e).replace(/\\/g, "/"));

describe("finding the downloaded FFmpeg", () => {
  it("Windows' Extract All (a folder in a folder, with bin inside), in each of the three places", async () => {
    for (const d of ["Downloads", "Documents", "Desktop"]) {
      both(`${d}/ffmpeg-8.1.1-full_build/ffmpeg-8.1.1-full_build/bin`);
      expect(await exes()).toEqual([`${d}/ffmpeg-8.1.1-full_build/ffmpeg-8.1.1-full_build/bin/ffmpeg.exe`]);
      fs.rmSync(path.join(home, d), { recursive: true });
    }
  });

  it("the folder itself, one level, two levels; a folder with another name; the place itself; not three levels", async () => {
    for (const d of ["Downloads/ff", "Downloads/ff/bin", "Downloads/New folder/x/bin", "Downloads"]) {
      both(d);
      expect(await exes(), d).toEqual([`${d}/ffmpeg.exe`]);
      fs.rmSync(path.join(home, "Downloads"), { recursive: true });
    }
    both("Downloads/ffmpeg/a/b/bin");
    expect(await exes()).toEqual([]);
  });

  it("the recommended version first, then the newest", async () => {
    both("Desktop/ffmpeg-7.0/bin");
    both("Downloads/ffmpeg-9.1-full_build/bin");
    fs.utimesSync(path.join(home, "Desktop/ffmpeg-7.0/bin/ffmpeg.exe"), 1000, 1000);
    expect((await exes())[0]).toContain("9.1");
    both("Documents/ffmpeg-8.1.1-full_build/bin");
    fs.utimesSync(path.join(home, "Documents/ffmpeg-8.1.1-full_build/bin/ffmpeg.exe"), 1000, 1000);
    expect((await exes())[0]).toContain("8.1.1");
    both("Downloads/ffmpeg-8.1.2-full_build/bin"); // newer, and what we recommended before docs/38
    expect((await exes())[0]).toContain("8.1.1");
  });

  it("the zip that isn't unzipped yet; not one that is still downloading, and not another zip", async () => {
    expect(await find()).toEqual({ exes: [], incomplete: false, zip: false }); // none of the folders exist
    put("Downloads/holiday.zip", "Downloads/ffmpeg-8.1.1-full_build.zip.crdownload");
    put("Desktop/ffmpeg-8.1.1-full_build.zip", "Desktop/ffmpeg-8.1.1-full_build.zip.part"); // Firefox
    expect((await find()).zip).toBe(false);
    put("Downloads/ffmpeg-8.1.1-full_build (1).zip");
    expect(await find()).toEqual({ exes: [], incomplete: false, zip: true });
  });

  it("ffmpeg.exe without ffprobe.exe: still being unzipped", async () => {
    put("Downloads/ffmpeg-8.1.1-full_build/bin/ffmpeg.exe", "Downloads/ffmpeg-8.1.1-full_build.zip");
    expect(await find()).toEqual({ exes: [], incomplete: true, zip: true });
  });

  it("stops at its limits, but looks in folders named ffmpeg first", async () => {
    for (let i = 0; i < 60; i++) put(`Downloads/a${i}/file.txt`);
    both("Downloads/zz ffmpeg/bin");
    expect((await find({ folders: 5, ms: 2000 })).exes).toHaveLength(1);
    fs.rmSync(path.join(home, "Downloads/zz ffmpeg"), { recursive: true });
    both("Downloads/zz/bin");
    expect((await find({ folders: 5, ms: 2000 })).exes).toHaveLength(0);
    expect((await find()).exes).toHaveLength(1);
  });

  it("doesn't follow links out of the folder", async () => {
    both("Elsewhere/bin");
    fs.mkdirSync(path.join(home, "Downloads"));
    fs.symlinkSync(path.join(home, "Elsewhere"), path.join(home, "Downloads/ffmpeg"), "junction");
    expect((await find()).exes).toEqual([]);
  });
});
