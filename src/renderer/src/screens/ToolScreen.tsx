// The standard tool screen (spec: "one screen design to build"), used by every tool.
// Originally the Shrink screen, built to docs/mockups/TARGET_Shrink_screen.png with the fixes in
// docs/03_Mockup_Corrections.txt (Start button when idle, source size only until a file is
// finished, Smaller as default, no duplicate progress, output name shown, settings locked while
// converting, per-file warning badges, "Same resolution", CPU/GPU meanings, row menu with
// Show command, the whole list accepts drops, and "−76%" on finished rows).

import { Fragment, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type DragEvent, type ReactNode } from "react";
import { compressHevc, ENCODER_LABEL } from "../../../recipes/compressHevc";
import { infoNotice } from "../../../recipes/sourceCaps";
import { applyChange, multiOption, numberUnder, resolveOptions, ticked, visibleOptions } from "../../../recipes/options";
import type { EncoderId, FileOptions, JobSpec, Notice, OptionValue, OptionValues, Recipe, SubtitleFile } from "../../../recipes/types";
import type { ExpandResult, UiState } from "../../../shared/ipc";
import { basename, DEFAULT_OUTPUT, partialPath, plannedOutputs, stem, type OutputSettings } from "../../../shared/output";
import { NO_FILE, sameFolderText } from "../../../shared/saveTo";
import { matchSubtitlesToVideos, newSubtitleFile } from "../../../shared/subtitleFiles";
import { FileNameField } from "../components/FileNameField";
import { SubtitleList } from "../components/SubtitleList";
import { isStillPicture, parseProbe, type ProbeInfo } from "../../../shared/probe";
import { alreadyMade, commandLine, fullArgs, summarize, type JobState, type QueueState } from "../../../shared/queue";
import { useFoodCount } from "../components/ChompBar";
import { Icon } from "../components/Icon";
import { TextModal } from "../components/Modal";
import { failureReport } from "../../../shared/customTools";
import { OptionField, type FieldContext, type TrackChoice } from "../components/OptionField";
import { DeckPreview } from "../components/DeckPreview";
import { deckProfile } from "../../../recipes/deckProfiles";
import type { FolderKind } from "../../../recipes/types";
import { PresetPicker } from "../components/PresetPicker";
import { userPresetKey } from "../presets";
import type { Handoff } from "../handoff";
import { CANT_READ_WEBP } from "../../../shared/ffmpegVersions";
import { unreadableWebp } from "../../../shared/webpAnim";
import { NewerFfmpeg } from "../components/NewerFfmpeg";
import { useFfmpeg } from "../ffmpegContext";
import { formatBytes, formatDuration, formatRemaining, formatSaving, biggerText, isSoundFile, languageName, skippedText, ownOutputsText, sampleTip, trackLabel, type TrackLike } from "../format";
import { buildWithChanges, cardBaseArgs, describeChange } from "../../../shared/cardChanges";
import { applyToArgs, type RowChange } from "../../../shared/commandRows";
import { ConfirmCommand } from "../components/Dialog";
import { EDITOR_TEXT } from "../../../shared/editorText";
import { channelWarnings } from "../../../shared/commandEdit";
import { EMPTY_SAMPLE_VIEW, clock, picksAfterRemove, type FrameSide, type Letter, type SampleView } from "../../../shared/sample";
import { ComparePanel, type CompareViewKind } from "../components/ComparePanel";
import type { BackLink } from "./SectionScreen";

interface FileRow {
  id: string;
  path: string;
  name: string;
  probe: ProbeInfo | null;
  probing: boolean;
  probeError: string | null;
  thumb: string | null;
  /** Track choices made for this file only (when its language is missing, for example). */
  fileOptions?: FileOptions;
  /** "pair" tools: the second file chosen for this row (e.g. the replacement audio). */
  second?: string;
  /** Subtitles → Add to a video: this video's SRT files. */
  subtitles?: SubtitleFile[];
  /** Convert images: the folder this file was found in when a whole folder was added. */
  root?: string;
}

interface Props {
  recipe: Recipe;
  /** Big heading, e.g. "SHRINK", and its one-line description. */
  title: string;
  subtitle: string;
  icon: string;
  ffmpegReady: boolean;
  queue: QueueState;
  /** GPU encoders that passed the hardware test; null while testing. */
  gpus: EncoderId[] | null;
  /** Settings and files sent from the Start screen (wizard or preset); ignored if for another tool. */
  handoff?: Handoff | null;
  /** My Tools: a badge beside the title ("Custom") and buttons at the right of the heading. */
  badge?: string;
  headerActions?: ReactNode;
  /** Called before Start (My Tools: confirm the command before its first run); false stops. */
  beforeStart?: () => Promise<boolean>;
  /** "Save as my tool" in the command box (built-in tools). */
  onSaveAsTool?: (command: string) => void;
  /** My Tools: show the failure report on the failed row itself; notes go into the report. */
  customNotes?: string | null;
  /** Shrink: "Send to Name for Kodi" on a finished batch (sends the converted files, not the originals). */
  onSendToKodi?: (paths: string[]) => void;
  /** Inside a section with tabs: the section shows the page title, so the tool shows none. */
  inSection?: boolean;
  /**
   * A secondary button under the tool's tagline that takes this tool's settings somewhere else (docs/25 step 1:
   * "Make a stencil" in Slice and Screensaver, with the layout already chosen). `show` hides it for some settings.
   */
  secondaryAction?: { label: string; title: string; hint?: string; show?: (o: OptionValues) => boolean; /** Why the button is gray with these settings, or null. */ disabled?: (o: OptionValues) => string | null; run: (o: OptionValues) => void };
  /** Shrink and Prepare for Upload (docs/26 B): the quiet "Only need a different file type?" line links to Change file type. */
  onOpenChangeFileType?: () => void;
  /** A page opened from another tab (Make a stencil): "← Back to …" at the start of the intro row. */
  back?: BackLink;
}

let rowCounter = 0;
/** Row ids must never repeat, even if the window reloads while the queue keeps old jobs. */
const SESSION = Date.now().toString(36);

/** Stands in for a file not read yet, where a tool's names depend on its tracks. */
const EXAMPLE_PROBE = parseProbe({ streams: [{ codec_type: "video", codec_name: "h264" }, { codec_type: "subtitle", codec_name: "subrip" }] });

/** Wording for tools whose items are folders. */
const FOLDER_TEXT: Record<FolderKind, { button: string; drop: string; hint: string }> = {
  "frames-folder": { button: "Add _frames folders", drop: "Drop _frames folders here", hint: "made by Extract frames (they hold frame_000001.png…)" },
  "frame-project": { button: "Add project folders", drop: "Drop Frame slice project folders here", hint: "made by Frame slice (they hold project_info.txt and Frames)" },
  "image-folder": { button: "Add icon folders", drop: "Drop folders of PNG icons here", hint: "subfolders included; the same folder layout is copied" },
};

