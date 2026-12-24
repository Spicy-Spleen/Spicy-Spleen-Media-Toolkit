// Inspect saves its report only when asked (owner, 2026-11-24): "Save report" writes the .txt and
// .json, and copies a deep scan's spectrum picture from the temporary folder beside them.

import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { reportBase, saveReport } from "./inspect";
import type { DeepResult, InspectReport } from "../shared/inspect";

const probe = { format: { filename: "D:\\a.mp4", duration: "10", size: "1000" }, streams: [{ index: 0, codec_type: "video", codec_name: "h264", width: 64, height: 64 }] };
const EMPTY_DEEP = { analysedSec: 10, frames: 0, keptFrames: 0, idet: null, vfr: null, crop: null, black: [], frozen: [], cuts: [], silence: [], loudness: null, volume: null, channels: [], ceilingHz: null, sampleRate: null, bitrate: [], keyframes: null, spectrumPng: null };
const report = (deep: Partial<DeepResult> | null = null): InspectReport =>
  ({
    version: 1,
    generated: "2026-11-24T12:00:00.000+00:00",
    file: { name: "a.mp4", path: "D:\\a.mp4", sizeBytes: 1000, dates: { created: null, modified: null, accessed: null } },
    probe,
    head: { encoderSettings: null, mp4Layout: null },
    dateClues: [],
    deep: deep && ({ ...EMPTY_DEEP, ...deep } as DeepResult),
    findings: [],
    suggestions: [],
  }) as InspectReport;

const dirs: string[] = [];
const tmp = () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), "ss-inspect-save-"));
  dirs.push(d);
  return d;
};
afterEach(() => {
  for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true });
});

describe("Inspect: Save report", () => {
  it("writes the .txt and .json only when called; nothing exists before", () => {
    const reports = path.join(tmp(), "SpicySpleen Reports");
    const base = reportBase(reports, "D:\\a.mp4");
    expect(fs.existsSync(reports)).toBe(false);
    const r = saveReport(base, report(), JSON.stringify(probe));
    expect(fs.existsSync(r.txt)).toBe(true);
    expect(JSON.parse(fs.readFileSync(r.json, "utf8")).file.name).toBe("a.mp4");
  });

  it("copies the spectrum from the temporary folder beside the report and points at the copy", () => {
    const temp = tmp();
    const reports = path.join(tmp(), "Reports");
    const png = path.join(temp, "a_Full_Report_Spectrum.png");
    fs.writeFileSync(png, "png");
    const base = reportBase(reports, "D:\\a.mp4");
    const r = saveReport(base, report({ spectrumPng: png }), JSON.stringify(probe));
    expect(r.report.deep?.spectrumPng).toBe(`${base}_Spectrum.png`);
    expect(fs.readFileSync(`${base}_Spectrum.png`, "utf8")).toBe("png");
    expect(fs.readFileSync(r.txt, "utf8")).toContain(`${base}_Spectrum.png`);
    expect(fs.existsSync(png)).toBe(true); // the temporary picture is left alone
  });
});
