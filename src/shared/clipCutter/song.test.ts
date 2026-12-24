// Clip Cutter R4 step A (docs/24 A): the song, its lyrics, the package, the import and the montage.
import { describe, expect, it } from "vitest";
import { buildManifest, buildReadme, type ExportClip, type ExportInfo } from "./aiExport";
import { checkAnswer } from "./aiImport";
import { barLoudness } from "./beats";
import { montageListText, montagePart, montageSig, planSeconds, type MontageClip } from "./montage";
import { DEFAULT_CLIP_SETTINGS, newEntry, planClip, readProject, type AiSuggestion } from "./project";
import { fitText, lyricsKind, parseLyrics, readSong, songClock, songDetails, songManifest, songReadme, songSummary, type ProjectSong } from "./song";

const SONG: ProjectSong = {
  path: "C:\\Music\\Best of Me.mp3",
  name: "Best of Me.mp3",
  durationSec: 183.5,
  bpm: 84.8,
  beats: [0.52, 1.23, 1.94, 2.65],
  hits: [
    { t: 22.6, strength: 10 },
    { t: 69.88, strength: 7 },
  ],
  loudness: [
    { t: 0.52, v: 0.41 },
    { t: 3.35, v: 1 },
  ],
  lyrics: [{ t: 12.4, text: "show me what you got" }],
  lyricsFile: "Best of Me.lrc",
  timings: "1:10 instrumental break",
};

describe("lyrics files (.lrc and .srt)", () => {
  it(".lrc: times, several times on one line, word timings and tags dropped, empty lines left out, sorted", () => {
    const lrc = [
      "\uFEFF[ti:Best of Me]",
      "[ar:NEFFEX]",
      "[00:12.40]Show me what you got",
      "[00:20.00]",
      "[01:05.5][00:30.25]<00:30.25>Work <00:30.80>for it",
      "[02:03.123]  last   line  ",
    ].join("\r\n");
    expect(parseLyrics(lrc, "lrc")).toEqual([
      { t: 12.4, text: "Show me what you got" },
      { t: 30.25, text: "Work for it" },
      { t: 65.5, text: "Work for it" },
      { t: 123.12, text: "last line" },
    ]);
  });
  it(".lrc offset: positive = lyrics come earlier (in ms), never before 0", () => {
    expect(parseLyrics("[offset:+500]\n[00:10.00]a\n[00:00.20]b", "lrc")).toEqual([
      { t: 0, text: "b" },
      { t: 9.5, text: "a" },
    ]);
    expect(parseLyrics("[offset:-250]\n[00:10.00]a", "lrc")).toEqual([{ t: 10.25, text: "a" }]);
  });
  it(".srt: start and end, several lines joined, tags dropped, numbers and broken blocks skipped", () => {
    const srt = [
      "1",
      "00:00:12,400 --> 00:00:15,000",
      "<i>Show me</i>",
      "what you got",
      "",
      "2",
      "00:01:02.5 --> 00:01:04,250",
      "{\\an8}Work for it",
      "",
      "3",
      "not a time line",
      "nothing",
      "",
    ].join("\r\n");
    expect(parseLyrics(srt, "srt")).toEqual([
      { t: 12.4, end: 15, text: "Show me / what you got" },
      { t: 62.5, end: 64.25, text: "Work for it" },
    ]);
  });
  it("which files are lyrics", () => {
    expect(lyricsKind("C:\\Music\\Song.LRC")).toBe("lrc");
    expect(lyricsKind("a.srt")).toBe("srt");
    expect(lyricsKind("a.mp3")).toBeNull();
    expect(parseLyrics("no times here", "lrc")).toEqual([]);
  });
});