export function ToolScreen({ recipe, title, subtitle, icon, ffmpegReady: ffmpegFound, queue, gpus, handoff, badge, headerActions, beforeStart, onSaveAsTool, customNotes, onSendToKodi, inSection, secondaryAction, onOpenChangeFileType, back }: Props) {
  const ffmpegReady = ffmpegFound || !!recipe.noFfmpeg;
  const isCustom = customNotes !== undefined;
  const isShrink = recipe.id === compressHevc.id;
  /** Rebuild, Frame stitch and Icon previews take folders as their items. */
  const folderKind = recipe.folderInputs;
  const frameFolders = folderKind !== undefined;
  const folderText = folderKind ? FOLDER_TEXT[folderKind] : null;
  /** How added folders are read: folder items, whole trees (Convert images keeps the layout), or top-level files. */
  const expandKind = recipe.folderTree ? ("tree" as const) : folderKind;
  /** Stencil makes its file from nothing: the only "input" is where to save it. */
  const makesFromNothing = recipe.inputMode === "none";
  /** The stencil's "file": where to save it (docs/27 #7: the last folder is remembered and filled in). */
  const saveRow = (folder: string): FileRow => {
    const name = `${recipe.shortName ?? recipe.name}`;
    return { id: `f${SESSION}-${++rowCounter}`, path: `${folder}\\${name}.png`, name: `${name} → ${folder}`, probe: null, probing: false, probeError: null, thumb: null };
  };
  const lastFolder = useRef<string | undefined>(undefined);
  const chooseSaveFolder = async (): Promise<FileRow | null> => {
    const folder = await window.spicy.pickOutputFolder(lastFolder.current);
    if (!folder) return null;
    lastFolder.current = folder;
    void window.spicy.uiSave({ stencilFolder: folder });
    const row = saveRow(folder);
    setRows([row]);
    return row;
  };
  const [rows, setRows] = useState<FileRow[]>([]);
  const [chosen, setChosen] = useState<OptionValues>({});
  const [output, setOutput] = useState<OutputSettings>(DEFAULT_OUTPUT);
  const [loaded, setLoaded] = useState(false);
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [notice, setNotice] = useState<{ text: string; kind: "info" | "error" | "warning"; fix?: Notice["fix"] } | null>(null);
  const [dragging, setDragging] = useState(false);
  const [menuFor, setMenuFor] = useState<string | null>(null);
  const [modal, setModal] = useState<{ title: string; text: string; note?: string; actions?: ReactNode } | null>(null);
  const [confirmCancel, setConfirmCancel] = useState(false);
  const [explained, setExplained] = useState<{ title: string; reasons: string[] } | null>(null);
  /** The preset last picked, so the dropdown shows it by name when others hold the same settings. */
  const [pickedPreset, setPickedPreset] = useState<string | null>(null);
  /** The user's own preset the settings come from, unchanged (a sample is named after it), or null. */
  const [ownPreset, setOwnPreset] = useState<{ name: string; color: string | null } | null>(null);
  /**
   * Advanced changes from a tool card (stage 5b): applied on top of the command the settings
   * build. `changesFrom` is the card's name; `changesCleared` shows the "cleared" note.
   */
  const [changes, setChanges] = useState<RowChange[]>([]);
  const [changesFrom, setChangesFrom] = useState<string | null>(null);
  const [changesCleared, setChangesCleared] = useState(false);
  const [askTrust, setAskTrust] = useState<{ command: string; resolve: (ok: boolean) => void } | null>(null);

  // ---------- Sample (Shrink only, docs/11) ----------
  const [sample, setSample] = useState<SampleView>(EMPTY_SAMPLE_VIEW);
  useEffect(() => {
    if (!isShrink) return;
    void window.spicy.sampleState().then(setSample);
    return window.spicy.onSampleUpdate(setSample);
  }, [isShrink]);
  /** Compare replaces the list and settings while open (docs/11, 33_3). */
  const [compareOpen, setCompareOpenRaw] = useState(false);
  /** Each opening mounts a fresh Compare (1x, no pan), also when a new sample opens it while open. */
  const [compareOpening, setCompareOpening] = useState(0);
  const setCompareOpen = (open: boolean) => {
    if (open) setCompareOpening((n) => n + 1);
    setCompareOpenRaw(open);
  };
  /** Side by side by default; the last view used is remembered (decision 2). */
  const [compareKind, setCompareKind] = useState<CompareViewKind>("side");
  const [picks, setPicks] = useState<[FrameSide, FrameSide]>(["file", "A"]);
  const chooseKind = (k: CompareViewKind) => {
    setCompareKind(k);
    void window.spicy.uiSave({ compareView: k });
  };
  // A finished sample opens Compare: A alone next to your file, a new B next to A (decision 3);
  // another spot keeps what is on screen. A failed sample says why (Compare stays as it was).
  const wasRunning = useRef<SampleView["running"]>(null);
  useEffect(() => {
    const before = wasRunning.current;
    wasRunning.current = sample.running;
    if (!before || sample.running) return;
    if (sample.error) {
      setNotice({ text: `The sample failed: ${sample.error}`, kind: "error" });
      return;
    }
    if (!sample.samples.some((s) => s.letter === before.letter)) return; // cancelled
    if (!before.another) {
      const other = sample.samples.find((s) => s.letter !== before.letter);
      setPicks(other ? [other.letter, before.letter] : ["file", before.letter]);
    }
    // A new sample opens Compare afresh; another spot for the samples on screen keeps the look.
    if (!before.another || !compareOpen) setCompareOpen(true);
  }, [sample]);
  // No samples left (all removed, or another file started over and failed): back to the settings.
  useEffect(() => {
    if (!sample.samples.length) setCompareOpen(false);
    // A removed sample's side shows the original instead, or the other remaining sample when the
    // original is already on the other side (Compare polish, 2026-11-26). The other side stays.
    else if (picks.some((p) => p !== "file" && !sample.samples.some((s) => s.letter === p))) {
      setPicks(picksAfterRemove(picks, sample.samples.map((s) => s.letter)));
    }
  }, [sample.samples.map((s) => s.letter).join("")]);

  // ---------- remembered choices ----------

  useEffect(() => {
    void window.spicy.uiLoad().then((ui) => {
      setChosen(ui.recipeOptions?.[recipe.id] ?? {});
      if (makesFromNothing && ui.stencilFolder) {
        lastFolder.current = ui.stencilFolder;
        setRows((r) => (r.length ? r : [saveRow(ui.stencilFolder!)]));
      }
      if (ui.compareView) setCompareKind(ui.compareView);
      // Output settings are remembered per tool; Shrink's from before Milestone 3 were global.
      const saved = ui.outputs?.[recipe.id] ?? (isShrink ? ui.output : undefined);
      setOutput({ ...DEFAULT_OUTPUT, pattern: recipe.defaultPattern ?? DEFAULT_OUTPUT.pattern, ...(saved ?? {}) });
      setLoaded(true);
    });
  }, []);

  useEffect(() => {
    if (!loaded) return;
    // Only this tool's entries are sent; the main process merges them, so tools never
    // overwrite each other's remembered choices.
    // The name pattern is saved only when the user changed it, so a tool's default can improve later.
    const { pattern, ...rest } = output;
    const saved = pattern === (recipe.defaultPattern ?? DEFAULT_OUTPUT.pattern) ? rest : output;
    const ui: UiState = { outputs: { [recipe.id]: saved as OutputSettings }, recipeOptions: { [recipe.id]: chosen } };
    const t = setTimeout(() => void window.spicy.uiSave(ui), 400);
    return () => clearTimeout(t);
  }, [chosen, output, loaded]);

  // A GPU saved from another PC or an earlier test is only used if it passed the test here.
  const encoderOk = (e: unknown) => e === undefined || e === "cpu" || (gpus ?? []).includes(e as EncoderId);
  const effective = useMemo(() => (encoderOk(chosen.encoder) ? chosen : { ...chosen, encoder: "cpu" }), [chosen, gpus]);
  const options = useMemo(() => resolveOptions(recipe, effective), [effective]);
  // A tool may return no job (e.g. Subtitles → SRT for a file with no text subtitles yet unscanned).
  const NO_JOB: JobSpec = { args: [], output: { prefix: "", ext: "" } };
  // Custom commands and cards that change -ac: warn when more audio channels are asked for than the
  // file has (shown on the row like the other "above the source" notes; the user can still run it).
  const checkChannels = isCustom || changes.some((c) => c.option.startsWith("-ac"));
  const specsFor = (row: FileRow): JobSpec[] =>
    buildWithChanges(recipe, { path: row.path, fileOptions: row.fileOptions, second: row.second, subtitles: row.subtitles, root: row.root }, options, row.probe, changes);
  const specFor = (row: FileRow): JobSpec => {
    const spec = specsFor(row)[0] ?? NO_JOB;
    const extra = checkChannels && !spec.nothing ? channelWarnings(spec.args, row.probe) : [];
    return extra.length ? { ...spec, notices: [...extra, ...(spec.notices ?? [])] } : spec;
  };

  /** Where everything made from one file goes, never two under the same name (docs/29 #1). */
  const outsFor = (path: string, list: JobSpec[], pattern = output.pattern) => plannedOutputs(path, list.map((s) => s.output), { ...output, pattern }, !!multiOption(recipe));

  // ---------- queue helpers ----------

  // A file can have several jobs (Subtitles → SRT makes one per track); the row shows them as one.
  const jobByFile = useMemo(() => {
    const groups = new Map<string, JobState[]>();
    for (const j of queue.jobs) groups.set(j.fileId, [...(groups.get(j.fileId) ?? []), j]);
    const m = new Map<string, JobState>();
    for (const [id, jobs] of groups) m.set(id, combineJobs(jobs));
    return m;
  }, [queue.jobs]);

  const sum = summarize(queue);
  const busy = queue.running || queue.pauseRequested || queue.paused || sum.waiting > 0;
  const locked = busy;
  const anyProbing = rows.some((r) => r.probing);
  /**
   * Tools with tick boxes (Voice effects, docs/28 #5): every ticked choice makes its own file, so a finished row can be
   * started again for the ones it hasn't made yet. `toMake`: what Start still makes for a row.
   */
  const multi = multiOption(recipe);
  const noneTicked = !!multi && ticked(options[multi.id]).length === 0;
  const toMake = new Map(multi ? rows.map((r) => [r.id, specsFor(r).filter((s) => !alreadyMade(queue.jobs.filter((j) => j.fileId === r.id), s))]) : []);
  /** An animated WebP this FFmpeg can't read: said on its row, never started (docs/36). */
  const cantRead = (r: FileRow) => !recipe.noFfmpeg && unreadableWebp(r.probe);
  const runnable = rows.filter((r) => {
    if (cantRead(r)) return false;
    const j = jobByFile.get(r.id);
    if (multi) return !r.probeError && j?.status !== "waiting" && j?.status !== "running" && toMake.get(r.id)!.length > 0;
    return !r.probeError && (!j || j.status === "failed" || j.status === "cancelled");
  });
  const specs = new Map(rows.filter((r) => r.probe).map((r) => [r.id, specFor(r)]));
  const needChoice = runnable.filter((r) => (specs.get(r.id)?.needs?.length ?? 0) > 0);

  // ---------- adding files ----------

  const rowsRef = useRef<FileRow[]>(rows);
  rowsRef.current = rows;

  const addFiles = useCallback((res: ExpandResult | null) => {
    if (!res) return;
    const have = new Set(rowsRef.current.map((r) => r.path.toLowerCase()));
    const newRows: FileRow[] = [];
    for (const p of res.files) {
      if (have.has(p.toLowerCase())) continue;
      have.add(p.toLowerCase());
      const root = res.roots?.[p];
      // A file from a folder tree shows its place below that folder ("icons\\logo.png"), so same names can be told apart.
      const name = root && p.length > root.length ? p.slice(root.replace(/\\+$/, "").length + 1) : basename(p);
      newRows.push({ id: `f${SESSION}-${++rowCounter}`, path: p, name, probe: null, probing: true, probeError: null, thumb: null, ...(root ? { root } : {}) });
    }
    setRows((prev) => [...prev, ...newRows.filter((n) => !prev.some((r) => r.path.toLowerCase() === n.path.toLowerCase()))]);

    const notes: string[] = [];
    if (res.skippedOwnOutputs) notes.push(ownOutputsText(res.skippedOwnOutputs));
    if (res.skippedOtherTypes) notes.push(skippedText(res.skippedOtherTypes));
    if (res.files.length === 0 && notes.length === 0) notes.push("Nothing there can be used in this tool");
    setNotice(notes.length ? { text: notes.join(" · "), kind: "info" } : null);

    // Read each new file with ffprobe, then fetch a preview frame.
    queueMicrotask(() => {
      for (const row of newRows) {
        void window.spicy.probe(row.path, recipe.noFfmpeg).then((res) => {
          setRows((prev) =>
            prev.map((r) =>
              r.id !== row.id ? r : res.ok ? { ...r, probe: res.probe, probing: false } : { ...r, probing: false, probeError: res.message },
            ),
          );
          if (res.ok && res.probe.video) {
            void window.spicy.thumbnail(row.path, res.probe.durationSec).then((thumb) => {
              if (thumb) setRows((prev) => prev.map((r) => (r.id === row.id ? { ...r, thumb } : r)));
            });
          }
        });
      }
    });
  }, []);

  // Another FFmpeg was chosen: files the old one couldn't read are read again (docs/36).
  const { key: ffmpegKey } = useFfmpeg();
  useEffect(() => {
    for (const row of rowsRef.current.filter((r) => cantRead(r))) {
      void window.spicy.probe(row.path).then(async (res) => {
        if (!res.ok) return;
        const thumb = await window.spicy.thumbnail(row.path, res.probe.durationSec);
        setRows((prev) => prev.map((r) => (r.id === row.id ? { ...r, probe: res.probe, thumb: thumb ?? r.thumb } : r)));
      });
    }
  }, [ffmpegKey]);

  // ---------- hand-off from the Start screen ----------

  useEffect(() => {
    if (!loaded || !handoff || handoff.recipeId !== recipe.id) return;
    // The wizard's answers on top of the tool's defaults, so nothing remembered from an
    // earlier session changes what the answers mean.
    // Wizard and presets set the options; a tool suggested by Inspect keeps the remembered ones.
    if (Object.keys(handoff.options).length || handoff.title !== "Suggested by Inspect") setChosen({ ...handoff.options });
    setExplained({ title: handoff.title, reasons: handoff.reasons });
    setPickedPreset(handoff.presetName ? userPresetKey(handoff.presetName) : null);
    setChanges(handoff.changes ?? []);
    setChangesFrom(handoff.changes?.length ? handoff.presetName ?? null : null);
    setChangesCleared(false);
    setRevealTicked((n) => n + 1);
    if (handoff.files.length) {
      // A fresh list for the new files, unless something is converting (its rows stay). Failed
      // files stay too, until the user dismisses them (stage 5d).
      if (!busy) {
        const failed = rowsRef.current.filter((r) => jobByFile.get(r.id)?.status === "failed");
        rowsRef.current = failed;
        setRows(failed);
      }
      void window.spicy.expandPaths(handoff.files, recipe.accepts, expandKind).then(addFiles);
    }
  }, [handoff?.n, loaded]);

  /**
   * Subtitles → Add to a video: SRT files for one video's row (read now for their text encoding; build() stays pure).
   * `videoPath` finds the row inside the update, so a row added in the same drop is found too.
   */
  const addSubtitles = async (videoPath: string, paths: string[]) => {
    const infos = await window.spicy.subtitleFilesInfo(paths);
    setRows((prev) =>
      prev.map((r) => {
        if (r.path.toLowerCase() !== videoPath.toLowerCase()) return r;
        const have = new Set((r.subtitles ?? []).map((s) => s.path.toLowerCase()));
        const added = infos.filter((i) => !have.has(i.path.toLowerCase())).map((i) => newSubtitleFile(stem(r.path), i.path, i));
        return { ...r, subtitles: [...(r.subtitles ?? []), ...added] };
      }),
    );
  };

  const onDrop = async (e: DragEvent) => {
    e.preventDefault();
    setDragging(false);
    const paths = Array.from(e.dataTransfer.files)
      .map((f) => window.spicy.pathForFile(f))
      .filter(Boolean);
    if (!paths.length) return;
    if (!recipe.subtitleInputs) {
      addFiles(await window.spicy.expandPaths(paths, recipe.accepts, expandKind));
      return;
    }
    // SRTs dropped on the page go to the video whose name they start with (Movie.en.srt → Movie.mkv); never searched for.
    const srts = paths.filter((p) => /\.srt$/i.test(p));
    const others = paths.filter((p) => !/\.srt$/i.test(p));
    let added: string[] = [];
    if (others.length) {
      const res = await window.spicy.expandPaths(others, recipe.accepts, expandKind);
      addFiles(res);
      added = res?.files ?? [];
    }
    if (!srts.length) return;
    const { matched, unmatched } = matchSubtitlesToVideos([...rowsRef.current.map((r) => r.path), ...added], srts);
    for (const [video, list] of matched) await addSubtitles(video, list);
    if (unmatched.length) {
      const names = unmatched.map(basename);
      setNotice({
        kind: "warning",
        text: `No video in the list starts with the name of ${names.length === 1 ? names[0] : `${names.length} SRT files (${names.join(", ")})`}. Drop ${names.length === 1 ? "it" : "them"} on the video's row instead.`,
      });
    }
  };

  // ---------- actions ----------

  /** A preset or card was opened: scroll its first ticked choice into view, inside the settings box only (docs/28 #5). */
  const settingsBody = useRef<HTMLDivElement>(null);
  const [revealTicked, setRevealTicked] = useState(0);
  const [revealNumber, setRevealNumber] = useState(0);
  /** Scrolls the settings just enough to show this item. */
  const reveal = (selector: string) => {
    // After the tab it is on is shown.
    const t = setTimeout(() => {
      const body = settingsBody.current;
      const item = body?.querySelector(selector);
      if (!body || !item) return;
      const b = body.getBoundingClientRect();
      const r = item.getBoundingClientRect();
      if (r.bottom > b.bottom) body.scrollTop += r.bottom - b.bottom + 10;
      else if (r.top < b.top) body.scrollTop -= b.top - r.top + 10;
    }, 80);
    return () => clearTimeout(t);
  };
  useEffect(() => (revealTicked && multi ? reveal(".multi-item.selected") : undefined), [revealTicked]);
  // Clicking Custom opens its number under Quality: in a small window that is below the edge (docs/34).
  useEffect(() => (revealNumber ? reveal(".option-row-under") : undefined), [revealNumber]);

  const setOption = (id: string, value: OptionValue) => {
    setChosen((c) => applyChange(recipe, encoderOk(c.encoder) ? c : { ...c, encoder: "cpu" }, id, value));
    if (recipe.options.some((o) => o.type === "number" && o.overrides?.option === id && o.overrides.value === value)) setRevealNumber((n) => n + 1);
    // A per-file track choice answered the old rule; a new rule asks again.
    if (id === "audio" || id === "audioPick") setRows((prev) => prev.map((r) => (r.fileOptions?.audioTracks ? { ...r, fileOptions: { ...r.fileOptions, audioTracks: undefined } } : r)));
    if (id === "subtitles" || id === "container")
      setRows((prev) => prev.map((r) => (r.fileOptions?.subtitleTracks ? { ...r, fileOptions: { ...r.fileOptions, subtitleTracks: undefined } } : r)));
  };

  const setFileChoice = (rowId: string, kind: "audioTracks" | "subtitleTracks", tracks: number[] | undefined) =>
    setRows((prev) => prev.map((r) => (r.id === rowId ? { ...r, fileOptions: { ...r.fileOptions, [kind]: tracks } } : r)));

  /** A card with advanced changes runs only once its final command is confirmed (and again when it changes). */
  const confirmChanges = async (): Promise<boolean> => {
    if (!changes.length || (await window.spicy.cardTrusted(recipe.id, effective, changes))) return true;
    const base = cardBaseArgs(recipe, effective);
    const command = base ? commandLine("ffmpeg", [...applyToArgs(base.args, changes).result, "{output}"]) : changes.map(describeChange).join("\n");
    const ok = await new Promise<boolean>((resolve) => setAskTrust({ command, resolve }));
    setAskTrust(null);
    if (!ok) return false;
    await window.spicy.cardTrust(recipe.id, effective, changes);
    return true;
  };

  const start = async () => {
    setNotice(null);
    // Stencil (docs/27 #7): Start is never a dead button; with no folder chosen it asks where to save, then makes it.
    let toRun = runnable;
    if (makesFromNothing && rows.length === 0) {
      const row = await chooseSaveFolder();
      if (!row) return;
      toRun = [row];
    }
    if (beforeStart && !(await beforeStart())) return;
    if (!(await confirmChanges())) return;
    setCompareOpen(false);
    const files = toRun.map((r) => ({ fileId: r.id, path: r.path, probe: r.probe, fileOptions: r.fileOptions, second: r.second, subtitles: r.subtitles, root: r.root }));
    const res = await window.spicy.queueStart({ recipeId: recipe.id, options: effective, output, files, ...(changes.length ? { changes } : {}) });
    if (!res.ok) setNotice({ text: res.message, kind: res.fix ? "warning" : "error", fix: res.fix });
    else if (res.skipped && res.added === 0) setNotice({ text: "Everything here is already done, so there was nothing to do.", kind: "info" });
    else if (res.skipped) setNotice({ text: `${res.skipped} file${res.skipped > 1 ? "s were" : " was"} already done.`, kind: "info" });
  };

  // ---------- Sample (docs/11) ----------

  const sampling = sample.running !== null;
  /** Why this file can't be sampled right now, or null. */
  const sampleBlock = (row: FileRow | undefined): string | null => {
    if (!row) return "Add a video first.";
    if (!ffmpegReady) return "FFmpeg is not set up. Open Settings.";
    if (busy) return "Wait for the batch to finish, then sample.";
    if (sampling) return "A sample is being made.";
    if (row.probing) return "Reading the file…";
    if (row.probeError || !row.probe) return "This file can't be read.";
    if (!row.probe.video) return "Sample shows pictures; this file has no video.";
    if (row.probe.video.frames === 1 || !(row.probe.durationSec && row.probe.durationSec > 0)) return "This file is a single picture, not a video.";
    if (specs.get(row.id)?.needs?.length) return "Choose tracks for this file first (the orange menu on its row).";
    return null;
  };
  /** The Sample button samples the first file (its tip names it); ⋮ → Sample this file for others. */
  const sampleRow = rows.find((r) => r.probe?.video && !r.probeError) ?? rows[0];
  const startSample = async (row: FileRow, another?: Letter[]) => {
    setNotice(null);
    if (!(await confirmChanges())) return;
    const res = await window.spicy.sampleStart({
      recipeId: recipe.id,
      options: effective,
      preset: ownPreset,
      ...(changes.length ? { changes } : {}),
      file: { fileId: row.id, path: row.path, probe: row.probe, fileOptions: row.fileOptions },
      ...(another ? { another } : {}),
    });
    if (!res.ok) setNotice({ text: res.message, kind: res.fix ? "warning" : "error", fix: res.fix });
  };
  const sampleAnother = (letters: Letter[]) => {
    const row = rows.find((r) => r.id === sample.fileId);
    if (!row) setNotice({ text: "That file is no longer in the list.", kind: "error" });
    else void startSample(row, letters);
  };
  /** Back into Compare without a new sample (decision 14). */
  const reopenCompare = () => {
    if (!sample.samples.length) return;
    if (picks.some((p) => p !== "file" && !sample.samples.some((s) => s.letter === p))) {
      const letters = sample.samples.map((s) => s.letter);
      setPicks(letters.length > 1 ? [letters[0], letters[1]] : ["file", letters[0]]);
    }
    setCompareOpen(true);
  };

  const removeRow = (id: string) => {
    setRows((prev) => prev.filter((r) => r.id !== id));
    void window.spicy.queueClearFinished([id]);
  };

  const clearList = () => {
    const removable = rows.filter((r) => {
      const s = jobByFile.get(r.id)?.status;
      return s !== "waiting" && s !== "running";
    });
    setRows((prev) => prev.filter((r) => !removable.includes(r)));
    void window.spicy.queueClearFinished(removable.map((r) => r.id));
    setNotice(null);
  };

  const cancelAll = () => {
    if (!confirmCancel) {
      setConfirmCancel(true);
      setTimeout(() => setConfirmCancel(false), 3000);
      return;
    }
    setConfirmCancel(false);
    void window.spicy.queueCancelAll();
  };

  const showCommand = (row: FileRow) => {
    const job = jobByFile.get(row.id);
    const planned = multi ? specsFor(row).filter((s) => !s.nothing) : [];
    const outs = outsFor(row.path, planned);
    let text = multi ? planned.map((s, i) => commandLine("ffmpeg", fullArgs(s.args, partialPath(outs[i])))).join("\n\n") : job?.command;
    if (!text && !multi) {
      const list = specsFor(row);
      text = commandLine("ffmpeg", fullArgs((list[0] ?? NO_JOB).args, partialPath(outsFor(row.path, list.length ? list : [NO_JOB])[0])));
    }
    setModal({
      title: planned.length > 1 ? `${planned.length} FFmpeg commands` : "FFmpeg command",
      text: text ?? "",
      note: "The app writes to a .partial file and renames it only when FFmpeg finishes successfully.",
      // A tool is one command: with several, none can be saved as a tool from here.
      actions: onSaveAsTool && text && planned.length <= 1 ? (
        <button
          className="btn btn-outline"
          onClick={() => {
            setModal(null);
            onSaveAsTool(text!);
          }}
          title="Start a tool of your own from this command (Command Builder)"
        >
          <Icon name="star" size={16} /> Save as my tool
        </button>
      ) : undefined,
    });
  };

  const showLog = async (row: FileRow) => {
    const job = jobByFile.get(row.id);
    if (!job) return;
    const all = multi ? queue.jobs.filter((j) => j.fileId === row.id) : [job];
    const logs = await Promise.all(all.map(async (j) => (all.length > 1 ? `=== ${j.label ?? basename(j.outputPath)} ===\n` : "") + (await window.spicy.queueLog(j.id))));
    setModal({ title: `Log · ${row.name}`, text: logs.join("\n\n") });
  };

  // Close the row menu on any outside click.
  useEffect(() => {
    if (!menuFor) return;
    const close = () => setMenuFor(null);
    window.addEventListener("mousedown", close);
    return () => window.removeEventListener("mousedown", close);
  }, [menuFor]);

  // ---------- derived display values ----------

  const totalBytes = rows.reduce((s, r) => s + (r.probe?.sizeBytes ?? 0), 0);
  const previewRow = rows.find((r) => jobByFile.get(r.id)?.status === "running") ?? rows[0];
  const orNone = (list: JobSpec[]) => (list.length ? list : [NO_JOB]);
  const previewSpecs = orNone(previewRow ? specsFor(previewRow) : buildWithChanges(recipe, { path: "C:\\video.mkv" }, options, null, changes));
  const previewSpec = previewSpecs[0];
  const inFolder = (name: string) => (previewSpec.output.subfolder ? `${previewSpec.output.subfolder}\\${name}` : name);
  /** Tick boxes: how many files each recording makes, and their names ("3 files: Voice Effects\\line_Android.mp3, …"). */
  const severalNames = () => {
    if (noneTicked) return multi!.none;
    const row = rows.find((r) => !specs.get(r.id)?.nothing) ?? rows[0];
    const list = row ? specsFor(row) : buildWithChanges(recipe, { path: "C:\\NAME.mp3" }, options, null, changes);
    const names = outsFor(row?.path ?? "C:\\NAME.mp3", list).map(basename);
    const folder = list[0]?.output.subfolder ? `${list[0].output.subfolder}\\` : "";
    const text = `${names.length > 1 ? `${names.length} files${rows.length > 1 ? " each" : ""}: ` : ""}${folder}${names.join(", ")}`;
    return row ? text : text.replace(/NAME/g, "<file name>");
  };
  const outputName = multi ? severalNames() : previewRow
    ? inFolder(basename(jobByFile.get(previewRow.id)?.outputPath ?? outsFor(previewRow.path, previewSpecs)[0]))
    : previewSpec.output.ext
      ? inFolder(basename(outsFor("C:\\NAME.mkv", previewSpecs)[0]).replace("NAME", "<file name>"))
      : "(depends on the file)";

  const defaultPattern = recipe.defaultPattern ?? DEFAULT_OUTPUT.pattern;
  /** Advanced → File name: what a pattern names the first file ("My file" with none), with the current settings. */
  const namesWith = (pattern: string): string[] => {
    const path = rows[0]?.path ?? `C:\\My file${frameFolders ? "" : multi ? ".mp3" : ".mkv"}`;
    // With nothing ticked, the tool's own first choice stands in.
    const o = noneTicked ? { ...options, [multi!.id]: multi!.default } : options;
    const make = (probe: ProbeInfo | null) => buildWithChanges(recipe, { path, fileOptions: rows[0]?.fileOptions, second: rows[0]?.second, subtitles: rows[0]?.subtitles, root: rows[0]?.root }, o, probe, changes);
    let list = make(rows[0]?.probe ?? null);
    // Save subtitles makes nothing until a file's tracks are known: a file with one text subtitle stands in.
    if (!list.length) list = make(EXAMPLE_PROBE);
    return outsFor(path, orNone(list), pattern).map(basename);
  };

  /** The first "Save to" choice says the folder this tool makes, if it makes one (docs/29 #2). */
  const sameText = () => {
    // Files the tool skips have no folder of their own to tell.
    const made = rows.flatMap((r) => {
      const s = specs.get(r.id);
      return s && !s.nothing ? [{ path: r.path, ...s.output }] : [];
    });
    if (made.length) return sameFolderText(made);
    const path = `C:\\${NO_FILE}${frameFolders ? "" : ".mkv"}`;
    const o = noneTicked ? { ...options, [multi!.id]: multi!.default } : options;
    return sameFolderText(buildWithChanges(recipe, { path }, o, null, changes).map((s) => ({ path, ...s.output })));
  };
  const saveToSame = sameText();

  const shown = visibleOptions(recipe, options);
  const mainOptions = shown.filter((o) => !o.advanced);
  const advancedOptions = shown.filter((o) => o.advanced);
  const ctx: FieldContext = {
    gpus,
    audioTracks: batchTracks(rows, "audio"),
    subtitleTracks: batchTracks(rows, "subtitle"),
    surroundAudio: rows.some((r) => r.probe?.audio.some((t) => (t.channels ?? 0) > 2)),
    probes: rows.flatMap((r) => (r.probe ? [r.probe] : [])),
  };
  /** A warning's "Use …" button: sets its options for the whole tool, like choosing them by hand. */
  /**
   * A "Use …" button: sets its options for the whole tool, like choosing them by hand; or sets one
   * row of the command (a card's or pasted command's advanced change), like editing that row.
   */
  const applyFix = (fix: NonNullable<Notice["fix"]>) => {
    for (const [id, value] of Object.entries(fix.set ?? {})) setOption(id, value);
    const row = fix.row;
    if (row) {
      setChanges((prev) => {
        const same = (c: RowChange) => c.op === "set" && c.option === row.option && (c.occurrence ?? 0) === (row.occurrence ?? 0);
        const set: RowChange = { op: "set", option: row.option, occurrence: row.occurrence, value: row.value };
        return prev.some(same) ? prev.map((c) => (same(c) ? set : c)) : [...prev, set];
      });
    }
    setNotice(null);
  };
  const enc = options.encoder as EncoderId;
  const qName = { cpu: "CRF", nvenc: "CQ", amf: "QP", qsv: "Quality" }[enc];

  return (
    <div className="tool-screen">
      {/* The page title always comes first, in the same place on every page. */}
      {!inSection && (
        <div className="page-heading">
          <span className="page-heading-icon">
            <Icon name={icon} size={34} />
          </span>
          <h1>{title}</h1>
          {badge && <span className="custom-badge">{badge}</span>}
          <span className="page-heading-divider" />
          <span className="page-heading-sub">{subtitle}</span>
        </div>
      )}
      {headerActions && <div className="tool-toolbar">{headerActions}</div>}
      {inSection ? (
        // docs/27 #5: one row of the same height on every tab of a section (Back, the tool's line, its secondary
        // button), so the file and settings boxes below never move when switching tabs.
        <div className="tool-intro">
          {back && (
            <button className="btn btn-ghost btn-small clips-link-btn tool-intro-back" onClick={back.go}>
              ← Back to {back.label}
            </button>
          )}
          {/* docs/27 A: this tab's own line (a hidden tool without one says its summary instead). */}
          <p className="page-tagline tool-intro-line" title={recipe.tagline ?? recipe.summary}>
            {recipe.tagline ?? recipe.summary}
          </p>
          {secondaryAction && (!secondaryAction.show || secondaryAction.show(options)) && (
            <button className="btn btn-outline btn-small tool-intro-action" onClick={() => secondaryAction.run(options)} disabled={!!secondaryAction.disabled?.(options)} title={secondaryAction.disabled?.(options) ?? secondaryAction.title}>
              {secondaryAction.label}
            </button>
          )}
        </div>
      ) : (
        recipe.tagline && <p className="page-tagline">{recipe.tagline}</p>
      )}
      {onOpenChangeFileType && (
        <p className="page-tagline tool-aside">
          Only need a different file type?{" "}
          <button className="tool-aside-link" onClick={onOpenChangeFileType}>
            Change file type
          </button>{" "}
          keeps the picture as it is.
        </p>
      )}
      {!inSection && secondaryAction && (!secondaryAction.show || secondaryAction.show(options)) && (
        <div className="tool-secondary">
          <button className="btn btn-outline btn-small" onClick={() => secondaryAction.run(options)} title={secondaryAction.title}>
            {secondaryAction.label}
          </button>
          {secondaryAction.hint && <span className="tool-secondary-hint">{secondaryAction.hint}</span>}
        </div>
      )}

      {compareOpen && sample.compare ? (
        <ComparePanel
          key={compareOpening}
          view={sample}
          kind={compareKind}
          onKind={chooseKind}
          picks={picks}
          onPicks={setPicks}
          onBack={() => setCompareOpen(false)}
          onAnother={sampleAnother}
          onRemove={(l) => void window.spicy.sampleRemove(l)}
          busy={busy || sampling}
        />
      ) : (
      <div className="tool-columns">
        {/* ---------- Files ---------- */}
        <section
          className={`panel bracketed files-panel${dragging ? " drag-over" : ""}`}
          onDragOver={(e) => {
            e.preventDefault();
            setDragging(true);
          }}
          onDragLeave={(e) => {
            if (!e.currentTarget.contains(e.relatedTarget as Node)) setDragging(false);
          }}
          onDrop={onDrop}
        >
          <div className="panel-header">
            <h2>
              {rows.length} {frameFolders ? "folder" : "file"}{rows.length === 1 ? "" : "s"}
              {totalBytes > 0 && <span className="muted-strong"><span className="files-size-dot"> · </span>{formatBytes(totalBytes)}</span>}
            </h2>
            <div className="header-actions">
              {/* Its place is always kept, so nothing moves when it appears (docs/29 #3). */}
              <button className={`btn btn-outline${rows.length > 0 && !busy ? "" : " btn-kept-place"}`} onClick={clearList} disabled={rows.length === 0 || busy}>
                Clear list
              </button>
              {makesFromNothing ? (
                <button className="btn btn-accent-outline" onClick={() => void chooseSaveFolder()} disabled={!ffmpegReady || busy}>
                  <Icon name="folder" /> {rows.length ? "Change folder" : "Choose where to save"}
                </button>
              ) : (
                <>
                  {!frameFolders && (
                    <button className="btn btn-accent-outline" onClick={async () => addFiles(await window.spicy.pickFiles(recipe.accepts))} disabled={!ffmpegReady}>
                      <Icon name="fileAdd" /> Add files
                    </button>
                  )}
                  <button className={`btn ${frameFolders ? "btn-accent-outline" : "btn-outline"}`} onClick={async () => addFiles(await window.spicy.pickFolder(recipe.accepts, expandKind))} disabled={!ffmpegReady}>
                    <Icon name="folder" /> {folderText ? folderText.button : "Add folder"}
                  </button>
                </>
              )}
            </div>
          </div>

          <div className="file-list">
            {rows.length === 0 ? (
              <div className="drop-zone">
                <Icon name={makesFromNothing ? "folder" : "download"} size={40} />
                {makesFromNothing ? (
                  <>
                    <p>Nothing to add: this tool makes the file from scratch</p>
                    <p className="muted">Choose where to save it, check the preview, then press Start.</p>
                  </>
                ) : folderText ? (
                  <>
                    <p>{folderText.drop}</p>
                    <p className="muted">{folderText.hint}</p>
                  </>
                ) : (
                  <>
                    <p>Drop files or a folder here</p>
                    <p className="muted">or use Add files / Add folder</p>
                  </>
                )}
              </div>
            ) : (
              <>
                {rows.map((row) => (
                  <FileRowView
                    key={row.id}
                    row={row}
                    job={jobByFile.get(row.id)}
                    cantRead={cantRead(row)}
                    onTryAgain={async (jobId) => {
                      const res = await window.spicy.queueTryAgain(jobId);
                      setNotice(res.ok ? null : { text: res.message, kind: "error" });
                    }}
                    spec={specs.get(row.id)}
                    toMake={multi && !busy ? toMake.get(row.id)?.filter((s) => !s.nothing).map((s) => s.label ?? "") : undefined}
                    sampling={sample.running?.fileId === row.id ? sample.running : null}
                    onSample={isShrink ? () => void startSample(row) : undefined}
                    onCompareSamples={isShrink && sample.fileId === row.id && sample.samples.length > 0 && !sampling ? reopenCompare : undefined}
                    sampleBlocked={isShrink ? sampleBlock(row) : null}
                    warnings={row.probe && !cantRead(row) ? rowWarnings(row, specs.get(row.id)!, isShrink) : []}
                    notices={row.probe && !cantRead(row) ? [...(specs.get(row.id)?.notices ?? []), ...rowInfos(row, isShrink)] : []}
                    onFix={locked ? undefined : applyFix}
                    second={recipe.second}
                    onSecond={async () => {
                      const picked = await window.spicy.pickSecondFile(recipe.second?.accepts ?? []);
                      if (picked) setRows((prev) => prev.map((r) => (r.id === row.id ? { ...r, second: picked } : r)));
                    }}
                    onSecondPath={(picked) => setRows((prev) => prev.map((r) => (r.id === row.id ? { ...r, second: picked } : r)))}
                    subtitleInputs={recipe.subtitleInputs}
                    onSubtitles={(subs) => setRows((prev) => prev.map((r) => (r.id === row.id ? { ...r, subtitles: subs } : r)))}
                    onAddSubtitles={async () => {
                      const picked = await window.spicy.pickSubtitleFiles();
                      if (picked?.length) await addSubtitles(row.path, picked);
                    }}
                    onSubtitlePaths={(paths) => void addSubtitles(row.path, paths)}
                    showSaving={isShrink}
                    onFileChoice={(kind, tracks) => setFileChoice(row.id, kind, tracks)}
                    menuOpen={menuFor === row.id}
                    onMenu={() => setMenuFor(menuFor === row.id ? null : row.id)}
                    onRemove={() => removeRow(row.id)}
                    onCancel={(jobId) => {
                      // Tick boxes: "Cancel this file" cancels everything still to be made from it, the waiting ones first.
                      const mine = multi ? queue.jobs.filter((j) => j.fileId === row.id) : [];
                      const ids = [...mine.filter((j) => j.status === "waiting"), ...mine.filter((j) => j.status === "running")].map((j) => j.id);
                      for (const id of ids.length ? ids : [jobId]) void window.spicy.queueCancelJob(id);
                    }}
                    onOpenFolder={(p) => void window.spicy.showInFolder(p)}
                    onShowCommand={() => showCommand(row)}
                    onShowLog={() => void showLog(row)}
                    onShowError={(job) =>
                      setModal({
                        title: `Why ${row.name} failed`,
                        text: job.errorTail || job.message || "",
                        note: job.message ?? undefined,
                        actions: <CopyFailureButton job={job} toolName={recipe.shortName ?? recipe.name} notes={customNotes ?? null} custom={isCustom} />,
                      })
                    }
                    failureBox={isCustom ? <CopyFailureButton job={jobByFile.get(row.id) ?? null} toolName={recipe.shortName ?? recipe.name} notes={customNotes ?? null} custom /> : null}
                  />
                ))}
                <div className="drop-hint">
                  <Icon name="download" /> Drop files anywhere in this list
                </div>
              </>
            )}
          </div>
        </section>

        {/* ---------- Settings ---------- */}
        <section className="panel bracketed settings-panel">
          <div className="panel-header">
            <h2>
              <Icon name="gear" /> Conversion settings
            </h2>
            {locked && (
              <span className="locked-note">
                <Icon name="lock" size={16} /> Locked while converting
              </span>
            )}
          </div>
          <div className="settings-body" ref={settingsBody}>
            {explained && (
              <div className="wizard-note">
                <div className="wizard-note-head">
                  <strong>
                    <Icon name="check" size={16} /> {explained.title}
                  </strong>
                  <button className="icon-button" title="Hide" onClick={() => setExplained(null)}>
                    ×
                  </button>
                </div>
                <ul>
                  {explained.reasons.map((r) => (
                    <li key={r}>{r}</li>
                  ))}
                </ul>
                <p className="muted">{makesFromNothing ? "Choose where to save it, then press Start." : rows.length ? "Check the files on the left, then press Start." : "Add your files on the left, then press Start."}</p>
              </div>
            )}
            {recipe.options.length > 0 && (
              <PresetPicker
                recipe={recipe}
                builtIn={!isCustom}
                chosen={effective}
                gpus={gpus ?? []}
                disabled={locked}
                picked={pickedPreset}
                onPick={setPickedPreset}
                onOwnPreset={setOwnPreset}
                changes={changes}
                onApply={(opts, note, presetChanges, presetName) => {
                  setChosen(opts);
                  setNotice(note ? { text: note, kind: "info" } : null);
                  // A preset brings its own advanced changes (or none).
                  setChanges(presetChanges);
                  setChangesFrom(presetChanges.length ? presetName : null);
                  setChangesCleared(false);
                  setRevealTicked((n) => n + 1);
                }}
              />
            )}
            {changes.length > 0 && (
              <div className="advanced-changes" role="status">
                <span className="advanced-changes-count">{EDITOR_TEXT.toolScreen.count(changes.length)}</span>
                <span className="advanced-changes-list" title={changes.map(describeChange).join("\n")}>
                  {changesFrom ? EDITOR_TEXT.toolScreen.from(changesFrom) : ""}
                  {changes.map(describeChange).join(" · ")}
                </span>
                <button
                  className="btn btn-ghost"
                  disabled={locked}
                  onClick={() => {
                    setChanges([]);
                    setChangesCleared(true);
                  }}
                  title={EDITOR_TEXT.toolScreen.runWithoutTitle}
                >
                  {EDITOR_TEXT.toolScreen.runWithout}
                </button>
              </div>
            )}
            {changesCleared && changes.length === 0 && (
              <p className="option-note">{EDITOR_TEXT.toolScreen.runningWithout(changesFrom)}</p>
            )}
            {/* Every tool keeps its own last choices (not a preset; presets are saved on purpose). */}
            <p className="remember-note">Remembers your last settings.</p>
            {/* In a section the tab's line above already says it (docs/27 A): nothing said twice. */}
            {!isShrink && !inSection && <p className="tool-summary">{recipe.summary}</p>}
            {mainOptions.map((o) => {
              const number = numberUnder(recipe, options, o);
              return (
                <Fragment key={o.id}>
                  <OptionField option={o} values={options} disabled={locked} ctx={ctx} onChange={setOption} />
                  {number && <OptionField option={number} values={options} disabled={locked} ctx={ctx} onChange={setOption} under />}
                </Fragment>
              );
            })}

            <button className="advanced-toggle" onClick={() => setShowAdvanced((v) => !v)} aria-expanded={showAdvanced}>
              <Icon name="chevron" className={showAdvanced ? "rot90" : ""} /> More options
            </button>
            {showAdvanced && (
              <div className="advanced">
                {advancedOptions.map((o) => (
                  <OptionField key={o.id} option={o} values={options} disabled={locked} ctx={ctx} onChange={setOption} />
                ))}
                <FileNameField pattern={output.pattern} defaultPattern={defaultPattern} disabled={locked} names={namesWith} onChange={(pattern) => setOutput({ ...output, pattern })} />
                <div className="option-row">
                  <label className="option-label" htmlFor="opt-collision">
                    If the output exists
                  </label>
                  <div className="option-control">
                    <select
                      id="opt-collision"
                      className="select"
                      value={output.collision}
                      disabled={locked}
                      onChange={(e) => setOutput({ ...output, collision: e.target.value as OutputSettings["collision"] })}
                    >
                      <option value="skip">Skip the file</option>
                      <option value="number">Add a number</option>
                    </select>
                  </div>
                </div>
              </div>
            )}

            {recipe.id === "deck-slice-keys" && (
              <DeckPreview profile={deckProfile(String(options.profile))} frame={previewRow?.thumb ?? null} />
            )}
            {recipe.id === "deck-stencil" && (
              <DeckPreview profile={deckProfile(String(options.profile))} frame={null} style={String(options.style) as "mask" | "white" | "template"} />
            )}
            {isShrink && (
              <div className="summary-chip">
                <Icon name="film" /> {options.container === "mkv" ? "MKV" : "MP4"} · Same resolution · HEVC
                {enc !== "cpu" ? ` (${ENCODER_LABEL[enc]})` : ""} · {qName} {String(options.quality_number)}
              </div>
            )}
          </div>
        </section>
      </div>
      )}

      {/* ---------- Output bar (hidden while comparing: not needed there, docs/11) ---------- */}
      {!compareOpen && (
      <section className="panel output-bar">
        <Icon name="folder" />
        <label className="bar-label" htmlFor="save-to">
          Save to:
        </label>
        <select
          id="save-to"
          className={`select${output.destination === "same" ? " save-to-same" : ""}`}
          value={output.destination}
          disabled={locked}
          title={output.destination === "same" ? saveToSame : undefined}
          onChange={async (e) => {
            const d = e.target.value as OutputSettings["destination"];
            if (d === "folder" && !output.folder) {
              const folder = await window.spicy.pickOutputFolder();
              if (!folder) return;
              setOutput({ ...output, destination: d, folder });
            } else setOutput({ ...output, destination: d });
          }}
        >
          <option value="same">{saveToSame}</option>
          <option value="subfolder">Subfolder beside your files</option>
          <option value="folder">One folder for everything</option>
        </select>
        {output.destination === "subfolder" && (
          <input
            className="input input-short"
            value={output.subfolder}
            disabled={locked}
            aria-label="Subfolder name"
            onChange={(e) => setOutput({ ...output, subfolder: e.target.value })}
          />
        )}
        {output.destination === "folder" && (
          <button
            className="btn btn-outline btn-path"
            disabled={locked}
            title={output.folder}
            onClick={async () => {
              const folder = await window.spicy.pickOutputFolder();
              if (folder) setOutput({ ...output, folder });
            }}
          >
            {output.folder || "Choose…"}
          </button>
        )}
        <span className="bar-divider" />
        <span className="bar-label">Output file name:</span>
        <span className="output-name" title={outputName}>
          {outputName}
        </span>
        <span className="bar-divider" />
        <span className="originals-ok">
          <Icon name="shield" /> Originals preserved
        </span>
      </section>
      )}

      {notice && (
        <div className={`notice-bar ${notice.kind}`}>
          {notice.kind === "warning" && <Icon name="warn" size={14} />} {notice.text}
          {notice.fix && !locked && (
            <>
              <button className="btn btn-outline btn-small notice-fix" onClick={() => applyFix(notice.fix!)}>
                {notice.fix.label}
              </button>
              <span className="notice-recommended">(recommended)</span>
            </>
          )}
        </div>
      )}

      {/* ---------- Batch bar ---------- */}
      <BatchBar
        recipeId={recipe.id}
        sample={
          isShrink
            ? {
                view: sample,
                fileName: sampleRow?.name ?? null,
                blocked: sampleBlock(sampleRow),
                onSample: () => sampleRow && void startSample(sampleRow),
                onCancel: () => void window.spicy.sampleCancel(),
                // Only while the sampled file is still in the list (its samples are kept until another file is sampled).
                onCompare: sample.samples.length > 0 && !compareOpen && rows.some((r) => r.id === sample.fileId) ? reopenCompare : undefined,
              }
            : undefined
        }
        showSaving={isShrink}
        queue={queue}
        rowsCount={rows.length}
        itemWord={frameFolders ? "folder" : "file"}
        emptyHint={makesFromNothing ? "Check the preview, then press Start: it asks where to save." : `Add ${frameFolders ? "folders" : "files"}, check the settings, then press Start.`}
        totalBytes={totalBytes}
        runnableCount={runnable.length}
        startCount={multi ? runnable.reduce((n, r) => n + toMake.get(r.id)!.filter((s) => !s.nothing).length, 0) : runnable.length}
        blocked={noneTicked ? multi!.none : null}
        orTick={multi?.noun}
        asksWhereToSave={makesFromNothing && rows.length === 0}
        needChoiceCount={needChoice.length}
        needSubtitles={needChoice.length > 0 && needChoice.every((r) => specs.get(r.id)?.needs?.every((n) => n === "subtitle files"))}
        anyProbing={anyProbing}
        ffmpegReady={ffmpegReady}
        confirmCancel={confirmCancel}
        onStart={start}
        onCancelAll={cancelAll}
        sendToKodi={onSendToKodi ? finishedOutputs(queue, recipe.id) : []}
        onSendToKodi={onSendToKodi}
      />

      {modal && <TextModal title={modal.title} text={modal.text} note={modal.note} actions={modal.actions} onClose={() => setModal(null)} />}
      {askTrust && (
        <ConfirmCommand
          command={askTrust.command}
          intro={EDITOR_TEXT.confirm.cardIntro(recipe.shortName ?? recipe.name, changes.length)}
          onAnswer={askTrust.resolve}
        />
      )}
    </div>
  );
}

