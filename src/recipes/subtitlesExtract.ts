// Utilities: save subtitles as SRT files. Replaces Subtitle_Extract_(SRT).bat.
// Same command per track as the BAT: -map 0:s:N -c:s srt -> Subs_<name>_<N>.srt (N from 0).
// Difference: the BAT tries track 0, 1, 2... and stops at the first failure, so one picture
// track (PGS/DVD, which cannot become text) hid every text track after it. The app makes one
// job per text track and lists picture tracks as skipped.

import { languageName } from "../shared/languages";
import type { JobSpec, Recipe } from "./types";

export const subtitlesExtract: Recipe = {
  id: "subtitles-extract",
  section: "utilities",
  name: "Save subtitles as SRT",
  // docs/25 step 2: shown as Utilities → Subtitles → "Save from a video".
  shortName: "Save subtitles",
  tagline: "Saves a video's text subtitles as SRT files.",
  summary: "Save every text subtitle track of a video as its own .srt file.",
  help:
    "One file per track: Subs_<name>_0.srt, Subs_<name>_1.srt... (numbered from 0). Styling (fonts, colors, positions) is " +
    "reduced to plain text. Picture subtitles (Blu-ray PGS, DVD) cannot become text and are skipped.",
  accepts: ["mkv", "mp4", "m4v", "mov", "webm", "avi", "ts", "m2ts", "mts"],
  inputMode: "batch",
  defaultPattern: "{prefix}_{name}_{n}.{ext}",
  options: [],
  build(input, _o, probe) {
    const subs = probe?.subtitles ?? [];
    const picture = subs.filter((s) => s.imageBased);
    const warnings = picture.length ? [`Picture subtitles skipped: track ${picture.map((s) => s.index + 1).join(", ")} (cannot become text)`] : [];
    const note = picture.length ? `${picture.length} picture track${picture.length > 1 ? "s" : ""} skipped` : undefined;
    const jobs: JobSpec[] = subs
      .filter((s) => !s.imageBased)
      .map((s) => ({
        args: ["-i", input.path, "-map", `0:s:${s.index}`, "-c:s", "srt"],
        output: { prefix: "Subs", ext: "srt", n: String(s.index) },
        progress: { by: "time" as const },
        warnings,
        label: [languageName(s.language) ?? `Track ${s.index + 1}`, s.signsOnly ? "signs" : ""].filter(Boolean).join(" "),
        note,
      }));
    if (jobs.length === 0 && probe) {
      return [{ args: [], output: { prefix: "Subs", ext: "srt" }, nothing: subs.length ? "This file only has picture subtitles, which can't be turned into text." : "This file has no subtitles." }];
    }
    return jobs;
  },
};
