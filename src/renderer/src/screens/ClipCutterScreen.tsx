// Clip Cutter (docs/17, R1 "Review & cut"): load a folder of game clips, mark IN / ACTION / OUT on
// each, label and tag it, Keep / Maybe / Reject, then process the kept ones through the normal queue.
// Everything is keyboard-first; the project saves itself after every change.

import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent } from "react";
import { boxFor, CENTRE_CROP, clampBox, clipIdText, DEFAULT_KILL_FEED_BOX, exportable, gameKey, notIncludedReason, PDF_BATCH, notReviewedBox, notReviewedLine, withBox, type Box } from "../../../shared/clipCutter/aiExport";
import { clipMediaUrl, CLIP_HISTORY_CLEARED, CLIP_JOB_PREFIX, CLIP_MONTAGE_TAG, type ClipAnalysis, type ClipExportProgress, type ClipFile, type ClipFolder } from "../../../shared/clipCutter/ipcTypes";
import { actionOutside, clampMarks, defaultMarks, dragWithPush, instantCut, keyframeAtOrBefore, proposeAround, setIn, setOut, snapInToKeyframe, type MarkName, type Marks, type Pushed } from "../../../shared/clipCutter/marks";
import { NAME_TOKENS } from "../../../shared/clipCutter/naming";
import { applyImport, checkAnswer, extractAnswer, marksOnAccept, type ImportCheck } from "../../../shared/clipCutter/aiImport";
import { addMoment, aiItemsShown, insideCut, MAX_MOMENTS, MOMENT_WORD_MAX, moveMoment, removeMoment, type Moment } from "../../../shared/clipCutter/moments";
import { isTypingTarget, SHORT_LINE, shortcutGroups, type Shortcut } from "../../../shared/clipCutter/shortcuts";
import { fitText, MUSIC_RIGHTS, songDetails, songSummary, songTitle, TIMINGS_MAX, type ProjectSong } from "../../../shared/clipCutter/song";
import { batchResult, batchText, type BatchJob } from "../../../shared/clipCutter/batch";
import { acceptPlan, afterMontageTrash, leavingMontage, montage, montagePrefix, montageState, MONTAGE_LIST_FILE, planClips, planSeconds, staleMontageCuts, undoPlan, waitingPlan, type AcceptInfo, type MontageClip, type PlanUndo } from "../../../shared/clipCutter/montage";
import {
  addRecent,
  applyFinished,
  applyMontageFinished,
  MONTAGE_FOLDER,
  clipName,
  cutState,
  DEFAULT_CLIP_SETTINGS,
  GAME_NOTE_MAX,
  MAX_PACKAGES,
  inRecent,
  marksOf,
  MAYBE_FOLDER,
  maybeBreakdown,
  maybeText,
  needsCut,
  removeRecent,
  chosenOutput,
  withOutput,
  sameValue,
  setAsideCopies,
  toggleTag,
  type ClipEntry,
  type ClipProject,
  type ClipSettings,
  type ClipStatus,
  type CutFile,
  type AiSuggestion,
} from "../../../shared/clipCutter/project";
import type { QueueState } from "../../../shared/queue";
import { summarize } from "../../../shared/queue";
import { dirname } from "../../../shared/output";
import { ResizableTextarea } from "../components/ResizableTextarea";
import { Dialog } from "../components/Dialog";
import { Icon } from "../components/Icon";

interface Props {
  active: boolean;
  ffmpegReady: boolean;
  queue: QueueState;
  /** A folder sent from Start (the folder of the files dropped there), opened like a dropped folder. */
  incoming?: { folder: string; n: number } | null;
}

const STATUS_ICON: Record<ClipStatus, string> = { unreviewed: "·", keep: "✓", maybe: "?", reject: "✗" };
const STATUS_WORD: Record<ClipStatus, string> = { unreviewed: "Not reviewed", keep: "Keep", maybe: "Maybe", reject: "Reject" };
/** The Keep / Maybe / Reject buttons (polish pass 1). */
const DECIDE_LABEL: Record<ClipStatus, string> = { unreviewed: "", keep: "Keep clip", maybe: "Maybe", reject: "Reject" };
const DECIDE_TIP: Record<ClipStatus, string> = {
  unreviewed: "",
  keep: "Keep this clip and go to the next · Enter",
  maybe: "Not sure yet: decide later, go to the next · M",
  reject: "Don't use this clip, go to the next · X",
};
const DEFAULT_FPS = 60000 / 1001;
/** A clip's note (typed in the AI view bar). Dictated notes run ~450 characters (owner, docs/20 item 15). */
const CLIP_NOTE_MAX = 600;
/** The counter shows from 80% of the limit. */
const CLIP_NOTE_COUNT_FROM = Math.round(CLIP_NOTE_MAX * 0.8);
/** The owner's wording (2026-12-04). Inside, the modes are still "instant" and "exact". */
const MODE_NAME = { instant: "Fast", exact: "Precise" } as const;
const MODE_WORDS = {
  instant: "Lossless: no quality loss. May start a little before your mark.",
  exact: "Starts exactly at your mark. Re-encodes at high quality, keeping the resolution, frame rate and sound. Slower.",
} as const;

/** A question with buttons (Process: Maybe clips, replacing old cuts; forgetting a folder). */
interface Ask {
  title: string;
  text: string;
  note?: string;
  /** Buttons left to right; the last one is the main one. */
  buttons: { id: string; label: string }[];
  /** One line under the buttons (polish pass 1, the Maybe question). */
  after?: string;
  /** A narrow dialog (polish pass 2: the Maybe question, about half as wide). */
  narrow?: boolean;
  answer: (id: string | null) => void;
}

/** 0:36.88 */
export function clock(t: number): string {
  const s = Math.max(0, t);
  const m = Math.floor(s / 60);
  return `${m}:${(s - m * 60).toFixed(2).padStart(5, "0")}`;
}

/** Edits that change the output make an already-cut clip "changed" (to do again; its new cut replaces the old one). */
type Patch = Partial<Omit<ClipEntry, "file" | "size" | "modified">>;
const CHANGES_OUTPUT: (keyof Patch)[] = ["marks", "label", "tags", "exact"];

/** AI Assist was opened in this run of the app (owner 2026-12-05): from then on the AI items show. Never saved. */
let assistOpenedThisRun = false;

/** The note box's height once dragged (docs/31 #3), px: the same for every clip, back to 3 lines when the app restarts. */
let noteHeight: number | undefined;