/**
 * One status for a file's jobs: the running one, else waiting, else failed; when all are finished,
 * a summary such as "3 SRT files: English, Japanese · 1 picture track skipped".
 */
function combineJobs(jobs: JobState[]): JobState {
  if (jobs.length === 1) return jobs[0];
  const pick = (st: JobState["status"]) => jobs.find((j) => j.status === st);
  const active = pick("running") ?? pick("waiting") ?? pick("failed") ?? pick("cancelled");
  if (active) return active;
  const done = jobs.filter((j) => j.status === "done");
  // "3 SRT files", or just "2 files" when they are of different kinds (a stinger and its WAV).
  const exts = new Set(done.map((j) => (j.outputPath.split(".").pop() ?? "").toUpperCase()));
  const ext = exts.size === 1 ? [...exts][0] : "";
  const labels = done.map((j) => j.label).filter(Boolean);
  const failedChecks = jobs.filter((j) => j.verify && !j.verify.ok);
  const note = [jobs.find((j) => j.note)?.note, failedChecks.length ? `${failedChecks.length} ${failedChecks[0].verify!.failText ?? "failed the check"}` : null]
    .filter(Boolean)
    .join(" · ");
  const summary = [`${done.length} ${ext ? `${ext} ` : ""}file${done.length === 1 ? "" : "s"}${labels.length ? `: ${labels.join(", ")}` : ""}`, note]
    .filter(Boolean)
    .join(" · ");
  return {
    ...jobs[0],
    status: done.length ? "done" : "skipped",
    message: done.length ? summary : jobs[0].message,
    outputSize: done.reduce((a, j) => a + (j.outputSize ?? 0), 0),
  };
}

