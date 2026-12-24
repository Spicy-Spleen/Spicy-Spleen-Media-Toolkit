import { describe, expect, it } from "vitest";
import { audioToConvert, exactArgs, filmstripArgs, instantArgs, keyframeProbeArgs, previewCopyArgs, sec, waveformArgs } from "./args";
import {
  actionPenaltyDb,
  analyzeSound,
  clampMarks,
  defaultMarks,
  instantCut,
  FAR_KEYFRAME_SEC,
  keyframeAtOrBefore,
  parseKeyframes,
  proposeAround,
  setIn,
  setOut,
  snapInToKeyframe,
  WAVE_RATE,
} from "./marks";
import { buildClipName, cleanPart, DEFAULT_NAME_PATTERN } from "./naming";
import {
  addRecent,
  applyFinished,
  clipName,
  cutSig,
  cutState,
  DEFAULT_CLIP_SETTINGS,
  chosenOutput,
  withOutput,
  DEFAULT_TAGS,
  inRecent,
  matchCount,
  MAX_RECENT,
  mergeFolder,
  needsCut,
  newEntry,
  planClip,
  readProject,
  readSettings,
  removeRecent,
  sameValue,
  setAsideCopies,
  toggleTag,
} from "./project";
import { clipIdentity, hasCopySuffix, parseXboxName, stamp, stripCopySuffix } from "./xboxName";

const SRC = "C:\\Clips\\Predecessor-2026_11_30-04_33_22.mp4";
const META = { title: "Predecessor – 2026-11-29 23-33-22 – triple", comment: "triple · Kill", original: "Predecessor-2026_11_30-04_33_22.mp4" };
const META_ARGS = [
  "-map_metadata", "0",
  "-metadata", "title=Predecessor – 2026-11-29 23-33-22 – triple",
  "-metadata", "comment=triple · Kill",
  "-metadata", "description=Cut from Predecessor-2026_11_30-04_33_22.mp4",
];

describe("Xbox file names", () => {
  it("reads game and UTC time, game names with hyphens and spaces included", () => {
    const x = parseXboxName("Deadzone Rogue 2 Demo-2026_10_15-03_15_33.mp4")!;
    expect(x.game).toBe("Deadzone Rogue 2 Demo");
    expect(x.recorded.toISOString()).toBe("2026-10-15T03:15:33.000Z");
    expect(parseXboxName("Spider-Man 2-2026_01_02-10_00_00")!.game).toBe("Spider-Man 2");
  });
  it("refuses other names and impossible dates", () => {
    expect(parseXboxName("Episode 01.mp4")).toBeNull();
    expect(parseXboxName("Halo-2026_13_40-03_15_33.mp4")).toBeNull();
    expect(parseXboxName("-2026_01_01-03_15_33.mp4")).toBeNull();
  });
  it("stamps without colons; UTC and local", () => {
    const d = new Date(Date.UTC(2026, 10, 30, 4, 33, 22));
    expect(stamp(d, "utc")).toEqual({ date: "2026-11-30", time: "04-33-22" });
    const l = stamp(d, "local");
    expect(l.time).toBe(`${String(d.getHours()).padStart(2, "0")}-${String(d.getMinutes()).padStart(2, "0")}-22`);
  });
  it("non-Xbox files use their own name and modified time", () => {
    const id = clipIdentity("My clip.mp4", new Date(Date.UTC(2026, 0, 2, 3, 4, 5)), "utc");
    expect(id).toMatchObject({ game: "My clip", date: "2026-01-02", time: "03-04-05", fromXbox: false });
  });
});

describe("clip names", () => {
  const v = { game: "Predecessor", date: "2026-11-29", time: "23-33-22", label: "triple kill" };
  it("default pattern", () => {
    expect(buildClipName(DEFAULT_NAME_PATTERN, v)).toBe("Predecessor – 2026-11-29 23-33-22 – triple kill");
  });
  it("an empty label takes its separator with it", () => {
    expect(buildClipName(DEFAULT_NAME_PATTERN, { ...v, label: "" })).toBe("Predecessor – 2026-11-29 23-33-22");
  });
  it("an empty first token takes the separator after it", () => {
    expect(buildClipName("{label} – {game}", { ...v, label: "" })).toBe("Predecessor");
  });
  it("cleans characters Windows refuses, and braces", () => {
    expect(buildClipName("{game} {label}", { ...v, label: 'a:b?"c" {game}' })).toBe("Predecessor a_b__c_ _game");
    expect(cleanPart("  x\\y  ")).toBe("x_y");
  });
  it("unknown tokens stay as text, {tags} and {n} fill", () => {
    expect(buildClipName("{game} {foo} {tags} {n}", { ...v, tags: "Kill, Funny", n: "2" })).toBe("Predecessor {foo} Kill, Funny 2".replace(/[{}]/g, "_"));
  });
  it("never empty", () => {
    expect(buildClipName("{label}", { label: "" })).toBe("clip");
    expect(buildClipName("{label}", { label: "", game: "Halo" })).toBe("Halo");
  });
});