export function ClipCutterScreen({ active, ffmpegReady, queue, incoming }: Props) {
  const [folder, setFolder] = useState<ClipFolder | null>(null);
  const folderRef = useRef<string | null>(null);
  folderRef.current = folder?.folder ?? null;
  /** The batch of cuts being waited for, and the message once it ends (round 2 review #12). */
  const batch = useRef<{ folder: string; montage: boolean; ids: string[]; seen: Set<string>; prior: Map<string, string>; show: string } | null>(null);
  const [batchDone, setBatchDone] = useState<{ text: string; show: string } | null>(null);
  /** Looks at the batch again right after it starts: a fast cut can be done before the window starts waiting. */
  const [batchTick, setBatchTick] = useState(0);
  const [project, setProject] = useState<ClipProject | null>(null);
  const [settings, setSettings] = useState<ClipSettings>(DEFAULT_CLIP_SETTINGS);
  const [analyses, setAnalyses] = useState<Record<string, ClipAnalysis | { error: string }>>({});
  const [strips, setStrips] = useState<Record<string, string | null>>({});
  const [previewFor, setPreviewFor] = useState<Record<string, string | "making" | "failed">>({});
  const [message, setMessage] = useState<string | null>(null);
  const [problems, setProblems] = useState<{ file: string; reason: string }[]>([]);
  const [showSettings, setShowSettings] = useState(false);
  const [busy, setBusy] = useState(false);
  const [ask, setAsk] = useState<Ask | null>(null);
  const [showRecent, setShowRecent] = useState(false);
  /** A recent folder that couldn't be opened because it's gone: the message offers Forget. */
  const [goneFolder, setGoneFolder] = useState<string | null>(null);
  /** "N clips are exact copies…": shown once when a folder opens. */
  const [copiesNotice, setCopiesNotice] = useState(0);
  /** What's on disk at each clip's last cut (lower-case path). Unknown = assumed as made. */
  const [cutFiles, setCutFiles] = useState<Record<string, CutFile>>({});
  /** Undo steps of the clip on screen: its marks and moments before each change (R4 B1: moments too). */
  const undo = useRef<{ marks: Marks; moments: Moment[] }[]>([]);
  /** Accept the plan, as one undo step (docs/20 A): kept until the next change, whichever clip is on screen. */
  const planUndo = useRef<PlanUndo | null>(null);
  /** The project as last drawn, for work that finishes later (Accept the plan reads its clips first). */
  const projectRef = useRef<ClipProject | null>(null);

  const askUser = (q: Omit<Ask, "answer">) =>
    new Promise<string | null>((resolve) =>
      setAsk({
        ...q,
        answer: (id) => {
          setAsk(null);
          resolve(id);
        },
      }),
    );

  // ---------- loading and saving ----------

  // Settings, then the folder that was open last time (work is never lost between sessions).
  useEffect(() => {
    void window.spicy.clipSettingsLoad().then((s) => {
      setSettings(s);
      if (s.lastFolder) void openFolder(s.lastFolder, s, true);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  // A folder sent from Start (docs/26 A): opens like a folder dropped here.
  useEffect(() => {
    if (incoming && ffmpegReady) void openFolder(incoming.folder);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [incoming?.n]);

  const saveSettings = (s: ClipSettings) => {
    setSettings(s);
    window.spicy.clipSettingsSave(s).catch((err: Error) => setMessage(`Couldn't save the settings: ${err.message}`));
  };

  // Autosave: a moment after the last change (docs/17 4.6). `unsaved` holds a change not written yet,
  // so switching folders or closing the window writes it at once (docs/19 #6).
  const unsaved = useRef<ClipProject | null>(null);
  const saveNow = async (p: ClipProject) => {
    if (unsaved.current === p) unsaved.current = null;
    try {
      // false: the main process no longer has this folder open (history cleared): say so, never silently (review #3).
      if ((await window.spicy.clipSaveProject(p)) === false) setMessage("This folder's review can't be saved any more: open the folder again.");
    } catch (err) {
      setMessage(`Couldn't save your review: ${(err as Error).message}. Your marks are still on screen; the app keeps trying.`);
      unsaved.current ??= p;
    }
  };
  useEffect(() => {
    if (!project) return;
    unsaved.current = project;
    const t = setTimeout(() => void saveNow(project), 300);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [project]);
  useEffect(() => {
    const flush = () => {
      if (unsaved.current) window.spicy.clipSaveProjectNow(unsaved.current);
      unsaved.current = null;
    };
    window.addEventListener("pagehide", flush);
    window.addEventListener("beforeunload", flush);
    return () => {
      window.removeEventListener("pagehide", flush);
      window.removeEventListener("beforeunload", flush);
    };
  }, []);

  const openFolder = async (dir?: string, base: ClipSettings = settings, atStart = false) => {
    const chosen = dir ?? (await window.spicy.clipPickFolder());
    if (!chosen) return;
    // Another folder: the finished message (and the batch it waits for) belong to the old one (round 2 review #12).
    if (chosen.toLowerCase() !== folderRef.current?.toLowerCase()) {
      batch.current = null;
      setBatchDone(null);
    }
    if (unsaved.current) await saveNow(unsaved.current);
    const r = await window.spicy.clipOpenFolder(chosen);
    if (!r.ok) {
      // A folder that's gone: plain words, and Forget when it's in the recent list.
      setGoneFolder(r.gone && inRecent(base.recentFolders, chosen) ? chosen : null);
      if (r.gone) setMessage(`${r.message} ${chosen}${atStart ? " · Plug the drive in and press Choose folder…, or pick another folder." : ""}`);
      else setMessage(atStart ? `The last folder (${chosen}) isn't available right now. Plug the drive in and press Choose folder…, or pick another folder.` : r.message);
      return;
    }
    setGoneFolder(null);
    if (base.lastFolder !== r.value.folder || base.recentFolders[0] !== r.value.folder)
      saveSettings({ ...base, lastFolder: r.value.folder, recentFolders: addRecent(base.recentFolders, r.value.folder) });
    setShowRecent(false);
    // A fresh start for this folder: clips that failed to load before (drive pulled) are tried again.
    setAnalyses({});
    setStrips({});
    setPreviewFor({});
    setFolder(r.value);
    // Never start on a clip that's set aside as a copy: the first clip to review instead.
    const aside = new Set(setAsideCopies(r.value.copies, r.value.project.clips).map((x) => x.file));
    const start = r.value.project.current && !aside.has(r.value.project.current) ? r.value.project.current : (r.value.files.find((f) => !aside.has(f.file))?.file ?? r.value.project.current);
    setProject({ ...r.value.project, current: start });
    setProblems([]);
    setMessage(r.value.warning ?? (r.value.files.length ? null : "No video clips (MP4, MOV, MKV, M4V) in this folder. Subfolders aren't searched."));
    setCopiesNotice(setAsideCopies(r.value.copies, r.value.project.clips).length);
  };

  const closeFolder = () => {
    unsaved.current = null;
    setFolder(null);
    setProject(null);
    setProblems([]);
    setMessage(null);
  };

  // Settings → "Clear Clip Cutter history" forgets every saved review, the open folder's too: the folder is
  // closed here and the reason shown, so nothing is edited that can't be saved (review #3).
  useEffect(() => {
    const cleared = () => {
      void window.spicy.clipSettingsLoad().then(setSettings);
      if (!folder) return;
      closeFolder();
      setMessage("Clip Cutter history was cleared in Settings, so the open folder was closed. Open it again to start a new review.");
    };
    window.addEventListener(CLIP_HISTORY_CLEARED, cleared);
    return () => window.removeEventListener(CLIP_HISTORY_CLEARED, cleared);
  });

  /** Recent folders: "Forget" drops a folder's saved review. Clips and cuts stay where they are. */
  const forget = async (dir: string) => {
    const a = await askUser({
      title: "Forget this folder?",
      text: `${dir}`,
      note: "Its marks, labels and tags in Clip Cutter are forgotten. The clips and their cuts stay where they are.",
      buttons: [
        { id: "cancel", label: "Cancel" },
        { id: "forget", label: "Forget" },
      ],
    });
    if (a !== "forget") return;
    try {
      await window.spicy.clipForgetFolder(dir);
      saveSettings({ ...withOutput(settings, dir, ""), recentFolders: removeRecent(settings.recentFolders, dir), lastFolder: settings.lastFolder === dir ? "" : settings.lastFolder });
      if (goneFolder === dir) {
        setGoneFolder(null);
        setMessage(null);
      }
    } catch (err) {
      setMessage(`Couldn't forget it: ${(err as Error).message}`);
    }
  };

  /** "Save to": never the clip folder itself (docs/19 E). */
  const pickOutput = async () => {
    const p = await window.spicy.pickOutputFolder();
    if (!p) return;
    if (folder && p.replace(/[\\/]+$/, "").toLowerCase() === folder.folder.replace(/[\\/]+$/, "").toLowerCase()) {
      setMessage("Cuts can't be saved into the clip folder itself (they'd show up as new clips). Choose another folder.");
      return;
    }
    if (!folder) return;
    saveSettings(withOutput(settings, folder.folder, p));
  };

  // Exact copies (docs/19 F): set aside at the bottom of the list, greyed; ↑/↓ and Enter skip them.
  const setAside = useMemo(
    () => new Map(setAsideCopies(folder?.copies ?? [], project?.clips ?? []).map((x) => [x.file, x.sameAs])),
    [folder, project?.clips],
  );
  const files = useMemo(() => {
    const all = folder?.files ?? [];
    return [...all.filter((f) => !setAside.has(f.file)), ...all.filter((f) => setAside.has(f.file))];
  }, [folder, setAside]);
  const fileOf = useCallback((name: string | null) => files.find((f) => f.file === name) ?? null, [files]);
  // The AI's montage (docs/20): accepted plan clips in order, "Montage #12" in the list; "Montage order" shows only those.
  const montageList: MontageClip[] = useMemo(() => (project ? montage(project) : []), [project]);
  const montageOf = useMemo(() => new Map(montageList.map((m) => [m.file, m])), [montageList]);
  const planWaitingCount = useMemo(() => (project ? waitingPlan(project).length : 0), [project]);
  const [montageOrder, setMontageOrder] = useState(false);
  const listed = useMemo(() => {
    if (!montageOrder || !montageList.length) return files;
    return montageList.map((m) => files.find((f) => f.file === m.file)).filter((f): f is ClipFile => !!f);
  }, [montageOrder, montageList, files]);
  const current = fileOf(project?.current ?? null);
  /** The clip the current one is a copy of, when it's set aside. */
  const currentAside = current ? (setAside.get(current.file) ?? null) : null;
  const entry = project?.clips.find((c) => c.file === current?.file) ?? null;
  /** AI Assist opened in this run (mirrors assistOpenedThisRun, so the screen re-renders). */
  const [assistOpened, setAssistOpened] = useState(assistOpenedThisRun);
  /**
   * Owner 2026-12-05: moments are AI-only. "+ Moment", the ★ lane and chips and the AI Preview switch start hidden
   * on every app start, and show once AI Assist was opened or the folder already has moments or an AI plan.
   */
  const showAi = aiItemsShown(project?.clips ?? [], assistOpened);
  const analysis = current ? analyses[current.path] : undefined;
  const ready = analysis && !("error" in analysis) ? analysis : null;

  /** `quiet`: not a change by the user (the first marks of a clip), so the revision stays. */
  const update = useCallback((file: string, patch: Patch, quiet = false) => {
    // Any change by the person ends the one-step undo of Accept the plan (it would undo their change too).
    if (!quiet) planUndo.current = null;
    setProject((p) => {
      if (!p) return p;
      // Only a real change counts (a click on a mark without moving it changes nothing: owner 2026-12-04).
      // Compared by value, whatever the key order (marks read from the file come as in/out/action).
      const differs = (c: ClipEntry, k: keyof Patch) => k in patch && sameValue(patch[k], c[k]) === false;
      return {
        ...p,
        clips: p.clips.map((c) => {
          if (c.file !== file || !(Object.keys(patch) as (keyof Patch)[]).some((k) => differs(c, k))) return c;
          const bump = !quiet && CHANGES_OUTPUT.some((k) => differs(c, k));
          return { ...c, ...patch, ...(bump ? { rev: c.rev + 1 } : {}) };
        }),
      };
    });
  }, []);

  /** "Try again" on a clip that couldn't be read or shown. */
  const retry = (f: ClipFile) => {
    setAnalyses((a) => {
      const { [f.path]: _drop, ...rest } = a;
      return rest;
    });
    setPreviewFor((p) => {
      const { [f.path]: _drop, ...rest } = p;
      return rest;
    });
  };

  // Analysis (keyframes, sound wave, loudest moment) for the current clip and the next one.
  const analyze = useCallback(
    (f: ClipFile | null) => {
      if (!f || analyses[f.path]) return;
      setAnalyses((a) => ({ ...a, [f.path]: a[f.path] ?? ({ error: "" } as never) }));
      void window.spicy.clipAnalyze(f.path).then((r) => {
        setAnalyses((a) => ({ ...a, [f.path]: r.ok ? r.value : { error: r.message } }));
        if (r.ok) void window.spicy.clipFilmstrip(f.path, r.value.durationSec).then((url) => setStrips((s) => ({ ...s, [f.path]: url })));
      });
    },
    [analyses],
  );
  useEffect(() => {
    if (!current || !ffmpegReady) return;
    if (!setAside.has(current.file)) analyze(current);
    const i = files.indexOf(current);
    const next = files[i + 1];
    if (next && !setAside.has(next.file)) analyze(next);
  }, [current, ffmpegReady, analyze, files, setAside]);

  // First time a clip is opened: whole clip, ACTION at the guessed moment. An old ACTION saved outside IN–OUT is
  // moved to the nearest edge, with no error, and counts as not checked until it's moved by hand (docs/20 item 16).
  useEffect(() => {
    if (entry && ready && entry.marks === null) update(entry.file, { marks: defaultMarks(ready.durationSec, ready.action) }, true);
    else if (entry && ready && entry.marks && actionOutside(entry.marks)) update(entry.file, { marks: clampMarks(entry.marks, ready.durationSec), actionSet: false }, true);
  }, [entry, ready, update]);

  const marks = entry && ready ? marksOf(entry, ready.durationSec, ready.action) : null;
  projectRef.current = project;

  // ---------- the player ----------

  const video = useRef<HTMLVideoElement | null>(null);
  // The element itself as state too, for the AI view (it measures where the picture is).
  const [videoEl, setVideoEl] = useState<HTMLVideoElement | null>(null);
  const videoRef = useCallback((el: HTMLVideoElement | null) => {
    video.current = el;
    setVideoEl(el);
  }, []);
  const [time, setTime] = useState(0);
  const [playing, setPlaying] = useState(false);
  // Save frame (docs/25 step 3): the time of the frame the player really shows, from the player itself, so the saved
  // picture is that frame even when the playhead's time sits a hair before a frame's own time.
  const shownAt = useRef<number | null>(null);
  useEffect(() => {
    shownAt.current = null;
    const v = videoEl;
    if (!v || typeof v.requestVideoFrameCallback !== "function") return;
    let live = true;
    let id = 0;
    const tick = (_now: number, meta: VideoFrameCallbackMetadata) => {
      shownAt.current = meta.mediaTime;
      if (live) id = v.requestVideoFrameCallback(tick);
    };
    id = v.requestVideoFrameCallback(tick);
    return () => {
      live = false;
      v.cancelVideoFrameCallback(id);
    };
  }, [videoEl]);
  const [frameMsg, setFrameMsg] = useState<{ text: string; path?: string; error?: boolean } | null>(null);
  useEffect(() => setFrameMsg(null), [current?.path]);
  const src = current ? (typeof previewFor[current.path] === "string" && !["making", "failed"].includes(previewFor[current.path]) ? previewFor[current.path] : current.path) : null;

  // Round 2 review #11: a new clip or video source replaces the <video> (key={src}) before the old one's pause event
  // arrives, so the button kept showing "pause". The new element starts paused: so does the button. Covers every way
  // of switching (keys, a click in the list, Montage order, the preview copy taking over).
  useEffect(() => setPlaying(false), [src]);
  useEffect(() => {
    if (!playing) return;
    let raf = 0;
    const tick = () => {
      if (video.current) setTime(video.current.currentTime);
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [playing]);

  // A new clip: start a few seconds before ACTION (Xbox clips have the action near the end).
  const startedFor = useRef<string | null>(null);
  useEffect(() => {
    undo.current = [];
    startedFor.current = null;
    setMomentAsk(null);
    setMomentSel(null);
  }, [current?.file]);
  useEffect(() => {
    if (!current || !marks || startedFor.current === current.file || !video.current) return;
    startedFor.current = current.file;
    const at = marks.action !== null ? Math.max(marks.in, marks.action - 3) : marks.in;
    video.current.currentTime = at;
    setTime(at);
  }, [current, marks]);

  // Leaving the section pauses the clip (its sound would carry on behind other screens).
  useEffect(() => {
    if (!active) video.current?.pause();
  }, [active]);

  // Coming back: the settings may have changed in Settings ("Clear Clip Cutter history"). A folder that
  // was forgotten there is closed, so its review isn't saved again.
  const firstShow = useRef(true);
  useEffect(() => {
    if (!active) return;
    if (firstShow.current) {
      firstShow.current = false;
      return;
    }
    void window.spicy.clipSettingsLoad().then((s) => {
      setSettings(s);
      if (folder && !s.lastFolder && !inRecent(s.recentFolders, folder.folder)) closeFolder();
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active]);

  const seek = (t: number) => {
    if (!video.current || !ready) return;
    const c = Math.min(Math.max(0, t), ready.durationSec);
    video.current.currentTime = c;
    setTime(c);
  };
  const togglePlay = () => {
    const v = video.current;
    if (!v) return;
    if (v.paused) {
      // At the end of the kept part, play it again from IN.
      if (marks && v.currentTime >= marks.out - 0.05) v.currentTime = marks.in;
      void v.play();
    } else v.pause();
  };
  const onVideoError = () => {
    if (!current || previewFor[current.path]) return;
    setPreviewFor((p) => ({ ...p, [current.path]: "making" }));
    // A failure (e.g. FFmpeg not found) shows "failed" with Try again, never "making" forever (review #4).
    void window.spicy
      .clipPreview(current.path)
      .catch(() => null)
      .then((path) => setPreviewFor((p) => ({ ...p, [current.path]: path ?? "failed" })));
  };

  // ---------- marks ----------

  // Instant: IN sits on the real start (the keyframe at or before it). Exact: wherever it was put.
  const snapKeyframes = ready && ready.keyframes && (entry?.exact || settings.mode === "exact") === false ? ready.keyframes : null;
  const setMarksIn = (next: Marks) => setMarks(snapInToKeyframe(next, snapKeyframes));
  /** "Around": IN/OUT around ACTION (seconds from the settings); the playhead goes to the new IN. */
  const around = () => {
    if (!marks || !ready || marks.action === null) return;
    const next = clampMarks(snapInToKeyframe(proposeAround(marks, ready.durationSec, settings.aroundBefore, settings.aroundAfter), snapKeyframes), ready.durationSec);
    setMarks(next);
    seek(next.in);
  };
  /**
   * `actionByHand`: ACTION itself was placed (Shift+A, its button, dragged, a click on the rail): the AI sheets no
   * longer call it "loudest moment, not checked". ACTION only pushed along by IN or OUT doesn't count.
   */
  const pushUndo = () => {
    if (!entry || !marks) return;
    undo.current.push({ marks, moments: entry.moments });
    if (undo.current.length > 50) undo.current.shift();
  };
  const setMarks = (next: Marks, actionByHand = false) => {
    if (!entry || !ready || !marks) return;
    pushUndo();
    const m = clampMarks(next, ready.durationSec);
    update(entry.file, { marks: m, ...(actionByHand && m.action !== marks.action ? { actionSet: true } : {}) });
  };
  const undoMark = () => {
    const prev = undo.current.pop();
    if (prev && entry) {
      update(entry.file, { marks: prev.marks, moments: prev.moments });
      setMomentSel(null);
      return;
    }
    // Nothing to undo on this clip: Accept the plan, if it was the last thing done.
    const plan = planUndo.current;
    if (plan) {
      planUndo.current = null;
      setProject((p) => (p ? undoPlan(p, plan) : p));
      setMessage(`Undone: the ${Object.keys(plan).length} clips are back to how they were before Accept the plan.`);
    }
  };

  // ---------- moments (R4 B1): K or "+ Moment", anywhere in the recording, up to 8; one undo step each ----------

  /** The word box for a new moment at `t` (null: closed). */
  const [momentAsk, setMomentAsk] = useState<{ t: number } | null>(null);
  const [momentWord, setMomentWord] = useState("");
  /** The moment picked on the timeline (Delete removes it). */
  const [momentSel, setMomentSel] = useState<number | null>(null);
  const setMoments = (next: Moment[]) => {
    if (!entry) return;
    pushUndo();
    update(entry.file, { moments: next });
  };
  const askMoment = () => {
    if (!entry || !ready || !marks || !showAi) return; // AI items hidden: K does nothing
    if (entry.moments.length >= MAX_MOMENTS) {
      setMessage(`A clip can have up to ${MAX_MOMENTS} moments. Remove one first (✕ under the timeline).`);
      return;
    }
    video.current?.pause();
    setMomentWord("");
    setMomentAsk({ t: video.current?.currentTime ?? time });
  };
  const addMomentNow = (word: string) => {
    if (!entry || !ready || !momentAsk) return;
    const next = addMoment(entry.moments, momentAsk.t, word, ready.durationSec);
    setMoments(next);
    setMomentSel(next.findIndex((m) => m.t === Math.round(Math.min(Math.max(0, momentAsk.t), ready.durationSec) * 1000) / 1000));
    setMomentAsk(null);
  };
  const deleteMoment = (i: number) => {
    if (!entry?.moments[i]) return;
    setMoments(removeMoment(entry.moments, i));
    setMomentSel(null);
  };

  // ---------- AI suggestions (R2b) ----------

  /**
   * Accept: the AI's marks become the clip's marks in one undo step (Fast: IN on its keyframe, as always).
   * A clip already cut then shows "Changed, will replace". Adjust: the same, then plays from the new IN so the
   * marks can be moved by hand. A "skip" is never accepted: it only means "not in this montage" (docs/20 item 4);
   * its button is Dismiss, which changes nothing on the clip.
   */
  const acceptSuggestion = (adjust: boolean) => {
    const s = entry?.suggestion;
    if (!entry || !s || s.role === "skip") return;
    if (!ready || !marks) return;
    // Round 2 review #3: the "longer, never shorter" rule again, against the marks as they are now.
    const next = clampMarks(snapInToKeyframe(marksOnAccept(s, marks, ready.durationSec), snapKeyframes), ready.durationSec);
    pushUndo();
    // The person approved the AI's ACTION: it counts as checked in the next export.
    update(entry.file, { marks: next, suggestion: { ...s, state: "accepted" }, ...(next.action !== null ? { actionSet: true } : {}) });
    if (adjust && video.current) {
      seek(next.in);
      void video.current.play();
    }
  };
  const setSuggestionState = (state: AiSuggestion["state"]) => {
    if (entry?.suggestion) update(entry.file, { suggestion: { ...entry.suggestion, state } });
  };

  /**
   * Accept the plan (docs/20 A): every waiting suggestion of the plan at once, one undo step. Each clip needs its
   * length (and keyframes, for Fast), so clips not read yet are read first ("Reading clip 3 of 27").
   */
  const [planProg, setPlanProg] = useState<string | null>(null);
  /** Returns the project after accepting (null: nothing was accepted). */
  const acceptWholePlan = async (): Promise<ClipProject | null> => {
    const p0 = projectRef.current;
    if (!p0 || planProg) return null;
    const list = waitingPlan(p0);
    if (!list.length) return p0;
    const info: Record<string, AcceptInfo> = {};
    let done = 0;
    setPlanProg(`Reading clip 1 of ${list.length}`);
    const read = async (e: ClipEntry) => {
      const f = fileOf(e.file);
      if (!f) return;
      const known = analyses[f.path];
      let a: ClipAnalysis | null = known && !("error" in known) && known.durationSec ? known : null;
      if (!a) {
        const r = await window.spicy.clipAnalyze(f.path).catch(() => null);
        if (r?.ok) {
          a = r.value;
          const v = r.value;
          setAnalyses((x) => ({ ...x, [f.path]: v }));
        }
      }
      setPlanProg(`Reading clip ${Math.min(list.length, ++done + 1)} of ${list.length}`);
      if (!a) return;
      const fast = settings.mode === "instant" && !e.exact;
      info[e.file] = { durationSec: a.durationSec, action: a.action, snapTo: fast ? a.keyframes : null };
    };
    try {
      // Three at a time: FFmpeg reads each clip's keyframes and sound.
      const queueList = [...list];
      await Promise.all([0, 1, 2].map(async () => {
        for (let e = queueList.shift(); e; e = queueList.shift()) await read(e);
      }));
    } finally {
      setPlanProg(null);
    }
    const p = projectRef.current;
    if (!p || p.folder !== p0.folder) return null;
    const r = acceptPlan(p, info);
    if (!r.accepted.length) {
      setMessage("None of the plan's clips could be read, so nothing was accepted.");
      return null;
    }
    setProject(r.project);
    projectRef.current = r.project;
    undo.current = [];
    planUndo.current = r.undo;
    const skips = p.clips.filter((c) => c.suggestion?.role === "skip" && c.suggestion.package === r.project.clips.find((x) => x.file === r.accepted[0])?.suggestion?.package).length;
    setProblems(r.missed.map((f) => ({ file: f, reason: "couldn't be read, so its suggestion is still waiting" })));
    setMessage(
      `Accepted the AI plan: ${montage(r.project).length} clips in the montage${skips ? `. The ${skips} clips it doesn't use weren't changed` : ""}. Ctrl+Z (or Undo) puts it all back.`,
    );
    return r.project;
  };

  const [importAsk, setImportAsk] = useState(false);
  const [keysOpen, setKeysOpen] = useState(false);
  const [importText, setImportText] = useState("");
  const [importFrom, setImportFrom] = useState<string | null>(null);
  const [importError, setImportError] = useState<string | null>(null);
  const importCheck: ImportCheck | { ok: false; message: string } | null = useMemo(() => {
    if (!importAsk || !importText.trim() || !project) return null;
    const x = extractAnswer(importText);
    return x.ok ? checkAnswer(x.json, project) : x;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [importAsk, importText, project?.aiPackages, project?.clips]);
  const readAnswer = async (from: "clipboard" | "file") => {
    setImportError(null);
    const r = await window.spicy.clipReadAnswer(from);
    if (!r) return;
    if ("error" in r) setImportError(r.error);
    else {
      setImportText(r.text);
      setImportFrom(r.from);
    }
  };
  /** After a successful import, the dialog says what came in and offers Accept the plan (docs/20 item 1). */
  const [importDone, setImportDone] = useState<{ fit: string; inPlan: number; notUsed: number; keptOwn: number; shortened: number } | null>(null);
  const runImport = () => {
    if (!importCheck || !("items" in importCheck) || !importCheck.ok) return;
    const items = importCheck.items;
    const pkg = importCheck.packageId ?? items[0]?.suggestion.package ?? null;
    // The answer imported last is the montage plan.
    planUndo.current = null;
    setAssistOpen(false);
    setProject((p) => (p ? { ...applyImport(p, items), plan: pkg } : p));
    setImportText("");
    setImportFrom(null);
    const first = [...items].sort((a, b) => (a.suggestion.position ?? 999) - (b.suggestion.position ?? 999))[0];
    if (first) setProject((p) => (p ? { ...p, current: first.file } : p));
    setProblems(importCheck.refused.map((r) => ({ file: "AI plan", reason: r })));
    const inPlanCount = items.filter((i) => i.suggestion.role !== "skip" && i.suggestion.position !== null).length;
    const marksOfFile = new Map((project?.clips ?? []).map((c) => [c.file, c.marks]));
    const secs = planSeconds(items.map((i) => ({ suggestion: i.suggestion, marks: marksOfFile.get(i.file) ?? null })));
    setImportDone({
      fit: fitText(secs, inPlanCount, project?.song ? project.song.durationSec : null),
      inPlan: inPlanCount,
      notUsed: items.length - inPlanCount,
      keptOwn: items.filter((i) => i.keptOwn).length,
      shortened: items.filter((i) => i.suggestion.shortenReason).length,
    });
    setMessage(`Imported ${items.length} AI suggestion${items.length === 1 ? "" : "s"} (purple marks on the timeline).`);
  };
  /** "Review one by one": today's way, each clip's suggestion under its timeline. */
  const closeImport = () => {
    setImportAsk(false);
    setImportDone(null);
  };

  // ---------- moving through the list ----------

  const go = (delta: number) => {
    if (!project || !current) return;
    // The next clip that isn't set aside as a copy (at the end of the list: stay).
    let next: ClipFile | null = null;
    // In montage order, ↑/↓ follow the montage; a clip not in it starts from the top.
    for (let j = listed.indexOf(current) + delta; j >= 0 && j < listed.length; j += delta) {
      if (!setAside.has(listed[j].file)) {
        next = listed[j];
        break;
      }
    }
    // Functional update: a status set just before (Enter / M / X) must not be overwritten.
    if (next) setProject((p) => (p ? { ...p, current: next.file } : p));
    video.current?.pause();
  };
  const decide = (status: ClipStatus, advance: boolean) => {
    if (!entry) return;
    update(entry.file, { status });
    if (advance) go(1);
  };
  /**
   * The Keep / Maybe / Reject buttons: like their keys, they set the status and go to the next clip (polish pass 1:
   * the tooltips say so). Clicking the one already chosen clears it and stays.
   */
  const toggleDecision = (status: ClipStatus) => {
    if (!entry) return;
    if (entry.status === status) update(entry.file, { status: "unreviewed" });
    else decide(status, true);
  };

  // ---------- Save frame (docs/25 step 3) ----------

  /** The picture on screen as a full-size PNG from the original clip, in <Save to>\\Frames. Marks and status stay. */
  const saveFrame = async () => {
    if (!current || !ready) return;
    const t = shownAt.current ?? video.current?.currentTime ?? time;
    setFrameMsg({ text: "Saving the frame…" });
    const r = await window.spicy.clipSaveFrame(current.path, t, outputFolder);
    if (!r.ok) return setFrameMsg({ text: `The frame couldn't be saved: ${r.message}`, error: true });
    const name = r.path.split(/[\\/]/).pop();
    setFrameMsg({
      text: `Frame saved: ${name}.${r.hdr ? " This clip is HDR, so the picture may look washed out (its colors aren't converted)." : ""}`,
      path: r.path,
    });
  };

  // ---------- keys (docs/17) ----------

  const labelBox = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!active) return;
    const onKey = (e: KeyboardEvent) => {
      if (ask || exportAsk || importAsk || keysOpen) return; // a question is open: its buttons (and Escape) answer it
      // Only boxes you type in count as typing (a checkbox or list keeps the keys working, docs/19 #11).
      const typing = isTypingTarget(e.target as HTMLElement | null);
      if (typing) {
        if (e.key === "Escape") (e.target as HTMLElement).blur();
        if (e.key === "Enter" && e.target === labelBox.current) {
          e.preventDefault();
          labelBox.current?.blur();
          decide("keep", true);
        }
        return;
      }
      if (e.target instanceof HTMLSelectElement && e.key.startsWith("Arrow")) (e.target as HTMLElement).blur();
      // Moving between clips works on any clip, even one never opened (a set-aside copy has no entry yet).
      if ((e.key === "ArrowUp" || e.key === "ArrowDown") && !e.altKey && !e.ctrlKey) {
        e.preventDefault();
        go(e.key === "ArrowUp" ? -1 : 1);
        return;
      }
      if (!entry) return;
      // A clip set aside as a copy only moves on (↑/↓); "Review anyway" brings the other keys back.
      if (currentAside && e.key !== "ArrowUp" && e.key !== "ArrowDown") return;
      const k = e.key.toLowerCase();
      // Held keys don't repeat decisions, tags or marks (holding Enter must not skip ten clips); arrows do.
      if (e.repeat && !e.key.startsWith("Arrow")) {
        e.preventDefault();
        return;
      }
      let handled = true;
      // These work even while a clip is loading or can't be read.
      if (e.key === "ArrowUp") go(-1);
      else if (e.key === "ArrowDown") go(1);
      else if (e.key === "Enter") decide("keep", true);
      else if (k === "m" && !e.ctrlKey && !e.altKey) decide("maybe", true);
      else if (k === "x" && !e.ctrlKey && !e.altKey) decide("reject", true);
      else if (k === "l" && !e.ctrlKey && !e.altKey) {
        labelBox.current?.focus();
        labelBox.current?.select();
      } else if (/^[1-9]$/.test(e.key) && !e.ctrlKey && !e.altKey) {
        const tag = settings.tags[Number(e.key) - 1];
        if (tag) update(entry.file, { tags: toggleTag(entry.tags, tag) });
      } else handled = false;
      if (handled) {
        e.preventDefault();
        return;
      }
      if (!ready || !marks) return;
      const fps = ready.fps ?? DEFAULT_FPS;
      const t = video.current?.currentTime ?? time;
      handled = true;
      if (e.key === " ") togglePlay();
      else if (e.key === "ArrowLeft") seek(t - (e.shiftKey ? 1 : 1 / fps));
      else if (e.key === "ArrowRight") seek(t + (e.shiftKey ? 1 : 1 / fps));
      else if (k === "z" && e.ctrlKey) undoMark();
      else if (e.ctrlKey || e.altKey) handled = false;
      else if (k === "s") void saveFrame();
      else if (k === "i") setMarksIn(setIn(marks, t, ready.durationSec));
      else if (k === "o") setMarks(setOut(marks, t, ready.durationSec));
      else if (k === "a" && e.shiftKey) setMarks({ ...marks, action: t }, true);
      else if (k === "a") around();
      else if (k === "e") update(entry.file, { exact: !entry.exact });
      else if (k === "k") askMoment();
      else if ((e.key === "Delete" || e.key === "Backspace") && momentSel !== null) deleteMoment(momentSel);
      else handled = false;
      if (handled) e.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  // ---------- processing ----------

  const clipJobs = useMemo(() => {
    const byPath: Record<string, QueueState["jobs"][number]> = {};
    for (const j of queue.jobs) if (j.fileId.startsWith(CLIP_JOB_PREFIX)) byPath[j.fileId.slice(CLIP_JOB_PREFIX.length).toLowerCase()] = j;
    return byPath;
  }, [queue]);

  // A finished job: the main process records the cut (after moving a replaced old cut to the Recycle
  // Bin) with the revision it was planned from; a clip changed while it waited stays "changed" (docs/19
  // #1). The main process also writes it into the project file, for folders not on screen (#2).
  const recorded = useRef(new Set<string>());
  const [checkTick, setCheckTick] = useState(0);

  // The finished message (round 2 review #12): when every job of the batch has ended, "12 clips cut." with Show in
  // folder. A cut added while a batch runs joins it. Stays when switching sections (this screen stays mounted); goes
  // when a new batch starts or another folder is opened.
  const startBatch = (montage: boolean, files: string[], show: string) => {
    const dir = folderRef.current;
    if (!dir || !files.length) return;
    const ids = files.map((f) => ((montage ? CLIP_MONTAGE_TAG : "") + path_join(dir, f)).toLowerCase());
    const b = batch.current;
    // A job of an earlier batch still listed as finished under the same clip isn't this one. (clipJobs here is the
    // queue as it was when Cut was pressed: this function belongs to that render.)
    const old = (id: string) => (clipJobs[id] && !["waiting", "running"].includes(clipJobs[id].status) ? [[id, clipJobs[id].id] as const] : []);
    if (b && b.folder === dir) {
      for (const id of ids) {
        if (b.ids.includes(id)) continue;
        b.ids.push(id);
        for (const [k, v] of old(id)) b.prior.set(k, v);
      }
      b.montage = b.montage && montage;
    } else {
      batch.current = { folder: dir, montage, ids, seen: new Set(), prior: new Map(ids.flatMap(old)), show };
    }
    setBatchDone(null);
    setBatchTick((t) => t + 1);
  };
  useEffect(() => {
    const b = batch.current;
    if (!b) return;
    const jobs: BatchJob[] = b.ids.map((id) => {
      const j = clipJobs[id];
      if (j && b.prior.get(id) !== j.id) {
        b.seen.add(id);
        return j;
      }
      return b.seen.has(id) ? "gone" : "unseen";
    });
    const r = batchResult(jobs);
    if (!r) return;
    batch.current = null;
    const text = batchText(r, b.montage);
    if (!text) return;
    setBatchDone({ text, show: b.montage ? b.show : (r.last ?? b.show) });
    setMessage((m) => (m?.includes("added to the queue") ? null : m));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [clipJobs, batchTick]);
  useEffect(() => {
    if (!folder) return;
    // By job AND status: "Retry failed" runs the same job again, and its "done" must be read too (review #1).
    const seen = (j: QueueState["jobs"][number]) => `${j.id}|${j.status}`;
    // Normal cuts and montage cuts ("montage|<path>", docs/20 B) of this folder's clips.
    const ids = folder.files.flatMap((f) => [f.path.toLowerCase(), CLIP_MONTAGE_TAG + f.path.toLowerCase()]);
    const fresh = ids.map((id) => clipJobs[id]).filter((j) => j && ["done", "failed"].includes(j.status) && !recorded.current.has(seen(j)));
    if (!fresh.length) return;
    for (const j of fresh) recorded.current.add(seen(j!));
    const dir = folder.folder;
    void window.spicy.clipFinished(dir).then((done) => {
      setProject((p) =>
        p && p.folder === dir ? { ...p, clips: p.clips.map((e) => applyMontageFinished(applyFinished(e, done.cuts[e.file.toLowerCase()]), done.montage[e.file.toLowerCase()])) } : p,
      );
      setCheckTick((t) => t + 1);
    });
  }, [clipJobs, folder]);

  // Is each clip's last cut still there as it was made? (A deleted cut makes the clip "to do" again.)
  // Checked when the cuts change, when the window gets the focus back, and when the section is shown.
  const cutList = [
    ...(project?.clips.filter((c) => c.output).map((c) => ({ output: c.output!, size: c.outputSize, modified: c.outputModified })) ?? []),
    ...(project?.clips.filter((c) => c.montageCut).map((c) => ({ output: c.montageCut!.output, size: c.montageCut!.size, modified: c.montageCut!.modified })) ?? []),
  ];
  const cutKey = cutList.map((c) => `${c.output}|${c.size}|${c.modified}`).join("\n");
  useEffect(() => {
    const onFocus = () => setCheckTick((t) => t + 1);
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, []);
  useEffect(() => {
    if (!active || !cutList.length) return;
    const list = cutList;
    void window.spicy.clipCheckCuts(list).then((states) => {
      const next: Record<string, CutFile> = {};
      list.forEach((c, i) => (next[c.output.toLowerCase()] = states[i]));
      setCutFiles(next);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cutKey, checkTick, active]);
  const cutFileOf = (e: ClipEntry) => (e.output ? cutFiles[e.output.toLowerCase()] : undefined);
  const montageFileOf = (e: ClipEntry) => (e.montageCut ? cutFiles[e.montageCut.output.toLowerCase()] : undefined);

  const pathKey = (file: string) => fileOf(file)?.path.toLowerCase() ?? "";
  const inQueue = (file: string) => {
    const j = clipJobs[pathKey(file)];
    return j?.status === "waiting" || j?.status === "running";
  };
  const keepToDo = project?.clips.filter((c) => needsCut(c, cutFileOf(c)) && !inQueue(c.file)) ?? [];
  // The montage (docs/20 B): clips not cut at their place yet, and not in the queue as a montage cut.
  const inQueueMontage = (file: string) => {
    const j = clipJobs[CLIP_MONTAGE_TAG + pathKey(file)];
    return j?.status === "waiting" || j?.status === "running";
  };
  const montageToDo = montageList.filter((m) => montageState(m, montageFileOf(m.entry)) !== "done" && !inQueueMontage(m.file));
  const counts = useMemo(() => {
    const c = { keep: 0, maybe: 0, reject: 0, unreviewed: 0 } as Record<ClipStatus, number>;
    for (const e of project?.clips ?? []) if (!setAside.has(e.file)) c[e.status]++;
    return c;
  }, [project]);

  // ---------- AI Assist (polish pass 2) ----------

  /**
   * The purple panel above the AI Assist button: closes on X, Escape, the button, a click outside it, and when one of
   * its steps starts. Import AI plan is the exception (owner 2026-12-05, docs/05): the panel stays open under the
   * import dialog and closes only once a plan is imported; Cancel or closing the dialog leaves it where it was.
   */
  const [assistOpen, setAssistOpen] = useState(false);
  const assistRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!assistOpen || assistOpenedThisRun) return;
    assistOpenedThisRun = true;
    setAssistOpened(true);
  }, [assistOpen]);
  useEffect(() => {
    // While the import dialog is over the panel, its clicks and Escape belong to the dialog.
    if (!assistOpen || importAsk) return;
    const down = (e: MouseEvent) => {
      // A click on a dialog or its backdrop (closing the import dialog) isn't a click beside the panel.
      if ((e.target as Element | null)?.closest?.(".modal-backdrop")) return;
      if (assistRef.current && !assistRef.current.contains(e.target as Node)) setAssistOpen(false);
    };
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") setAssistOpen(false);
    };
    document.addEventListener("mousedown", down);
    window.addEventListener("keydown", key);
    return () => {
      document.removeEventListener("mousedown", down);
      window.removeEventListener("keydown", key);
    };
  }, [assistOpen, importAsk]);
  const planTotalCount = useMemo(() => (project ? planClips(project).length : 0), [project]);
  const lastPackageInfo = useMemo(() => {
    const p = project?.aiPackages.at(-1);
    if (!p) return null;
    const m = /(\d{4})-(\d\d)-(\d\d) (\d\d)-(\d\d)/.exec(p.id);
    return { when: m ? `${m[1]}-${m[2]}-${m[3]} ${m[4]}:${m[5]}` : p.id, clips: Object.keys(p.clips).length };
  }, [project?.aiPackages]);

  // ---------- Delete Reject clips (polish pass 2, #29): to the Recycle Bin, never a permanent delete ----------

  const [trashAsk, setTrashAsk] = useState(false);
  const [trashBusy, setTrashBusy] = useState(false);
  const rejectFiles = useMemo(
    () => (folder && project ? folder.files.filter((f) => !setAside.has(f.file) && project.clips.find((c) => c.file === f.file)?.status === "reject") : []),
    [folder, project, setAside],
  );
  const trashRejects = async () => {
    if (!project || !folder || !rejectFiles.length) return;
    setTrashBusy(true);
    try {
      if (unsaved.current) await saveNow(unsaved.current);
      const r = await window.spicy.clipTrashRejects(project, rejectFiles.map((f) => f.file));
      const left = r.filter((x) => x.result === "left");
      setTrashAsk(false);
      await openFolder(folder.folder);
      const moved = r.filter((x) => x.result === "trashed").length;
      setProblems(left.map((x) => ({ file: x.file, reason: "couldn't be moved to the Recycle Bin (open in another program?)" })));
      setMessage(`${moved} Reject clip${moved === 1 ? "" : "s"} moved to the Recycle Bin.${left.length ? ` ${left.length} couldn't be moved.` : ""}`);
    } catch (err) {
      setMessage(`Couldn't move the clips: ${(err as Error).message}`);
    } finally {
      setTrashBusy(false);
    }
  };

  // ---------- Export for AI (R2a) ----------

  const [exportAsk, setExportAsk] = useState(false);

  // ---------- the song (R4 A): AI Assist step 1, optional ----------
  const [songBusy, setSongBusy] = useState(false);
  const addSong = async () => {
    if (!project || songBusy) return;
    setSongBusy(true);
    try {
      const r = await window.spicy.clipPickSong();
      if (!r) return;
      if ("error" in r) {
        setMessage(r.error);
        return;
      }
      // Typed timings stay when the song is picked again.
      setProject((p) => (p ? { ...p, song: { ...r.song, timings: p.song?.timings ?? "" } } : p));
      setMessage(`Song added: ${songSummary(r.song)}. ${r.note ? `${r.note} ` : ""}${MUSIC_RIGHTS}`);
    } catch (err) {
      setMessage(`Couldn't add the song: ${(err as Error).message}`);
    } finally {
      setSongBusy(false);
    }
  };
  const addLyrics = async () => {
    if (!project?.song || songBusy) return;
    const r = await window.spicy.clipPickLyrics();
    if (!r) return;
    if ("error" in r) {
      setMessage(r.error);
      return;
    }
    setProject((p) => (p?.song ? { ...p, song: { ...p.song, lyrics: r.lyrics, lyricsFile: r.file } } : p));
    setMessage(`Lyrics added: ${r.lyrics.length} timed line${r.lyrics.length === 1 ? "" : "s"} from ${r.file}.`);
  };
  const removeSong = () => {
    setProject((p) => (p ? { ...p, song: null } : p));
    setMessage("Song removed. The next AI package has no song.");
  };
  const [exportProg, setExportProg] = useState<ClipExportProgress | null>(null);
  const [lastPackage, setLastPackage] = useState<string | null>(null);
  useEffect(() => window.spicy.onClipExportProgress((p) => setExportProg((cur) => (cur ? p : cur))), []);
  const exportFiles = (includeUnreviewed: boolean) => files.filter((f) => !setAside.has(f.file) && exportable(project?.clips.find((c) => c.file === f.file)?.status ?? "reject", includeUnreviewed)).map((f) => f.file);
  const runExport = async () => {
    if (!project) return;
    setExportAsk(false);
    setExportProg({ done: 0, total: 1, stage: "starting" });
    setLastPackage(null);
    try {
      if (unsaved.current) await saveNow(unsaved.current);
      const r = await window.spicy.clipExport(project, exportFiles(settings.aiIncludeUnreviewed));
      // Stable clip numbers: saved on the clips, so the next export (and the import) use the same ones.
      // The package record lets the import check an answer against the clips as they were sent.
      if (Object.keys(r.ids).length || r.record) {
        setProject((p) =>
          p && p.folder === project.folder
            ? {
                ...p,
                nextClipId: Math.max(p.nextClipId, r.nextClipId),
                clips: p.clips.map((c) => (r.ids[c.file] && c.clipId === null ? { ...c, clipId: r.ids[c.file] } : c)),
                aiPackages: r.record ? [...p.aiPackages, r.record].slice(-MAX_PACKAGES) : p.aiPackages,
              }
            : p,
        );
      }
      setProblems([...r.problems, ...r.notIncluded.map((x) => ({ file: x.file, reason: `cut not included in the package · ${x.reason}` }))]);
      if (r.ok && r.folder) {
        setLastPackage(r.folder);
        const n = r.notIncluded.length;
        setMessage(`Exported ${r.exported} clip${r.exported === 1 ? "" : "s"} for AI → ${r.folder}${n ? ` · ${n} cut${n === 1 ? " is" : "s are"} not in it (below)` : ""}`);
      } else setMessage(r.message ?? "Export failed.");
    } catch (err) {
      setMessage(`Export failed: ${(err as Error).message}`);
    } finally {
      setExportProg(null);
    }
  };

  /** The export form: cuts that can't be copied into the package, with the reason (only when copying is on). */
  const exportCutProblems = () => {
    if (settings.aiInclude === "none" || !project) return [];
    return exportFiles(settings.aiIncludeUnreviewed).flatMap((f) => {
      const e = project.clips.find((c) => c.file === f);
      if (!e) return [];
      const reason = notIncludedReason(cutState(e, cutFileOf(e)), e.output !== null, cutFileOf(e));
      const id = e.clipId ? clipIdText(e.clipId) : null;
      const who = fileOf(f);
      return reason ? [{ file: f, name: `${id ? `${id} · ` : ""}${who ? `${who.identity.game} ${who.identity.time.replace(/-/g, ":")}` : f}`, reason }] : [];
    });
  };
  /** Every game in the export (for its notes). */
  const exportGames = () => {
    const games = new Map<string, string>();
    for (const f of exportFiles(settings.aiIncludeUnreviewed)) {
      const g = fileOf(f)?.identity.game;
      if (g && !games.has(gameKey(g))) games.set(gameKey(g), g);
    }
    return [...games.values()];
  };
  /** Game notes (owner 2026-12-04): one short text per game, saved with its kill-feed box. */
  const setGameNote = (game: string, text: string) => {
    const notes = { ...settings.gameNotes };
    if (text.trim()) notes[gameKey(game)] = text.slice(0, GAME_NOTE_MAX);
    else delete notes[gameKey(game)];
    saveSettings({ ...settings, gameNotes: notes });
  };
  /** Games in the export with no kill-feed box that weren't marked "no kill feed" (owner 2026-12-04). */
  const noBoxGames = () => {
    const games = new Map<string, string>();
    for (const f of exportFiles(settings.aiIncludeUnreviewed)) {
      const g = fileOf(f)?.identity.game;
      if (g && !boxFor(settings.killFeedBoxes, g) && !settings.noKillFeed.includes(gameKey(g)) && !games.has(gameKey(g))) games.set(gameKey(g), g);
    }
    return [...games.values()];
  };
  /** "Draw it now": the form closes, the game's first clip opens with AI view on and a box ready to drag. */
  const drawBoxNow = (game: string) => {
    const first = exportFiles(settings.aiIncludeUnreviewed).find((f) => gameKey(fileOf(f)?.identity.game ?? "") === gameKey(game));
    setExportAsk(false);
    saveSettings({ ...settings, aiView: true, killFeedBoxes: withBox(settings.killFeedBoxes, game, DEFAULT_KILL_FEED_BOX) });
    if (first) setProject((p) => (p ? { ...p, current: first } : p));
    setMessage(`Drag the blue Kill feed box over ${game}'s kill feed (the corner resizes it), then Export for AI again.`);
  };

  /**
   * Process montage (docs/20 B): exactly the plan's clips with their marks into <output>\\Montage\\, numbered in
   * montage order. Same queue, Fast/Precise, .partial → rename. The old plan's montage cuts, and older cuts of these
   * clips, go to the Recycle Bin (only the tool's own, unchanged ones).
   */
  const processMontage = async (accepted?: ClipProject) => {
    const p = accepted ?? projectRef.current;
    if (!p) return;
    const list = montage(p);
    const todo = list.filter((m) => montageState(m, montageFileOf(m.entry)) !== "done" && !inQueueMontage(m.file));
    if (!todo.length) return;
    const stale = staleMontageCuts(p).filter((c) => montageFileOf(c) !== "gone");
    const replacing = todo.filter((m) => montageState(m, montageFileOf(m.entry)) === "changed").length + stale.length;
    const n = list.length;
    const a = await askUser({
      title: "Cut the montage",
      text: `Cuts the ${todo.length === n ? n : `${todo.length} of ${n}`} montage clip${n === 1 ? "" : "s"} into ${outputFolder}\\${MONTAGE_FOLDER}, numbered ${montagePrefix(1, n)}to ${montagePrefix(n, n)}in montage order (sorted by name, they're in montage order in Premiere). ${MONTAGE_LIST_FILE} beside them says which recording each one comes from, with its IN, OUT and ACTION.`,
      note: replacing
        ? `This replaces ${replacing} cut${replacing === 1 ? "" : "s"} already in ${MONTAGE_FOLDER} from an earlier plan or older marks: they go to the Recycle Bin. Only the app's own cuts are touched; clips themselves are never changed.`
        : "Maybe clips in the montage are cut too and stay Maybe. Clips themselves are never changed.",
      buttons: [
        { id: "cancel", label: "Cancel" },
        { id: "ok", label: `Cut montage (${todo.length})` },
      ],
    });
    if (a !== "ok") return;
    planUndo.current = null;
    setBusy(true);
    try {
      if (unsaved.current) await saveNow(unsaved.current);
      // Round 2 review #4: the new cuts are queued first; the old plan's cuts go to the Recycle Bin only once
      // something was queued (a refused job never costs the old montage).
      const r = await window.spicy.clipProcess(projectRef.current ?? p, todo.map((m) => m.file), "montage", stale.map((c) => c.file));
      startBatch(true, r.planned.map((x) => x.file), path_join(r.outputFolder, MONTAGE_LIST_FILE));
      const left: { file: string; reason: string }[] = [];
      if (r.oldCuts) {
        // Round 2 review 1b: each reason worded truthfully; a cut still on disk stays recorded.
        const old = r.oldCuts;
        setProject((q) => {
          if (!q) return q;
          const after = afterMontageTrash(q.clips, old, MONTAGE_FOLDER);
          return { ...q, clips: after.clips };
        });
        left.push(...afterMontageTrash([], old, MONTAGE_FOLDER).left);
      }
      setProblems([...left, ...r.problems]);
      setMessage(r.message ?? (r.added ? `${r.added} montage clip${r.added === 1 ? "" : "s"} added to the queue → ${r.outputFolder}` : null));
    } catch (err) {
      setMessage(`Couldn't start the montage: ${(err as Error).message}`);
    } finally {
      setBusy(false);
    }
  };

  const process = async () => {
    if (!project) return;
    // A plan still waiting (docs/20 item 7): ask once, so nobody reviews 27 clips by hand before finding the shortcut.
    const waiting = waitingPlan(project).length;
    if (waiting) {
      const total = planClips(project).length;
      const a = await askUser({
        title: "Accept the AI plan?",
        text:
          waiting === total
            ? `An AI montage plan for ${total} clip${total === 1 ? "" : "s"} hasn't been accepted yet.`
            : `${waiting} of the ${total} clips in the AI montage plan haven't been accepted yet.`,
        note: "Accept it and cut the montage: the AI's marks go on its clips (Ctrl+Z undoes it) and the montage is cut into its own folder. Cut my own marks: the Keeps are cut as you marked them.",
        buttons: [
          { id: "cancel", label: "Cancel" },
          { id: "own", label: "Cut my own marks" },
          { id: "plan", label: "Accept it and cut the montage" },
        ],
      });
      if (a === "plan") {
        const accepted = await acceptWholePlan();
        if (accepted) await processMontage(accepted);
        return;
      }
      if (a !== "own") return;
    }
    if (!keepToDo.length) return;
    // Clips still Maybe (owner 2026-12-04; docs/20 C): look at them, cut the Keeps only, or also cut the Maybes
    // into their own Maybe\ subfolder (they stay Maybe). The count says which can't be cut and why (item 14).
    const mb = maybeBreakdown(
      project.clips.filter((c) => !setAside.has(c.file)),
      cutFileOf,
      inQueue,
    );
    let maybeFiles: string[] = [];
    if (mb.canCut.length) {
      // Polish pass 1: numbers = clips that would actually be cut; the text only when some Maybes can't be.
      const nk = keepToDo.length;
      const nm = mb.canCut.length;
      const a = await askUser({
        title: `${mb.total} clip${mb.total === 1 ? " is" : "s are"} marked Maybe`,
        text: nm === mb.total ? "" : maybeText(mb),
        buttons: [
          { id: "review", label: `Review ${mb.total} Maybe${mb.total === 1 ? "" : "s"}` },
          { id: "maybe", label: `Cut ${nk} + ${nm} Maybe${nm === 1 ? "" : "s"}` },
          { id: "go", label: `Cut ${nk} Keep${nk === 1 ? "" : "s"}` },
        ],
        after: `Maybes go into their own folder, ${outName}\\${MAYBE_FOLDER}\\, and stay Maybe.`,
        narrow: true,
      });
      if (a === "review") {
        setProject((p) => (p ? { ...p, current: mb.canCut[0].file } : p));
        return;
      }
      if (a === "maybe") maybeFiles = mb.canCut.map((c) => c.file);
      else if (a !== "go") return;
    }
    // Clips cut before and changed since: their new cut replaces the old one (asked once). A Keep whose cut is in
    // Maybe\ (it was Maybe when cut) is cut into the output folder; the one in Maybe\ is replaced the same way.
    const maybeChanged = project.clips.filter((c) => maybeFiles.includes(c.file) && cutState(c, cutFileOf(c)) === "changed" && cutFileOf(c) !== "different");
    const replacing = keepToDo.filter((c) => (cutState(c, cutFileOf(c)) === "changed" || (c.outputMaybe && cutState(c, cutFileOf(c)) === "done")) && cutFileOf(c) !== "different").length + maybeChanged.length;
    if (replacing) {
      const a = await askUser({
        title: "Replace old cuts?",
        text: `${replacing} clip${replacing === 1 ? " was" : "s were"} already cut and changed. ${replacing === 1 ? "Its old cut" : "Their old cuts"} will be replaced.`,
        note: "Each old cut goes to the Recycle Bin once its new cut is finished. Clips themselves are never changed.",
        buttons: [
          { id: "cancel", label: "Cancel" },
          { id: "ok", label: "OK" },
        ],
      });
      if (a !== "ok") return;
    }
    setBusy(true);
    try {
      if (unsaved.current) await saveNow(unsaved.current);
      const r = await window.spicy.clipProcess(project, keepToDo.map((c) => c.file));
      const rm = maybeFiles.length ? await window.spicy.clipProcess(project, maybeFiles, "maybe") : null;
      startBatch(false, [...r.planned, ...(rm?.planned ?? [])].map((x) => x.file), r.added ? r.outputFolder : (rm?.outputFolder ?? r.outputFolder));
      setProblems([...r.problems, ...(rm?.problems ?? [])]);
      const added = `${r.added} clip${r.added === 1 ? "" : "s"} added to the queue → ${r.outputFolder}`;
      const maybeAdded = rm?.added ? ` · ${rm.added} Maybe clip${rm.added === 1 ? "" : "s"} → ${rm.outputFolder}` : "";
      setMessage(r.message ?? rm?.message ?? (r.added || rm?.added ? `${added}${maybeAdded}` : null));
    } catch (err) {
      setMessage(`Couldn't start cutting: ${(err as Error).message}`);
    } finally {
      setBusy(false);
    }
  };

  const clipBatch = queue.jobs.some((j) => j.fileId.startsWith(CLIP_JOB_PREFIX) && (j.status === "waiting" || j.status === "running"));
  // Only Clip Cutter's own cuts count in "Cutting · 3 of 7" (docs/27 #1); another tool's file is named instead.
  const sum = summarize(queue, (j) => j.fileId.startsWith(CLIP_JOB_PREFIX));
  const otherRunning = !clipBatch ? queue.jobs.find((j) => j.status === "running") ?? null : null;
  // "Save to" is remembered per clip folder (polish pass 2); without a choice, its own Clip Cutter folder.
  const chosenOut = folder ? chosenOutput(settings, folder.folder) : "";
  const outputFolder = chosenOut || folder?.defaultOutput || "";
  const outName = outputFolder.split(/[\\/]/).filter(Boolean).pop() ?? "Clip Cutter";
  /** The AI Assist button's small text: export progress, the plan, or the montage done. */
  const assistStatus = exportProg
    ? `${Math.round((exportProg.done / Math.max(1, exportProg.total)) * 100)}%`
    : montageList.length && !montageToDo.length
      ? "montage ✓"
      : montageList.length || planTotalCount
        ? `plan ${montageList.length || planTotalCount}`
        : "";
  /** Settings → One subfolder per game: what it makes, with this folder's games (#20). */
  const gameFolderExample = (() => {
    const games = [...new Set((folder?.files ?? []).map((f) => f.identity.game).filter(Boolean))].slice(0, 2);
    return (games.length ? games : ["Predecessor", "Halo"]).map((g) => `${outName}\\${g}\\…`).join(", ");
  })();

  // ---------- render ----------

  const mode = entry?.exact || settings.mode === "exact" ? "exact" : "instant";
  const cut = marks && ready && mode === "instant" && ready.keyframes ? instantCut(ready.keyframes, marks) : null;
  // The playhead is in a part that won't be kept (before IN or after OUT).
  const outside = !!marks && (time < marks.in - 0.02 || time > marks.out + 0.02);
  const ext = mode === "exact" ? "mp4" : (current?.file.match(/\.([^.]+)$/)?.[1] ?? "mp4").toLowerCase();
  const newName = entry && current ? `${clipName(entry, current.identity, settings.namePattern)}.${ext}` : "";
  const entryCut = entry ? cutState(entry, cutFileOf(entry)) : "none";

  return (
    <div
      className="tool-screen clips-screen"
      onDragOver={(e) => e.preventDefault()}
      onDrop={(e) => {
        // A dropped folder (or a clip: its folder) opens here.
        e.preventDefault();
        const f = e.dataTransfer.files[0];
        if (!f || !ffmpegReady) return;
        const p = window.spicy.pathForFile(f);
        void openFolder(/\.(mp4|mov|mkv|m4v)$/i.test(p) ? dirname(p) : p);
      }}
    >
      <div className="page-heading">
        <span className="page-heading-icon">
          <Icon name="scissors" size={34} />
        </span>
        <h1>CLIP CUTTER</h1>
        <span className="page-heading-divider" />
        <span className="page-heading-sub">Mark the best moments. Cut them without losing quality.</span>
      </div>

      <div className="clips-body">
        <section className="panel bracketed clips-list">
          <div className="clips-list-head">
            <strong>CLIPS {files.length ? `(${files.length})` : ""}</strong>
            <span className="clips-list-buttons">
              {settings.recentFolders.length > 0 && (
                <button className={`btn btn-ghost btn-small${showRecent ? " on" : ""}`} onClick={() => setShowRecent((v) => !v)} aria-expanded={showRecent} title="Folders opened before: reopen one to adjust its cuts">
                  Recent
                </button>
              )}
              <button className="btn btn-outline btn-small" onClick={() => void openFolder()} disabled={!ffmpegReady}>
                <Icon name="folder" size={15} /> {folder ? "Change" : "Choose folder…"}
              </button>
            </span>
          </div>
          {showRecent && (
            <div className="clips-recent" role="list" aria-label="Recent folders">
              {settings.recentFolders.map((r) => {
                const open = !!folder && inRecent([folder.folder], r);
                return (
                  <div key={r} className={`clips-recent-row${open ? " current" : ""}`} role="listitem">
                    <button className="clips-recent-open" disabled={!ffmpegReady || open} onClick={() => void openFolder(r)} title={open ? "Open now" : `Open ${r}`}>
                      <span className="ellipsis">{r.split(/[\\/]/).filter(Boolean).pop() ?? r}</span>
                      <span className="muted ellipsis">{r}</span>
                    </button>
                    {!open && (
                      <button className="btn btn-ghost btn-small" onClick={() => void forget(r)} title="Forget this folder's marks, labels and tags. The clips and cuts stay.">
                        Forget
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          )}
          {folder && (
            <div className="clips-folder muted" title={folder.folder}>
              {folder.folder}
            </div>
          )}
          {folder && (
            <div className="clips-counts">
              <span className="st-keep">{counts.keep} kept</span>
              <span className="muted">·</span>
              <span className="st-maybe">{counts.maybe} maybe</span>
              <span className="muted">·</span>
              {counts.reject > 0 ? (
                <button className="st-reject clips-counts-link" onMouseDown={(e) => e.preventDefault()} onClick={() => setTrashAsk(true)} title="Move these to the Recycle Bin…">
                  {counts.reject} rejected
                </button>
              ) : (
                <span className="st-reject">{counts.reject} rejected</span>
              )}
              <span className="muted">· {counts.unreviewed} to review</span>
            </div>
          )}
          {/* Polish pass 2 (owner: the header buttons looked squished): which clips the list shows, on its own row. */}
          {folder && montageList.length > 0 && (
            <div className="clips-show" role="radiogroup" aria-label="Show in the list">
              <button className={`seg${!montageOrder ? " on" : ""}`} role="radio" aria-checked={!montageOrder} onMouseDown={(e) => e.preventDefault()} onClick={() => setMontageOrder(false)} title="Every clip, in recording order">
                All clips
              </button>
              <button className={`seg${montageOrder ? " on" : ""}`} role="radio" aria-checked={montageOrder} onMouseDown={(e) => e.preventDefault()} onClick={() => setMontageOrder(true)} title="Only the montage clips, in montage order">
                Montage ({montageList.length})
              </button>
            </div>
          )}
          <div className="clips-rows">
            {!folder && <p className="muted clips-empty">Choose a folder of clips to get started, or drop it here. Your clips are only read, never changed.</p>}
            {listed.map((f) => {
              const e = project?.clips.find((c) => c.file === f.file);
              const j = clipJobs[f.path.toLowerCase()];
              const st = e?.status ?? "unreviewed";
              const cs = e ? cutState(e, cutFileOf(e)) : "none";
              const twin = setAside.has(f.file) ? fileOf(setAside.get(f.file)!) : null;
              if (twin) {
                return (
                  <button
                    key={f.file}
                    className={`clips-row set-aside${f.file === current?.file ? " current" : ""}`}
                    onClick={() => setProject((p) => (p ? { ...p, current: f.file } : p))}
                    title={`${f.file}: an exact copy of ${twin.file}. Set aside: not reviewed, not cut, never deleted.`}
                  >
                    <span className="clips-row-status">=</span>
                    <span className="clips-row-text">
                      <span className="ellipsis">{f.file}</span>
                      <span className="clips-row-sub ellipsis">
                        Same clip as {twin.identity.game} {twin.identity.time.replace(/-/g, ":")}
                      </span>
                    </span>
                  </button>
                );
              }
              return (
                <button
                  key={f.file}
                  className={`clips-row st-${st}${f.file === current?.file ? " current" : ""}`}
                  onClick={() => setProject((p) => (p ? { ...p, current: f.file } : p))}
                  title={f.file}
                >
                  <span className="clips-row-status" title={STATUS_WORD[st]}>
                    {STATUS_ICON[st]}
                  </span>
                  <span className="clips-row-text">
                    <span className="ellipsis">
                      {f.identity.game} <span className="muted">{f.identity.time.replace(/-/g, ":")}</span>
                    </span>
                    <span className="clips-row-sub ellipsis">
                      {e?.label || <span className="muted">{f.identity.date}</span>}
                      {e?.tags.length ? <span className="clips-row-tags"> · {e.tags.join(", ")}</span> : null}
                    </span>
                  </span>
                  {e && montageOf.has(e.file) ? (
                    <span className="clips-row-ai montage" title={`In the montage: place ${montageOf.get(e.file)!.rank} of ${montageOf.get(e.file)!.total}${e.suggestion?.role ? ` (${e.suggestion.role})` : ""}${e.suggestion?.score != null ? `, ${e.suggestion.score}/10` : ""}${e.suggestion?.reason ? ` · ${e.suggestion.reason}` : ""}`}>
                      #{montageOf.get(e.file)!.rank}
                    </span>
                  ) : e?.suggestion && e.suggestion.state !== "rejected" && (
                    <span
                      className={`clips-row-ai${e.suggestion.state === "accepted" ? " accepted" : ""}${e.suggestion.role === "skip" ? " unused" : ""}`}
                      title={`AI: ${e.suggestion.role === "skip" ? "not in this montage (the clip's status isn't changed)" : e.suggestion.role || "suggestion"}${e.suggestion.score !== null ? `, ${e.suggestion.score}/10` : ""}${e.suggestion.state === "accepted" ? " (accepted)" : ""}${e.suggestion.reason ? ` · ${e.suggestion.reason}` : ""}`}
                    >
                      {e.suggestion.role === "skip" ? "–" : e.suggestion.position !== null ? `#${e.suggestion.position}` : "AI"}
                    </span>
                  )}
                  <span className={`clips-row-job${cs === "changed" ? " changed" : ""}`} title={cs === "changed" ? "Changed since it was cut: cutting again replaces the old cut" : undefined}>
                    {j?.status === "running"
                      ? `${Math.round(j.percent ?? 0)}%`
                      : j?.status === "waiting"
                        ? "queued"
                        : j?.status === "failed" && cs !== "done"
                          ? "failed"
                          : cs === "done" && e?.outputMaybe && st === "keep"
                            ? "in Maybe"
                            : cs === "done"
                            ? "done"
                            : cs === "changed"
                              ? "changed"
                              : ""}
                  </span>
                  {j?.note && (
                    <span className="clips-row-note" title={j.note}>
                      sound → AAC
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        </section>

        <section className="panel bracketed clips-review">
          {!current || !entry ? (
            <div className="clips-placeholder muted">{folder ? "Choose a clip from the list." : "Choose a folder of clips to get started."}</div>
          ) : currentAside ? (
            <div className="clips-placeholder clips-copy">
              <p>
                <strong>{current.file}</strong> is an exact copy of <strong>{currentAside}</strong>.
              </p>
              <p className="muted">It's set aside: not reviewed and not cut. Nothing is deleted.</p>
              <div className="clips-copy-actions">
                <button className="btn btn-outline btn-small" onClick={() => setProject((p) => (p ? { ...p, current: currentAside } : p))}>
                  Go to {currentAside}
                </button>
                <button className="btn btn-outline btn-small" onClick={() => update(current.file, { keepCopy: true }, true)} title="Treat it as a separate clip">
                  Review anyway
                </button>
              </div>
            </div>
          ) : (
            <>
              {/* Everything above the Label row scrolls; that row and the tags stay pinned under it (owner 2026-12-22). The
                  picture shrinks to make room, down to its 160 px floor; below that this part scrolls. */}
              <div className="clips-review-scroll">
              <div className={`clips-video-wrap${outside ? " outside" : ""}`}>
                {src && (
                  <video
                    key={src}
                    ref={videoRef}
                    className="clips-video"
                    src={clipMediaUrl(src)}
                    preload="auto"
                    onPlay={() => setPlaying(true)}
                    onPause={() => {
                      setPlaying(false);
                      if (video.current) setTime(video.current.currentTime);
                    }}
                    onSeeked={() => video.current && setTime(video.current.currentTime)}
                    onError={onVideoError}
                    onClick={togglePlay}
                  />
                )}
                {outside && <span className="clips-notkept">Not kept</span>}
                {showAi && (
                  <button
                    className={`clips-ai-toggle clips-ai-chip${settings.aiView ? " on" : " off"}`}
                    role="switch"
                    aria-checked={settings.aiView}
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => saveSettings({ ...settings, aiView: !settings.aiView })}
                    title={
                      settings.aiView
                        ? "Showing what the AI will see: the center crop and this game's kill feed. Click to turn it off."
                        : "Click to show what the AI will see: the center crop and this game's kill feed."
                    }
                  >
                    AI Preview: {settings.aiView ? "On" : "Off"}
                  </button>
                )}
                {settings.aiView && showAi && src && (
                  <AiOverlay
                    key={current.file}
                    video={videoEl}
                    game={current.identity.game}
                    box={boxFor(settings.killFeedBoxes, current.identity.game)}
                    onBox={(b) =>
                      saveSettings({
                        ...settings,
                        killFeedBoxes: withBox(settings.killFeedBoxes, current.identity.game, b),
                        noKillFeed: b ? settings.noKillFeed.filter((g) => g !== gameKey(current.identity.game)) : settings.noKillFeed,
                      })
                    }
                  />
                )}
                {previewFor[current.path] === "making" && <div className="clips-video-note">This clip doesn't play here. Making a small preview copy (for watching only)…</div>}
                {previewFor[current.path] === "failed" && (
                  <div className="clips-video-note">
                    This clip can't be shown right now. It can still be cut.{" "}
                    <button className="btn btn-ghost btn-small" onClick={() => retry(current)}>
                      Try again
                    </button>
                  </div>
                )}
              </div>

              <div className="clips-transport">
                <button className="btn btn-outline btn-small" onClick={togglePlay} title="Play / pause (Space)">
                  <Icon name={playing ? "pause" : "play"} size={15} />
                </button>
                <span className="clips-time">
                  {clock(time)} <span className="muted">/ {ready ? clock(ready.durationSec) : "…"}</span>
                </span>
                <span className="clips-sep" />
                <button className="btn btn-outline btn-small" disabled={!marks} onClick={() => marks && ready && setMarksIn(setIn(marks, time, ready.durationSec))} title="Start the cut here (I)">
                  <kbd>I</kbd> IN
                </button>
                <button className="btn btn-outline btn-small mark-action" disabled={!marks} onClick={() => marks && setMarks({ ...marks, action: time }, true)} title="Put ACTION here, between IN and OUT (Shift+A)">
                  <kbd>⇧A</kbd> ACTION
                </button>
                <button className="btn btn-outline btn-small" disabled={!marks} onClick={() => marks && ready && setMarks(setOut(marks, time, ready.durationSec))} title="End the cut here (O)">
                  <kbd>O</kbd> OUT
                </button>
                <button
                  className="btn btn-outline btn-small"
                  disabled={!marks || marks.action === null}
                  onClick={around}
                  title={`IN ${settings.aroundBefore} s before ACTION, OUT ${settings.aroundAfter} s after, and go to IN (A). Change the seconds in Settings.`}
                >
                  <kbd>A</kbd> Around
                </button>
                {showAi && (
                  <button
                    className="btn btn-outline btn-small mark-moment"
                    disabled={!marks}
                    onClick={askMoment}
                    title={`Mark a moment for the AI: a kill, a stun, an orbital… It gets 2 extra pictures of each, up to ${MAX_MOMENTS} per clip · K`}
                  >
                    <kbd>K</kbd> <span className="mark-moment-star">★</span> + Moment
                  </button>
                )}
                <button className="btn btn-ghost btn-small" disabled={!undo.current.length && !planUndo.current} onClick={undoMark} title={undo.current.length || !planUndo.current ? "Undo the last mark (Ctrl+Z)" : "Undo Accept the plan (Ctrl+Z)"}>
                  Undo
                </button>
                <span className="clips-sep" />
                <button
                  className="btn btn-outline btn-small"
                  disabled={!ready}
                  onClick={() => void saveFrame()}
                  title="Save the picture on screen as a full-size PNG in the Frames folder, from the original clip (S). Marks and Keep / Maybe / Reject don't change."
                >
                  <kbd>S</kbd> Save frame
                </button>
              </div>
              {frameMsg && (
                <div className={`clips-frame-msg${frameMsg.error ? " error" : ""}`} role="status">
                  {frameMsg.text}
                  {frameMsg.path && (
                    <button className="btn btn-ghost btn-small" onClick={() => void window.spicy.showInFolder(frameMsg.path!)}>
                      Open folder
                    </button>
                  )}
                </div>
              )}

              {analysis && "error" in analysis && analysis.error && (
                <div className="clips-warn">
                  Couldn't read this clip: {analysis.error}{" "}
                  <button className="btn btn-ghost btn-small" onClick={() => retry(current)}>
                    Try again
                  </button>
                </div>
              )}
              {momentAsk && (
                <div className="clips-moment-ask" role="group" aria-label="New moment">
                  <span className="clips-moment-ask-at">★ Moment at {clock(momentAsk.t)}</span>
                  <input
                    autoFocus
                    value={momentWord}
                    maxLength={MOMENT_WORD_MAX}
                    placeholder="a word, e.g. stun (optional)"
                    onChange={(e) => setMomentWord(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        e.preventDefault();
                        e.stopPropagation();
                        addMomentNow(momentWord);
                      } else if (e.key === "Escape") {
                        e.stopPropagation();
                        setMomentAsk(null);
                      }
                    }}
                  />
                  {settings.tags.filter(Boolean).map((tag) => (
                    <button key={tag} className="btn btn-ghost btn-small clips-moment-tag" onMouseDown={(e) => e.preventDefault()} onClick={() => addMomentNow(tag)} title={`Add the moment as "${tag}"`}>
                      {tag}
                    </button>
                  ))}
                  <button className="btn btn-primary btn-small" onClick={() => addMomentNow(momentWord)}>
                    Add moment
                  </button>
                  <button className="btn btn-ghost btn-small" onClick={() => setMomentAsk(null)}>
                    Cancel
                  </button>
                </div>
              )}
              {marks && ready ? (
                <Timeline
                  analysis={ready}
                  strip={strips[current.path] ?? null}
                  marks={marks}
                  time={time}
                  realStart={cut ? cut.start : null}
                  snapKeyframes={snapKeyframes}
                  aiGhost={entry.suggestion && entry.suggestion.state !== "rejected" && entry.suggestion.role !== "skip" ? entry.suggestion : null}
                  onSeek={seek}
                  onMarks={(m, which) => (which === "in" ? setMarksIn(m) : setMarks(m, which === "action"))}
                  moments={showAi ? entry.moments : []}
                  momentSel={momentSel}
                  onMomentSelect={(i) => {
                    setMomentSel(i);
                    seek(entry.moments[i].t);
                  }}
                  onMomentMove={(i, t) => {
                    const moved = moveMoment(entry.moments, i, t, ready.durationSec);
                    setMoments(moved);
                    setMomentSel(moved.findIndex((m) => m.t === Math.round(Math.min(Math.max(0, t), ready.durationSec) * 1000) / 1000));
                  }}
                />
              ) : (
                <div className="clips-timeline loading muted">Reading the clip (keyframes and sound)…</div>
              )}

              {marks && (
                <div className="clips-cutinfo">
                  <span>
                    Keeping <strong>{(marks.out - marks.in).toFixed(1)} s</strong> ({clock(marks.in)} → {clock(marks.out)})
                    {marks.action !== null && <> · ACTION {clock(marks.action)}</>}
                  </span>
                  {showAi && entry.moments.length > 0 && (
                    <span className="clips-moments" aria-label="Moments">
                      {entry.moments.map((mo, i) => (
                        <span key={`${mo.t}-${i}`} className={`clips-moment-chip${momentSel === i ? " on" : ""}${insideCut(mo, marks) ? "" : " outside"}`}>
                          <button
                            className="clips-moment-go"
                            onClick={() => {
                              setMomentSel(i);
                              seek(mo.t);
                            }}
                            title={`Go to this moment${insideCut(mo, marks) ? "" : " (outside your cut: the AI is told so)"}. Drag its ★ on the timeline to move it.`}
                          >
                            ★ {mo.word || "moment"} {clock(mo.t)}
                          </button>
                          <button className="clips-moment-x" onClick={() => deleteMoment(i)} aria-label={`Remove the moment ${mo.word || ""} ${clock(mo.t)}`} title="Remove this moment (Delete)">
                            ✕
                          </button>
                        </span>
                      ))}
                    </span>
                  )}
                  {mode === "instant" && cut && cut.start < marks.in - 0.001 && !cut.far && (
                    <span className="muted" title={`Fast starts on the picture at ${clock(cut.start)}, the last keyframe before your mark.`}>
                      Fast: starts {cut.earlyBy.toFixed(1)} s before your mark
                    </span>
                  )}
                  {/* Polish pass 1: a keyframe more than FAR_KEYFRAME_SEC back. IN stays put; never switched to Precise on its own. */}
                  {mode === "instant" && cut && cut.far && (
                    <span className="clips-badge warn clips-far-keyframe">
                      Lossless cuts start on a keyframe. In this clip the nearest one is at {clock(cut.start)}.{ready?.hdr ? "" : " Press E to start exactly at your mark (Precise)."}
                    </span>
                  )}
                  {mode === "instant" && cut && cut.start >= marks.in - 0.001 && <span className="muted">Fast: starts exactly at your mark</span>}
                  {mode === "instant" && !cut && ready && (
                    <span className="muted" title="Its keyframes couldn't be read. Press E to cut this clip Precise.">
                      Fast: real start unknown for this clip
                    </span>
                  )}
                  {mode === "exact" && <span className="muted">Precise: starts exactly at your mark{entry.exact && settings.mode === "instant" ? " · this clip only (E)" : ""}</span>}
                </div>
              )}

              {showAi && <NoteBox key={entry.file} note={entry.note} onNote={(t) => update(entry.file, { note: t })} />}

              {entry.suggestion && (
                <SuggestionPanel
                  s={entry.suggestion}
                  canMark={!!marks}
                  onAccept={acceptSuggestion}
                  onState={setSuggestionState}
                  montageRank={montageOf.get(entry.file)?.rank ?? null}
                  planWaiting={planWaitingCount}
                  planBusy={planProg}
                  onAcceptPlan={() => void acceptWholePlan()}
                />
              )}

              </div>
              {/* Pinned under the part that scrolls (owner 2026-12-22): Label, New name, Keep / Maybe / Reject and the tags are
                  always fully visible, in every window size. */}
              <div className="clips-review-foot">
              <div className="clips-fields">
                <label className="clips-label">
                  <span>
                    Label <kbd>L</kbd>
                  </span>
                  <input
                    ref={labelBox}
                    value={entry.label}
                    placeholder="triple kill, funny fail…"
                    onChange={(e) => update(entry.file, { label: e.target.value })}
                    maxLength={80}
                  />
                </label>
                <div className="clips-newname" title={newName}>
                  <span className="muted">
                    New name
                    {entryCut === "changed" && (
                      <span className="clips-cutstate changed">{cutFileOf(entry) === "different" ? "Changed, new cut saved beside the old one" : "Changed, will replace"}</span>
                    )}
                    {entryCut === "done" && (
                      <span className="clips-cutstate">{entry.outputMaybe ? (entry.status === "keep" ? `Cut into ${MAYBE_FOLDER}\\: cutting again puts it in the main folder` : `Cut (in ${MAYBE_FOLDER}\\)`) : "Cut"}</span>
                    )}
                    {entryCut === "none" && entry.output && <span className="clips-cutstate">Its cut was deleted: cutting again makes a new one</span>}
                    {entry.output && entryCut !== "none" && (
                      <button className="clips-link" onMouseDown={(e) => e.preventDefault()} onClick={() => void window.spicy.showInFolder(entry.output!)} title="Show this clip's cut in its folder">
                        Open folder
                      </button>
                    )}
                  </span>
                  <span className="ellipsis">{newName}</span>
                </div>
                <div className="clips-decide" role="group" aria-label="Keep, Maybe or Reject">
                  {(["keep", "maybe", "reject"] as ClipStatus[]).map((s) => (
                    <button
                      key={s}
                      className={`btn btn-small clips-status-btn st-${s}${entry.status === s ? " on" : ""}`}
                      onClick={() => toggleDecision(s)}
                      aria-pressed={entry.status === s}
                      title={entry.status === s ? "Click again to clear (back to not reviewed)" : DECIDE_TIP[s]}
                    >
                      {STATUS_ICON[s]} {DECIDE_LABEL[s]}
                    </button>
                  ))}
                </div>
              </div>
              <div className="clips-tags">
                {settings.tags.map((t, i) =>
                  t ? (
                    <button key={i} className={`clips-tag${entry.tags.includes(t) ? " on" : ""}`} onClick={() => update(entry.file, { tags: toggleTag(entry.tags, t) })} title={`Toggle with ${i + 1}`}>
                      <kbd>{i + 1}</kbd> {t}
                    </button>
                  ) : null,
                )}
                {entry.tags
                  .filter((t) => !settings.tags.includes(t))
                  .map((t) => (
                    <button key={`old-${t}`} className="clips-tag on" onClick={() => update(entry.file, { tags: toggleTag(entry.tags, t) })} title="A tag that's no longer on a number key. Click to take it off this clip.">
                      {t} ✕
                    </button>
                  ))}
              </div>
              </div>
            </>
          )}
        </section>
      </div>

      {showSettings && (
        <section className="panel clips-settings">
          <div className="clips-settings-grid">
            <label>
              <span>Name pattern</span>
              <input value={settings.namePattern} onChange={(e) => saveSettings({ ...settings, namePattern: e.target.value })} />
              <small className="muted">{NAME_TOKENS.map((t) => `{${t}}`).join(" ")} · date and time are local time</small>
            </label>
            <label title="Keeps extra seconds on both sides of your IN and OUT, in case you marked tight.">
              <span>Clip cushion</span>
              <select
                value={settings.extraSec}
                onChange={(e) => {
                  saveSettings({ ...settings, extraSec: Number(e.target.value) });
                  e.target.blur();
                }}
              >
                <option value={0}>None</option>
                <option value={0.5}>0.5 s each side</option>
                <option value={1}>1 s each side</option>
              </select>
            </label>
            <div className="clips-around-edit">
              <span>
                Around <kbd>A</kbd>
              </span>
              <div>
                <label>
                  <input
                    type="number"
                    min={0}
                    max={60}
                    step={0.5}
                    value={settings.aroundBefore}
                    onChange={(e) => {
                      const v = Number(e.target.value);
                      if (Number.isFinite(v) && v >= 0 && v <= 60) saveSettings({ ...settings, aroundBefore: v });
                    }}
                  />{" "}
                  s before ACTION
                </label>
                <label>
                  <input
                    type="number"
                    min={0}
                    max={60}
                    step={0.5}
                    value={settings.aroundAfter}
                    onChange={(e) => {
                      const v = Number(e.target.value);
                      if (Number.isFinite(v) && v >= 0 && v <= 60) saveSettings({ ...settings, aroundAfter: v });
                    }}
                  />{" "}
                  s after
                </label>
              </div>
            </div>
            <label className="clips-check">
              <input
                type="checkbox"
                checked={settings.perGameFolders}
                onChange={(e) => {
                  saveSettings({ ...settings, perGameFolders: e.target.checked });
                  e.target.blur();
                }}
              />
              <span>
                One subfolder per game
                <small className="muted clips-check-sub">{gameFolderExample}</small>
              </span>
            </label>
            <div className="clips-tag-edit">
              <span>Tags for the number keys</span>
              <div>
                {settings.tags.map((t, i) => (
                  <label key={i}>
                    <kbd>{i + 1}</kbd>
                    <input
                      value={t}
                      maxLength={20}
                      onChange={(e) => {
                        const tags = [...settings.tags];
                        tags[i] = e.target.value;
                        saveSettings({ ...settings, tags });
                      }}
                    />
                  </label>
                ))}
              </div>
            </div>
          </div>
        </section>
      )}

      {(message || problems.length > 0 || copiesNotice > 0 || batchDone) && (
        <div className="clips-message">
          {message && <span>{message}</span>}
          {batchDone && (
            <>
              <span>{batchDone.text}</span>
              <button className="btn btn-ghost btn-small clips-link-btn" onClick={() => void window.spicy.showInFolder(batchDone.show)} title="Open the folder the cuts went to">
                Open folder
              </button>
            </>
          )}
          {goneFolder && message?.includes(goneFolder) && (
            <button className="btn btn-ghost btn-small" onClick={() => void forget(goneFolder)} title="Forget this folder's marks, labels and tags. Nothing on disk is touched.">
              Forget
            </button>
          )}
          {planUndo.current && message?.startsWith("Accepted the AI plan") && (
            <button className="btn btn-ghost btn-small" onClick={undoMark}>
              Undo
            </button>
          )}
          {lastPackage && (
            <button className="btn btn-ghost btn-small" onClick={() => void window.spicy.showInFolder(path_join(lastPackage, "README.md"))}>
              Open the package
            </button>
          )}
          {copiesNotice > 0 && (
            <span>
              {copiesNotice} clip{copiesNotice === 1 ? " is an exact copy" : "s are exact copies"} of other clips in this folder, so {copiesNotice === 1 ? "it's" : "they're"} set aside (not reviewed, not cut, never
              deleted).{" "}
              <button
                className="btn btn-ghost btn-small"
                onClick={() => {
                  const first = files.find((f) => setAside.has(f.file));
                  if (first) setProject((p) => (p ? { ...p, current: first.file } : p));
                  setCopiesNotice(0);
                }}
              >
                Show them
              </button>
            </span>
          )}
          {problems.map((p) => (
            <span key={`${p.file}|${p.reason}`} className="clips-badge warn">
              {p.file}: {p.reason}
            </span>
          ))}
        </div>
      )}

      <section className="panel batch-bar clips-bar">
        <div className="clips-mode" role="radiogroup" aria-label="Cut mode">
          <button className={`seg${settings.mode === "instant" ? " on" : ""}`} role="radio" aria-checked={settings.mode === "instant"} onClick={() => saveSettings({ ...settings, mode: "instant" })} title={MODE_WORDS.instant}>
            {MODE_NAME.instant}
          </button>
          <button className={`seg secondary${settings.mode === "exact" ? " on" : ""}`} role="radio" aria-checked={settings.mode === "exact"} onClick={() => saveSettings({ ...settings, mode: "exact" })} title={MODE_WORDS.exact}>
            {MODE_NAME.exact}
          </button>
        </div>
        <span className="clips-mode-words muted">{MODE_WORDS[settings.mode]}</span>
        <span className="bar-divider tall" />
        <div className="clips-out">
          <span className="muted">Save to · {chosenOut ? "chosen for this folder" : "default"}</span>
          <span
            className="ellipsis"
            title={
              chosenOut
                ? `${outputFolder}\nChosen for this clip folder only. Other clip folders save into their own Clip Cutter folder. Reset goes back to that default.`
                : `${outputFolder || "—"}\nThe default: a Clip Cutter folder beside these clips. Change picks another folder for this clip folder only.`
            }
          >
            {outputFolder || "—"}
          </span>
        </div>
        <button className="btn btn-ghost btn-small clips-link-btn" onClick={() => void pickOutput()} disabled={!folder} title="Choose where this clip folder's cuts go (remembered for this folder)">
          Change
        </button>
        {chosenOut && (
          <button className="btn btn-ghost btn-small" onClick={() => folder && saveSettings(withOutput(settings, folder.folder, ""))} title="Back to the default: a Clip Cutter folder beside these clips">
            Reset
          </button>
        )}
        <button className="btn btn-ghost btn-small" onClick={() => setShowSettings((v) => !v)} title={showSettings ? "Hide settings" : "Settings"}>
          <Icon name="gear" size={15} /> <span className="clips-bar-label">{showSettings ? "Hide settings" : "Settings"}</span>
        </button>
        <span className="titlebar-spacer" />
        {exportProg ? (
          <div className="clips-progress">
            <span>
              Exporting for AI · {exportProg.stage}{" "}
              <button className="btn btn-ghost btn-small" onClick={() => void window.spicy.clipExportCancel()}>
                Cancel
              </button>
            </span>
            <div className="batch-track chomping">
              <div className="batch-fill" style={{ width: `${Math.round((exportProg.done / Math.max(1, exportProg.total)) * 100)}%` }} />
              <span className="chomp-mascot" aria-hidden="true" style={{ left: `max(-6px, calc(${Math.round((exportProg.done / Math.max(1, exportProg.total)) * 100)}% - 24px))` } as CSSProperties} />
            </div>
          </div>
        ) : clipBatch ? (
          <div className="clips-progress">
            <span>
              Cutting · {sum.finished} of {sum.total}
            </span>
            <div className={`batch-track${queue.running && !queue.paused ? " chomping" : ""}`}>
              <div className="batch-fill" style={{ width: `${Math.round(sum.fraction * 100)}%` }} />
              <span className="chomp-mascot" aria-hidden="true" style={{ left: `max(-6px, calc(${Math.round(sum.fraction * 100)}% - 24px))` } as CSSProperties} />
            </div>
          </div>
        ) : otherRunning ? (
          <div className="clips-progress">
            <span className="ellipsis" title={otherRunning.inputPath}>
              Converting {otherRunning.inputPath.split(/[\\/]/).pop()} · {Math.round(otherRunning.percent ?? 0)}%
            </span>
          </div>
        ) : null}
        <div className="clips-assist-wrap" ref={assistRef}>
          <button
            className={`btn btn-big btn-ai${assistOpen ? " on" : ""}`}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => setAssistOpen((v) => !v)}
            disabled={!folder}
            aria-expanded={assistOpen}
            title="Let an AI pick and order your best clips into a montage: export, import its plan, cut the montage."
          >
            ✦ AI Assist{assistStatus && <span className="clips-assist-status"> · {assistStatus}</span>}
          </button>
          {assistOpen && (
            <AiAssistPanel
              onClose={() => setAssistOpen(false)}
              packaged={lastPackageInfo}
              canExport={!!folder && !exportProg && ffmpegReady && !!project?.clips.some((c) => !setAside.has(c.file) && exportable(c.status, true))}
              onExport={() => {
                setAssistOpen(false);
                setExportAsk(true);
              }}
              aiView={settings.aiView}
              onAiView={(on) => saveSettings({ ...settings, aiView: on })}
              song={project?.song ?? null}
              songBusy={songBusy}
              canSong={!!folder && !exportProg && ffmpegReady}
              onAddSong={() => void addSong()}
              onAddLyrics={() => void addLyrics()}
              onRemoveSong={removeSong}
              canImport={!!folder && !exportProg}
              onImport={() => {
                setImportError(null);
                setImportDone(null);
                setImportAsk(true);
              }}
              planTotal={montageList.length || planTotalCount}
              planWaiting={planWaitingCount}
              montageToDo={montageToDo.length}
              montageTotal={montageList.length}
              montagePlace={`${outName}\\${MONTAGE_FOLDER}\\`}
              canCut={!busy && ffmpegReady}
              onCutMontage={() => {
                setAssistOpen(false);
                void processMontage();
              }}
              onAcceptAndCut={async () => {
                setAssistOpen(false);
                const accepted = await acceptWholePlan();
                if (accepted) await processMontage(accepted);
              }}
              onOpenMontage={() => void window.spicy.showInFolder(montageList.map((m) => m.entry.montageCut?.output).find((o): o is string => !!o) ?? path_join(path_join(outputFolder, MONTAGE_FOLDER), "_"))}
              montageTip={`All ${montageList.length} montage clips are cut: ${outputFolder}\\${MONTAGE_FOLDER}`}
            />
          )}
        </div>
        <span className="bar-divider tall" />
        <button className="btn btn-primary btn-big" disabled={(!keepToDo.length && !planWaitingCount) || busy || !ffmpegReady} onClick={() => void process()} title="Cuts every clip marked Keep that isn't cut yet.">
          Cut {keepToDo.length || ""} clip{keepToDo.length === 1 ? "" : "s"}
        </button>
      </section>

      <div className="clips-keys muted">
        {SHORT_LINE.map((sc) => (
          <ShortcutItem key={sc.word} sc={sc} />
        ))}
        <button className="btn btn-ghost btn-small clips-keys-all" onClick={() => setKeysOpen(true)} title="Every keyboard shortcut of the Clip Cutter, in groups">
          All shortcuts
        </button>
      </div>

      {keysOpen && (
        <Dialog title="All shortcuts" onClose={() => setKeysOpen(false)} className="clips-keys-dialog">
          <div className="clips-keys-groups">
            {shortcutGroups(showAi).map((g) => (
              <section key={g.name} className="clips-keys-group">
                <h3>{g.name}</h3>
                {g.shortcuts.map((sc) => (
                  <ShortcutItem key={sc.word} sc={sc} />
                ))}
              </section>
            ))}
          </div>
          <p className="muted clips-keys-hint">While you type in a box (label, note), these keys type letters instead.</p>
          <div className="modal-actions">
            <button className="btn btn-outline" onClick={() => setKeysOpen(false)}>
              Close
            </button>
          </div>
        </Dialog>
      )}

      {exportAsk && project && (
        <Dialog title="Export for AI" onClose={() => setExportAsk(false)}>
          <ExportOptions
            settings={settings}
            onSettings={saveSettings}
            counts={(["keep", "maybe", "unreviewed"] as ClipStatus[]).map((st) => project.clips.filter((c) => c.status === st && !setAside.has(c.file)).length)}
            brief={project.brief}
            onBrief={(brief) => setProject((p) => (p ? { ...p, brief } : p))}
            outputFolder={outputFolder}
            total={exportFiles(settings.aiIncludeUnreviewed).length}
            cutProblems={exportCutProblems()}
            noBoxGames={noBoxGames()}
            onDrawBox={drawBoxNow}
            onNoKillFeed={(game) => saveSettings({ ...settings, noKillFeed: [...new Set([...settings.noKillFeed, gameKey(game)])] })}
            games={exportGames()}
            gameNotes={settings.gameNotes}
            onGameNote={setGameNote}
            song={project.song}
            onSongTimings={(timings) => setProject((p) => (p?.song ? { ...p, song: { ...p.song, timings } } : p))}
          />
          <div className="modal-actions">
            <button className="btn btn-outline" onClick={() => setExportAsk(false)}>
              Cancel
            </button>
            <button className="btn btn-primary" disabled={!exportFiles(settings.aiIncludeUnreviewed).length} onClick={() => void runExport()}>
              Export {exportFiles(settings.aiIncludeUnreviewed).length} clip{exportFiles(settings.aiIncludeUnreviewed).length === 1 ? "" : "s"}
            </button>
          </div>
        </Dialog>
      )}

      {importAsk && project && importDone && (
        <Dialog title="AI plan imported" onClose={closeImport}>
          <div className="clips-export clips-import">
            <p>
              <strong>{importDone.inPlan > 0 ? importDone.fit : "No clip in the montage"}</strong>{" "}
              · {importDone.notUsed} not used
            </p>
            {importDone.keptOwn > 0 && (
              <p>
                The AI suggested shorter cuts for {importDone.keptOwn} clip{importDone.keptOwn === 1 ? "" : "s"}. Your marks were kept: the AI can lengthen clips, not shorten them.
              </p>
            )}
            {importDone.shortened > 0 && (
              <p className="muted">
                For {importDone.shortened} of them the AI left a note saying why; it shows under the timeline.
              </p>
            )}
            {importDone.inPlan > 0 ? (
              <p className="muted">
                Accept the plan applies the AI's marks to {importDone.inPlan === 1 ? "the 1 montage clip" : `all ${importDone.inPlan} montage clips`} in one step (Ctrl+Z undoes it). Your other clips don't change.
              </p>
            ) : (
              <p className="muted">This AI plan doesn't put any clip in a montage. Each suggestion shows under its clip's timeline.</p>
            )}
            {planProg && <p className="muted">{planProg}…</p>}
          </div>
          <div className="modal-actions">
            <button className="btn btn-outline" disabled={!!planProg} onClick={closeImport}>
              Review suggestions
            </button>
            {importDone.inPlan > 0 && (
              <button
                className="btn btn-primary"
                disabled={!!planProg}
                autoFocus
                onClick={() =>
                  void acceptWholePlan().then((ok) => {
                    if (ok) closeImport();
                  })
                }
              >
                Accept the plan ({importDone.inPlan} clip{importDone.inPlan === 1 ? "" : "s"})
              </button>
            )}
          </div>
        </Dialog>
      )}

      {importAsk && project && !importDone && (
        <Dialog title="Import AI plan" onClose={() => setImportAsk(false)}>
          <ImportPanel
            text={importText}
            from={importFrom}
            error={importError}
            check={importCheck}
            leaving={importCheck && "items" in importCheck && importCheck.ok ? leavingMontage(project, importCheck.items).length : 0}
            onText={(t) => {
              setImportText(t);
              setImportFrom(null);
            }}
            onRead={(f) => void readAnswer(f)}
          />
          <div className="modal-actions">
            <button className="btn btn-outline" onClick={() => setImportAsk(false)}>
              Cancel
            </button>
            <button className="btn btn-primary" disabled={!importCheck || !importCheck.ok} onClick={runImport}>
              Import {importCheck && "items" in importCheck && importCheck.ok ? `${importCheck.items.length} suggestion${importCheck.items.length === 1 ? "" : "s"}` : ""}
            </button>
          </div>
        </Dialog>
      )}

      {trashAsk && folder && (
        <Dialog title={`Move ${rejectFiles.length} Reject clip${rejectFiles.length === 1 ? "" : "s"} to the Recycle Bin?`} onClose={() => !trashBusy && setTrashAsk(false)} className="clips-trash">
          <p>
            {rejectFiles.length === 1 ? "This clip is" : "These clips are"} marked Reject in <strong>{folder.folder.split(/[\\/]/).filter(Boolean).pop()}</strong> ({sizeText(rejectFiles.reduce((a, f) => a + f.size, 0))}):
          </p>
          <div className="clips-trash-list" role="list">
            {rejectFiles.map((f) => (
              <div key={f.file} role="listitem">
                <span className="ellipsis" title={f.file}>
                  {f.file}
                </span>
                <span className="muted">
                  {f.identity.date} {f.identity.time} · {sizeText(f.size)}
                </span>
              </div>
            ))}
          </div>
          <p className="muted">You can restore them from the Recycle Bin. Cuts made from them stay, and your other clips aren't touched.</p>
          <div className="modal-actions">
            <button className="btn btn-outline" onClick={() => setTrashAsk(false)} disabled={trashBusy}>
              Cancel
            </button>
            <button className="btn btn-outline btn-danger" onClick={() => void trashRejects()} disabled={trashBusy || !rejectFiles.length}>
              {trashBusy ? "Moving…" : `Move ${rejectFiles.length} to the Recycle Bin`}
            </button>
          </div>
        </Dialog>
      )}
      {ask && (
        <Dialog title={ask.title} onClose={() => ask.answer(null)} className={ask.narrow ? "clips-ask-narrow" : undefined}>
          {ask.text && <p>{ask.text}</p>}
          {ask.note && <p className="muted">{ask.note}</p>}
          <div className="modal-actions">
            {ask.buttons.map((b, i) => (
              <button key={b.id} className={`btn ${i === ask.buttons.length - 1 ? "btn-primary" : "btn-outline"}`} onClick={() => ask.answer(b.id)} autoFocus={i === ask.buttons.length - 1}>
                {b.label}
              </button>
            ))}
          </div>
          {ask.after && <p className="muted clips-ask-after">{ask.after}</p>}
        </Dialog>
      )}
    </div>
  );
}

// ---------- the timeline: thumbnail strip, sound wave, marks ----------

const sameMarks = (a: Marks, b: Marks) => a.in === b.in && a.out === b.out && a.action === b.action;

interface TimelineProps {
  analysis: ClipAnalysis;
  strip: string | null;
  marks: Marks;
  time: number;
  /** Instant: where the cut really starts (ghost marker), when it differs from IN. */
  realStart: number | null;
  /** Instant: IN snaps to these on release; while IN is dragged the dotted line previews where. */
  snapKeyframes: number[] | null;
  /** The AI's suggested marks (R2b), drawn as purple ghosts; null when none. */
  aiGhost: { in: number | null; action: number | null; out: number | null } | null;
  onSeek: (t: number) => void;
  onMarks: (m: Marks, which: MarkName) => void;
  /** The clip's moments (R4 B1): ★ along the bottom of the sound wave; drag to move (one undo step), click to pick. */
  moments: Moment[];
  momentSel: number | null;
  onMomentSelect: (i: number) => void;
  onMomentMove: (i: number, t: number) => void;
}

function Timeline({ analysis, strip, marks, time, realStart, snapKeyframes, aiGhost, onSeek, onMarks, moments, momentSel, onMomentSelect, onMomentMove }: TimelineProps) {
  const box = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const d = analysis.durationSec || 1;
  const pct = (t: number) => `${(Math.min(Math.max(0, t), d) / d) * 100}%`;

  // Sound wave, redrawn when the size changes.
  useEffect(() => {
    const c = canvas.current;
    if (!c) return;
    const draw = () => {
      const w = c.clientWidth;
      const h = c.clientHeight;
      c.width = w * devicePixelRatio;
      c.height = h * devicePixelRatio;
      const g = c.getContext("2d");
      if (!g) return;
      g.scale(devicePixelRatio, devicePixelRatio);
      g.clearRect(0, 0, w, h);
      const peaks = analysis.peaks;
      if (!peaks.length) return;
      g.fillStyle = getComputedStyle(c).color;
      for (let x = 0; x < w; x++) {
        const a = Math.floor((x / w) * peaks.length);
        const b = Math.max(a + 1, Math.floor(((x + 1) / w) * peaks.length));
        let m = 0;
        for (let i = a; i < b && i < peaks.length; i++) m = Math.max(m, peaks[i]);
        const bar = Math.max(1, m * h);
        g.fillRect(x, (h - bar) / 2, 1, bar);
      }
    };
    draw();
    const ro = new ResizeObserver(draw);
    ro.observe(c);
    return () => ro.disconnect();
  }, [analysis]);

  /** Seconds at the mouse; `free`: not kept inside the clip (a drag adds its grab offset first, then clamps). */
  const timeAt = (clientX: number, free = false) => {
    const r = box.current!.getBoundingClientRect();
    const t = ((clientX - r.left) / r.width) * d;
    return free ? t : Math.min(Math.max(0, t), d);
  };

  /**
   * Dragging a mark, by its line or its tab: the change is applied once, when the mouse is let go (one undo step).
   * IN pushes OUT ahead of it (and OUT dragged left pushes IN); a pushed mark stays where it was pushed (`pushed`).
   * `grab`: how far from the mark the mouse took hold (a tab hangs beside its line), so the mark never jumps.
   * Kept in a ref as well, so a release right after a fast move never acts on a drag state not drawn yet.
   */
  type Drag = { which: MarkName; start: Marks; marks: Marks; pushed: Pushed; grab: number };
  const [drag, setDragState] = useState<Drag | null>(null);
  const dragNow = useRef<Drag | null>(null);
  const setDrag = (v: Drag | null) => {
    dragNow.current = v;
    setDragState(v);
  };
  /** The drag with the mouse at `clientX`. */
  const dragTo = (cur: Drag, clientX: number): Drag => ({ ...cur, ...dragWithPush(cur.start, cur.which, timeAt(clientX, true) + cur.grab, cur.pushed, d) });
  const startDrag = (which: MarkName) => (e: ReactPointerEvent) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    setDrag({ which, start: marks, marks, pushed: null, grab: (marks[which] ?? 0) - timeAt(e.clientX, true) });
  };
  const shown: Marks = drag ? drag.marks : marks;
  /** A moment being dragged: which one, where it is now, and whether the mouse has moved (a click only picks it). */
  type MomentDrag = { i: number; t: number; grab: number; x0: number; moved: boolean };
  const [mDrag, setMDragState] = useState<MomentDrag | null>(null);
  const mDragNow = useRef<MomentDrag | null>(null);
  const setMDrag = (v: MomentDrag | null) => {
    mDragNow.current = v;
    setMDragState(v);
  };
  // The dotted "real start" line: while IN is dragged (or pushed) in Fast, where it will land on release.
  // Otherwise only for an IN that isn't on a keyframe (set in Precise mode, then switched to Fast).
  const ghost = drag && snapKeyframes && shown.in !== drag.start.in ? (shown.in <= 0 ? 0 : keyframeAtOrBefore(snapKeyframes, shown.in)) : drag ? null : realStart;
  const handle = (which: MarkName, at: number, word: string) => (
    <span
      className={`clips-handle ${which}${drag?.which === which ? " dragging" : ""}`}
      style={{ "--p": Math.min(Math.max(0, at), d) / d } as CSSProperties}
      onPointerDown={startDrag(which)}
      title={`Drag to move ${word} (${clock(at)})`}
    >
      <i className="clips-handle-line" />
      <b>{word}</b>
    </span>
  );

  return (
    <div className="clips-timeline">
      <div
        ref={box}
        className="clips-tl-box"
        onPointerDown={(e) => {
          if (e.button === 0) onSeek(timeAt(e.clientX));
        }}
        onPointerMove={(e) => {
          const md = mDragNow.current;
          if (md) {
            const moved = md.moved || Math.abs(e.clientX - md.x0) > 3;
            setMDrag({ ...md, moved, t: Math.min(Math.max(0, timeAt(e.clientX, true) + md.grab), d) });
            return;
          }
          if (dragNow.current) setDrag(dragTo(dragNow.current, e.clientX));
          // A press on the rail (it holds the pointer) only places ACTION; it never scrubs the playhead.
          else if (e.buttons === 1 && !(e.target as HTMLElement).classList.contains("clips-rail-hit")) onSeek(timeAt(e.clientX));
        }}
        onPointerUp={(e) => {
          const md = mDragNow.current;
          if (md) {
            setMDrag(null);
            if (md.moved) onMomentMove(md.i, Math.min(Math.max(0, timeAt(e.clientX, true) + md.grab), d));
            else onMomentSelect(md.i);
            return;
          }
          const cur = dragNow.current;
          if (!cur) return;
          const fin = dragTo(cur, e.clientX);
          setDrag(null);
          // A click on a mark without moving it changes nothing (and adds no undo step).
          if (!sameMarks(fin.marks, fin.start)) onMarks(fin.marks, fin.marks.in !== fin.start.in ? "in" : fin.which);
        }}
        onPointerCancel={() => {
          setDrag(null);
          setMDrag(null);
        }}
      >
        <span className="clips-rail" />
        {/* The marker rail (the tabs' line at the top): a click puts ACTION there, inside IN–OUT (docs/20 item 17). */}
        <span
          className="clips-rail-hit"
          onPointerDown={(e) => {
            if (e.button !== 0) return;
            e.stopPropagation();
            (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
            const t = Math.min(Math.max(timeAt(e.clientX), marks.in), marks.out);
            const next = { ...marks, action: Math.round(t * 1000) / 1000 };
            if (!sameMarks(next, marks)) onMarks(next, "action");
          }}
          title="Click to put ACTION here (it stays between IN and OUT)"
        />
        <div className="clips-strip" style={strip ? { backgroundImage: `url(${strip})` } : undefined} />
        <canvas ref={canvas} className="clips-wave" />
        {analysis.loudMoments.map((t) => (
          <span key={t} className="clips-loud" style={{ left: pct(t) }} title={`Loud moment ${clock(t)}`} />
        ))}
        <div className="clips-dim" style={{ left: 0, width: pct(shown.in) }} />
        <div className="clips-dim" style={{ left: pct(shown.out), right: 0 }} />
        <div className="clips-kept" style={{ left: pct(shown.in), width: `calc(${pct(shown.out)} - ${pct(shown.in)})` }} />
        {ghost !== null && ghost < shown.in - 0.001 && <span className="clips-ghost" style={{ left: pct(ghost) }} title={`The Fast cut really starts here: ${clock(ghost)}`} />}
        {handle("in", shown.in, "IN")}
        {handle("out", shown.out, "OUT")}
        {shown.action !== null && handle("action", shown.action, "ACTION")}
        {aiGhost && aiGhost.in !== null && aiGhost.out !== null && (
          <div className="clips-ai-span" style={{ left: pct(aiGhost.in), width: `calc(${pct(aiGhost.out)} - ${pct(aiGhost.in)})` }} title={`AI suggests keeping ${clock(aiGhost.in)} → ${clock(aiGhost.out)}`} />
        )}
        {aiGhost &&
          (["in", "action", "out"] as const).map((k) =>
            aiGhost[k] !== null ? (
              <span key={k} className={`clips-ai-ghost ${k}`} style={{ left: pct(aiGhost[k]!) }} title={`AI suggests ${k.toUpperCase()} ${clock(aiGhost[k]!)}`}>
                <b>{k === "action" ? "AI ACTION" : `AI ${k.toUpperCase()}`}</b>
              </span>
            ) : null,
          )}
        {moments.map((mo, i) => {
          const at = mDrag?.i === i ? mDrag.t : mo.t;
          const outside = at < shown.in - 0.005 || at > shown.out + 0.005;
          return (
            <span
              key={`${mo.t}-${i}`}
              className={`clips-moment${momentSel === i ? " on" : ""}${outside ? " outside" : ""}${mDrag?.i === i ? " dragging" : ""}`}
              style={{ left: pct(at) }}
              title={`★ ${mo.word || "moment"} ${clock(at)}${outside ? " (outside your cut)" : ""}. Drag to move; click to pick it, then Delete removes it.`}
              onPointerDown={(e) => {
                if (e.button !== 0) return;
                e.stopPropagation();
                (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
                setMDrag({ i, t: mo.t, grab: mo.t - timeAt(e.clientX, true), x0: e.clientX, moved: false });
              }}
            >
              ★
            </span>
          );
        })}
        <span className="clips-playhead" style={{ left: pct(time) }} />
      </div>
    </div>
  );
}

// ---------- AI suggestions (R2b) ----------

const ROLE_WORD: Record<string, string> = { opener: "opener", build: "build-up", peak: "peak", closer: "closer", filler: "filler", skip: "skip" };

interface SuggestionPanelProps {
  s: AiSuggestion;
  canMark: boolean;
  onAccept: (adjust: boolean) => void;
  onState: (st: AiSuggestion["state"]) => void;
  /** This clip's place in the accepted montage, or null. */
  montageRank: number | null;
  /** Plan suggestions still waiting (Accept the plan shows while there are any). */
  planWaiting: number;
  /** "Reading clip 3 of 27" while Accept the plan runs. */
  planBusy: string | null;
  onAcceptPlan: () => void;
}

/**
 * Under the timeline: the AI's suggestion for this clip, with Accept / Adjust / Reject, and Accept the plan while
 * the plan has suggestions waiting (docs/20 item 5). A "skip" only means "not in this montage": Dismiss hides it,
 * nothing on the clip changes (item 4).
 */
function SuggestionPanel({ s, canMark, onAccept, onState, montageRank, planWaiting, planBusy, onAcceptPlan }: SuggestionPanelProps) {
  const skip = s.role === "skip";
  const planButton =
    planWaiting > 0 ? (
      <button className="btn btn-outline btn-small clips-ai-accept" disabled={!!planBusy} onClick={onAcceptPlan} title="Accept every montage clip of the AI's plan at once (one undo step). Clips it doesn't use aren't changed.">
        {planBusy ? `${planBusy}…` : `Accept the plan (${planWaiting})`}
      </button>
    ) : null;
  if (s.state === "rejected") {
    return (
      <div className="clips-ai-panel rejected muted">
        {skip ? "Not in this montage (dismissed)." : "AI suggestion dismissed."}{" "}
        <button className="btn btn-ghost btn-small" onClick={() => onState("new")}>
          Show again
        </button>
        {planButton}
      </div>
    );
  }
  const times = (["in", "action", "out"] as const).filter((k) => s[k] !== null).map((k) => `${k === "action" ? "ACTION" : k.toUpperCase()} ${clock(s[k]!)}`);
  return (
    <div className={`clips-ai-panel${s.state === "accepted" ? " accepted" : ""}`}>
      <div className="clips-ai-panel-text">
        <strong>{skip ? "AI: not in this montage" : montageRank !== null ? `Montage #${montageRank}` : `AI${s.position !== null ? ` #${s.position}` : ""}`}</strong>
        {s.role && !skip && <span className="clips-ai-role">{ROLE_WORD[s.role] ?? s.role}</span>}
        {s.score !== null && <span>{s.score}/10</span>}
        {s.label && <span title="The AI's name for this clip (used in the montage file name when the clip has no label of its own)">“{s.label}”</span>}
        {times.length > 0 && <span className="muted">{times.join(" · ")}</span>}
        {s.reason && <span className="clips-ai-reason">“{s.reason}”</span>}
        {s.shortenReason && !skip && (
          <span className="clips-ai-shortened" title="The AI wanted this clip shorter. Your IN/OUT were kept; this is only its note. Move a mark yourself if you agree.">
            AI note (would shorten, your IN/OUT kept): “{s.shortenReason}”
          </span>
        )}
      </div>
      <div className="clips-ai-panel-buttons">
        {skip ? (
          <>
            {s.state === "accepted" && <span className="muted">An earlier import marked this clip Reject.</span>}
            <button className="btn btn-ghost btn-small" onClick={() => onState("rejected")} title="Hide this note. Nothing on the clip changes (its status and marks stay as they are).">
              Dismiss
            </button>
          </>
        ) : s.state === "accepted" ? (
          <>
            <span className="muted">Accepted. Ctrl+Z goes back to your marks.</span>
            <button className="btn btn-ghost btn-small" disabled={!canMark || times.length === 0} onClick={() => onAccept(false)} title="Put the AI's marks on the clip again (one undo step)">
              Use again
            </button>
          </>
        ) : (
          <>
            <span className="muted clips-ai-unchanged">AI suggestion: your marks haven't changed.</span>
            <button className="btn btn-outline btn-small clips-ai-accept" disabled={!canMark || times.length === 0} onClick={() => onAccept(false)} title="Use the AI's marks (one undo step)">
              Accept
            </button>
            <button className="btn btn-outline btn-small" disabled={!canMark || times.length === 0} onClick={() => onAccept(true)} title="Use the AI's marks and play from the new IN, then move the marks by hand">
              Adjust
            </button>
            <button className="btn btn-ghost btn-small" onClick={() => onState("rejected")} title="Keep your own marks; hide the suggestion">
              Dismiss
            </button>
          </>
        )}
        {planButton}
      </div>
    </div>
  );
}

// ---------- AI Assist (polish pass 2, docs/05): the purple panel above its button ----------

interface AiAssistProps {
  onClose: () => void;
  /** The last AI package made for this folder (date + clips), or null. */
  packaged: { when: string; clips: number } | null;
  canExport: boolean;
  onExport: () => void;
  aiView: boolean;
  onAiView: (on: boolean) => void;
  /** The montage's song (R4 A), optional: measured by the app, only its times go to the AI. */
  song: ProjectSong | null;
  songBusy: boolean;
  canSong: boolean;
  onAddSong: () => void;
  onAddLyrics: () => void;
  onRemoveSong: () => void;
  canImport: boolean;
  onImport: () => void;
  /** Clips in the loaded plan (0 = none loaded); how many of them aren't accepted yet. */
  planTotal: number;
  planWaiting: number;
  /** Accepted montage clips still to cut, and all of them. */
  montageToDo: number;
  montageTotal: number;
  montagePlace: string;
  canCut: boolean;
  onCutMontage: () => void;
  onAcceptAndCut: () => void;
  onOpenMontage: () => void;
  montageTip: string;
}

/**
 * Three steps: make the package, load the plan, cut the montage. Buttons never take the keyboard focus (a click
 * doesn't move it), so Enter, M, X and the other keys keep working on the clip while the panel is open.
 */
function AiAssistPanel(p: AiAssistProps) {
  const noFocus = (e: { preventDefault: () => void }) => e.preventDefault();
  const step1 = !!p.packaged;
  const step2 = p.planTotal > 0;
  const step3 = p.montageTotal > 0 && p.montageToDo === 0;
  return (
    <div className="clips-assist" role="region" aria-label="AI Assist">
      <div className="clips-assist-head">
        <strong>✦ AI ASSIST</strong>
        <button className="icon-btn" onMouseDown={noFocus} onClick={p.onClose} aria-label="Close" title="Close (Esc)">
          ✕
        </button>
      </div>
      <p className="clips-assist-lead muted">Let an AI pick and order your best clips into a montage. Your own marks never change until you accept.</p>

      <div className="clips-assist-step">
        <span className={`clips-assist-num${step1 ? " done" : ""}`}>1</span>
        <strong>Make the AI package</strong>
        <p className="muted">Contact sheets of your Keep and Maybe clips for the AI to look at.</p>
        <p className="muted clips-assist-tip">Tip: the AI only sees pictures. Labels, tags and moments tell it what happens and why it's good.</p>
        {/* The song (R4 A, owner 2026-12-05): clearly optional, light grey, no box. */}
        <div className="clips-assist-song">
          <span aria-hidden="true">♪</span>
          {p.songBusy ? (
            <span>Measuring the song…</span>
          ) : p.song ? (
            <>
              <span className="clips-assist-song-name" title={`${songDetails(p.song)}. Only the times go to the AI, not the song.`}>
                {songSummary(p.song)}
              </span>
              <button className="btn-link" onMouseDown={noFocus} disabled={!p.canSong} onClick={p.onAddLyrics} title="Add or replace the lyrics: an .lrc or .srt file with the lines and their times">
                {p.song.lyrics ? "Change lyrics…" : "Add lyrics…"}
              </button>
              <button className="btn-link" onMouseDown={noFocus} onClick={p.onRemoveSong} title="Take the song out of the next AI package">
                Remove
              </button>
            </>
          ) : (
            <>
              <span>Song (optional)</span>
              <button className="btn-link" onMouseDown={noFocus} disabled={!p.canSong} onClick={p.onAddSong} title="The AI fits the montage to the song: the app measures its beats and strong hits. Pick its .lrc or .srt lyrics file too if you have one.">
                Add song…
              </button>
            </>
          )}
        </div>
        <div className="clips-assist-actions">
          <button className="btn btn-outline btn-small btn-ai" onMouseDown={noFocus} disabled={!p.canExport} onClick={p.onExport} title="Sheets, a manifest and a README for an AI to look at your picks (Keep + Maybe)">
            Export for AI…
          </button>
          <label className="clips-assist-switch" title="Preview what the AI will see: the center crop and this game's kill feed.">
            <input type="checkbox" checked={p.aiView} onChange={(e) => p.onAiView(e.target.checked)} onMouseDown={noFocus} />
            <i aria-hidden="true" />
            AI Preview
          </label>
          {p.packaged && (
            <span className="muted clips-assist-state">
              Last: {p.packaged.when} · {p.packaged.clips} clip{p.packaged.clips === 1 ? "" : "s"}
            </span>
          )}
        </div>
      </div>

      <div className="clips-assist-step">
        <span className={`clips-assist-num${step2 ? " done" : ""}`}>2</span>
        <strong>Load the AI plan</strong>
        <p className="muted">Its suggestions show as purple marks on the timeline.</p>
        <div className="clips-assist-actions">
          <button className="btn btn-outline btn-small btn-ai" onMouseDown={noFocus} disabled={!p.canImport} onClick={p.onImport} title="Import the AI's plan for an export: its suggestions show as purple marks to accept, adjust or dismiss">
            Import AI plan…
          </button>
          {step2 && (
            <span className="muted clips-assist-state">
              Loaded: {p.planTotal} clip{p.planTotal === 1 ? "" : "s"} in the montage
              {p.planWaiting > 0 && p.montageTotal === 0 ? ", not accepted yet" : ""}
            </span>
          )}
        </div>
      </div>

      <div className="clips-assist-step">
        <span className={`clips-assist-num${step3 ? " done" : ""}`}>3</span>
        <strong>Cut the montage</strong>
        <p className="muted">{step2 ? `Into ${p.montagePlace}, numbered in montage order.` : "Load an AI plan first."}</p>
        <div className="clips-assist-actions">
          {p.montageToDo > 0 ? (
            <button className="btn btn-small btn-ai solid" onMouseDown={noFocus} disabled={!p.canCut} onClick={p.onCutMontage} title={`Cuts the ${p.montageToDo} montage clips into ${p.montagePlace}, numbered in montage order.`}>
              Cut montage ({p.montageToDo})
            </button>
          ) : step3 ? (
            <button className="btn btn-small clips-assist-done" onMouseDown={noFocus} onClick={p.onOpenMontage} title={p.montageTip}>
              📂 Montage cut ({p.montageTotal}) · Open folder
            </button>
          ) : p.planWaiting > 0 ? (
            <button className="btn btn-small btn-ai solid" onMouseDown={noFocus} disabled={!p.canCut} onClick={p.onAcceptAndCut} title="The AI's marks go on its clips (Ctrl+Z undoes it), then the montage is cut into its own folder.">
              Accept the plan and cut ({p.planWaiting})
            </button>
          ) : (
            <button className="btn btn-small btn-ai solid" disabled>
              Cut montage
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

interface ImportPanelProps {
  text: string;
  from: string | null;
  error: string | null;
  check: ImportCheck | { ok: false; message: string } | null;
  /** Clips in the montage now that this answer doesn't mention (they'll leave it). */
  leaving: number;
  onText: (t: string) => void;
  onRead: (from: "clipboard" | "file") => void;
}

/** The Import AI plan dialog: paste, clipboard or file, and what will happen, checked as you go. */
function ImportPanel({ text, from, error, check, leaving, onText, onRead }: ImportPanelProps) {
  const full = check && "items" in check ? check : null;
  return (
    <div className="clips-export clips-import">
      <p className="muted">Paste the AI's whole reply (chat text is fine: the JSON is found inside it), or open the file it gave you.</p>
      <div className="clips-export-row">
        <button className="btn btn-outline btn-small" onClick={() => onRead("clipboard")}>
          Paste from clipboard
        </button>
        <button className="btn btn-outline btn-small" onClick={() => onRead("file")}>
          Open a file…
        </button>
        {from && <span className="muted">From {from}</span>}
      </div>
      <textarea className="clips-import-text" value={text} rows={7} spellCheck={false} placeholder='{ "schema_version": 1, "package_id": "_AI_Package …", "suggestions": [ … ] }' onChange={(e) => onText(e.target.value)} />
      {error && <div className="clips-export-warn">{error}</div>}
      {check && !check.ok && check.message && <div className="clips-export-warn">{check.message}</div>}
      {full && full.ok && (
        <div className="clips-import-ok">
          <strong>
            {full.items.length} suggestion{full.items.length === 1 ? "" : "s"} for {full.packageId ?? "this folder"}
          </strong>
          <span className="muted">
            {" "}
            · {full.items.filter((i) => i.suggestion.role !== "skip").length} to use, {full.items.filter((i) => i.suggestion.role === "skip").length} to skip. They show as purple marks; your own marks don't change until you
            accept. Waiting suggestions from an earlier import are replaced.
          </span>
          {/* Round 2 review 2b: an import replaces the plan. */}
          {leaving > 0 && (
            <div className="clips-import-leaving">
              {leaving} clip{leaving === 1 ? " now in the montage isn't" : "s now in the montage aren't"} in this AI plan and will leave the montage. {leaving === 1 ? "Its" : "Their"} marks stay as they are.
            </div>
          )}
        </div>
      )}
      {full && (full.warnings.length > 0 || full.refused.length > 0 || full.items.some((i) => i.notes.length) || full.unanswered.length > 0) && (
        <div className="clips-export-warn">
          <ul>
            {full.warnings.map((w) => (
              <li key={w}>{w}</li>
            ))}
            {full.refused.map((r) => (
              <li key={r}>Not imported: {r}</li>
            ))}
            {full.items
              .filter((i) => i.notes.length)
              .map((i) => (
                <li key={i.clipId}>
                  {i.clipId}: {i.notes.join("; ")}.
                </li>
              ))}
            {full.unanswered.length > 0 && <li>No suggestion for {full.unanswered.join(", ")}.</li>}
          </ul>
        </div>
      )}
    </div>
  );
}

// ---------- AI view (R2a): what the AI sheets will show, drawn over the player ----------

interface AiOverlayProps {
  video: HTMLVideoElement | null;
  /** The game's kill-feed box (fractions of the frame), or null: sheets use the whole frame. */
  box: Box | null;
  game: string;
  onBox: (b: Box | null) => void;
}

/**
 * The part of the wrap where the picture really is (the video is letterboxed with object-fit: contain), measured
 * against the wrap itself, so the AI frame and its bar stay centred on the picture whatever changes size: the
 * window (full screen too), the settings panel, the clip's own size.
 */
function usePictureRect(video: HTMLVideoElement | null) {
  const [r, setR] = useState<{ x: number; y: number; w: number; h: number } | null>(null);
  useEffect(() => {
    if (!video) return;
    const wrap = video.parentElement;
    const measure = () => {
      const vw = video.videoWidth || 1920;
      const vh = video.videoHeight || 1080;
      const v = video.getBoundingClientRect();
      const o = wrap?.getBoundingClientRect() ?? v;
      const k = Math.min(v.width / vw, v.height / vh);
      const w = vw * k;
      const h = vh * k;
      const next = { x: v.left - o.left + (v.width - w) / 2, y: v.top - o.top + (v.height - h) / 2, w, h };
      setR((cur) => (cur && Math.abs(cur.x - next.x) < 0.5 && Math.abs(cur.y - next.y) < 0.5 && Math.abs(cur.w - next.w) < 0.5 && Math.abs(cur.h - next.h) < 0.5 ? cur : next));
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(video);
    if (wrap) ro.observe(wrap);
    video.addEventListener("loadedmetadata", measure);
    window.addEventListener("resize", measure);
    return () => {
      ro.disconnect();
      video.removeEventListener("loadedmetadata", measure);
      window.removeEventListener("resize", measure);
    };
  }, [video]);
  return r;
}

/**
 * This clip's note for the AI (owner 2026-12-22): under the timeline, full width, about 3 lines, AI purple outline;
 * shown whenever the AI items are (same rule as + Moment). Typing or dictating here never triggers shortcuts: onKey
 * treats a textarea as typing. Its bottom edge can be dragged to make it taller (docs/31 #3); the video gives up the
 * room, and below its smallest size this part of the page scrolls along with the edge.
 */
function NoteBox({ note, onNote }: { note: string; onNote: (text: string) => void }) {
  const [cut, setCut] = useState(false);
  return (
    <ResizableTextarea
      wrapClassName="clips-note-wrap"
      className="clips-ai-note"
      rows={3}
      style={{ height: noteHeight }}
      onHeight={(h, edge) => {
        noteHeight = h;
        edge.scrollIntoView({ block: "nearest" });
      }}
      value={note}
      placeholder="What happens in this clip, and why does it matter? Type, or press Win+H to talk."
      title={`This clip's note for the AI: goes into the AI package with the clip (up to ${CLIP_NOTE_MAX} characters). The AI reads it first.`}
      onChange={(e) => {
        // Never trimmed silently (docs/20 item 15): a paste that's too long says it was cut.
        const v = e.target.value;
        setCut(v.length > CLIP_NOTE_MAX);
        onNote(v.length > CLIP_NOTE_MAX ? v.slice(0, CLIP_NOTE_MAX) : v);
      }}
      // Its own line inside the box, under the text: the hint and the counter never cover what's typed.
      footer={
        <div className="clips-note-foot">
          {(note.length >= CLIP_NOTE_COUNT_FROM || cut) && (
            <span className={`clips-ai-note-count${cut || note.length >= CLIP_NOTE_MAX ? " full" : ""}`} aria-live="polite">
              {cut ? `Cut at ${CLIP_NOTE_MAX} characters` : `${note.length} / ${CLIP_NOTE_MAX}`}
            </span>
          )}
          <span className="clips-note-talk">Win+H to talk</span>
        </div>
      }
    />
  );
}

/** One shortcut: its keys drawn as small keys, then its word. */
function ShortcutItem({ sc }: { sc: Shortcut }) {
  return (
    <span className="clips-key">
      {sc.keys.map((k) => (
        <kbd key={k}>{k}</kbd>
      ))}
      <span>{sc.word}</span>
    </span>
  );
}

function AiOverlay({ video, box, game, onBox }: AiOverlayProps) {
  const pic = usePictureRect(video);
  /** The last paste or typing went past the limit and was cut (shown until the next edit). */
  /** While dragging: the box as it moves (saved once, on release). */
  const [live, setLive] = useState<Box | null>(null);
  const drag = useRef<{ mode: "move" | "size"; x: number; y: number; start: Box } | null>(null);
  if (!pic) return null;
  const b = live ?? box;
  const c = (1 - CENTRE_CROP) / 2;
  const px = (v: number, of: "w" | "h") => v * pic[of];
  const down = (mode: "move" | "size") => (e: ReactPointerEvent) => {
    if (!b) return;
    e.stopPropagation();
    e.preventDefault();
    (e.target as HTMLElement).setPointerCapture(e.pointerId);
    drag.current = { mode, x: e.clientX, y: e.clientY, start: b };
  };
  const move = (e: ReactPointerEvent) => {
    const d = drag.current;
    if (!d) return;
    const dx = (e.clientX - d.x) / pic.w;
    const dy = (e.clientY - d.y) / pic.h;
    setLive(clampBox(d.mode === "move" ? { ...d.start, x: d.start.x + dx, y: d.start.y + dy } : { ...d.start, w: d.start.w + dx, h: d.start.h + dy }));
  };
  const up = () => {
    if (drag.current && live) onBox(live);
    drag.current = null;
    setLive(null);
  };
  return (
    <div className="clips-ai" style={{ left: pic.x, top: pic.y, width: pic.w, height: pic.h }}>
      {b && (
        <>
          <div className="clips-ai-crop" style={{ left: px(c, "w"), top: px(c, "h"), width: px(CENTRE_CROP, "w"), height: px(CENTRE_CROP, "h") }}>
            <span>AI frame (center {Math.round(CENTRE_CROP * 100)}%)</span>
          </div>
          <div
            className={`clips-ai-box${live ? " moving" : ""}`}
            style={{ left: px(b.x, "w"), top: px(b.y, "h"), width: px(b.w, "w"), height: px(b.h, "h") }}
            onPointerDown={down("move")}
            onPointerMove={move}
            onPointerUp={up}
            title={`Kill feed for ${game}: drag to move, drag the corner to resize. Shown enlarged under each AI frame.`}
          >
            <span>Kill feed</span>
            <i className="clips-ai-size" onPointerDown={down("size")} onPointerMove={move} onPointerUp={up} />
          </div>
        </>
      )}
      <div className="clips-ai-bar">
        {b ? (
          <>
            <span>
              Kill-feed box for <strong>{game}</strong> (saved for this game)
            </span>
            <button className="btn btn-ghost btn-small" onClick={() => onBox(null)} title="The AI gets the whole picture: no center crop, no kill-feed close-up. Add the box again any time.">
              Use full frame
            </button>
          </>
        ) : (
          <>
            <span>
              No kill-feed box for <strong>{game}</strong>: AI sheets show the whole frame.
            </span>
            <button className="btn btn-outline btn-small" onClick={() => onBox(DEFAULT_KILL_FEED_BOX)} title="Then AI sheets show the middle of the frame, with the kill feed enlarged under it">
              Add kill-feed box
            </button>
          </>
        )}
      </div>
    </div>
  );
}

/** "folder\\file" without Node's path (the window has none). */
/** 142 MB, 2.1 GB */
function sizeText(b: number): string {
  return b >= 1024 ** 3 ? `${(b / 1024 ** 3).toFixed(1)} GB` : `${Math.max(1, Math.round(b / 1024 ** 2))} MB`;
}

function path_join(dir: string, file: string): string {
  return `${dir.replace(/[\\/]+$/, "")}\\${file}`;
}

interface ExportOptionsProps {
  settings: ClipSettings;
  onSettings: (s: ClipSettings) => void;
  /** Keep, Maybe, not reviewed */
  counts: number[];
  brief: string;
  onBrief: (b: string) => void;
  outputFolder: string;
  total: number;
  /** Cuts that won't go into the package although copying is on. */
  cutProblems: { file: string; name: string; reason: string }[];
  /** Games in this export with no kill-feed box (and not marked "no kill feed"). */
  noBoxGames: string[];
  onDrawBox: (game: string) => void;
  onNoKillFeed: (game: string) => void;
  /** Every game in this export, for its notes. */
  games: string[];
  gameNotes: Record<string, string>;
  onGameNote: (game: string, text: string) => void;
  /** R4 A: the song's own timings box, only when there's a song. */
  song: ProjectSong | null;
  onSongTimings: (text: string) => void;
}

/** The Export for AI choices. Size (Standard / Detailed) is the only image setting (docs/17). */
function ExportOptions({ settings: s, onSettings, counts, brief, onBrief, outputFolder, total, cutProblems, noBoxGames, onDrawBox, onNoKillFeed, games, gameNotes, onGameNote, song, onSongTimings }: ExportOptionsProps) {
  const [keep, maybe, unrev] = counts;
  return (
    <div className="clips-export">
      <p>
        <strong>{total}</strong> clip{total === 1 ? "" : "s"}: {keep} Keep, {maybe} Maybe{s.aiIncludeUnreviewed ? `, ${unrev} not reviewed` : ""}. Rejected clips are never included.
      </p>
      {/* One group (polish pass 1): ticked, every clip not reviewed goes in with sheets; unticked, all of them are listed. */}
      {unrev > 0 && (
        <>
          <label className="kodi-check">
            <input type="checkbox" checked={s.aiIncludeUnreviewed} onChange={(e) => onSettings({ ...s, aiIncludeUnreviewed: e.target.checked })} />
            {notReviewedBox(unrev)}
          </label>
          <p className="muted clips-export-notreviewed">{notReviewedLine(s.aiIncludeUnreviewed)}</p>
        </>
      )}
      {/* Sheet size: always Detailed now (polish pass 1); the setting and its code stay. */}
      <details className="clips-export-more">
        <summary>More options</summary>
      <label className="kodi-check">
        <input type="checkbox" checked={s.aiPdf} onChange={(e) => onSettings({ ...s, aiPdf: e.target.checked })} />
        Also a PDF of the sheets ({PDF_BATCH} clips per PDF), for chat apps that limit attachments
      </label>
      <div className="clips-export-row">
        <span>Include clips</span>
        <div className="clips-mode" role="radiogroup" aria-label="Include clips">
          {(
            [
              ["none", "None"],
              ["cuts", "Finished cuts"],
            ] as const
          ).map(([v, label]) => (
            <button key={v} className={`seg${s.aiInclude === v ? " on" : ""}`} role="radio" aria-checked={s.aiInclude === v} onClick={() => onSettings({ ...s, aiInclude: v })}>
              {label}
            </button>
          ))}
        </div>
        <small className="muted">
          {s.aiInclude === "none" ? "Only the sheets: the cuts are referred to by name." : "The cuts themselves are copied in, as they are (nothing is re-encoded)."}
        </small>
      </div>
      </details>
      {s.aiInclude !== "none" && cutProblems.length > 0 && (
        <div className="clips-export-warn">
          <span>
            {cutProblems.length === total ? "None of the cuts can be included:" : `${cutProblems.length} of ${total} cuts can't be included (only cuts that are up to date go in):`}
          </span>
          <ul>
            {cutProblems.map((c) => (
              <li key={c.file} title={c.file}>
                <strong>{c.name}</strong>: {c.reason}
              </li>
            ))}
          </ul>
        </div>
      )}
      {noBoxGames.map((g) => (
        <div key={g} className="clips-export-warn clips-export-feed">
          <span>
            <strong>{g}</strong> has no kill-feed box, so its sheets show the whole frame and the kill feed will be hard to read.
          </span>
          <span className="clips-export-feed-buttons">
            <button className="btn btn-outline btn-small" onClick={() => onDrawBox(g)}>
              Draw it now
            </button>
            <button className="btn btn-ghost btn-small" onClick={() => onNoKillFeed(g)} title="Never remind me again for this game">
              This game has no kill feed
            </button>
          </span>
        </div>
      ))}
      {games.map((g) => (
        <label key={g} className="clips-export-brief">
          <span>Notes for {g} (saved for this game, every export)</span>
          <input value={gameNotes[gameKey(g)] ?? ""} maxLength={GAME_NOTE_MAX} placeholder="e.g. kill feed is top-left; the big center banner comes later" onChange={(e) => onGameNote(g, e.target.value)} />
          <small className="muted">True for every clip of this game, e.g. which character you play, where the kill feed is</small>
        </label>
      ))}
      <label className="clips-export-brief">
        <span>What montage do you want? (optional)</span>
        <textarea value={brief} maxLength={1000} rows={3} placeholder="e.g. 45 s hype montage of my best Predecessor plays, funny ending" onChange={(e) => onBrief(e.target.value)} />
        <small className="muted">Saved with this folder.</small>
      </label>
      {song && (
        <label className="clips-export-brief">
          <span>
            Song timings for {songTitle(song.name)} (optional)
          </span>
          <textarea value={song.timings} maxLength={TIMINGS_MAX} rows={3} placeholder={"One line per moment, e.g.\n1:10 instrumental break\n1:42 show me what you got"} onChange={(e) => onSongTimings(e.target.value)} />
          <small className="muted">
            {song.lyrics ? `The lyrics from ${song.lyricsFile ?? "the lyrics file"} go in too, with their times.` : "No lyrics file: type the song's parts or lyric lines with their times."} Only times go to the AI, not the song. Saved with this folder.
          </small>
        </label>
      )}
      <p className="muted">
        Saved to a new folder: {outputFolder || "—"}\_AI_Package (date time). Older packages are never changed.
      </p>
    </div>
  );
}