/** Badges shown before encoding (spec "Warnings the app raises before encoding"). */
function rowWarnings(row: FileRow, spec: JobSpec, isShrink: boolean): string[] {
  const p = row.probe!;
  const w = [...(spec.warnings ?? [])];
  if (isShrink && !p.video) w.push("This file has no video, so Shrink can't use it.");
  return w;
}

/** Shrink's own info notes on a row (docs/10 S17, S18). */
function rowInfos(row: FileRow, isShrink: boolean): Notice[] {
  const p = row.probe!;
  if (!isShrink) return [];
  return [
    ...infoNotice(p.video?.codec === "hevc" ? "Already HEVC: it may shrink less than usual." : null),
    ...infoNotice(p.audio.length === 0 ? "This file has no audio." : null),
  ];
}

// ---------- one file row ----------

interface RowProps {
  row: FileRow;
  /** Shrink: this file's sample being made right now (docs/11). */
  sampling?: SampleView["running"];
  /** Shrink: "Sample this file" in the ⋮ menu, and why it can't be used now. */
  onSample?: () => void;
  sampleBlocked?: string | null;
  /** Back into Compare for this file's samples (decision 14). */
  onCompareSamples?: () => void;
  job: JobState | undefined;
  /** An animated WebP this FFmpeg can't read. */
  cantRead: boolean;
  /** Shrink made it bigger: once more, one step smaller. */
  onTryAgain: (jobId: string) => void;
  spec: JobSpec | undefined;
  /** Tick boxes: the names of what Start still makes from this file ("Android", "Radio"). */
  toMake?: string[];
  warnings: string[];
  /** Notes with a level (info / warning with a fix), docs/10_Notes_and_warnings.md. */
  notices: Notice[];
  /** Applies a warning's fix to the tool's settings; undefined while converting (settings locked). */
  onFix?: (fix: NonNullable<Notice["fix"]>) => void;
  onFileChoice: (kind: "audioTracks" | "subtitleTracks", tracks: number[] | undefined) => void;
  menuOpen: boolean;
  onMenu: () => void;
  onRemove: () => void;
  onCancel: (jobId: string) => void;
  onOpenFolder: (p: string) => void;
  onShowCommand: () => void;
  onShowLog: () => void;
  onShowError: (job: JobState) => void;
  /** My Tools: the failure report shown on the failed row itself. */
  failureBox?: ReactNode;
  /** "pair" tools: what the second file is, and how to pick it. */
  second?: { label: string; accepts: string[] };
  onSecond: () => void;
  /** A second file dropped onto this row (e.g. replacement audio dragged from Explorer). */
  onSecondPath: (path: string) => void;
  /** Subtitles → Add to a video: the row's SRT list, and SRTs picked or dropped on the row. */
  subtitleInputs?: boolean;
  onSubtitles: (subs: SubtitleFile[]) => void;
  onAddSubtitles: () => void;
  onSubtitlePaths: (paths: string[]) => void;
  showSaving: boolean;
}

