// Engine: finds a working ffmpeg.exe + ffprobe.exe.
// Order (spec section 4): path saved in settings, a "bin" folder beside the app, then PATH.
// Nothing here may assume a fixed install location such as C:\Tools.

import * as path from "node:path";
import type { FfmpegSource, FfmpegStatus } from "../../shared/ipc";
import { parseEncoders } from "../../shared/requirements";

export interface Candidate {
  ffmpegPath: string;
  source: FfmpegSource;
}

export interface LocatorInputs {
  /** Value saved in settings: either ffmpeg.exe itself or the folder holding it. */
  settingsPath?: string;
  /** Folders the app lives in (portable exe folder, install folder, project folder in dev). */
  appDirs: string[];
  /** The PATH environment variable. */
  pathEnv?: string;
}

export interface LocatorDeps {
  fileExists(p: string): boolean;
  /** Runs `<exe> -hide_banner -version` and returns stdout, or throws. */
  runVersion(exe: string): Promise<string>;
  /** Runs `<exe> -hide_banner -encoders` and returns stdout (optional; tests may leave it out). */
  runEncoders?(exe: string): Promise<string>;
}

const FFMPEG = "ffmpeg.exe";
const FFPROBE = "ffprobe.exe";

/** Builds the ordered, de-duplicated list of places to look. Pure, so it is unit-tested. */
export function buildCandidates(inputs: LocatorInputs): Candidate[] {
  const out: Candidate[] = [];
  const seen = new Set<string>();
  const add = (p: string, source: FfmpegSource) => {
    const key = path.win32.normalize(p).toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    out.push({ ffmpegPath: path.win32.normalize(p), source });
  };

  const saved = inputs.settingsPath?.trim();
  if (saved) {
    add(saved.toLowerCase().endsWith(".exe") ? saved : path.win32.join(saved, FFMPEG), "settings");
  }
  for (const dir of inputs.appDirs) {
    add(path.win32.join(dir, "bin", FFMPEG), "beside-app");
  }
  for (const dir of (inputs.pathEnv ?? "").split(";")) {
    const d = dir.trim().replace(/^"(.*)"$/, "$1");
    if (d) add(path.win32.join(d, FFMPEG), "path");
  }
  return out;
}

/** Reads the version from the first line of `-version` output, e.g. "ffmpeg version 7.1 Copyright...". */
export function parseVersion(stdout: string, program: "ffmpeg" | "ffprobe"): string | null {
  const m = new RegExp(`^${program} version (\\S+)`, "m").exec(stdout);
  return m ? m[1] : null;
}

export function isGplBuild(stdout: string): boolean {
  return /--enable-gpl\b/.test(stdout);
}

/** Tries each candidate in order and returns the first one where both programs run. */
export async function locateFfmpeg(inputs: LocatorInputs, deps: LocatorDeps): Promise<FfmpegStatus> {
  const checked: { path: string; source: FfmpegSource; problem: string }[] = [];

  for (const c of buildCandidates(inputs)) {
    if (!deps.fileExists(c.ffmpegPath)) {
      // Missing files on PATH are normal (most PATH folders have no ffmpeg); only record
      // misses for places the user or the app layout points at.
      if (c.source !== "path") checked.push({ path: c.ffmpegPath, source: c.source, problem: "not found" });
      continue;
    }
    const probePath = path.win32.join(path.win32.dirname(c.ffmpegPath), FFPROBE);
    if (!deps.fileExists(probePath)) {
      checked.push({ path: c.ffmpegPath, source: c.source, problem: "ffprobe.exe is not in the same folder" });
      continue;
    }
    try {
      const ffOut = await deps.runVersion(c.ffmpegPath);
      const version = parseVersion(ffOut, "ffmpeg");
      if (!version) throw new Error("did not report a version");
      const probeOut = await deps.runVersion(probePath);
      const ffprobeVersion = parseVersion(probeOut, "ffprobe");
      if (!ffprobeVersion) throw new Error("ffprobe did not report a version");
      let encoders: string[] | undefined;
      try {
        if (deps.runEncoders) encoders = parseEncoders(await deps.runEncoders(c.ffmpegPath));
      } catch {
        encoders = undefined; // unknown: the tools themselves will report a missing encoder
      }
      return {
        ok: true,
        encoders,
        configuration: /^\s*configuration:\s*(.*)$/m.exec(ffOut)?.[1]?.trim(),
        ffmpegPath: c.ffmpegPath,
        ffprobePath: probePath,
        source: c.source,
        version,
        ffprobeVersion,
        gpl: isGplBuild(ffOut),
      };
    } catch (err) {
      checked.push({ path: c.ffmpegPath, source: c.source, problem: `would not run (${(err as Error).message})` });
    }
  }

  return {
    ok: false,
    reason:
      checked.length === 0
        ? "FFmpeg was not found. Point the app at your ffmpeg.exe, or put a bin folder with ffmpeg.exe and ffprobe.exe beside the app."
        : "No working FFmpeg was found in the places checked.",
    checked,
  };
}