describe("the song row and the project", () => {
  it("summary and details (AI Assist step 1)", () => {
    expect(songSummary(SONG)).toBe("Best of Me · 3:04 · 84.8 BPM · lyrics ✓");
    expect(songSummary({ ...SONG, durationSec: 183.4, lyrics: null })).toBe("Best of Me · 3:03 · 84.8 BPM");
    expect(songSummary({ ...SONG, bpm: 0, lyrics: null })).toContain("no beat found");
    expect(songDetails(SONG)).toBe("4 beats · 2 strong hits · 1 lyric line (Best of Me.lrc)");
    expect(songDetails({ ...SONG, lyrics: null })).toContain("no lyrics file");
    expect(songClock(59.6)).toBe("1:00");
  });
  it("saved with the folder's project and read back; a broken one is dropped", () => {
    const p = readProject(JSON.parse(JSON.stringify({ song: SONG })), "D:\\Xbox");
    expect(p.song).toEqual(SONG);
    expect(readProject({}, "D:\\Xbox").song).toBeNull();
    expect(readSong({ ...SONG, durationSec: 0 })).toBeNull();
    expect(readSong({ ...SONG, path: 5 })).toBeNull();
    expect(readSong({ ...SONG, lyrics: null, lyricsFile: "x.lrc" })).toMatchObject({ lyrics: null, lyricsFile: null });
    expect(readSong({ ...SONG, beats: [1, "x", 2], hits: [{ t: 1, strength: 3 }, { t: "y" }] })).toMatchObject({ beats: [1, 2], hits: [{ t: 1, strength: 3 }] });
  });
});

describe("loudness per bar", () => {
  it("one value per 4 beats from the first beat, the loudest bar = 1, an intro over a second gets its own", () => {
    const rate = 100;
    const s = new Float32Array(1000); // 10 s
    for (let i = 0; i < 1000; i++) s[i] = i < 200 ? 0.1 : i < 600 ? 0.5 : 0.25;
    const beats = [2, 3, 4, 5, 6, 7, 8, 9];
    expect(barLoudness(s, rate, beats)).toEqual([
      { t: 0, v: 0.2 },
      { t: 2, v: 1 },
      { t: 6, v: 0.5 },
    ]);
    expect(barLoudness(s, rate, [0.5, 1, 1.5, 2, 2.5])).toHaveLength(2);
    expect(barLoudness(s, rate, [])).toEqual([]);
  });
});

describe("the AI package with a song", () => {
  const info: ExportInfo = {
    packageId: "_AI_Package 2026-12-05 20-00-00",
    exportedAt: new Date(2026, 11, 5, 20, 0, 0),
    folder: "D:\\Xbox",
    brief: "",
    size: "detailed",
    boxGames: [],
    include: "none",
    gameNotes: {},
    pdfs: [],
    notReviewed: [],
  };
  const clip = {
    id: "CLIP_001",
    file: "a.mp4",
    path: "D:\\Xbox\\a.mp4",
    size: 1,
    modified: 0,
    game: "Halo",
    recorded: "2026-12-01 10:00:00",
    fromXbox: false,
    status: "keep",
    label: "",
    tags: [],
    note: "",
    marks: { in: 1, action: 2, out: 3 },
    actionChecked: true,
    durationSec: 10,
    fps: 60,
    width: 1920,
    height: 1080,
    codec: "h264",
    hdr: false,
    audio: true,
    loudMoments: [],
    cut: { state: "none", file: null, includedAs: null, notIncluded: null, start: null, duration: null, estimated: false },
    sheets: ["sheets/CLIP_001.jpg"],
    frames: [],
    pdf: null,
    problem: null,
  } as ExportClip;

  it("manifest: a song block with times only (no song file, no path); schema 2", () => {
    const m = buildManifest({ ...info, song: SONG }, [clip]) as { schema_version: number; song: Record<string, unknown> };
    expect(m.schema_version).toBe(2);
    expect(m.song).toMatchObject({
      file: "Best of Me.mp3",
      duration_sec: 183.5,
      bpm: 84.8,
      beats: SONG.beats,
      strong_hits: SONG.hits,
      loudness_per_bar: SONG.loudness,
      lyrics_file: "Best of Me.lrc",
      lyrics: SONG.lyrics,
      owner_timings: "1:10 instrumental break",
      song_file_included: false,
    });
    expect(JSON.stringify(m)).not.toContain("C:\\\\Music");
    expect((buildManifest(info, [clip]) as { song: unknown }).song).toBeNull();
    expect(songManifest({ ...SONG, timings: "  " }).owner_timings).toBe("");
  });
  it("README: the song section (length, work order, owner's timings) and the answer's song fields", () => {
    const r = buildReadme({ ...info, song: SONG }, [clip]);
    expect(r).toContain("## The song");
    expect(r).toContain("**The montage is as long as the song (3:04).**");
    expect(r).toContain("one lyric phrase = one fight scene");
    expect(r).toContain("Place each payoff");
    expect(r).toContain("1:10 instrumental break");
    expect(r).toContain("`song_in_sec`");
    expect(r).toContain('"song_in_sec": 0');
    expect(r).toContain('"payoff_on_sec": 5.4');
    expect(r).not.toMatch(/[A-Za-z]:\\/);
    const plain = buildReadme(info, [clip]);
    expect(plain).not.toContain("## The song");
    expect(plain).not.toContain("song_in_sec");
    expect(songReadme({ ...SONG, lyrics: null, timings: "" }).join("\n")).toContain("no lyrics file");
  });
});