function FileRowView({ row, cantRead, onTryAgain, sampling, onSample, sampleBlocked, onCompareSamples, job, spec, toMake, warnings, notices, onFix, onFileChoice, menuOpen, onMenu, onRemove, onCancel, onOpenFolder, onShowCommand, onShowLog, onShowError, second, onSecond, onSecondPath, subtitleInputs, onSubtitles, onAddSubtitles, onSubtitlePaths, showSaving, failureBox }: RowProps) {
  const [showDetails, setShowDetails] = useState(false);
  const [secondOver, setSecondOver] = useState(false);
  const canTakeSecond = !!second && (!job || job.status === "failed" || job.status === "cancelled");
  // Pair tools: an audio file dropped on the row is this video's second file. Anything else
  // (another video) falls through to the list, which adds it as a new row.
  const canTakeSubs = !!subtitleInputs && (!job || job.status === "failed" || job.status === "cancelled");
  const rowDrop = canTakeSubs
    ? {
        // SRT files dropped on this row are this video's, whatever their names. Anything else falls through to the list.
        onDragOver: (e: DragEvent) => {
          e.preventDefault();
          setSecondOver(true);
        },
        onDragLeave: (e: DragEvent) => {
          if (!e.currentTarget.contains(e.relatedTarget as Node)) setSecondOver(false);
        },
        onDrop: (e: DragEvent) => {
          setSecondOver(false);
          const paths = Array.from(e.dataTransfer.files).map((f) => window.spicy.pathForFile(f));
          if (!paths.length || !paths.every((p) => /\.srt$/i.test(p))) return;
          e.preventDefault();
          e.stopPropagation();
          onSubtitlePaths(paths);
        },
      }
    : canTakeSecond
    ? {
        onDragOver: (e: DragEvent) => {
          e.preventDefault();
          setSecondOver(true);
        },
        onDragLeave: (e: DragEvent) => {
          if (!e.currentTarget.contains(e.relatedTarget as Node)) setSecondOver(false);
        },
        onDrop: (e: DragEvent) => {
          setSecondOver(false);
          const f = e.dataTransfer.files[0];
          if (!f || e.dataTransfer.files.length !== 1) return;
          const path = window.spicy.pathForFile(f);
          const ext = path.toLowerCase().split(".").pop() ?? "";
          if (!second!.accepts.includes(ext)) return;
          e.preventDefault();
          e.stopPropagation();
          onSecondPath(path);
        },
      }
    : {};
  const status = job?.status;
  const active = status === "waiting" || status === "running";
  /** Shrink made it bigger (docs/35 #4): said on the row, with the next step to try. */
  const bigger = status === "done" && job?.ifBigger ? biggerText(job.inputSize, job.outputSize) : null;
  const again = job?.tryAgain ? TRY_AGAIN : TRY_BY_HAND;
  const p = row.probe;
  const meta = p
    ? [
        p.video?.width && p.video.height ? `${p.video.width}×${p.video.height}` : null,
        p.video?.codec?.toUpperCase(),
        p.audio.length ? `${p.audio.length} audio` : null,
        p.subtitles.length ? `${p.subtitles.length} subs` : null,
      ]
        .filter(Boolean)
        .join(" · ")
    : "";

  return (
    <div className={`file-row${status === "running" || sampling ? " running" : ""}${secondOver ? " second-over" : ""}`} {...rowDrop}>
      <div className="thumb">
        {row.thumb ? <img src={row.thumb} alt="" /> : <Icon name={isSoundFile(row.path, p) ? "audio" : "film"} size={28} />}
        {p?.durationSec && !isStillPicture(p) ? <span className="thumb-duration">{formatDuration(p.durationSec)}</span> : null}
      </div>

      <div className="file-info">
        <div className="file-name" title={row.path}>
          {row.name}
        </div>
        <div className="file-size">
          {status === "done" ? (
            <>
              {formatBytes(job!.inputSize)} <span className="arrow">→</span> {formatBytes(job!.outputSize)}
            </>
          ) : row.probeError ? (
            <span className="error-text">Can't read this file: {row.probeError}</span>
          ) : row.probing ? (
            "Reading file…"
          ) : (
            `${formatBytes(p?.sizeBytes)}`
          )}
        </div>
        {meta && (
          <div className="file-meta" title={p ? [...p.audio.map((t) => `Audio ${trackLabel(t)}`), ...p.subtitles.map((t) => `Subtitles ${trackLabel(t)}`)].join("\n") : undefined}>
            {meta}
          </div>
        )}
      </div>

      <div className="file-status">
        {sampling ? (
          <SamplingStatus s={sampling} />
        ) : (
          <StatusView job={cantRead ? undefined : job} probing={row.probing} probeError={!!row.probeError || cantRead} nothing={spec?.nothing} toMake={toMake?.length ?? 0} onShowError={onShowError} showSaving={showSaving} />
        )}
        {(status === "done" || status === "skipped") && !!toMake?.length && <span className="done-summary">Start makes {toMake.length} more: {toMake.join(", ")}</span>}
        {job?.verify && <VerifyBadge verify={job.verify} />}
        {status === "running" && job?.live && (
          <button className="details-toggle" onClick={() => setShowDetails((v) => !v)} aria-expanded={showDetails}>
            {showDetails ? "Hide details" : "Show details"}
          </button>
        )}
      </div>

      <div className="row-menu-wrap" onMouseDown={(e) => e.stopPropagation()}>
        <button className="icon-btn" onClick={onMenu} aria-label="More actions">
          <Icon name="dots" />
        </button>
        {menuOpen && (
          <div className="row-menu" onClick={onMenu}>
            {onSample && (
              <button className="row-menu-sample" onClick={onSample} disabled={!!sampleBlocked} title={sampleBlocked ?? "Converts 10 seconds of this file with these settings, with an estimate of the full size. Your file is not changed."}>
                <Icon name="play" size={12} /> Sample this file <span className="row-menu-hint">10 s</span>
              </button>
            )}
            {onCompareSamples && <button onClick={onCompareSamples}>Compare samples</button>}
            {active && <button onClick={() => onCancel(job!.id)}>Cancel this file</button>}
            <button onClick={onRemove} disabled={active}>
              Remove from list
            </button>
            <button onClick={() => onOpenFolder(status === "done" || status === "skipped" ? job!.outputPath : row.path)}>Open folder</button>
            <button onClick={onShowCommand} disabled={!p && !job}>
              Show command
            </button>
            <button onClick={onShowLog} disabled={!job || job.status === "waiting" || job.status === "skipped"}>
              Show log
            </button>
          </div>
        )}
      </div>
      {failureBox && job?.status === "failed" && (
        <div className="failure-box">
          <p className="failure-reason">
            <Icon name="xCircle" size={16} /> {job.message ?? "FFmpeg stopped with an error."}
          </p>
          {job.errorTail && <pre className="failure-tail">{job.errorTail.split(/\r?\n/).slice(-6).join("\n")}</pre>}
          <div className="failure-actions">
            {failureBox}
            <button className="btn btn-ghost" onClick={onShowCommand}>
              Show command
            </button>
            <button className="btn btn-ghost" onClick={onShowLog}>
              Show log
            </button>
          </div>
        </div>
      )}
      {(extrasVisible(p, status, spec, row, warnings, notices) || ((second || subtitleInputs) && (!status || status === "failed" || status === "cancelled"))) && <div className="row-extras">
        {subtitleInputs && (row.subtitles?.length || !status || status === "failed" || status === "cancelled") ? (
          <SubtitleList subs={row.subtitles ?? []} editable={canTakeSubs} onChange={onSubtitles} onAdd={onAddSubtitles} />
        ) : null}
        {second && (!status || status === "failed" || status === "cancelled") && (
          <div className="choice-line">
            <span className="choice-kind">{second.label}</span>
            <button className={`btn btn-outline btn-small second-file${row.second ? "" : " needs"}`} onClick={onSecond} title={row.second}>
              {row.second ? basename(row.second) : "Choose file…"}
            </button>
            <span className="choice-reason">{row.second ? "Drop another audio file on this row to change it" : "or drop an audio file on this row"}</span>
          </div>
        )}
        {p && (!status || status === "failed" || status === "cancelled") && (
          <div className="choices">
            {(spec?.choices?.audio || spec?.needs?.includes("audio") || row.fileOptions?.audioTracks) && (
              <ChoiceLine
                kind="audio"
                tracks={p.audio}
                value={row.fileOptions?.audioTracks}
                auto={spec?.needs?.includes("audio") ? undefined : spec?.choices?.audio}
                onChange={(t) => onFileChoice("audioTracks", t)}
              />
            )}
            {(spec?.choices?.subtitles || spec?.needs?.includes("subtitles") || row.fileOptions?.subtitleTracks) && (
              <ChoiceLine
                kind="subtitle"
                tracks={p.subtitles}
                value={row.fileOptions?.subtitleTracks}
                auto={spec?.needs?.includes("subtitles") ? undefined : spec?.choices?.subtitles}
                onChange={(t) => onFileChoice("subtitleTracks", t)}
              />
            )}
          </div>
        )}
        {(warnings.length > 0 || notices.length > 0) && status !== "done" && status !== "skipped" && (
          <div className="badges">
            {notices
              .filter((n) => n.level === "warning")
              .map((n) => (
                <span key={n.text} className="badge-warn notice-warning">
                  {/* Icon, text and ⓘ stay together; only a "Use …" button may wrap below. */}
                  <span className="notice-line">
                    <Icon name="warn" size={14} />
                    <span>
                      {n.text}
                      {n.detail && (
                        <span className="notice-detail" title={n.detail} tabIndex={0} aria-label={n.detail}>
                          ⓘ
                        </span>
                      )}
                    </span>
                  </span>
                  {n.fix && onFix && (
                    <>
                      <button className="btn btn-outline btn-small notice-fix" onClick={() => onFix(n.fix!)}>
                        {n.fix.label}
                      </button>
                      <span className="notice-recommended">(recommended)</span>
                    </>
                  )}
                </span>
              ))}
            {warnings.map((w) => (
              <span key={w} className="badge-warn">
                <Icon name="warn" size={14} /> {w}
              </span>
            ))}
            {notices
              .filter((n) => n.level === "info")
              .map((n) => (
                <span key={n.text} className="badge-info">
                  <Icon name="info" size={14} /> {n.text}
                  {n.detail && (
                    <span className="notice-detail" title={n.detail} tabIndex={0} aria-label={n.detail}>
                      ⓘ
                    </span>
                  )}
                </span>
              ))}
          </div>
        )}
      </div>}
      {cantRead && (
        <div className="row-extras">
          <span className="badge-warn notice-warning">
            <span className="notice-line">
              <Icon name="warn" size={14} />
              <span>{CANT_READ_WEBP}</span>
            </span>
            <NewerFfmpeg />
          </span>
        </div>
      )}
      {bigger && (
        <div className="row-extras">
          <span className="badge-warn notice-warning">
            <span className="notice-line">
              <Icon name="warn" size={14} />
              <span>
                {bigger} {job!.ifBigger}
                <span className="notice-detail" title={again} tabIndex={0} aria-label={again}>
                  ⓘ
                </span>
              </span>
            </span>
            {job!.tryAgain && (
              <button className="btn btn-outline btn-small notice-fix" onClick={() => onTryAgain(job!.id)}>
                Try again with {job!.tryAgain.label}
              </button>
            )}
          </span>
        </div>
      )}
      {showDetails && status === "running" && job?.live && <LiveDetails job={job} />}
    </div>
  );
}