describe("marks", () => {
  it("defaults: whole clip, ACTION at the loudest moment", () => {
    expect(defaultMarks(59.4929, 36.875)).toEqual({ in: 0, action: 36.875, out: 59.493 });
    expect(defaultMarks(10, null).action).toBeNull();
  });
  it("A proposes 8 s before / 4 s after ACTION, inside the clip", () => {
    expect(proposeAround({ in: 0, action: 36.88, out: 59.49 }, 59.49)).toEqual({ in: 28.88, action: 36.88, out: 40.88 });
    expect(proposeAround({ in: 0, action: 3, out: 59 }, 59)).toEqual({ in: 0, action: 3, out: 7 });
    expect(proposeAround({ in: 0, action: 58, out: 59 }, 59)).toEqual({ in: 50, action: 58, out: 59 });
    expect(proposeAround({ in: 1, action: null, out: 5 }, 59)).toEqual({ in: 1, action: null, out: 5 });
  });
  it("IN after OUT moves OUT to the end; OUT before IN moves IN to 0", () => {
    expect(setIn({ in: 0, action: null, out: 10 }, 20, 60)).toEqual({ in: 20, action: null, out: 60 });
    expect(setOut({ in: 30, action: null, out: 60 }, 10, 60)).toEqual({ in: 0, action: null, out: 10 });
  });
  it("clamps into the clip with a minimum length", () => {
    expect(clampMarks({ in: -3, action: 99, out: 99 }, 60)).toEqual({ in: 0, action: 60, out: 60 });
    expect(clampMarks({ in: 10, action: null, out: 10 }, 60)).toEqual({ in: 10, action: null, out: 10.2 });
  });
});

describe("keyframes and Instant cuts", () => {
  // Real ffprobe output shape (Predecessor clip, docs/18): keyframes every 1.0177 s from 0.050050.
  const csv = "0.050050,K__\r\n0.083417,___\r\n1.067733,K__\r\n2.085417,K__\r\n3.103100,K_\r\nN/A,K__\r\n";
  const kfs = parseKeyframes(csv);
  it("parses keyframe times", () => {
    expect(kfs).toEqual([0.05, 1.068, 2.085, 3.103]);
  });
  it("snaps IN back to the keyframe at or before it", () => {
    expect(keyframeAtOrBefore(kfs, 2.5)).toBe(2.085);
    expect(keyframeAtOrBefore(kfs, 2.085)).toBe(2.085);
    expect(keyframeAtOrBefore(kfs, 0.02)).toBe(0);
    expect(keyframeAtOrBefore([], 5)).toBe(0);
  });
  it("Instant: IN snaps back to the keyframe at or before it; OUT and ACTION never move", () => {
    const m = { in: 2.5, action: 3.3, out: 3.71 };
    expect(snapInToKeyframe(m, kfs)).toEqual({ in: 2.085, action: 3.3, out: 3.71 });
    expect(snapInToKeyframe({ ...m, in: 0.02 }, kfs).in).toBe(0); // before the first keyframe: the file's start
    expect(snapInToKeyframe(m, null)).toBe(m);
    expect(snapInToKeyframe({ ...m, in: 0 }, kfs).in).toBe(0);
  });
  it("polish pass 1: IN snaps only when the keyframe is at most FAR_KEYFRAME_SEC (2 s) back; never jumps to the start", () => {
    expect(FAR_KEYFRAME_SEC).toBe(2);
    const obs = [0, 5, 10, 15]; // keyframes every 5 s (like the owner's OBS recording)
    const m = { in: 13.2, action: 14, out: 18 };
    expect(snapInToKeyframe(m, obs)).toBe(m); // 3.2 s back: IN stays
    expect(snapInToKeyframe({ ...m, in: 11.9 }, obs).in).toBe(10); // 1.9 s back: snaps
    expect(snapInToKeyframe({ ...m, in: 12 }, obs).in).toBe(10); // exactly 2 s: snaps
    expect(snapInToKeyframe({ ...m, in: 4.2 }, [0, 30]).in).toBe(4.2); // one keyframe at the start: never jumps there
    expect(instantCut(obs, m)).toMatchObject({ start: 10, earlyBy: 3.2, far: true }); // the timeline still shows the real start
  });
  it("reports how early the cut lands and flags far keyframes", () => {
    expect(instantCut(kfs, { in: 2.5, action: null, out: 3 })).toEqual({ start: 2.085, end: 3, earlyBy: 0.415, far: false });
    expect(instantCut([0.05, 10], { in: 9, action: null, out: 9.5 })).toMatchObject({ start: 0.05, far: true });
    expect(instantCut(kfs, { in: 0, action: null, out: 3 }).start).toBe(0);
  });
});