describe("importing an answer with song positions", () => {
  const PKG = "_AI_Package 2026-12-05 20-00-00";
  const a = { ...newEntry("a.mp4", 1000, 50000), status: "keep" as const, clipId: 1, marks: { in: 30, action: 36, out: 40 } };
  const b = { ...newEntry("b.mp4", 2000, 60000), status: "keep" as const, clipId: 2, marks: { in: 5, action: 6, out: 9 } };
  const project = {
    ...readProject({}, "D:\\Xbox"),
    clips: [a, b],
    aiPackages: [{ id: PKG, clips: { CLIP_001: { file: "a.mp4", size: 1000, modified: 50000, durationSec: 60 }, CLIP_002: { file: "b.mp4", size: 2000, modified: 60000, durationSec: 20 } } }],
  };
  it("song_in_sec and payoff_on_sec go on the suggestion; skips and nonsense don't; version 1 answers still import", () => {
    const r = checkAnswer(
      {
        schema_version: 2,
        package_id: PKG,
        suggestions: [
          { clip_id: "CLIP_001", in_sec: 30, action_sec: 36, out_sec: 40, sequence_position: 1, role: "opener", song_in_sec: 0, payoff_on_sec: "5.4" },
          { clip_id: "CLIP_002", in_sec: null, out_sec: null, sequence_position: null, role: "skip", song_in_sec: 12 },
        ],
      },
      project,
    );
    expect(r.ok).toBe(true);
    expect(r.items[0].suggestion).toMatchObject({ songIn: 0, payoffOn: 5.4 });
    expect(r.items[1].suggestion.songIn).toBeUndefined();
    const bad = checkAnswer({ package_id: PKG, suggestions: [{ clip_id: "CLIP_001", in_sec: 30, out_sec: 40, sequence_position: 1, role: "build", song_in_sec: -3, payoff_on_sec: 99999 }] }, project);
    expect(bad.items[0].suggestion.songIn).toBeUndefined();
    expect(bad.items[0].suggestion.payoffOn).toBeUndefined();
    expect(checkAnswer({ schema_version: 1, package_id: PKG, suggestions: [{ clip_id: "CLIP_001", in_sec: 30, out_sec: 40, sequence_position: 1, role: "build" }] }, project).ok).toBe(true);
  });
  it("the suggestion keeps them when the project is saved and read back", () => {
    const s: AiSuggestion = { in: 1, action: 2, out: 3, score: 5, position: 1, role: "build", reason: "", label: "", package: PKG, state: "new", songIn: 42.5, payoffOn: 44 };
    const back = readProject(JSON.parse(JSON.stringify({ clips: [{ ...a, suggestion: s }] })), "D:\\Xbox");
    expect(back.clips[0].suggestion).toMatchObject({ songIn: 42.5, payoffOn: 44 });
  });
});