const TRY_AGAIN = "Your original wasn't changed. Trying again makes another new file; nothing is replaced, so delete the one you don't want.";
/** No smaller step here (or a card's own command): a finished row isn't converted twice, so this is the way. */
const TRY_BY_HAND = "Your original wasn't changed. To try again: delete the new file, remove this row from the list, add your video again and change Quality.";

/** The full-width line under a file: track choices with reasons, and warning badges. */
function extrasVisible(p: ProbeInfo | null, status: JobState["status"] | undefined, spec: JobSpec | undefined, row: FileRow, warnings: string[], notices: Notice[]): boolean {
  const editable = p !== null && (!status || status === "failed" || status === "cancelled");
  const choices = editable && !!(spec?.choices?.audio || spec?.choices?.subtitles || spec?.needs?.length || row.fileOptions?.audioTracks || row.fileOptions?.subtitleTracks);
  return choices || ((warnings.length > 0 || notices.length > 0) && status !== "done" && status !== "skipped");
}

/** Pass/fail of the after-encode check (Elgato Marketplace rules), with each check on hover. */
function VerifyBadge({ verify }: { verify: NonNullable<JobState["verify"]> }) {
  const detail = verify.checks.map((c) => `${c.ok ? "✓" : "✗"} ${c.label}: ${c.got}${c.ok ? "" : ` (needs ${c.want})`}`).join("\n");
  return (
    <span className={`verify-badge ${verify.ok ? "pass" : "fail"}`} title={detail}>
      <Icon name={verify.ok ? "checkCircle" : "xCircle"} size={14} />{" "}
      {verify.ok ? verify.passText ?? "Passed the check" : verify.failText ?? "Does not meet the rules"}
    </span>
  );
}