describe("sound", () => {
  it("peaks per 20 ms and the loudest 0.25 s window", () => {
    const pcm = new Int16Array(WAVE_RATE * 4); // 4 s
    for (let i = WAVE_RATE * 2; i < WAVE_RATE * 2.25; i++) pcm[i] = i % 2 ? 16000 : -16000; // loud at 2.0-2.25 s
    for (let i = 0; i < WAVE_RATE * 0.25; i++) pcm[i] = i % 2 ? 4000 : -4000;
    const a = analyzeSound(pcm);
    expect(a.peaks.length).toBe(200);
    expect(a.peaks[100]).toBeCloseTo(16000 / 32768, 2);
    expect(a.loudest).toBe(2.125);
    expect(a.loudMoments).toEqual([2.125, 0.125]);
  });
  it("silence has no loudest moment", () => {
    expect(analyzeSound(new Int16Array(WAVE_RATE)).loudest).toBeNull();
    expect(analyzeSound(new Int16Array(WAVE_RATE)).action).toBeNull();
  });
  // A 60 s capture clip with a burst at `t` of amplitude `amp`.
  const burst = (pcm: Int16Array, t: number, amp: number) => {
    for (let i = Math.round(WAVE_RATE * t); i < WAVE_RATE * (t + 0.25); i++) pcm[i] = i % 2 ? amp : -amp;
  };
  it("ACTION guess prefers loud moments 5-25 s before the end", () => {
    const pcm = new Int16Array(WAVE_RATE * 60);
    burst(pcm, 2, 12000); // early and a bit louder (~2.5 dB): the old guess
    burst(pcm, 45, 9000);
    const a = analyzeSound(pcm);
    expect(a.loudest).toBe(2.125);
    expect(a.action).toBe(45.125);
    expect(a.loudMoments).toEqual([2.125, 45.125]); // the loud-moment pips are unchanged
  });
  it("an early sound still wins when it is much louder", () => {
    const pcm = new Int16Array(WAVE_RATE * 60);
    burst(pcm, 2, 30000); // ~13 dB louder
    burst(pcm, 45, 6000);
    expect(analyzeSound(pcm).action).toBe(2.125);
  });
  it("the penalty: none in the zone, grows earlier (max 9 dB) and in the last 5 s; none for long recordings", () => {
    expect(actionPenaltyDb(45, 60)).toBe(0);
    expect(actionPenaltyDb(25, 60)).toBe(5);
    expect(actionPenaltyDb(0, 60)).toBe(9);
    expect(actionPenaltyDb(59, 60)).toBeCloseTo(2.4);
    expect(actionPenaltyDb(10, 600)).toBe(0);
  });
});

describe("FFmpeg arguments", () => {
  it("seconds without float noise", () => {
    expect(sec(28.880000000001)).toBe("28.88");
    expect(sec(12)).toBe("12");
    expect(sec(0)).toBe("0");
    expect(sec(-1)).toBe("0");
  });
  it("Instant: input seek, copy, make_zero, metadata, faststart (checked on real Xbox clips 2026-12-03)", () => {
    expect(instantArgs(SRC, { in: 28.88, action: 36.88, out: 40.88 }, META, "mp4")).toEqual([
      "-ss", "28.88", "-i", SRC, "-t", "12",
      "-map", "0:V:0", "-map", "0:a?",
      "-c", "copy", "-avoid_negative_ts", "make_zero",
      ...META_ARGS,
      "-movflags", "+faststart",
    ]);
  });
  it("Instant into MKV has no faststart", () => {
    expect(instantArgs("a.mkv", { in: 0, action: null, out: 5 }, META, "mkv")).not.toContain("-movflags");
  });
  it("Exact: x264 CRF 18, frame timing and sound kept", () => {
    expect(exactArgs(SRC, { in: 28.88, action: null, out: 40.88 }, META, "mp4")).toEqual([
      "-ss", "28.88", "-i", SRC, "-t", "12",
      "-map", "0:V:0", "-map", "0:a?",
      "-c:v", "libx264", "-preset", "medium", "-crf", "18", "-pix_fmt", "yuv420p",
      "-fps_mode", "passthrough",
      "-c:a", "copy",
      ...META_ARGS,
      "-movflags", "+faststart",
    ]);
  });
  it("keyframe probe, sound wave, thumbnail strip, preview copy", () => {
    expect(keyframeProbeArgs(SRC)).toEqual(["-v", "error", "-select_streams", "V:0", "-show_entries", "packet=pts_time,flags", "-of", "csv=p=0", SRC]);
    expect(waveformArgs(SRC)).toEqual(["-hide_banner", "-v", "error", "-nostdin", "-i", SRC, "-map", "0:a:0", "-vn", "-ac", "1", "-ar", "8000", "-f", "s16le", "pipe:1"]);
    expect(filmstripArgs(SRC, 59.493)).toEqual([
      "-hide_banner", "-v", "error", "-nostdin", "-skip_frame", "nokey", "-i", SRC, "-map", "0:V:0",
      "-vf", "fps=12/59.493,scale=192:-2,tile=12x1", "-frames:v", "1", "-f", "image2pipe", "-c:v", "mjpeg", "-q:v", "5", "pipe:1",
    ]);
    // Second try for a clip with one keyframe: every frame is decoded.
    expect(filmstripArgs(SRC, 0.5, 12, 192, false).slice(0, 6)).toEqual(["-hide_banner", "-v", "error", "-nostdin", "-i", SRC]);
    expect(previewCopyArgs(SRC)).toEqual([
      "-hide_banner", "-v", "error", "-nostdin", "-i", SRC, "-map", "0:V:0", "-map", "0:a:0?", "-vf", "scale=-2:540",
      "-c:v", "libx264", "-preset", "veryfast", "-crf", "26", "-pix_fmt", "yuv420p", "-c:a", "aac", "-b:a", "128k", "-movflags", "+faststart",
    ]);
  });
});