describe("fits the song (after the import)", () => {
  const sug = (over: Partial<AiSuggestion>): AiSuggestion => ({ in: 10, action: 12, out: 20, score: 5, position: 1, role: "build", reason: "", label: "", package: "P", state: "new", ...over });
  it("plan length: the montage suggestions' IN to OUT, the clip's own marks where the AI gave none; skips don't count", () => {
    expect(
      planSeconds([
        { suggestion: sug({}), marks: null },
        { suggestion: sug({ in: null, out: null }), marks: { in: 0, action: null, out: 5.5 } },
        { suggestion: sug({ role: "skip", position: null }), marks: { in: 0, action: null, out: 50 } },
        { suggestion: sug({ in: null, out: null }), marks: null },
      ]),
    ).toBe(15.5);
  });
  it("the line: fits, short, too long, no song", () => {
    expect(fitText(181.2, 24, 183.5)).toBe("Montage 3:01 · 24 clips · fits the song");
    expect(fitText(161, 22, 183.5)).toBe("Montage 2:41 of 3:04 · 22 clips · 23 s short");
    expect(fitText(200, 1, 183.5)).toBe("Montage 3:20 of 3:04 · 1 clip · 16 s too long");
    expect(fitText(161, 22, null)).toBe("Montage 2:41 · 22 clips");
  });
});

describe("song positions on the montage cuts", () => {
  const s: AiSuggestion = { in: 20, action: 25, out: 30, score: 7, position: 3, role: "peak", reason: "", label: "", package: "P", state: "accepted", songIn: 102.4 };
  const entry = { ...newEntry("Halo-2026_12_01-10_00_00.mp4", 1, 2), status: "keep" as const, marks: { in: 20, action: 25, out: 30 }, suggestion: s };
  const m: MontageClip = { file: entry.file, rank: 3, total: 24, role: "peak", entry };
  const id = { game: "Halo", date: "2026-12-01", time: "10-00-00" };
  it("the cut's comment says where it goes in the song", () => {
    const plan = planClip({ path: "D:\\Xbox\\" + entry.file, durationSec: 60, hdr: false, keyframes: null }, entry, id, DEFAULT_CLIP_SETTINGS, null, montagePart(m));
    expect(plan.ok && plan.args.join(" ")).toContain("comment=Montage #3 of 24 · peak · song 1:42.40");
    const noSong = { ...entry, suggestion: { ...s, songIn: undefined } };
    const plain = planClip({ path: "D:\\Xbox\\" + entry.file, durationSec: 60, hdr: false, keyframes: null }, noSong, id, DEFAULT_CLIP_SETTINGS, null, montagePart({ ...m, entry: noSong }));
    expect(plain.ok && plain.args.join(" ")).toContain("comment=Montage #3 of 24 · peak");
    expect(plain.ok && plain.args.join(" ")).not.toContain("song");
  });
  it("signature: a song position joins it, but cuts made without a song keep theirs", () => {
    const { songIn: _x, ...withoutSong } = s;
    const before = montageSig({ ...entry, suggestion: withoutSong }, 3, 24, "peak");
    expect(JSON.parse(before)).toHaveLength(5);
    expect(montageSig(entry, 3, 24, "peak")).not.toBe(before);
  });
  it("Montage list.txt: the song in the header, each piece's song position and payoff hit", () => {
    const text = montageListText({
      folder: "D:\\Xbox",
      when: new Date(2026, 11, 5, 20, 0),
      song: songSummary(SONG),
      pieces: [{ rank: 1, total: 1, role: "opener", original: "a.mp4", marks: { in: 1, action: 2, out: 3 }, cut: { state: "done", name: "01 – a.mp4", start: 1 }, songIn: 102.4, payoffOn: 104.5 }],
    });
    expect(text).toContain("\r\nSong: Best of Me · 3:04 · 84.8 BPM · lyrics ✓\r\n");
    expect(text).toContain("    song  starts at 1:42.40 in the song · ACTION on the hit at 1:44.50\r\n");
  });
});