/** Live view of the running encode: FFmpeg's own report and its last output lines. */
function LiveDetails({ job }: { job: JobState }) {
  const live = job.live!;
  const ahead = live.ffmpegTimeSec !== null && live.ffmpegTimeSec - job.doneSec > 30;
  return (
    <div className="live-details">
      <dl>
        <dt>Position</dt>
        <dd>
          {formatDuration(job.doneSec) || "0:00"} of {formatDuration(job.durationSec) || "?"}
          <span className="muted"> (measured from video frames)</span>
        </dd>
        <dt>FFmpeg time</dt>
        <dd>
          {formatDuration(live.ffmpegTimeSec) || "—"}
          {ahead && <span className="muted"> (ahead: a subtitle or chapter track was written early; not used for progress)</span>}
        </dd>
        <dt>Speed</dt>
        <dd>{job.speed ? `${job.speed.toFixed(2)}× real time` : "measuring…"}</dd>
        <dt>Frames</dt>
        <dd>
          {live.frame?.toLocaleString() ?? "—"}
          {live.totalFrames ? ` of ${live.totalFrames.toLocaleString()}` : ""}
          {live.fps !== null ? ` · ${live.fps.toFixed(1)} fps` : ""}
        </dd>
      </dl>
      <pre className="live-lines">{live.lines.length ? live.lines.join("\n") : "(FFmpeg has printed nothing yet)"}</pre>
    </div>
  );
}

/** A file being sampled: "Sampling · 45%" with a thin bar (docs/11, 33_2). */
function SamplingStatus({ s }: { s: NonNullable<SampleView["running"]> }) {
  const text = s.phase === "check" ? "Checking the spot" : s.phase === "measure" ? "Measuring" : "Sampling";
  const encoding = s.phase === "encode" && s.percent !== null;
  return (
    <div className="status-running">
      <span className="status status-sampling">
        {text}
        {encoding && <strong className="pct"> · {Math.floor(s.percent!)}%</strong>}
      </span>
      <div className={`row-progress${encoding ? "" : " indeterminate"}`}>
        <div style={{ width: `${encoding ? s.percent : 30}%` }} />
      </div>
    </div>
  );
}

function StatusView({ job, probing, probeError, nothing, toMake, onShowError, showSaving }: { job?: JobState; probing: boolean; probeError: boolean; nothing?: string; toMake: number; onShowError: (j: JobState) => void; showSaving: boolean }) {
  if (!job) {
    if (probeError) return <span className="status status-error">Can't convert</span>;
    // Known before Start: this file will be skipped, and why (e.g. a missing frame).
    if (nothing && !probing)
      return (
        <span className="status status-muted" title={nothing}>
          <Icon name="skip" /> {nothing}
        </span>
      );
    return <span className="status status-muted">{probing ? "Reading…" : toMake > 1 ? `Ready · ${toMake} files` : "Ready"}</span>;
  }
  switch (job.status) {
    case "waiting":
      return (
        <span className="status status-muted">
          <Icon name="clock" /> Waiting
        </span>
      );
    case "running":
      return (
        <div className="status-running">
          <span className="status">
            {job.message ?? "Converting"}
            {job.percent !== null && <strong className="pct"> · {Math.floor(job.percent)}%</strong>}
          </span>
          <div className={`row-progress${job.percent === null ? " indeterminate" : ""}`}>
            <div style={{ width: `${job.percent ?? 30}%` }} />
          </div>
        </div>
      );
    case "done":
      return (
        <div className="status-done">
          <span className="status status-ok">
            <Icon name="checkCircle" /> Finished
          </span>
          {showSaving && <strong className={`saving${biggerText(job.inputSize, job.outputSize) ? " bigger" : ""}`}>{formatSaving(job.inputSize, job.outputSize)}</strong>}
          {job.message && <span className="done-summary">{job.message}</span>}
        </div>
      );
    case "skipped":
      return (
        <span className="status status-muted" title={job.message ?? ""}>
          <Icon name="skip" /> {job.message && !job.message.startsWith("Already done") ? job.message : "Already done"}
        </span>
      );
    case "cancelled":
      return (
        <span className="status status-muted" title={job.message ?? ""}>
          <Icon name="x" /> Canceled
        </span>
      );
    case "failed":
      return (
        <button className="status status-error link-like" onClick={() => onShowError(job)} title={job.message ?? ""}>
          <Icon name="xCircle" /> Failed · Why?
        </button>
      );
  }
}

/** Per-file choice when the batch rule found nothing for this file (e.g. no English audio). */
/**
 * "Audio: [menu]" / "Subtitles: [menu]" on a row, with the reason for the automatic choice so the
 * user can see it and change it for this file. Orange when the file needs a choice.
 */
function ChoiceLine(props: {
  kind: "audio" | "subtitle";
  tracks: TrackLike[];
  value: number[] | undefined;
  auto: { tracks: number[]; reason: string } | undefined;
  onChange: (tracks: number[] | undefined) => void;
}) {
  const reason = props.value !== undefined ? "Chosen by you for this file" : props.auto?.reason;
  return (
    <div className="choice-line">
      <span className="choice-kind">{props.kind === "audio" ? "Audio" : "Subtitles"}</span>
      <TrackPicker {...props} />
      {reason && <div className="choice-reason">{reason}</div>}
    </div>
  );
}

function TrackPicker(props: {
  kind: "audio" | "subtitle";
  tracks: TrackLike[];
  value: number[] | undefined;
  auto?: { tracks: number[]; reason: string };
  onChange: (tracks: number[] | undefined) => void;
}) {
  const v = props.value === undefined ? "" : props.value.length === 0 ? "none" : String(props.value[0]);
  const autoTrack = props.auto ? props.tracks.find((t) => t.index === props.auto!.tracks[0]) : undefined;
  return (
    <select
      className={`select select-small track-picker${props.value === undefined && !props.auto ? " needs" : ""}`}
      value={v}
      onChange={(e) => props.onChange(e.target.value === "" ? undefined : e.target.value === "none" ? [] : [Number(e.target.value)])}
      title={props.value === undefined ? props.auto?.reason ?? "Choose for this file" : "Chosen for this file only"}
    >
      <option value="">
        {props.auto
          ? `Automatic: ${autoTrack ? trackLabel(autoTrack) : props.auto.tracks.length ? `track ${props.auto.tracks[0] + 1}` : "none"}`
          : props.kind === "audio"
            ? "Choose audio…"
            : "Choose subtitles…"}
      </option>
      {props.tracks.map((t) => (
        <option key={t.index} value={t.index}>
          {trackLabel(t)}
        </option>
      ))}
      <option value="none">{props.kind === "audio" ? "No audio" : "No subtitles"}</option>
    </select>
  );
}

/**
 * Track positions found across all files, for "Pick tracks". With several files, each position
 * lists every language found there, since track 2 can be English in one file and French in another.
 */
function batchTracks(rows: FileRow[], kind: "audio" | "subtitle"): TrackChoice[] {
  const probed = rows.filter((r) => r.probe);
  const byIndex = new Map<number, { first: string; langs: Set<string>; count: number }>();
  for (const r of probed) {
    for (const t of kind === "audio" ? r.probe!.audio : r.probe!.subtitles) {
      const lang = languageName(t.language) ?? "no language tag";
      const e = byIndex.get(t.index);
      if (e) {
        e.count++;
        e.langs.add(lang);
      } else byIndex.set(t.index, { first: trackLabel(t), langs: new Set([lang]), count: 1 });
    }
  }
  return [...byIndex.entries()]
    .sort(([a], [b]) => a - b)
    .map(([index, e]) => ({
      index,
      label:
        probed.length > 1
          ? `Track ${index + 1} · ${[...e.langs].join(" / ")}${e.count < probed.length ? ` (only ${e.count} of your ${probed.length} files have this track; the others will ask you to choose)` : ""}`
          : e.first,
    }));
}

// ---------- bottom batch bar ----------

interface BatchProps {
  /** This tool: when nothing runs, the bar shows only its own last batch (docs/27 #1). */
  recipeId: string;
  /** Shrink: the Sample button (left of Start) and, while a sample is made, the sample bar (docs/11). */
  sample?: { view: SampleView; fileName: string | null; blocked: string | null; onSample: () => void; onCancel: () => void; onCompare?: () => void };
  /** Shrink compares sizes; other tools make different files, so a size change means nothing. */
  showSaving: boolean;
  queue: QueueState;
  rowsCount: number;
  /** "file", or "folder" for tools that take folders. */
  itemWord: string;
  /** The line under "No files yet". */
  emptyHint: string;
  totalBytes: number;
  runnableCount: number;
  /** The number on "Start 3": the files, or with tick boxes the files that will be made. */
  startCount: number;
  /** A setting that keeps Start gray, said in the bar ("Tick at least one effect."). */
  blocked?: string | null;
  /** Tick boxes: what else could be ticked when everything is done ("effect"). */
  orTick?: string;
  /** Stencil with no folder yet: Start is pressable and asks where to save (docs/27 #7). */
  asksWhereToSave?: boolean;
  needChoiceCount: number;
  /** Every file waiting for a choice is waiting for SRT files (Subtitles → Add to a video). */
  needSubtitles?: boolean;
  anyProbing: boolean;
  ffmpegReady: boolean;
  confirmCancel: boolean;
  onStart: () => void;
  onCancelAll: () => void;
  /** Converted files of the latest batch that "Send to Name for Kodi" would send. */
  sendToKodi?: string[];
  onSendToKodi?: (paths: string[]) => void;
}

/** What "Open folder" shows after a batch (docs/28 #6): the last file made, or, when all were there already, one of those. */
function lastMade(queue: QueueState, recipeId: string): string | null {
  const mine = queue.jobs.filter((j) => j.recipeId === recipeId);
  const latest = Math.max(0, ...mine.map((j) => j.batch));
  const inBatch = mine.filter((j) => j.batch === latest);
  return (inBatch.filter((j) => j.status === "done").pop() ?? inBatch.filter((j) => j.alreadyDone).pop())?.outputPath ?? null;
}

/** The files this tool made in the latest batch (finished jobs only). */
function finishedOutputs(queue: QueueState, recipeId: string): string[] {
  const mine = queue.jobs.filter((j) => j.recipeId === recipeId);
  const latest = Math.max(0, ...mine.map((j) => j.batch));
  return mine.filter((j) => j.batch === latest && j.status === "done").map((j) => j.outputPath);
}

/**
 * docs/33: when the bar's buttons don't fit beside the title at full size, the bar gets "tight" (app.css): the title and
 * the sentence on the first line, all the buttons on the second. Measured, because the words, the number of buttons and the
 * window's width all count. A bar that fits is never touched.
 */
function useTightBar() {
  const ref = useRef<HTMLElement>(null);
  const measure = () => {
    const bar = ref.current;
    if (!bar || !bar.clientWidth) return; // not on screen
    bar.classList.remove("tight");
    const edge = bar.getBoundingClientRect().right - parseFloat(getComputedStyle(bar).paddingRight) + 0.5;
    const buttons = [...bar.querySelectorAll(".btn")];
    // While converting, the file's name gives way (…), but not until nothing of it is left.
    const name = bar.querySelector(".batch-title:not(.wide)");
    if (buttons.some((b) => b.getBoundingClientRect().right > edge) || (name && name.clientWidth < 80)) bar.classList.add("tight");
    else if (bar.querySelector(".sample-reason")) {
      // A small window (docs/27 #2) wraps by itself. The sentence may not push a button to a line of its own.
      const lines = () => new Set(buttons.map((b) => Math.round(b.getBoundingClientRect().top))).size;
      const before = lines();
      if (before > 1) {
        bar.classList.add("tight");
        if (lines() >= before) bar.classList.remove("tight");
      }
    }
  };
  useLayoutEffect(measure);
  useEffect(() => {
    const watch = new ResizeObserver(measure);
    if (ref.current) watch.observe(ref.current);
    void document.fonts.ready.then(measure);
    return () => watch.disconnect();
  }, []);
  return ref;
}