describe("project and plan", () => {
  const id = { game: "Predecessor", date: "2026-11-29", time: "23-33-22", fromXbox: true, sortTime: 0 };
  const src = { path: SRC, durationSec: 59.493, hdr: false, keyframes: [0.05, 27.533, 28.551, 29.569] };
  const entry = { ...newEntry("Predecessor-2026_11_30-04_33_22.mp4", 1, 2), label: "triple", tags: ["Kill"], marks: { in: 28.88, action: 36.88, out: 40.88 } };
  // The arguments checked on real clips (docs/18), without R4's 2 s after OUT (tested on its own below).
  const NO_TAIL = { ...DEFAULT_CLIP_SETTINGS, afterOutSec: 0 };

  it("a processed clip never looks like an original: tags stand in for a missing label, else 'cut'", () => {
    const bare = newEntry("x.mp4", 1, 2);
    expect(clipName({ ...bare, label: "tower dive", tags: ["Kill"] }, id, DEFAULT_NAME_PATTERN)).toBe("Predecessor – 2026-11-29 23-33-22 – tower dive");
    expect(clipName({ ...bare, tags: ["Kill", "Clutch"] }, id, DEFAULT_NAME_PATTERN)).toBe("Predecessor – 2026-11-29 23-33-22 – kill, clutch");
    expect(clipName(bare, id, DEFAULT_NAME_PATTERN)).toBe("Predecessor – 2026-11-29 23-33-22 – cut");
    expect(clipName({ ...bare, label: "  " }, id, DEFAULT_NAME_PATTERN)).toBe("Predecessor – 2026-11-29 23-33-22 – cut");
    // Pattern with {tags}: tags are not repeated in the label's place.
    expect(clipName({ ...bare, tags: ["Kill"] }, id, "{game} {label} {tags}")).toBe("Predecessor Kill");
    // Pattern without {label} or {tags}: " – cut" is added.
    expect(clipName(bare, id, "{game} {date}")).toBe("Predecessor 2026-11-29 – cut");
  });
  it("Instant plan: name, extension, real start on the keyframe", () => {
    const p = planClip(src, entry, id, NO_TAIL);
    expect(p).toMatchObject({ ok: true, mode: "instant", name: META.title, ext: "mp4", subfolder: null, realStart: 28.551 });
    if (p.ok) expect(p.args).toEqual(instantArgs(SRC, entry.marks, META, "mp4"));
  });
  it("one clip set to Exact (E) is Exact in an Instant batch; Exact writes MP4", () => {
    const p = planClip({ ...src, path: "C:\\a.mkv" }, { ...entry, exact: true }, id, DEFAULT_CLIP_SETTINGS);
    expect(p).toMatchObject({ ok: true, mode: "exact", ext: "mp4", realStart: 28.88 });
  });
  it("review #6: Precise writes MP4, so sound MP4 can't hold becomes AAC (only that track), with a note; Fast unchanged", () => {
    const pcm = { ...src, path: "C:\\cap.mov", audio: [{ codec: "pcm_s16le", channels: 2 }, { codec: "aac", channels: 2 }, { codec: "flac", channels: 6 }] };
    const p = planClip(pcm, { ...entry, exact: true }, id, NO_TAIL);
    expect(p).toMatchObject({ ok: true, mode: "exact", ext: "mp4", audioNote: expect.stringMatching(/^Sound converted to AAC \(PCM_S16LE, FLAC in an MP4 /) });
    if (p.ok) {
      // The picture is exactly as before; the sound is copied, except tracks 0 (stereo, 192k) and 2 (5.1, 384k).
      const a = p.args;
      expect(a.slice(a.indexOf("-c:v"), a.indexOf("-c:v") + 8)).toEqual(["-c:v", "libx264", "-preset", "medium", "-crf", "18", "-pix_fmt", "yuv420p"]);
      expect(a.slice(a.indexOf("-c:a"), a.indexOf("-c:a") + 10)).toEqual(["-c:a", "copy", "-c:a:0", "aac", "-b:a:0", "192k", "-c:a:2", "aac", "-b:a:2", "384k"]);
      expect(a).not.toContain("-c:a:1");
    }
    // Sound MP4 holds: copied exactly as before, no note.
    const ok = planClip({ ...src, audio: [{ codec: "aac", channels: 2 }] }, { ...entry, exact: true }, id, NO_TAIL);
    expect(ok).toMatchObject({ ok: true, audioNote: null });
    if (ok.ok) expect(ok.args).toEqual(exactArgs(SRC, entry.marks, META, "mp4"));
    // Fast keeps the clip's own container and copies everything: no conversion, no note.
    const fast = planClip(pcm, entry, id, DEFAULT_CLIP_SETTINGS);
    expect(fast).toMatchObject({ ok: true, mode: "instant", ext: "mov", audioNote: null });
    if (fast.ok) expect(fast.args).not.toContain("aac");
    expect(audioToConvert([{ codec: "pcm_s24le", channels: 2 }], "mkv")).toEqual([]);
    expect(audioToConvert([{ codec: "opus", channels: 2 }, { codec: "mp3", channels: 2 }], "mp4")).toEqual([{ index: 0, codec: "opus", channels: 2 }]);
  });
  it("review #5: a finished cut is only put on the clip it was cut from (same size and time), not a new recording with the same name", () => {
    const e = { ...newEntry("a.mp4", 1000, 50000), rev: 3 };
    const f = { rev: 3, output: "C:\\Out\\a – cut.mp4", size: 10, modified: 20, sig: null, start: 0, duration: 5, source: { size: 1000, modified: 50000 } };
    expect(applyFinished(e, f)).toMatchObject({ output: f.output, outputRev: 3 });
    expect(applyFinished({ ...e, size: 2000, modified: 90000 }, f)).toMatchObject({ output: null, outputRev: null });
    expect(applyFinished({ ...e, modified: 51000 }, f)).toMatchObject({ output: f.output }); // a second's difference is the same file
    expect(applyFinished(e, { ...f, source: undefined })).toMatchObject({ output: f.output }); // older records: not checked
  });
  it("Exact refuses HDR clips with a reason", () => {
    expect(planClip({ ...src, hdr: true }, entry, id, { ...DEFAULT_CLIP_SETTINGS, mode: "exact" })).toMatchObject({ ok: false });
    expect(planClip({ ...src, hdr: true }, entry, id, DEFAULT_CLIP_SETTINGS).ok).toBe(true);
  });
  it("extra time: Precise at both ends, Fast at the end only (docs/19 B); per-game folder; untouched clip uses the defaults", () => {
    const p = planClip(src, entry, id, { ...NO_TAIL, extraSec: 1, perGameFolders: true });
    expect(p).toMatchObject({ ok: true, subfolder: "Predecessor", marks: { in: 28.88, out: 41.88 }, realStart: 28.551 });
    expect(planClip(src, entry, id, { ...NO_TAIL, mode: "exact", extraSec: 1 })).toMatchObject({ ok: true, marks: { in: 27.88, out: 41.88 } });
    const q = planClip(src, { ...entry, marks: null }, id, DEFAULT_CLIP_SETTINGS, 36.875);
    expect(q).toMatchObject({ ok: true, marks: { in: 0, action: 36.875, out: 59.493 }, realStart: 0 });
  });
  it("owner 2026-12-05: cuts end at OUT (no automatic tail); Clip cushion (extraSec, default None) adds time, never past the clip's end", () => {
    expect(DEFAULT_CLIP_SETTINGS.extraSec).toBe(0);
    expect(DEFAULT_CLIP_SETTINGS).not.toHaveProperty("afterOutSec");
    const p = planClip(src, entry, id, DEFAULT_CLIP_SETTINGS);
    expect(p).toMatchObject({ ok: true, marks: { in: 28.88, action: 36.88, out: 40.88 } });
    if (p.ok) expect(p.args).toEqual(instantArgs(SRC, entry.marks, META, "mp4"));
    expect(planClip(src, entry, id, { ...DEFAULT_CLIP_SETTINGS, mode: "exact", extraSec: 1 })).toMatchObject({ ok: true, marks: { in: 27.88, out: 41.88 } });
    expect(planClip(src, { ...entry, marks: { in: 50, action: 55, out: 59 } }, id, { ...DEFAULT_CLIP_SETTINGS, extraSec: 1 })).toMatchObject({ ok: true, marks: { out: 59.493 } });
    // An older settings file that still has afterOutSec: ignored.
    expect(readSettings({ afterOutSec: 2 })).not.toHaveProperty("afterOutSec");
    // Polish pass 2: Save to per clip folder. The old single "outputFolder" stays with the folder open last.
    const old = readSettings({ outputFolder: String.raw`D:\Cuts`, lastFolder: String.raw`C:\Clips\Halo\\`, recentFolders: [String.raw`C:\Clips\Halo`] });
    expect(old).not.toHaveProperty("outputFolder");
    expect(chosenOutput(old, "c:/clips/halo")).toBe(String.raw`D:\Cuts`);
    expect(chosenOutput(old, String.raw`C:\Clips\Other`)).toBe("");
    expect(readSettings({ outputFolder: "", lastFolder: String.raw`C:\Clips` }).outputFolders).toEqual({});
    expect(readSettings({ outputFolders: { "C:/A/": "D:/X", "C:/B": 5, "": "D:/Y" } }).outputFolders).toEqual({ [String.raw`c:\a`]: "D:/X" });
    const w = withOutput(withOutput(DEFAULT_CLIP_SETTINGS, "C:/A", "D:/X"), "C:/B", "E:/Y");
    expect(chosenOutput(w, String.raw`C:\A`)).toBe("D:/X");
    expect(chosenOutput(withOutput(w, "c:/a/", ""), "C:/A")).toBe("");
    expect(chosenOutput(withOutput(w, "c:/a/", ""), "C:/B")).toBe("E:/Y");
    // Owner 2026-12-05: AI Preview starts Off on every app start; the old "remembered forever" setting is gone.
    expect(readSettings({}).aiView).toBe(false);
    expect(readSettings({ aiView: true, aiPreviewUsed: true }).aiView).toBe(false);
    expect("aiPreviewUsed" in readSettings({ aiPreviewUsed: true })).toBe(false);
  });
  it("reads a saved project defensively and merges the folder", () => {
    const p = readProject({ clips: [{ file: "a.mp4", size: 5, modified: 100, status: "keep", marks: { in: 1, out: 2 }, tags: ["Kill", 3] }, { file: 7 }], current: "a.mp4" }, "C:\\Clips");
    expect(p.clips).toHaveLength(1);
    expect(p.clips[0]).toMatchObject({ status: "keep", marks: { in: 1, out: 2, action: null }, tags: ["Kill"] });
    const m = mergeFolder(p, [{ file: "A.mp4", size: 5, modified: 100 }, { file: "b.mp4", size: 9, modified: 1 }]);
    expect(m.clips.map((c) => [c.file, c.status])).toEqual([["A.mp4", "keep"], ["b.mp4", "unreviewed"]]);
    // A changed file starts over.
    expect(mergeFolder(p, [{ file: "a.mp4", size: 6, modified: 100 }]).clips[0].status).toBe("unreviewed");
  });
  it("work on clips that are away is kept, comes back, and follows a rename (docs/19 #3)", () => {
    const p = readProject({ clips: [{ file: "a.mp4", size: 5, modified: 100, status: "keep", label: "ace", rev: 3 }, { file: "c.mp4", size: 7, modified: 300 }] }, "C:\Clips");
    expect(p.clips[0].rev).toBe(3);
    // a.mp4 is away; c.mp4 (no work) is simply forgotten.
    const away = mergeFolder(p, [{ file: "b.mp4", size: 9, modified: 1 }]);
    expect(away.clips.map((c) => c.file)).toEqual(["b.mp4"]);
    expect(away.missing.map((c) => [c.file, c.label])).toEqual([["a.mp4", "ace"]]);
    // It's back (saved and read again first, as the app does).
    const back = mergeFolder(readProject(JSON.parse(JSON.stringify(away)), "C:\Clips"), [{ file: "a.mp4", size: 5, modified: 100 }, { file: "b.mp4", size: 9, modified: 1 }]);
    expect(back.clips[0]).toMatchObject({ file: "a.mp4", status: "keep", label: "ace", rev: 3 });
    expect(back.missing).toEqual([]);
    // Renamed in Explorer: same size and time, new name.
    const renamed = mergeFolder(p, [{ file: "renamed.mp4", size: 5, modified: 100 }]);
    expect(renamed.clips[0]).toMatchObject({ file: "renamed.mp4", status: "keep", label: "ace" });
    expect(renamed.missing).toEqual([]);
    // Finding the same clips under another drive letter.
    expect(matchCount(p, [{ file: "A.MP4", size: 5, modified: 100 }, { file: "x.mp4", size: 1, modified: 1 }])).toBe(1);
  });
  it("a clip with no readable length is not cut (docs/19 #7)", () => {
    expect(planClip({ ...src, durationSec: 0 }, entry, id, DEFAULT_CLIP_SETTINGS)).toMatchObject({ ok: false });
  });
  it("settings: defaults, 9 tag slots, bad values ignored", () => {
    expect(readSettings(undefined)).toEqual({ ...DEFAULT_CLIP_SETTINGS, tags: DEFAULT_TAGS, lastFolder: "", recentFolders: [], aroundBefore: 8, aroundAfter: 4 });
    expect(readSettings({ aroundBefore: 5, aroundAfter: -1 })).toMatchObject({ aroundBefore: 5, aroundAfter: 4 });
    // Settings from before the recent list: the last folder starts it.
    expect(readSettings({ lastFolder: "D:\\Xbox" }).recentFolders).toEqual(["D:\\Xbox"]);
    expect(readSettings({ recentFolders: ["D:\\A", "d:\\a\\", 5, "", "E:\\B"] }).recentFolders).toEqual(["D:\\A", "E:\\B"]);
    expect(readSettings({ mode: "x", extraSec: 99, tags: ["A"] })).toMatchObject({ mode: "instant", extraSec: 0, tags: ["A", "", "", "", "", "", "", "", ""] });
    expect(toggleTag(["Kill"], "Kill")).toEqual([]);
    expect(toggleTag([], "Funny")).toEqual(["Funny"]);
  });
});

describe("re-cutting and history (owner 2026-12-04)", () => {
  const cut = { ...newEntry("a.mp4", 5, 100), status: "keep" as const, rev: 2, output: "C:\\Out\\a – ace.mp4", outputSize: 900, outputModified: 5000, outputRev: 2 };

  it("a cut clip is done; changed after the cut it's to do again; a deleted cut is to do", () => {
    expect(cutState(newEntry("a.mp4", 1, 1))).toBe("none");
    expect(cutState(cut)).toBe("done");
    expect(needsCut(cut)).toBe(false);
    expect(cutState({ ...cut, rev: 3 })).toBe("changed");
    expect(needsCut({ ...cut, rev: 3 })).toBe(true);
    expect(cutState(cut, "gone")).toBe("none");
    expect(needsCut(cut, "gone")).toBe(true);
    expect(cutState({ ...cut, rev: 3 }, "different")).toBe("changed");
    expect(needsCut({ ...cut, status: "maybe", rev: 3 })).toBe(false);
  });
  it("a finished cut is recorded only when it's newer, and never from a revision the clip hasn't reached", () => {
    const f = { rev: 3, output: "C:\\Out\\a – ace2.mp4", size: 1000, modified: 6000, sig: null, start: null, duration: null };
    expect(applyFinished({ ...cut, rev: 4 }, f)).toMatchObject({ output: f.output, outputSize: 1000, outputModified: 6000, outputRev: 3 });
    expect(cutState(applyFinished({ ...cut, rev: 4 }, f))).toBe("changed"); // changed while it waited
    expect(cutState(applyFinished({ ...cut, rev: 3 }, f))).toBe("done");
    expect(applyFinished(cut, { ...f, rev: 1 })).toBe(cut); // older than what the clip knows
    expect(applyFinished({ ...cut, rev: 1 }, f)).toMatchObject({ rev: 1, outputRev: 2 }); // the clip file started over
    expect(applyFinished(cut, undefined)).toBe(cut);
  });
  it("a cut stays done when the clip is touched but ends up the same (owner 2026-12-04: re-cut clips said 'changed')", () => {
    const marks = { in: 10, action: 15, out: 20 };
    const e = { ...cut, marks, label: "ace", tags: ["Kill", "Clutch"] };
    const done = applyFinished({ ...e, rev: 3 }, { rev: 3, output: "C:\\Out\\a – ace.mp4", size: 1000, modified: 6000, sig: cutSig(e), start: 9.5, duration: 10.5 });
    expect(done).toMatchObject({ outputSig: cutSig(e), outputStart: 9.5, outputDuration: 10.5 });
    // A click on a mark without moving it (older builds counted that as a change), or undo back to the cut's marks.
    expect(cutState({ ...done, rev: 4 })).toBe("done");
    expect(cutState({ ...done, rev: 5, marks: { ...marks, out: 21 } })).toBe("changed");
    expect(cutState({ ...done, rev: 4, tags: ["Clutch", "Kill"] })).toBe("done"); // same tags, other order
    expect(cutState({ ...done, rev: 4, label: "ace " })).toBe("done");
    expect(cutState({ ...done, rev: 4, exact: true })).toBe("changed");
    // Marks to the millisecond.
    expect(cutSig({ ...e, marks: { ...marks, in: 10.0004 } })).toBe(cutSig(e));
    expect(cutSig({ ...e, marks: { ...marks, in: 10.002 } })).not.toBe(cutSig(e));
    // The window only counts a real change: marks read from the file come as in/out/action (the cause).
    expect(sameValue({ in: 1, out: 3, action: 2 }, { in: 1, action: 2, out: 3 })).toBe(true);
    expect(sameValue({ in: 1, out: 3, action: 2 }, { in: 1, action: null, out: 3 })).toBe(false);
    expect(sameValue(["Kill"], ["Kill"])).toBe(true);
    expect(sameValue(["Kill"], { 0: "Kill" })).toBe(false);
    expect(sameValue("ace", "ace ")).toBe(false);
    // Saved and read back.
    const back = readProject({ clips: [done] }, "C:\\Clips").clips[0];
    expect(back).toMatchObject({ outputSig: cutSig(e), outputStart: 9.5, outputDuration: 10.5 });
  });
  it("old saves: an output there was cut from the current revision; no fingerprint means it's never replaced", () => {
    const p = readProject({ clips: [{ file: "a.mp4", size: 5, modified: 100, status: "keep", output: "C:\\Out\\x.mp4", rev: 4 }] }, "C:\\Clips");
    expect(p.clips[0]).toMatchObject({ outputRev: 4, outputSize: null, outputModified: null });
    expect(cutState(p.clips[0])).toBe("done");
  });
  it("recent folders: newest first, no duplicates, capped", () => {
    let l: string[] = [];
    for (let i = 0; i < MAX_RECENT + 3; i++) l = addRecent(l, `D:\\F${i}`);
    expect(l).toHaveLength(MAX_RECENT);
    expect(l[0]).toBe(`D:\\F${MAX_RECENT + 2}`);
    l = addRecent(l, "d:\\f5\\");
    expect(l[0]).toBe("d:\\f5\\");
    expect(l.filter((f) => f.toLowerCase().startsWith("d:\\f5"))).toHaveLength(1);
    expect(inRecent(l, "D:\\F5")).toBe(true);
    expect(inRecent(removeRecent(l, "D:\\F5"), "d:\\f5")).toBe(false);
  });
  it("copies of Xbox clips still count as Xbox names (docs/19 F)", () => {
    for (const n of ["Halo-2026_11_29-23_33_22 (2).mp4", "Halo-2026_11_29-23_33_22 - Copy.mp4", "Halo-2026_11_29-23_33_22 - Copy (3).mp4", "Halo-2026_11_29-23_33_22(2).mp4"]) {
      expect(parseXboxName(n)?.game, n).toBe("Halo");
    }
    expect(parseXboxName("Halo-2026_11_29-23_33_22 - final.mp4")).toBeNull();
  });
});

describe("exact copies (owner 2026-12-04, docs/19 F)", () => {
  const e = (file: string, patch = {}) => ({ ...newEntry(file, 10, 10), ...patch });
  it("copy suffixes are stripped before the Xbox name is read", () => {
    expect(stripCopySuffix("Halo-2026_11_29-23_33_22 - Copy (3).mp4")).toBe("Halo-2026_11_29-23_33_22.mp4");
    expect(stripCopySuffix("Halo-2026_11_29-23_33_22 (2).mp4")).toBe("Halo-2026_11_29-23_33_22.mp4");
    expect(hasCopySuffix("Halo-2026_11_29-23_33_22.mp4")).toBe(false);
    const x = parseXboxName("Halo-2026_11_29-23_33_22 - Copy.mp4");
    expect(x?.recorded.toISOString()).toBe("2026-11-29T23:33:22.000Z");
  });
  it("the untouched copy is set aside, never the clip with work; the original name wins otherwise", () => {
    const g = [["a - Copy.mp4", "a.mp4", "a (2).mp4"]];
    expect(setAsideCopies(g, [e("a - Copy.mp4"), e("a.mp4"), e("a (2).mp4")])).toEqual([
      { file: "a - Copy.mp4", sameAs: "a.mp4" },
      { file: "a (2).mp4", sameAs: "a.mp4" },
    ]);
    // The copy was already reviewed: it stays; the untouched original is set aside.
    expect(setAsideCopies(g, [e("a - Copy.mp4", { status: "keep" }), e("a.mp4"), e("a (2).mp4")])).toEqual([
      { file: "a.mp4", sameAs: "a - Copy.mp4" },
      { file: "a (2).mp4", sameAs: "a - Copy.mp4" },
    ]);
    // Both have work: neither is set aside. "Review anyway" keeps one in.
    expect(setAsideCopies(g, [e("a - Copy.mp4", { label: "x" }), e("a.mp4", { marks: { in: 0, out: 1, action: null } }), e("a (2).mp4", { keepCopy: true })])).toEqual([]);
    expect(setAsideCopies([], [e("a.mp4")])).toEqual([]);
  });
  it("a rename isn't guessed when two identical copies share size and time (review #3)", () => {
    const p = readProject({ clips: [{ file: "a.mp4", size: 5, modified: 100, status: "keep", label: "ace" }] }, "C:/Clips");
    // a.mp4 gone; two files with its size and time: which one is it? Don't guess, keep the work aside.
    const two = mergeFolder(p, [{ file: "b.mp4", size: 5, modified: 100 }, { file: "c.mp4", size: 5, modified: 100 }]);
    expect(two.clips.map((c) => c.status)).toEqual(["unreviewed", "unreviewed"]);
    expect(two.missing.map((c) => c.label)).toEqual(["ace"]);
    // The clip and its copy both there: the clip keeps its work by name, the copy starts fresh.
    const both = mergeFolder(p, [{ file: "a - Copy.mp4", size: 5, modified: 100 }, { file: "a.mp4", size: 5, modified: 100 }]);
    expect(both.clips.map((c) => [c.file, c.label])).toEqual([["a - Copy.mp4", ""], ["a.mp4", "ace"]]);
    // Two away clips with the same size and time, one file: also not guessed.
    const q = readProject({ clips: [{ file: "a.mp4", size: 5, modified: 100, label: "one" }, { file: "b.mp4", size: 5, modified: 100, label: "two" }] }, "C:/Clips");
    expect(mergeFolder(q, [{ file: "z.mp4", size: 5, modified: 100 }]).clips[0].label).toBe("");
  });
});
