// Utilities → Subtitles → Add to a video (docs/25 step 2, owner 2026-12-22): puts SRT files into an MKV or MP4 as
// new subtitle tracks, in a new file of the same type (Subtitled_<name>). Nothing is re-encoded except the new
// subtitles (SRT for MKV, MP4's own text format for MP4).
//
// Checked with the owner's FFmpeg (2026-07 build) on 2026-12-22:
// - `-map 0` copies video, sound, existing subtitles (their language, name and flags), fonts and cover art;
//   chapters come along by themselves.
// - An MP4 data track (timecode "tmcd") makes the MP4 writer fail ("Could not find tag for codec none"), so data
//   tracks are left out; a timecode is written again from the video's timecode tag anyway. Other data tracks
//   (GoPro telemetry…) are lost: the row says so.
// - MP4 drops a track's "title"; "handler_name" is kept, so MP4 gets both.
// - New tracks get an explicit disposition (0, or forced), so FFmpeg doesn't switch the first one on by itself. MKV
//   then leaves them all off. MP4's writer always switches on the first subtitle track when none is on; that can't
//   be turned off, so the row says so.
// - An SRT that isn't UTF-8/UTF-16 is read with -sub_charenc <code page> before its -i (found when the file was
//   added; build() stays pure).

import { hvc1Copied } from "../shared/hevcTag";
import { basename, extension } from "../shared/output";
import { lostDataNotice } from "./dataTracks";
import type { JobSpec, Notice, Recipe } from "./types";

export const subtitlesAdd: Recipe = {
  id: "subtitles-add",
  section: "utilities",
  name: "Add subtitles to a video",
  shortName: "Add subtitles",
  tagline: "Puts SRT files into an MKV or MP4.",
  summary: "Put SRT subtitle files into an MKV or MP4 as new subtitle tracks, in a new file. Nothing else changes.",
  help:
    "Video, sound, the subtitles already in the file, fonts, chapters and cover art are copied as they are. Each SRT " +
    "becomes a new track after the existing ones, with its language and name, switched off unless you choose " +
    "Forced. Output Subtitled_<name>, the same type as your video. Drop SRT files on a video's row, or on the page: " +
    "each goes to the video whose name it starts with (Movie.en.srt → Movie.mkv).",
  accepts: ["mkv", "mp4"],
  inputMode: "batch",
  subtitleInputs: true,
  defaultPattern: "{prefix}_{name}.{ext}",
  options: [],
  build(input, _o, probe) {
    const ext = extension(input.path) === "mp4" ? "mp4" : "mkv";
    const mp4 = ext === "mp4";
    const output = { prefix: "Subtitled", ext };
    const subs = input.subtitles ?? [];
    if (!subs.length) {
      return [{ args: [], output, needs: ["subtitle files"], warnings: ["Add SRT files: drop them on this row, or use Add SRT files…"] }];
    }
    const broken = subs.filter((s) => s.problem);
    if (broken.length) {
      return [{ args: [], output, needs: ["subtitle files"], warnings: broken.map((s) => `${basename(s.path)}: ${s.problem} Remove it to go on.`) }];
    }
    const existing = probe?.subtitles.length ?? 0;
    const args: string[] = ["-i", input.path];
    subs.forEach((s) => args.push(...(s.charset ? ["-sub_charenc", s.charset] : []), "-i", s.path));
    args.push("-map", "0", "-map", "-0:d?");
    subs.forEach((_s, j) => args.push("-map", `${j + 1}:0`));
    args.push("-c", "copy", ...hvc1Copied(probe?.video, ext, true));
    subs.forEach((s, j) => {
      const k = existing + j;
      args.push(`-c:s:${k}`, mp4 ? "mov_text" : "srt", `-metadata:s:s:${k}`, `language=${s.language ?? "und"}`);
      const label = s.label.trim();
      if (label) {
        args.push(`-metadata:s:s:${k}`, `title=${label}`);
        if (mp4) args.push(`-metadata:s:s:${k}`, `handler_name=${label}`);
      }
      args.push(`-disposition:s:${k}`, s.forced ? "forced" : "0");
    });

    const notices: Notice[] = [];
    const lost = lostDataNotice(probe);
    if (lost) notices.push(lost);
    if (mp4 && !probe?.subtitles.some((s) => s.isDefault)) {
      notices.push({
        level: "info",
        text: "In MP4 one subtitle track is always marked as on: FFmpeg switches on the first one when none is. In MKV they all stay off.",
      });
    }
    const job: JobSpec = { args, output, notices, note: `${subs.length} subtitle file${subs.length === 1 ? "" : "s"} added` };
    return [job];
  },
};
