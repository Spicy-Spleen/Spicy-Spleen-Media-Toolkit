import { describe, expect, it } from "vitest";
import { nvidiaDriverTooOld, tryEncoder } from "../main/engine/hardware";
import { cardSummary, driverHelp, NO_CARD, NOT_IN_BUILD } from "./graphicsCard";
import type { HardwareStatus } from "./ipc";

type R = HardwareStatus["encoders"]["nvenc"];
const hw = (nvenc: R, amf: R = { ok: false, reason: NO_CARD }, qsv: R = { ok: false, reason: NO_CARD }): HardwareStatus => ({ ffmpegPath: "f", ffmpegVersion: "v", testedAt: "", encoders: { nvenc, amf, qsv } });
const OLD_DRIVER = "Driver does not support the required nvenc API version. Required: 13.1 Found: 12.2";

describe("the graphics card in plain words (docs/36)", () => {
  it("names the makers that work", () => {
    expect(cardSummary(hw({ ok: true })).ready).toBe("NVIDIA");
    expect(cardSummary(hw({ ok: true }, undefined, { ok: true })).ready).toBe("NVIDIA and Intel");
  });

  it("none works: the reason, and a few words for Shrink's GPU line", () => {
    expect(cardSummary(hw({ ok: false, reason: NO_CARD }))).toEqual({ ready: null, why: "No compatible graphics card or driver found.", short: "No compatible card found", driverTooOld: false });
    expect(cardSummary(hw({ ok: false, reason: NOT_IN_BUILD }, { ok: false, reason: NOT_IN_BUILD }, { ok: false, reason: NOT_IN_BUILD })).short).toBe("Not in this FFmpeg");
    expect(cardSummary(hw({ ok: false, reason: NO_CARD }, { ok: false, reason: "Graphics driver too old or missing" })).short).toBe("AMD driver too old or missing");
    expect(cardSummary(hw({ ok: false, reason: "OpenEncodeSessionEx failed" }))).toMatchObject({ why: "NVIDIA: OpenEncodeSessionEx failed.", short: "NVIDIA card failed the test" });
  });

  it("NVIDIA driver too old: found by FFmpeg's own words, first or second try", async () => {
    expect(nvidiaDriverTooOld(OLD_DRIVER)).toBe(true);
    const r = await tryEncoder("nvenc", async () => ({ ok: false, stderr: OLD_DRIVER }));
    expect(r).toEqual({ ok: false, reason: "NVIDIA driver too old", driverTooOld: true });
    expect(cardSummary(hw(r))).toMatchObject({ short: "NVIDIA driver too old", driverTooOld: true });
    expect(await tryEncoder("amf", async () => ({ ok: false, stderr: OLD_DRIVER }))).not.toHaveProperty("driverTooOld");
  });

  // 8.1.1, 8.1.2, 9.1 and the 2026-07-27 daily build: the numbers inside the real builds (docs/38).
  const TOO_NEW = (driver: string) => `This FFmpeg needs ${driver}. GTX 900 and 10 cards can't get it. FFmpeg 8.1.1 works with them.`;
  const UPDATE = "Update your NVIDIA driver, then press Re-test in Settings."; // on the "FFmpeg found" page
  it.each([
    ["8.1.1", "8.1.1-full_build-www.gyan.dev", "570.0", UPDATE],
    ["8.1.2", "8.1.2-full_build-www.gyan.dev", "610.00", TOO_NEW("NVIDIA driver 610 or newer")],
    ["9.1", "9.1-full_build-www.gyan.dev", "610.00", TOO_NEW("NVIDIA driver 610 or newer")],
    ["a daily build that asks for 570", "2025-11-27-git-full_build", "570.0", UPDATE],
    ["a later daily build, if it asks for 570", "2026-12-21-git-full_build", "570.0", UPDATE],
    ["a daily build that asks for 610", "2026-07-27-git-a757b708ae-full_build", "610.00", TOO_NEW("NVIDIA driver 610 or newer")],
    ["the 580 series itself", "9.9", "582.28", UPDATE],
    ["just above it", "8.1", "590.44", TOO_NEW("NVIDIA driver 590.44 or newer")],
  ])("%s: goes by the driver number in FFmpeg's own message", async (_name, version, driver, text) => {
    const stderr = `[hevc_nvenc @ 0x1] ${OLD_DRIVER}\n[hevc_nvenc @ 0x1] The minimum required Nvidia driver for nvenc is ${driver} or newer\n`;
    const r = await tryEncoder("nvenc", async () => ({ ok: false, stderr }));
    expect(r).toMatchObject({ ok: false, driverTooOld: true, driverNeeded: driver });
    expect(driverHelp(r.driverNeeded, version)).toEqual({ text, download: text !== UPDATE });
    // In Settings the button is right there; the other message is the same in both places.
    expect(driverHelp(r.driverNeeded, version, true).text).toBe(text === UPDATE ? "Update your NVIDIA driver, then press Re-test." : text);
  });

  it("no number in the message: every FFmpeg newer than 8.1.1 counts as too new, 8.1.2 included", async () => {
    for (const stderr of [OLD_DRIVER, "The minimum required Nvidia driver for nvenc is (unknown) or newer"]) {
      const r = await tryEncoder("nvenc", async () => ({ ok: false, stderr }));
      expect(r).toEqual({ ok: false, reason: "NVIDIA driver too old", driverTooOld: true });
    }
    for (const v of ["8.1.2-full_build-www.gyan.dev", "9.1", "2026-07-27-git-a757b708ae-full_build"]) expect(driverHelp(undefined, v), v).toEqual({ text: TOO_NEW("a newer NVIDIA driver"), download: true });
    for (const v of ["8.1.1-full_build-www.gyan.dev", "8.1", "7.1", "2025-11-27-git-full_build"]) expect(driverHelp(undefined, v), v).toEqual({ text: UPDATE, download: false });
  });
});