function BatchBar({ recipeId, sample, showSaving, queue, rowsCount, itemWord, emptyHint, totalBytes, runnableCount, startCount, blocked, orTick, asksWhereToSave, needChoiceCount, needSubtitles, anyProbing, ffmpegReady, confirmCancel, onStart, onCancelAll, sendToKodi, onSendToKodi }: BatchProps) {
  // While something converts, every tool shows that batch (whichever tool started it). When nothing runs, the
  // finished line, sizes and Retry failed are about this tool's own last batch only (docs/27 #1).
  const sum = summarize(queue);
  const busy = queue.running || queue.pauseRequested || queue.paused || sum.waiting > 0;
  const own = summarize(queue, (j) => j.recipeId === recipeId);
  const pct = Math.round(sum.fraction * 100);
  const [trackRef, foodCount] = useFoodCount();
  const making = sample?.view.running;
  const barRef = useTightBar();

  if (making && !busy) {
    const spct = Math.round(making.phase === "encode" ? (making.percent ?? 0) : making.phase === "measure" ? 100 : 0);
    const where = making.spot ? (making.spot.whole ? "The whole file" : `${Math.round(making.spot.len)} seconds from ${clock(making.spot.start)}`) : "";
    const line =
      making.phase === "check"
        ? `Checking ${making.spot ? clock(making.spot.start) : "the spot"} for black or still pictures`
        : making.phase === "measure"
          ? "Measuring the sample"
          : `${where} · ${making.settings}`;
    const left =
      making.phase !== "encode" || making.remainingSec === null
        ? "Estimating time…"
        : making.remainingSec < 60
          ? `About ${Math.max(1, Math.round(making.remainingSec))} s left`
          : formatRemaining(making.remainingSec);
    return (
      <section ref={barRef} className="panel batch-bar">
        <span className="sample-bar-icon">
          <Icon name="compare" size={28} />
        </span>
        <div className="batch-title">
          <strong className="ellipsis">Making a sample · {making.fileName}</strong>
          <span className="muted">{line}</span>
        </div>
        <span className="bar-divider tall" />
        <div className="batch-progress">
          <span>
            Sample · <strong className="pct">{spct}%</strong>
          </span>
          <div ref={trackRef} className="batch-track chomping">
            <div className="batch-fill" style={{ width: `${spct}%` }} />
            <span className="chomp-foods" aria-hidden="true" style={{ "--chomp-x": `max(-6px, calc(${spct}% - 24px))` } as CSSProperties}>
              {Array.from({ length: foodCount }, (_, j) => (
                <span key={j} className="chomp-food" style={{ "--d": j + 1 } as CSSProperties} />
              ))}
            </span>
            <span className="chomp-mascot" aria-hidden="true" style={{ left: `max(-6px, calc(${spct}% - 24px))` }} />
          </div>
        </div>
        <span className="bar-divider tall" />
        <div className="batch-stats">
          <span>{left}</span>
          <span className="muted">{making.another ? `Another spot for sample ${making.letter}` : "Then Compare opens"}</span>
        </div>
        <button className="btn btn-outline btn-big" onClick={sample!.onCancel}>
          Cancel
        </button>
      </section>
    );
  }

  if (!busy) {
    const made = lastMade(queue, recipeId);
    const hasHistory = own.total > 0 || own.skipped > 0;
    const parts = [
      `${own.done} converted`,
      // docs/26 D: only files whose output already existed are "already done"; e.g. no sound to remove is "skipped".
      own.alreadyDone ? `${own.alreadyDone} already done` : "",
      own.skipped > own.alreadyDone ? `${own.skipped - own.alreadyDone} skipped` : "",
      own.failed ? `${own.failed} failed` : "",
      own.cancelled ? `${own.cancelled} canceled` : "",
    ].filter(Boolean);
    // docs/27 #2: when Start is gray, the bar says why (the button's own words already say it while files are read
    // or need a choice).
    const startOff = !ffmpegReady || !!blocked || (runnableCount === 0 && !asksWhereToSave) || anyProbing || needChoiceCount > 0;
    const whyOff = !startOff || anyProbing || needChoiceCount > 0
      ? null
      : !ffmpegReady
        ? hasHistory ? "FFmpeg is not set up. Open Settings." : null
        : blocked
        ? blocked
        : rowsCount === 0
          ? hasHistory ? emptyHint : null
          : `Nothing left to do here: every file is done or can't be read. Add more files${orTick ? `, or tick another ${orTick}` : ""}.`;
    return (
      <section ref={barRef} className="panel batch-bar">
        <Icon name="film" size={28} />
        <div className="batch-title wide">
          {hasHistory ? (
            <>
              <strong>{own.cancelled && own.done === 0 ? "Batch stopped" : "Batch finished"}: {parts.join(" · ")}</strong>
              <span className="muted">
                {own.done === 0
                  ? "No new files were made"
                  : showSaving
                    ? `${formatBytes(own.inBytes)} → ${formatBytes(own.outBytes)} (${formatSaving(own.inBytes, own.outBytes)})`
                    : `${formatBytes(own.outBytes)} written`}
              </span>
            </>
          ) : (
            <>
              <strong>{rowsCount ? `${rowsCount} ${itemWord}${rowsCount > 1 ? "s" : ""} · ${formatBytes(totalBytes)}` : `No ${itemWord}s yet`}</strong>
              <span className="muted">{ffmpegReady ? emptyHint : "FFmpeg is not set up. Open Settings."}</span>
            </>
          )}
        </div>
        <div className="batch-spacer" />
        <div className="batch-actions">
        {whyOff && <span className="sample-reason start-reason">{whyOff}</span>}
        {made && (
          <button className="btn btn-outline btn-big" onClick={() => void window.spicy.showInFolder(made)} title={`Shows ${basename(made)} in its folder`}>
            <Icon name="folder" /> Open folder
          </button>
        )}
        {onSendToKodi && sendToKodi && sendToKodi.length > 0 && (
          <button className="btn btn-outline btn-big" onClick={() => onSendToKodi(sendToKodi)} title="Name the converted files for Kodi (the originals are not sent)">
            <Icon name="tv" /> Send to Media Organizer
          </button>
        )}
        {own.failed > 0 && (
          <button className="btn btn-outline btn-big" onClick={() => void window.spicy.queueRetryFailed([recipeId])}>
            <Icon name="retry" /> Retry failed
          </button>
        )}
        {sample?.onCompare && (
          <button className="btn btn-outline btn-big" onClick={sample.onCompare} title="Look at your samples again">
            <Icon name="search" /> Compare
          </button>
        )}
        {sample && rowsCount > 0 && sample.blocked && !anyProbing && <span className="sample-reason">{sample.blocked}</span>}
        {sample && rowsCount > 0 && (
          <button
            className="btn btn-outline btn-big"
            onClick={sample.onSample}
            disabled={!!sample.blocked}
            title={
              sample.blocked ??
              sampleTip(sample.fileName ?? "the first file")
            }
          >
            <Icon name="compare" /> Sample and compare
          </button>
        )}
        <button
          className="btn btn-primary btn-big"
          onClick={onStart}
          disabled={startOff}
          title={needChoiceCount ? (needSubtitles ? "Some videos have no SRT files yet, or one that can't be used: see their rows." : "Some files need a track choice: use the orange menus in the list.") : undefined}
        >
          <Icon name="play" />{" "}
          {anyProbing
            ? "Reading files…"
            : needChoiceCount
              ? needSubtitles
                ? `Add SRT files for ${needChoiceCount} video${needChoiceCount > 1 ? "s" : ""}`
                : `Choose tracks for ${needChoiceCount} file${needChoiceCount > 1 ? "s" : ""}`
              : runnableCount && hasHistory
                ? `Start${startCount ? ` ${startCount}` : ""}`
                : "Start"}
        </button>
        </div>
      </section>
    );
  }

  const current = sum.current;
  const index = Math.min(sum.finished + 1, sum.total);
  return (
    <section ref={barRef} className="panel batch-bar">
      <Icon name="film" size={28} />
      <div className="batch-title">
        <strong className="ellipsis">
          {queue.paused ? "Paused" : current ? `Converting ${basename(current.inputPath)}` : "Starting…"}
        </strong>
        <span className="muted">
          File {index} of {sum.total}
        </span>
      </div>
      <span className="bar-divider tall" />
      <div className="batch-progress">
        <span>
          Overall batch · <strong className="pct">{pct}%</strong>
        </span>
        {/* Chomp loop + film-icon food: decoration only (app.css "Batch bar: the chomp loop"). Chomps while
            the batch runs; paused or finished, the mouth stays closed and the food stops. */}
        <div ref={trackRef} className={`batch-track${queue.running && !queue.paused ? " chomping" : ""}`}>
          <div className="batch-fill" style={{ width: `${pct}%` }} />
          <span className="chomp-foods" aria-hidden="true" style={{ "--chomp-x": `max(-6px, calc(${pct}% - 24px))` } as CSSProperties}>
            {Array.from({ length: foodCount }, (_, j) => (
              <span key={j} className="chomp-food" style={{ "--d": j + 1 } as CSSProperties} />
            ))}
          </span>
          <span className="chomp-mascot" aria-hidden="true" style={{ left: `max(-6px, calc(${pct}% - 24px))` }} />
        </div>
      </div>
      <span className="bar-divider tall" />
      <div className="batch-stats">
        <span>{queue.paused ? "Waiting for you" : formatRemaining(sum.remainingSec)}</span>
        {showSaving && (
          <span>
            Saved so far: {formatBytes(Math.max(0, sum.savedBytes))}
            {sum.projectedOutBytes !== null && (
              <span className="muted"> · expect ~{formatBytes(sum.projectedOutBytes)} total</span>
            )}
          </span>
        )}
      </div>
      <div className="batch-actions">
      {runnableCount > 0 && needChoiceCount === 0 && (
        <button className="btn btn-outline" onClick={onStart} title="Queue the new files with the same settings">
          Add {runnableCount} to queue
        </button>
      )}
      {queue.paused || queue.pauseRequested ? (
        <button className="btn btn-primary btn-big" onClick={() => void window.spicy.queueResume()}>
          <Icon name="play" /> {queue.pauseRequested ? "Keep going" : "Resume"}
        </button>
      ) : (
        <button className="btn btn-primary btn-big" onClick={() => void window.spicy.queuePause()} title="Stop after the current file finishes">
          <Icon name="pause" /> Pause
        </button>
      )}
      <button className={`btn btn-outline btn-big${confirmCancel ? " btn-danger" : ""}`} onClick={onCancelAll}>
        {confirmCancel ? "Cancel all?" : "Cancel"}
      </button>
      </div>
      {queue.pauseRequested && <span className="pause-note">Pausing after this file…</span>}
    </section>
  );
}

/** "Copy failure report": the reason, the exact command and FFmpeg's last lines, ready for an AI assistant. */
function CopyFailureButton({ job, toolName, notes, custom }: { job: JobState | null; toolName: string; notes: string | null; custom: boolean }) {
  const [copied, setCopied] = useState<"" | "yes" | "no">("");
  if (!job) return null;
  const copy = async () => {
    try {
      await doCopy();
      setCopied("yes");
    } catch {
      setCopied("no");
    }
    setTimeout(() => setCopied(""), 2000);
  };
  const doCopy = async () => {
    const [log, status] = await Promise.all([window.spicy.queueLog(job.id), window.spicy.ffmpegStatus()]);
    // The log's last lines without FFmpeg's progress reports (frame=, out_time=...).
    const tail = log
      ? log
          .split(/\r?\n/)
          .filter((l) => l.trim() && !/^\s*(frame|size|out_time\w*|progress|speed|bitrate|total_size|dup_frames|drop_frames|fps|stream_\d+_\d+_q)[=:]/.test(l))
          .slice(-25)
          .join("\n")
      : job.errorTail ?? "";
    await navigator.clipboard.writeText(
      failureReport({ toolName, custom, notes: notes ?? undefined, inputPath: job.inputPath, command: job.command, message: job.message, logTail: tail, ffmpegVersion: status.ok ? status.version : null }),
    );
  };
  return (
    <button className="btn btn-outline" onClick={() => void copy()} title="Copies the reason, the exact command and FFmpeg's last lines, ready to paste into an AI assistant">
      <Icon name={copied === "yes" ? "check" : "dots"} size={16} /> {copied === "yes" ? "Copied" : copied === "no" ? "Couldn't copy" : "Copy failure report"}
    </button>
  );
}
