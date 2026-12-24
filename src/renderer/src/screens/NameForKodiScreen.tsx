// Media Organizer (LIBRARY section; was "Name for Kodi", internal names unchanged). Design: docs/mockups/kodi_v2.html + Name_for_Kodi_mockup_v2.png.
// Steps: Files → Show → Check & rename → Done. Nothing on disk changes until "Rename N files".
// All wording decisions live in shared/kodiNaming (screen.ts, destination.ts, episodeOrder.ts).

import { useEffect, useMemo, useRef, useState, type DragEvent } from "react";
import tmdbLogo from "../../../../assets/tmdb_logo_blue_short.svg";
import langolier from "../../../../assets/langolier_128.png";
import type { KodiGathered, KodiJob, KodiPrepared, KodiPreviewAnswer, KodiRunResult, KodiSearchAnswer, KodiSettings, KodiSpace, KodiUndoResult } from "../../../shared/ipc";
import { CLEAR_HISTORY_CONFIRM, CLEAR_HISTORY_LABEL, MOVIE_NOTE, defaultDestination, type DestinationMode } from "../../../shared/kodiNaming/destination";
import { MAX_FOLDER_DEPTH, MAX_VIDEOS } from "../../../shared/kodiNaming/limits";
import type { OrderChoice } from "../../../shared/kodiNaming/episodeOrder";
import { noFileMatches, type InputFile, type PreviewRow } from "../../../shared/kodiNaming/matcher";
import {
  DESTINATION_BUTTON,
  DESTINATION_HINT,
  ORDER_BUTTON,
  KODI_STEPS,
  MEDIA_ORGANIZER_NAME,
  MEDIA_ORGANIZER_SUBTITLE,
  attentionFirst,
  canSelect,
  countLine,
  doneHeadline,
  episodeLabel,
  footerSummary,
  DVD_REMINDER,
  DVD_STRIP,
  kodiSourceFolder,
  showDvdReminder,
  layoutExample,
  needsChoice,
  dropPicksOnOrderChange,
  needsLook,
  noticeFor,
  renameButtonLabel,
  rowNote,
  showMeta,
  groupSource,
  showTitle,
  spaceCheckKey,
  statusBadge,
  type KodiStep,
} from "../../../shared/kodiNaming/screen";
import { NAMING_PRESETS, PLACEHOLDER_HELP, checkTemplate, describeTemplate, presetOf, upgradeTemplate } from "../../../shared/kodiNaming/template";
import { RENAME_AGAIN_LABEL, RENAME_AGAIN_TIP, RENAME_AGAIN_UNAVAILABLE, changeText, renameAgainHeadline, type RenameAgainChange } from "../../../shared/kodiNaming/renameAgain";
import { mayRecommend, shortNetworks, showFacts, showFitWarnings } from "../../../shared/kodiNaming/showFit";
import type { ShowMatch } from "../../../shared/kodiNaming/types";
import { Dialog } from "../components/Dialog";
import { Icon } from "../components/Icon";

/** One show found in the files (one "pick the show" step and one rename job each). */
interface Group {
  name: string;
  year?: number;
  paths: string[];
  query: string;
  search?: KodiSearchAnswer;
  /** Docs/12 F1, third rule: the first card's episode list was read and none of the files matched an episode of it. */
  noEpisodeFit?: { show: string; none: boolean };
  searching: boolean;
  chosen?: ShowMatch;
  prepared?: KodiPrepared;
  preparing: boolean;
  prepareError?: string;
  choice?: OrderChoice;
  /** "Choose episode" picks, by file path. */
  picked: Record<string, { season: number; episode: number }>;
  /** Ticks the user changed (by file path); everything else follows "ready = ticked". */
  ticks: Record<string, boolean>;
  result?: KodiRunResult;
  undo?: KodiUndoResult | { error: string };
  /** Opened with "Rename again": what changed since that job. */
  again?: { changes: RenameAgainChange[] };
  /**
   * "Rename again": that job's naming, destination and Kodi IDs, used for this group only (the
   * page's remembered choices don't change, owner 2026-11-24). Changes made on the page while this
   * group is open change only these.
   */
  own?: KodiSettings;
  /** Opened with "Back to these N" from the Done step: only the files that were not moved. */
  retry?: boolean;
}

const CUSTOM = "custom";
/** Show cards on the Show step (was 6: Dragon Ball 1986 was TMDB's 7th result and never shown). */
const MAX_CARDS = 10;
const KODI_ID_TIP =
  "Kodi reads the ID in the show folder's name (for example [tmdbid-30991]) and uses exactly that show, so it never picks the wrong one, such as a remake with the same name. Shows found on TVmaze get no ID.";
const fileName = (p: string) => p.slice(Math.max(p.lastIndexOf("\\"), p.lastIndexOf("/")) + 1);

function newGroup(g: KodiGathered["groups"][number]): Group {
  return { name: g.name, year: g.year, paths: g.paths, query: g.name, searching: false, preparing: false, picked: {}, ticks: {} };
}

export function NameForKodiScreen({ incoming, hasTmdbKey }: { incoming: { paths: string[]; n: number } | null; hasTmdbKey: boolean }) {
  const [step, setStep] = useState<KodiStep>(0);
  const [gathered, setGathered] = useState<KodiGathered | null>(null);
  const [gathering, setGathering] = useState(false);
  const [groups, setGroups] = useState<Group[]>([]);
  const [active, setActive] = useState(0);
  const [settings, setSettings] = useState<KodiSettings | null>(null);
  const [preview, setPreview] = useState<KodiPreviewAnswer | null>(null);
  const [previewBusy, setPreviewBusy] = useState(false);
  const [space, setSpace] = useState<KodiSpace | null>(null);
  const [progress, setProgress] = useState<{ done: number; total: number; file: string } | null>(null);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [posters, setPosters] = useState<Record<string, string | null>>({});
  const [dragOver, setDragOver] = useState(false);
  const [customOpen, setCustomOpen] = useState(false);

  const group = groups[active] as Group | undefined;
  const update = (i: number, patch: Partial<Group> | ((g: Group) => Partial<Group>)) =>
    setGroups((gs) => gs.map((g, k) => (k === i ? { ...g, ...(typeof patch === "function" ? patch(g) : patch) } : g)));

  // ---------- settings (remembered) ----------
  useEffect(() => {
    void window.spicy.kodiSettingsLoad().then((s) => setSettings({ ...s, template: upgradeTemplate(s.template) }));
  }, []);
  const saveSettings = (patch: KodiSettings) => {
    setSettings((s) => ({ ...s, ...patch }));
    void window.spicy.kodiSettingsSave(patch);
  };
  // The choices in use: a "Rename again" group's own, otherwise the remembered ones.
  const own = group?.own;
  const choices: KodiSettings = own ?? settings ?? {};
  const template = choices.template ?? NAMING_PRESETS[0].template;
  const addKodiIds = choices.addKodiIds === true;
  const libraryFolder = choices.libraryFolder;
  const mode: DestinationMode = choices.destination ?? defaultDestination(libraryFolder);
  /** A choice made on the page: remembered, or (in a "Rename again" group) kept for that group only. */
  const choose = (patch: KodiSettings) => {
    if (own) update(active, (g) => ({ own: { ...g.own, ...patch } }));
    else saveSettings(patch);
  };

  useEffect(() => window.spicy.onKodiProgress(setProgress), []);
  /** What a lookup is doing now (main process); "" when nothing runs. */
  const [status, setStatus] = useState("");
  useEffect(() => window.spicy.onKodiStatus(setStatus), []);
  const cancel = () => void window.spicy.kodiCancel();

  // ---------- Files ----------
  const addPaths = async (paths: string[]) => {
    if (!paths.length) return;
    setGathering(true);
    const g = await window.spicy.kodiGather(paths);
    setGathering(false);
    if (g.cancelled) return; // Cancel while reading: stay on Files, nothing shown
    setGathered(g);
    setPreview(null);
    const gs = g.groups.map(newGroup);
    setGroups(gs);
    setActive(0);
    if (gs.length) {
      setStep(1);
      gs.forEach((x, i) => void runSearch(i, x.name, x.year, false));
    }
  };
  useEffect(() => {
    if (incoming?.paths.length) void addPaths(incoming.paths);
  }, [incoming?.n]); // eslint-disable-line react-hooks/exhaustive-deps

  const onDrop = (e: DragEvent) => {
    e.preventDefault();
    setDragOver(false);
    const paths = [...e.dataTransfer.files].map((f) => window.spicy.pathForFile(f)).filter(Boolean);
    void addPaths(paths);
  };
  const pick = async (kind: "folder" | "files") => {
    const paths = await window.spicy.kodiPick(kind);
    if (paths) void addPaths(paths);
  };

  // ---------- Show ----------
  const runSearch = async (i: number, name: string, year: number | undefined, onlyTvmaze: boolean) => {
    update(i, { searching: true });
    const answer = await window.spicy.kodiSearch(name, year, onlyTvmaze);
    update(i, { searching: false, search: answer });
    for (const m of answer.matches.slice(0, MAX_CARDS)) if (m.poster) void loadPoster(m.poster);
  };
  const loadPoster = async (url: string) => {
    if (url in posters) return;
    const data = await window.spicy.kodiPoster(url);
    setPosters((p) => ({ ...p, [url]: data }));
  };

  const filesOf = (g: Group): InputFile[] => (gathered ? gathered.files.filter((f) => g.paths.includes(f.path)) : []);

  const useShow = async (show: ShowMatch) => {
    const i = active;
    const g = groups[i];
    const same = g.chosen && g.chosen.source === show.source && g.chosen.id === show.id;
    update(i, { chosen: show, preparing: true, prepareError: undefined, ...(same ? {} : { prepared: undefined, choice: undefined, picked: {}, ticks: {} }) });
    setPreview(null);
    setStep(2);
    const r = await window.spicy.kodiPrepare(show, filesOf(g));
    if (r.ok) update(i, { prepared: r.prepared, preparing: false });
    else update(i, { preparing: false, prepareError: r.message });
  };

  // Docs/12 F1: the first card is only recommended when at least one file matches one of its episodes.
  // Its episode list is read once here (cached, so "Use this show" afterwards is instant).
  const firstCard = group?.search?.matches[0];
  useEffect(() => {
    if (step !== 1 || !group || !firstCard || group.again || group.retry) return;
    if (!mayRecommend({ name: group.name, year: group.year }, firstCard)) return;
    const key = `${firstCard.source}:${firstCard.id}`;
    if (group.noEpisodeFit?.show === key) return;
    const i = active;
    const files = filesOf(group);
    void window.spicy.kodiPrepare(firstCard, files).then((r) => {
      if (r.ok) update(i, { noEpisodeFit: { show: key, none: noFileMatches(files.map((f) => f.parsed), r.prepared.episodes) } });
    });
  }, [step, active, firstCard?.id, firstCard?.source]); // eslint-disable-line react-hooks/exhaustive-deps

  // ---------- Check & rename: the preview follows every choice ----------
  const previewKey = group?.prepared
    ? JSON.stringify([active, group.chosen?.id, group.choice, group.picked, template, addKodiIds, mode, libraryFolder, gathered?.root, group.paths.length, group.retry])
    : "";
  const previewSeq = useRef(0);
  useEffect(() => {
    if (!group?.prepared || !group.chosen || !gathered || !settings || step !== 2) return;
    if (mode === "library" && !libraryFolder) {
      setPreview({ ok: false, message: "Choose the folder for your TV shows first." });
      return;
    }
    const seq = ++previewSeq.current;
    setPreviewBusy(true);
    void window.spicy
      .kodiPreview({
        files: filesOf(group),
        movies: [], // movies have their own section (MoviesPanel), not a row in a show's list
        show: group.chosen,
        root: gathered.root,
        choice: group.choice,
        destination: { mode, libraryFolder },
        template,
        addKodiIds,
        picked: group.picked,
      })
      .then((p) => {
        if (seq !== previewSeq.current) return;
        setPreview(p);
        setPreviewBusy(false);
      });
  }, [previewKey, step]); // eslint-disable-line react-hooks/exhaustive-deps

  // Rows needing attention first (owner, 2026-11-24); the order is fixed per preview, so ticking never moves a row.
  const rows: PreviewRow[] = useMemo(() => (preview?.ok ? attentionFirst(preview.preview.rows) : []), [preview]);
  /** "Show only the ones that need a look": the rows left out when the count line was clicked. */
  const [lookOnly, setLookOnly] = useState<Set<string> | null>(null);
  useEffect(() => setLookOnly(null), [previewKey, step]);
  const selected = useMemo(() => {
    const s = new Set<string>();
    for (const r of rows) if (canSelect(r) && (group?.ticks[r.source] ?? (r.status === "ready" && r.include))) s.add(r.source);
    return s;
  }, [rows, group?.ticks]);

  // The space a copy job needs (only when something goes to another drive).
  const anyCopy = rows.some((r) => selected.has(r.source) && r.operation === "copy");
  // Re-checked whenever the ticked copies or the drive they go to change (R6: a new library drive, same files).
  const spaceKey = spaceCheckKey(rows, selected);
  const spaceSeq = useRef(0);
  useEffect(() => {
    setSpace(null);
    if (!anyCopy) return;
    const seq = ++spaceSeq.current;
    // The preview in the main process is replaced before the rows reach the page, so this asks about the current targets.
    void window.spicy.kodiSpace([...selected]).then((s) => {
      if (seq === spaceSeq.current) setSpace(s);
    });
  }, [spaceKey, anyCopy]); // eslint-disable-line react-hooks/exhaustive-deps

  const toggle = (r: PreviewRow) => update(active, (g) => ({ ticks: { ...g.ticks, [r.source]: !selected.has(r.source) } }));
  const selectable = rows.filter(canSelect);
  const allTicked = selectable.length > 0 && selectable.every((r) => selected.has(r.source));
  const toggleAll = () =>
    update(active, () => ({ ticks: Object.fromEntries(selectable.map((r) => [r.source, !allTicked])) }));

  const pickEpisode = (r: PreviewRow, value: string) => {
    update(active, (g) => {
      const picked = { ...g.picked };
      if (!value) delete picked[r.source];
      else {
        const [season, episode] = value.split("x").map(Number);
        picked[r.source] = { season, episode };
      }
      // A file the user picked by hand is meant to be renamed: tick it.
      return { picked, ticks: { ...g.ticks, [r.source]: !!value } };
    });
  };

  // A new order answer drops hand picks: their numbers would mean other episodes in the other list.
  const answerOrder = (choice: OrderChoice | undefined) => update(active, (g) => dropPicksOnOrderChange(g, choice) as Partial<typeof g>);

  const running = progress !== null;
  const order = group?.prepared?.order;
  const questionOpen = !!order?.question && !group?.choice;
  const sum = footerSummary(rows, selected);
  const count = countLine(rows, selected);
  const shown = lookOnly ? rows.filter((r) => lookOnly.has(r.source)) : rows;
  const blockedBySpace = anyCopy && space !== null && !space.ok;

  /** Done step → "Back to these N": the check step again, with only the files that were not moved. */
  const backToLeftOut = (paths: string[]) => {
    update(active, { paths, result: undefined, undo: undefined, ticks: {}, retry: true, again: undefined });
    setPreview(null);
    setStep(2);
  };

  const rename = async () => {
    if (!group?.chosen) return;
    setProgress({ done: 0, total: selected.size, file: "" });
    let result: KodiRunResult;
    try {
      result = await window.spicy.kodiRun([...selected], group.chosen.name);
    } catch (e) {
      // Never stay stuck on "running": show the result page with the reason instead.
      const why = e instanceof Error ? e.message : String(e);
      result = { undoFile: "", renamed: [], copied: [], skipped: [], leftovers: [], notMoved: [], error: `The job stopped: ${why}. Some files may already have been moved; look at History to check or undo.` };
    }
    update(active, { result, undo: undefined });
    setProgress(null);
    setStep(3);
  };

  // ---------- Destination ----------
  const chooseMode = async (m: DestinationMode) => {
    if (m === "library") {
      if (!libraryFolder || mode === "library") {
        const folder = await window.spicy.kodiPickLibrary();
        if (!folder) return;
        choose({ destination: "library", libraryFolder: folder });
        return;
      }
    }
    choose({ destination: m });
  };
  const preset = presetOf(template);

  // ---------- Steps ----------
  const reachable = (i: number) =>
    !running &&
    i !== step &&
    (i === 0 ? true : i === 1 ? groups.length > 0 : i === 2 ? !!group?.chosen && !group.result : i === 3 ? !!group?.result : false);

  const startOver = () => {
    setGathered(null);
    setGroups([]);
    setPreview(null);
    setStep(0);
  };
  // ---------- Rename again (an undone job from the history) ----------
  const renameAgain = async (file: string): Promise<string | undefined> => {
    const r = await window.spicy.kodiRenameAgain(file);
    if (!r.ok) return r.message;
    const { setup, gathered: g, changes } = r;
    if (!g.groups.length) return "None of this job's files are where they were (moved, renamed or deleted). Add them again instead.";
    const dest = setup.destination;
    const paths = g.groups[0].paths;
    const changed = new Set(changes.filter((c) => c.kind === "changed").map((c) => c.path.toLowerCase()));
    const grp: Group = {
      ...newGroup(g.groups[0]),
      chosen: setup.show,
      choice: setup.choice,
      picked: Object.fromEntries(Object.entries(setup.picked).filter(([p]) => paths.includes(p))),
      // The job's files were all ticked; a file that changed since is left for the user to tick.
      ticks: Object.fromEntries(paths.map((p) => [p, !changed.has(p.toLowerCase())])),
      preparing: true,
      again: { changes },
      own: { template: setup.template, addKodiIds: setup.addKodiIds, destination: dest.mode, libraryFolder: dest.libraryFolder },
    };
    setGathered(g);
    setPreview(null);
    setGroups([grp]);
    setActive(0);
    setStep(2);
    setHistoryOpen(false);
    void runSearch(0, setup.show.name, setup.show.year, false); // for "Change show"
    const prep = await window.spicy.kodiPrepare(setup.show, g.files);
    update(0, prep.ok ? { prepared: prep.prepared, preparing: false } : { preparing: false, prepareError: prep.message });
    return undefined;
  };

  const nextOpen = groups.findIndex((g, i) => i !== active && !g.result);

  return (
    <div
      className={`tool-screen kodi-screen${dragOver ? " drag-over" : ""}`}
      onDragOver={(e) => {
        e.preventDefault();
        if (!running) setDragOver(true);
      }}
      onDragLeave={(e) => {
        if (e.currentTarget === e.target) setDragOver(false);
      }}
      onDrop={(e) => (running ? e.preventDefault() : onDrop(e))}
    >
      <div className="page-heading kodi-heading">
        <span className="page-heading-icon">
          <Icon name="tv" size={34} />
        </span>
        <h1>{MEDIA_ORGANIZER_NAME.toUpperCase()}</h1>
        <span className="kodi-chip">Uses the internet</span>
        <ol className="kodi-steps" aria-label="Steps">
          {KODI_STEPS.map((label, i) => {
            const state = i < step ? "done" : i === step ? "cur" : "todo";
            const mark = state === "done" ? "✓" : state === "cur" ? "●" : "○";
            const go = reachable(i);
            return (
              <li key={label} className={state}>
                {i > 0 && <i aria-hidden="true" />}
                {go ? (
                  <button onClick={() => setStep(i as KodiStep)}>
                    {mark} {label}
                  </button>
                ) : (
                  <span>
                    {mark} {label}
                  </span>
                )}
              </li>
            );
          })}
        </ol>
      </div>
      {/* The steps take the right of the title row, so the subtitle is the line under it. */}
      <p className="page-tagline kodi-tagline">{MEDIA_ORGANIZER_SUBTITLE}</p>

      {groups.length > 1 && step > 0 && (
        <div className="kodi-groups">
          <span className="kodi-label">SHOWS IN THESE FILES</span>
          {groups.map((g, i) => (
            <button
              key={i}
              className={`kodi-group${i === active ? " on" : ""}`}
              disabled={running}
              onClick={() => {
                setActive(i);
                setPreview(null);
                setStep(g.result ? 3 : g.chosen ? 2 : 1);
              }}
            >
              {g.result ? "✓ " : ""}
              {g.chosen ? showTitle(g.chosen) : g.name || "Unknown show"} ({g.paths.length})
              <span className="kodi-group-src" title={groupSource(g.paths)}>
                from {groupSource(g.paths)}
              </span>
            </button>
          ))}
        </div>
      )}

      {step > 0 && gathered && gathered.movies.length > 0 && <MoviesPanel paths={gathered.movies} />}

      {step === 0 && <FilesStep gathered={gathered} gathering={gathering} status={status} onCancel={cancel} onPick={pick} onContinue={() => setStep(1)} onClear={startOver} />}

      {step === 1 && group && (
        <ShowStep
          group={group}
          posters={posters}
          hasTmdbKey={hasTmdbKey}
          status={status}
          onCancel={cancel}
          onQuery={(q) => update(active, { query: q })}
          // The files' year always goes along: it only ranks the results (the show from that year first).
          onSearch={(onlyTvmaze) => void runSearch(active, group.query, group.year, onlyTvmaze)}
          onUse={(s) => void useShow(s)}
        />
      )}

      {step === 2 && group?.chosen && (
        <>
          <div className="kodi-row2">
            <section className="kodi-card kodi-show">
              <Poster url={group.chosen.poster} posters={posters} />
              <div className="kodi-show-text">
                <div className="kodi-label">SHOW</div>
                <div className="kodi-sname">{showTitle(group.chosen)}</div>
                <div className="kodi-meta">
                  {showMeta(group.chosen, group.prepared?.episodes)}
                  <span className="kodi-picked">✓ Picked by you</span>
                </div>
                <FitWarnings
                  warnings={showFitWarnings(
                    { year: group.year, name: group.name, count: group.retry || group.again ? undefined : group.paths.length },
                    { ...group.chosen, episodeCount: group.prepared ? group.prepared.episodes.filter((e) => !e.special && e.season > 0).length : group.chosen.episodeCount },
                  )}
                />
              </div>
              <button className="btn btn-outline kodi-btn" disabled={running} onClick={() => setStep(1)}>
                Change show
              </button>
            </section>

            <section className="kodi-card kodi-dest">
              <div className="kodi-label">WHERE THE FILES GO</div>
              <div className="kodi-seg" role="group" aria-label="Where the files go">
                {(["organize-here", "library", "rename-only"] as DestinationMode[]).map((m) => (
                  <button key={m} className={mode === m ? "on" : ""} disabled={running} onClick={() => void chooseMode(m)} title={m === "library" && libraryFolder ? libraryFolder : undefined}>
                    {DESTINATION_BUTTON[m]}
                  </button>
                ))}
              </div>
              <div className="kodi-hint">{DESTINATION_HINT[mode]}</div>
              <div className="kodi-hint kodi-where">
                <WhereLine preview={preview} renameOnly={mode === "rename-only"} />
              </div>
              <div className="kodi-opts">
                <label className="kodi-naming">
                  Naming
                  <select
                    value={preset ? preset.template : CUSTOM}
                    disabled={running}
                    onChange={(e) => {
                      if (e.target.value === CUSTOM) setCustomOpen(true);
                      else {
                        setCustomOpen(false);
                        choose({ template: e.target.value });
                      }
                    }}
                  >
                    {NAMING_PRESETS.map((p) => (
                      <option key={p.id} value={p.template}>
                        {describeTemplate(p.template)}
                      </option>
                    ))}
                    <option value={CUSTOM}>{preset ? "Write your own…" : `Your own: ${describeTemplate(template)}`}</option>
                  </select>
                  {!preset && !customOpen && (
                    <button className="kodi-link" disabled={running} onClick={() => setCustomOpen(true)}>
                      Edit
                    </button>
                  )}
                </label>
                <label className="kodi-check">
                  <input type="checkbox" checked={addKodiIds} disabled={running} onChange={(e) => choose({ addKodiIds: e.target.checked })} />
                  Add Kodi IDs to folder names
                </label>
                <span className="kodi-info" title={KODI_ID_TIP} tabIndex={0} aria-label={KODI_ID_TIP}>
                  <span className="kodi-info-mark">ⓘ</span> Helps Kodi match the exact show
                </span>
              </div>
              {customOpen && (
                <CustomLayout
                  template={template}
                  example={preview?.ok ? { show: preview.namesFrom, row: preview.preview.rows.find((r) => r.episodes.length > 0) } : undefined}
                  onSave={(t) => {
                    choose({ template: t });
                    setCustomOpen(false);
                  }}
                  onClose={() => setCustomOpen(false)}
                />
              )}
            </section>
          </div>

          {group.again && <AgainNotice changes={group.again.changes} files={group.paths.length} />}

          <Notice
            order={order}
            choice={group.choice}
            loading={group.preparing}
            status={status}
            error={group.prepareError}
            onAnswer={answerOrder}
            onCancel={cancel}
            onRetry={() => void useShow(group.chosen!)}
          />

          <section className="kodi-card kodi-tbl">
            <div className="kodi-th">
              <span>
                <input type="checkbox" aria-label="Select all" checked={allTicked} disabled={running || !selectable.length} onChange={toggleAll} />
              </span>
              <span>NOW</span>
              <span />
              <span>WILL BE</span>
              <span>STATUS</span>
            </div>
            <div className="kodi-tbody">
              {!preview && !group.prepareError && <div className="kodi-empty">{group.preparing ? status || "Getting the episode list…" : "Building the new names…"}</div>}
              {!preview && group.prepareError && <div className="kodi-empty">No episode list yet: see the line above.</div>}
              {preview && !preview.ok && <div className="kodi-empty">{preview.message}</div>}
              {preview?.ok &&
                shown.map((r) => (
                  <Row
                    key={r.source}
                    row={r}
                    showName={preview.namesFrom.name}
                    episodes={preview.episodes}
                    kodiOrder={preview.kodiOrder}
                    selected={selected.has(r.source)}
                    picked={group.picked[r.source]}
                    disabled={running}
                    onToggle={() => toggle(r)}
                    onPick={(v) => pickEpisode(r, v)}
                  />
                ))}
            </div>
          </section>

          {preview?.ok && !running && (
            <div className={`kodi-count${count.warn ? " warn" : ""}`} role="status">
              {count.warn ? (
                <button
                  className="kodi-count-btn"
                  title={lookOnly ? "Show every file again" : "Show only the files that are left out"}
                  onClick={() => setLookOnly(lookOnly ? null : new Set(rows.filter((r) => needsLook(r, selected)).map((r) => r.source)))}
                >
                  <span className="ic">!</span> {count.text}
                  <span className="kodi-count-act">{lookOnly ? "Show all files" : "Show them"}</span>
                </button>
              ) : (
                <span className="kodi-count-ok">
                  <span className="ic">✓</span> {count.text}
                </span>
              )}
            </div>
          )}

          <footer className="kodi-foot">
            {running && progress ? (
              <RunProgress progress={progress} copying={anyCopy} />
            ) : (
              <span className="kodi-sum">
                {lookOnly ? <b>Showing the {lookOnly.size} left out</b> : sum.rest.join(" · ")}
                {space && space.warnings.length > 0 && <span className={`kodi-space${space.ok ? "" : " bad"}`}> · {space.warnings.join(" ")}</span>}
              </span>
            )}
            <button className="btn btn-outline kodi-btn" disabled={running} onClick={() => setHistoryOpen(true)}>
              Rename history
            </button>
            <button
              className="btn btn-primary kodi-btn"
              disabled={running || previewBusy || !preview?.ok || sum.selected === 0 || questionOpen || blockedBySpace}
              title={questionOpen ? "Answer the episode order question first." : blockedBySpace ? "Not enough free space on the library drive." : undefined}
              onClick={() => void rename()}
            >
              {renameButtonLabel(sum.selected, rows, selected)}
            </button>
            <Credit />
          </footer>
        </>
      )}

      {step === 3 && group?.result && (
        <DoneStep
          group={group}
          nextShow={nextOpen >= 0 ? groups[nextOpen] : undefined}
          onBack={backToLeftOut}
          hideDvdReminder={settings?.hideDvdReminder}
          // Remembered for good (settings.json); Settings can turn the reminder back on.
          onDismissReminder={(hide) => saveSettings({ hideDvdReminder: hide })}
          onUndo={async () => {
            const r = await window.spicy.kodiUndo(group.result!.undoFile);
            update(active, { undo: r.ok ? r.result : { error: r.message } });
          }}
          onNext={() => {
            setActive(nextOpen);
            setPreview(null);
            setStep(groups[nextOpen].chosen ? 2 : 1);
          }}
          onMore={startOver}
        />
      )}

      {step !== 2 && (
        <footer className="kodi-foot kodi-foot-plain">
          <button className="btn btn-outline kodi-btn" onClick={() => setHistoryOpen(true)}>
            Rename history
          </button>
          <Credit />
        </footer>
      )}

      {historyOpen && <HistoryDialog onClose={() => setHistoryOpen(false)} onRenameAgain={renameAgain} />}
    </div>
  );
}

// ---------------------------------------------------------------------------------------------

/** Movie candidates (a year in the name, no episode number): never searched, never renamed (docs/12, F2). */
function MoviesPanel({ paths }: { paths: string[] }) {
  return (
    <section className="kodi-card kodi-movies">
      <span className="kodi-label">
        MOVIES (LEFT ALONE) · {paths.length}
      </span>
      <p className="kodi-hint">{MOVIE_NOTE}</p>
      <ul>
        {paths.map((p) => (
          <li key={p} title={p}>
            {fileName(p)}
          </li>
        ))}
      </ul>
    </section>
  );
}

function FilesStep({
  gathered,
  gathering,
  status,
  onCancel,
  onPick,
  onContinue,
  onClear,
}: {
  gathered: KodiGathered | null;
  gathering: boolean;
  status: string;
  onCancel: () => void;
  onPick: (k: "folder" | "files") => void;
  onContinue: () => void;
  onClear: () => void;
}) {
  const found = gathered?.files.length ?? 0;
  return (
    <section className="kodi-card kodi-files">
      <div className="drop-zone kodi-drop">
        <Icon name="folder" size={44} />
        <p className="kodi-drop-title">{gathering ? "Reading the files…" : "Drop a folder of episodes here, or single files"}</p>
        {gathering && <Busy text={status || "Listing the videos…"} onCancel={onCancel} />}
        <p className="kodi-hint">Looks up episode titles on TMDB (or TVmaze) and renames files the way Kodi expects. Nothing changes until you press Rename.</p>
        <div className="kodi-drop-buttons">
          <button className="btn btn-primary" disabled={gathering} onClick={() => onPick("folder")}>
            Choose folder…
          </button>
          <button className="btn btn-outline" disabled={gathering} onClick={() => onPick("files")}>
            Choose files…
          </button>
        </div>
        <p className="kodi-hint">Converted something in Shrink first? Press "Send to Media Organizer" on its finished batch.</p>
      </div>
      {gathered && gathered.movies.length > 0 && <MoviesPanel paths={gathered.movies} />}
      {gathered && (gathered.tooDeep > 0 || gathered.overLimit > 0) && (
        <p className="kodi-hint" role="status">
          {gathered.tooDeep > 0 && `${gathered.tooDeep} folder${gathered.tooDeep === 1 ? "" : "s"} deeper than ${MAX_FOLDER_DEPTH} levels ${gathered.tooDeep === 1 ? "was" : "were"} not searched. Drop that folder itself to include ${gathered.tooDeep === 1 ? "it" : "them"}. `}
          {gathered.overLimit > 0 && `${gathered.overLimit} more video${gathered.overLimit === 1 ? "" : "s"} were left out: only the first ${MAX_VIDEOS.toLocaleString()} are taken at once.`}
        </p>
      )}
      {gathered && (
        <div className="kodi-found">
          {found === 0 ? (
            <span>No videos found there. Media Organizer searches a folder and up to {MAX_FOLDER_DEPTH} levels of subfolders.</span>
          ) : (
            <span>
              <b>{found} video{found === 1 ? "" : "s"} found</b>
              {gathered.groups.map((g) => ` · ${g.name || "Unknown show"} (${g.paths.length})`).join("")}
              {gathered.movies.length ? ` · ${gathered.movies.length} movie${gathered.movies.length === 1 ? "" : "s"} (left as ${gathered.movies.length === 1 ? "it is" : "they are"})` : ""}
            </span>
          )}
          <span className="batch-spacer" />
          <button className="btn btn-ghost" onClick={onClear}>
            Clear
          </button>
          {gathered.groups.length > 0 && (
            <button className="btn btn-primary" onClick={onContinue}>
              Continue
            </button>
          )}
        </div>
      )}
    </section>
  );
}

function ShowStep({
  group,
  posters,
  hasTmdbKey,
  status,
  onCancel,
  onQuery,
  onSearch,
  onUse,
}: {
  group: Group;
  posters: Record<string, string | null>;
  hasTmdbKey: boolean;
  status: string;
  onCancel: () => void;
  onQuery: (q: string) => void;
  onSearch: (onlyTvmaze: boolean) => void;
  onUse: (s: ShowMatch) => void;
}) {
  const s = group.search;
  const first = s?.matches[0];
  const noEpisodes = !!first && group.noEpisodeFit?.show === `${first.source}:${first.id}` && group.noEpisodeFit.none;
  // Docs/12 F1: nothing is highlighted when the year or name doesn't fit, or no file matches an episode.
  const recommended = !!first && mayRecommend({ name: group.name, year: group.year }, first) && !noEpisodes;
  const best = recommended ? first : undefined;
  return (
    <section className="kodi-card kodi-picker">
      <div className="kodi-label">WHICH SHOW IS THIS?</div>
      <p className="kodi-hint">
        {group.paths.length} file{group.paths.length === 1 ? "" : "s"} read as <b>{group.name || "an unknown show"}</b>
        {group.year ? ` (${group.year})` : ""}, from <b>{groupSource(group.paths)}</b>. {best ? "Pick the show; the best match is first." : s?.matches.length ? "None of these clearly fits. Check the warnings, or search again." : "Pick the show."}
      </p>
      <form
        className="kodi-search"
        onSubmit={(e) => {
          e.preventDefault();
          onSearch(false);
        }}
      >
        <input value={group.query} onChange={(e) => onQuery(e.target.value)} placeholder="Show name" aria-label="Show name" />
        <button className="btn btn-outline kodi-btn" type="submit" disabled={group.searching || !group.query.trim()}>
          Search
        </button>
        {hasTmdbKey && s?.source === "tmdb" && (
          <button type="button" className="btn btn-ghost kodi-btn" disabled={group.searching} onClick={() => onSearch(true)}>
            Nothing right? Search on TVmaze instead
          </button>
        )}
        {hasTmdbKey && s?.source === "tvmaze" && (
          <button type="button" className="btn btn-ghost kodi-btn" disabled={group.searching} onClick={() => onSearch(false)}>
            Search TMDB instead
          </button>
        )}
      </form>
      {s && s.notes.length > 0 && <p className="kodi-hint">{s.notes.join(" ")}</p>}
      <div className="kodi-matches">
        {group.searching && (
          <div className="kodi-empty">
            <Busy text={status || "Searching…"} onCancel={onCancel} />
          </div>
        )}
        {!group.searching && s && !s.matches.length && (
          <div className="kodi-empty">{s.error?.kind === "cancelled" ? "Search stopped. Press Search to try again." : (s.error?.message ?? "No show found. Try another spelling.")}</div>
        )}
        {!group.searching &&
          s?.matches.slice(0, MAX_CARDS).map((m) => {
            const isChosen = group.chosen?.source === m.source && group.chosen.id === m.id;
            const facts = showFacts(m);
            const fit = showFitWarnings({ year: group.year, name: group.name, count: group.retry || group.again ? undefined : group.paths.length }, m);
            if (m === first && noEpisodes) fit.push("None of your files matches an episode of this show.");
            const fits = mayRecommend({ name: group.name, year: group.year }, m) && !(m === first && noEpisodes);
            return (
              <div key={`${m.source}:${m.id}`} className={`kodi-match${m === best ? " best" : ""}${isChosen ? " chosen" : ""}`}>
                <Poster url={m.poster} posters={posters} />
                <div className="kodi-match-text">
                  <div className="kodi-sname">{showTitle(m)}</div>
                  <div className="kodi-meta">
                    {facts && <b className="kodi-facts">{facts} ·</b>}
                    {[shortNetworks(m.network), m.country].filter(Boolean).join(" · ") || "Network unknown"}
                    <span className={`kodi-source ${m.source}`}>{m.source === "tmdb" ? "TMDB" : "TVmaze"}</span>
                    {isChosen && <span className="kodi-picked">✓ Picked by you</span>}
                  </div>
                  <FitWarnings warnings={fit} />
                  {m.overview && <div className="kodi-overview">{m.overview}</div>}
                </div>
                <button className={`btn ${m === best ? "btn-primary" : "btn-outline"} kodi-btn`} onClick={() => onUse(m)}>
                  {fits ? "Use this show" : "Use anyway"}
                </button>
              </div>
            );
          })}
      </div>
      {s?.source === "tvmaze" && (
        <p className="kodi-hint kodi-tvmaze-credit">
          Episode data from{" "}
          <a href="https://www.tvmaze.com" target="_blank" rel="noreferrer">
            TVmaze.com
          </a>{" "}
          (CC BY-SA)
        </p>
      )}
    </section>
  );
}

function Poster({ url, posters }: { url?: string; posters: Record<string, string | null> }) {
  const data = url ? posters[url] : undefined;
  return <div className="kodi-poster">{data ? <img src={data} alt="" /> : <span>poster</span>}</div>;
}

function WhereLine({ preview, renameOnly }: { preview: KodiPreviewAnswer | null; renameOnly: boolean }) {
  // "Rename only": the hint above already says the files stay where they are (one line, not two).
  if (!preview || (renameOnly && preview.ok)) return <span>&nbsp;</span>;
  if (!preview.ok) return <span>{preview.message}</span>;
  const h = preview.preview.headline;
  const m = /^(Will create:|Will add to:) (.*)$/.exec(h);
  if (!m) return <span>{h}</span>;
  return (
    <span title={h}>
      {m[1]} <span className="kodi-mono">{m[2]}</span>
    </span>
  );
}

/** "Write your own": every placeholder (click inserts it at the cursor) and a live example. */
function CustomLayout({
  template,
  example,
  onSave,
  onClose,
}: {
  template: string;
  example?: { show: ShowMatch; row?: PreviewRow };
  onSave: (t: string) => void;
  onClose: () => void;
}) {
  const [text, setText] = useState(template);
  const input = useRef<HTMLInputElement>(null);
  const now = checkTemplate(text);
  const sample = example ? layoutExample(text, example.show, example.row) : layoutExample(text, { name: "Show Name", year: 2001, source: "tmdb" }, undefined);
  const insert = (token: string) => {
    const el = input.current;
    const at = el?.selectionStart ?? text.length;
    const to = el?.selectionEnd ?? at;
    const next = text.slice(0, at) + token + text.slice(to);
    setText(next);
    requestAnimationFrame(() => {
      el?.focus();
      el?.setSelectionRange(at + token.length, at + token.length);
    });
  };
  return (
    <div className="kodi-custom-panel" role="dialog" aria-label="Write your own layout">
      <div className="kodi-label">WRITE YOUR OWN LAYOUT</div>
      <div className="kodi-custom">
        <input ref={input} value={text} onChange={(e) => setText(e.target.value)} aria-label="Your own layout" spellCheck={false} autoFocus />
        <button className="btn btn-primary kodi-btn" disabled={now.length > 0} onClick={() => onSave(text)}>
          Use
        </button>
        <button className="btn btn-outline kodi-btn" onClick={onClose}>
          Cancel
        </button>
      </div>
      <div className="kodi-tokens">
        {PLACEHOLDER_HELP.map((h) => (
          <button key={h.token} className="kodi-token" onClick={() => insert(h.token)} title={`Insert ${h.token}`}>
            <code>{h.token}</code>
            <span>{h.meaning}</span>
          </button>
        ))}
      </div>
      <div className={`kodi-example${sample.ok ? "" : " bad"}`}>
        <span className="kodi-label">{sample.ok ? (example?.row ? `EXAMPLE (${fileName(example.row.source)})` : "EXAMPLE") : "CAN'T USE THIS LAYOUT YET"}</span>
        <span className={sample.ok ? "kodi-mono" : ""}>{sample.text}</span>
      </div>
    </div>
  );
}

function Notice({
  order,
  choice,
  loading,
  status,
  error,
  onAnswer,
  onCancel,
  onRetry,
}: {
  order: KodiPrepared["order"] | undefined;
  choice?: OrderChoice;
  loading: boolean;
  status: string;
  error?: string;
  onAnswer: (c: OrderChoice | undefined) => void;
  onCancel: () => void;
  onRetry: () => void;
}) {
  if (error) {
    const stopped = error === "Stopped.";
    return (
      <div className="kodi-notice decide" role="status">
        <span className="ic">!</span>
        <div className="q">{stopped ? <b>Stopped. No episode list yet.</b> : <><b>Couldn't get the episode list.</b> {error}</>}</div>
        <button className="btn btn-outline btn-small" onClick={onRetry}>
          Try again
        </button>
      </div>
    );
  }
  if (loading) {
    return (
      <div className="kodi-notice okay" role="status">
        <Busy text={status || "Getting the episode list and checking the episode order…"} onCancel={onCancel} />
      </div>
    );
  }
  const n = noticeFor(order, choice);
  if (order?.question && choice === "dvd") {
    // Key facts on one line; the explanation behind the ⓘ (owner, sixth round). Fixed height.
    return (
      <div className="kodi-notice okay" role="status">
        <span className="ic">✓</span>
        <div className="q kodi-dvd-line">
          <b>{DVD_STRIP.label}</b>
          <span className="kodi-dot">·</span>
          <span>📌 {DVD_STRIP.numbers}</span>
          <span className="kodi-dot">·</span>
          <InfoTip title={DVD_STRIP.tipTitle} text={DVD_STRIP.tip}>
            {DVD_STRIP.kodi}
          </InfoTip>
        </div>
        <button className="btn btn-ghost btn-small" onClick={() => onAnswer(undefined)}>
          Change
        </button>
      </div>
    );
  }
  // Nothing to say: the strip keeps its place, empty, so the table below doesn't move.
  if (n.tone === "silent") return <div className="kodi-notice okay silent" aria-hidden="true" />;
  if (n.tone === "decide") {
    return (
      <div className="kodi-notice decide" role="status">
        <span className="ic">i</span>
        <div className="q">
          <b>{n.bold}</b> {n.text}
        </div>
        <button className="btn btn-primary btn-small" onClick={() => onAnswer("kodi")}>
          {ORDER_BUTTON.kodi}
        </button>
        <button className="btn btn-outline btn-small" onClick={() => onAnswer("dvd")}>
          {ORDER_BUTTON.dvd}
        </button>
      </div>
    );
  }
  return (
    <div className="kodi-notice okay" role="status">
      <span className="ic">{n.tone === "ok" ? "✓" : "i"}</span>
      <div className="q">{n.text}</div>
      {n.canChange && (
        <button className="btn btn-ghost btn-small" onClick={() => onAnswer(undefined)}>
          Change
        </button>
      )}
    </div>
  );
}

/** A progress line with Cancel (owner, 2026-11-24: never a frozen-looking window). */
function Busy({ text, onCancel }: { text: string; onCancel: () => void }) {
  return (
    <span className="kodi-busy" role="status" aria-live="polite">
      <img className="kodi-busy-mascot" src={langolier} alt="" />
      <span className="kodi-busy-text">{text}</span>
      <button className="btn btn-ghost btn-small" onClick={onCancel}>
        Cancel
      </button>
    </span>
  );
}

/** Amber lines when a show clearly doesn't fit the files (year, number of episodes). */
function FitWarnings({ warnings }: { warnings: string[] }) {
  if (!warnings.length) return null;
  return (
    <div className="kodi-fit">
      {warnings.map((w) => (
        <div key={w}>⚠ {w}</div>
      ))}
    </div>
  );
}

function Row({
  row,
  showName,
  episodes,
  kodiOrder,
  selected,
  picked,
  disabled,
  onToggle,
  onPick,
}: {
  row: PreviewRow;
  showName: string;
  episodes: KodiPrepared["episodes"];
  kodiOrder: boolean;
  selected: boolean;
  picked?: { season: number; episode: number };
  disabled: boolean;
  onToggle: () => void;
  onPick: (value: string) => void;
}) {
  const badge = statusBadge(row);
  const note = rowNote(row, kodiOrder);
  const choose = needsChoice(row) || row.matchedBy === "picked";
  const movie = row.status === "movie";
  const cls = `kodi-tr${needsChoice(row) ? " u" : ""}${movie || row.status === "unchanged" ? " m" : ""}${row.status === "blocked" ? " b" : ""}`;
  const newName = row.target ? fileName(row.target) : "";
  const menu = choose ? (
    <select className="kodi-choose" value={picked ? `${picked.season}x${picked.episode}` : ""} disabled={disabled} onChange={(e) => onPick(e.target.value)}>
      <option value="">Choose episode ▾</option>
      {episodes.map((e) => (
        <option key={`${e.season}x${e.episode}`} value={`${e.season}x${e.episode}`}>
          {episodeLabel(e)}
        </option>
      ))}
    </select>
  ) : null;
  return (
    <div className={cls}>
      <span>
        <input type="checkbox" checked={selected} disabled={disabled || !canSelect(row)} onChange={onToggle} aria-label={`Rename ${fileName(row.source)}`} />
      </span>
      <span className="kodi-old" title={row.source}>
        {fileName(row.source)}
      </span>
      <span className="kodi-arr">→</span>
      {movie ? (
        <span className="kodi-new kodi-movie" title={MOVIE_NOTE}>
          Looks like a movie: left as it is (Movies mode comes later)
        </span>
      ) : (
        <span className="kodi-new" title={row.target}>
          <span className="kodi-new-line">
            {row.target ? <span className="kodi-new-name">{newName}</span> : <span className="kodi-new-name">{showName} - S??E?? - </span>}
            {menu}
          </span>
          {note && <small className={`tone-${note.tone}`}>{note.text}</small>}
        </span>
      )}
      <span className="kodi-status">
        <span className={`kodi-st ${badge.kind}`}>{badge.text}</span>
        {row.operation === "copy" && row.target && <span className="kodi-copy">copy</span>}
        {needsChoice(row) && (
          <button className="kodi-play" onClick={() => void window.spicy.kodiPlay(row.source)} title="Open in your video player to see which episode it is">
            ▶ Play
          </button>
        )}
      </span>
    </div>
  );
}

function RunProgress({ progress, copying }: { progress: { done: number; total: number; file: string }; copying: boolean }) {
  const pct = progress.total ? Math.round((progress.done / progress.total) * 100) : 0;
  return (
    <div className="kodi-progress">
      <span className="kodi-sum ellipsis">
        <b>
          {copying ? "Copying and checking" : "Renaming"} {Math.min(progress.done + 1, progress.total)} of {progress.total}
        </b>
        {progress.file ? ` · ${fileName(progress.file)}` : ""}
      </span>
      <div className="batch-track kodi-track">
        <div className="batch-fill" style={{ width: `${pct}%` }} />
        <img className="langolier chomping" src={langolier} alt="" style={{ left: `max(-6px, calc(${pct}% - 22px))` }} />
      </div>
    </div>
  );
}

function DoneStep({
  group,
  nextShow,
  hideDvdReminder,
  onUndo,
  onNext,
  onMore,
  onBack,
  onDismissReminder,
}: {
  group: Group;
  nextShow?: Group;
  hideDvdReminder?: boolean;
  onUndo: () => void;
  onNext: () => void;
  onMore: () => void;
  onBack: (paths: string[]) => void;
  onDismissReminder: (hide: boolean) => void;
}) {
  const r = group.result!;
  // Ticking "Don't show this reminder again" keeps it on THIS screen (the box can be unticked);
  // it is gone from the next Done screen on.
  const [reminderShown] = useState(() => showDvdReminder(group.prepared?.order.question ? group.choice : undefined, hideDvdReminder));
  const copied = r.copied.length;
  const moved = r.renamed.length;
  const first = r.renamed[0]?.to ?? r.copied[0]?.to;
  const notMoved = r.notMoved ?? [];
  const leftVideos = notMoved.filter((n) => n.video).map((n) => n.from);
  const u = group.undo;
  const undone = !!u && !("error" in u);
  return (
    <section className="kodi-card kodi-done">
      <div className="kodi-label">DONE</div>
      <h2 className="kodi-done-title">{doneHeadline(r, notMoved)}</h2>
      {r.error && <p className="error-text">{r.error}</p>}
      {first && (
        <p className="kodi-hint">
          {copied && !moved ? "Copied to" : "Now in"} <span className="kodi-mono">{first.slice(0, Math.max(first.lastIndexOf("\\"), first.lastIndexOf("/")))}</span>
        </p>
      )}
      {r.message && <p>{r.message}</p>}
      {r.leftovers.filter((l) => l.message).map((l) => (
        <p key={l.folder} className="kodi-hint">
          {l.message} <span className="kodi-mono">{l.folder}</span>
        </p>
      ))}
      {notMoved.length > 0 && (
        <div className="kodi-notmoved" role="status">
          <div className="kodi-notmoved-head">
            <b>
              {notMoved.length} file{notMoved.length === 1 ? " was" : "s were"} not moved
            </b>{" "}
            and {notMoved.length === 1 ? "is" : "are"} still in {notMoved.length === 1 ? "its" : "their"} old place:
          </div>
          <ul className="kodi-list">
            {notMoved.map((s) => (
              <li key={s.from} title={s.from}>
                <span className="kodi-mono">{fileName(s.from)}</span>: {s.reason}
              </li>
            ))}
          </ul>
        </div>
      )}
      {u && "error" in u && <p className="error-text">Undo didn't run: {u.error}</p>}
      {undone && <UndoSummary u={u as KodiUndoResult} />}
      {first && !undone && (reminderShown || showDvdReminder(group.prepared?.order.question ? group.choice : undefined, hideDvdReminder)) && (
        <DvdReminder folder={kodiSourceFolder(first)} dismissed={!!hideDvdReminder} onDismiss={onDismissReminder} />
      )}
      <div className="kodi-done-actions">
        {first && (
          <button className="btn btn-outline" onClick={() => void window.spicy.showInFolder(first)}>
            <Icon name="folder" size={16} /> Open folder
          </button>
        )}
        {r.undoFile && !undone && (
          <button className="btn btn-outline" onClick={onUndo}>
            <Icon name="retry" size={16} /> Undo this job
          </button>
        )}
        <span className="batch-spacer" />
        {leftVideos.length > 0 && !undone && (
          <button className="btn btn-primary" onClick={() => onBack(leftVideos)}>
            Back to {leftVideos.length === 1 ? "this file" : `these ${leftVideos.length}`}
          </button>
        )}
        {nextShow ? (
          <button className={`btn ${leftVideos.length && !undone ? "btn-outline" : "btn-primary"}`} onClick={onNext}>
            Next show: {nextShow.chosen ? showTitle(nextShow.chosen) : nextShow.name}
          </button>
        ) : (
          <button className={`btn ${leftVideos.length && !undone ? "btn-outline" : "btn-primary"}`} onClick={onMore}>
            Name more files
          </button>
        )}
      </div>
    </section>
  );
}

/** Done screen, DVD order: "One last thing for Kodi", collapsed by default (owner, sixth round). */
function DvdReminder({ folder, dismissed, onDismiss }: { folder: string; dismissed: boolean; onDismiss: (hide: boolean) => void }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="kodi-reminder">
      <div className="kodi-reminder-head">{DVD_REMINDER.heading}</div>
      <div>
        {DVD_REMINDER.line}{" "}
        <button className="kodi-link kodi-reminder-toggle" aria-expanded={open} onClick={() => setOpen(!open)}>
          {open ? DVD_REMINDER.less : DVD_REMINDER.more}
        </button>
      </div>
      {open && (
        <div className="kodi-reminder-body">
          <div>
            {DVD_REMINDER.folder("")}
            <span className="kodi-mono">{folder}</span> <span className="kodi-hint">{DVD_REMINDER.folderNote}</span>
          </div>
          <ol>
            {DVD_REMINDER.steps.map((t) => (
              <li key={t}>{t}</li>
            ))}
          </ol>
          <div className="kodi-hint">{DVD_REMINDER.jellyfin}</div>
          <label className="kodi-check kodi-reminder-dismiss">
            <input type="checkbox" checked={dismissed} onChange={(e) => onDismiss(e.target.checked)} />
            {DVD_REMINDER.dismiss}
          </label>
        </div>
      )}
    </div>
  );
}

/**
 * A blue ⓘ with short text and a styled tooltip that opens on hover or keyboard focus (a native
 * title tooltip can't hold a heading). Positioned over the page, so nothing moves.
 */
function InfoTip({ title, text, children }: { title: string; text: string; children: string }) {
  return (
    <span className="kodi-info kodi-tip" tabIndex={0} aria-label={`${children}. ${title} ${text}`}>
      <span className="kodi-info-mark">ⓘ</span> {children}
      <span className="kodi-tip-pop" role="tooltip">
        <b>{title}</b>
        <span>{text}</span>
      </span>
    </span>
  );
}

function UndoSummary({ u }: { u: KodiUndoResult }) {
  const back = u.restored.length + u.removedCopies.length;
  return (
    <div className="kodi-undo">
      <p>
        <b>Undone:</b> {u.restored.length} file{u.restored.length === 1 ? "" : "s"} put back
        {u.removedCopies.length ? `, ${u.removedCopies.length} cop${u.removedCopies.length === 1 ? "y" : "ies"} removed` : ""}.
        {back === 0 && u.skipped.length === 0 ? " Nothing needed undoing." : ""}
      </p>
      {u.skipped.length > 0 && (
        <ul className="kodi-list">
          {u.skipped.map((s) => (
            <li key={s.from}>
              {fileName(s.from)} (left alone): {s.reason}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** After "Rename again": the job's files as they are now, and what changed since the job. */
function AgainNotice({ changes, files }: { changes: RenameAgainChange[]; files: number }) {
  return (
    <div className={`kodi-again${changes.length ? " warn" : ""}`} role="status">
      <span className="kodi-again-head">{renameAgainHeadline(changes, files)}</span>
      {changes.length > 0 && (
        <ul>
          {changes.map((c) => (
            <li key={c.path} title={c.path}>
              {changeText(c)}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function HistoryDialog({ onClose, onRenameAgain }: { onClose: () => void; onRenameAgain: (file: string) => Promise<string | undefined> }) {
  const [jobs, setJobs] = useState<KodiJob[] | null>(null);
  const [results, setResults] = useState<Record<string, KodiUndoResult | { error: string }>>({});
  const [confirmClear, setConfirmClear] = useState(false);
  const reload = () => void window.spicy.kodiHistory().then(setJobs);
  useEffect(reload, []);
  return (
    <Dialog title="Rename history" onClose={onClose}>
      <p className="muted">One entry per rename job. Undo puts that job's files back; later jobs are not touched.</p>
      <div className="kodi-history">
        {jobs === null && <p className="muted">Reading…</p>}
        {jobs?.length === 0 && <p className="muted">No renames yet.</p>}
        {jobs?.map((j) => {
          const res = results[j.file];
          return (
            <div key={j.file} className="kodi-job">
              <div className="kodi-job-line">
                <span className="kodi-job-label">{j.label}</span>
                {j.undone && !j.canUndo ? (
                  <>
                    <span className="muted" title={j.canRenameAgain ? undefined : RENAME_AGAIN_UNAVAILABLE}>
                      Undone
                    </span>
                    {j.canRenameAgain && (
                      <button
                        className="btn btn-outline btn-small"
                        title={RENAME_AGAIN_TIP}
                        onClick={async () => {
                          const error = await onRenameAgain(j.file);
                          if (error) setResults((x) => ({ ...x, [j.file]: { error } }));
                        }}
                      >
                        {RENAME_AGAIN_LABEL}
                      </button>
                    )}
                  </>
                ) : (
                  <button
                    className="btn btn-outline btn-small"
                    disabled={!j.canUndo}
                    onClick={async () => {
                      const r = await window.spicy.kodiUndo(j.file);
                      setResults((x) => ({ ...x, [j.file]: r.ok ? r.result : { error: r.message } }));
                      reload();
                    }}
                  >
                    Undo
                  </button>
                )}
              </div>
              {res && "error" in res && <p className="error-text">{res.error}</p>}
              {res && !("error" in res) && <UndoSummary u={res} />}
            </div>
          );
        })}
      </div>
      <div className="modal-actions">
        {confirmClear ? (
          <>
            <span className="kodi-confirm">{CLEAR_HISTORY_CONFIRM}</span>
            <button className="btn btn-outline" onClick={() => setConfirmClear(false)}>
              Cancel
            </button>
            <button
              className="btn btn-outline btn-danger"
              onClick={async () => {
                await window.spicy.kodiClearHistory();
                setConfirmClear(false);
                reload();
              }}
            >
              Clear
            </button>
          </>
        ) : (
          <>
            <button className="btn btn-ghost" disabled={!jobs?.length} onClick={() => setConfirmClear(true)}>
              {CLEAR_HISTORY_LABEL}
            </button>
            <button className="btn btn-primary" onClick={onClose}>
              Close
            </button>
          </>
        )}
      </div>
    </Dialog>
  );
}

/** TMDB's approved logo + the credit line (TMDB terms; TVmaze CC BY-SA). */
export function Credit() {
  return (
    <span className="kodi-cred">
      <img src={tmdbLogo} alt="TMDB" className="tmdb-logo" />
      <span>
        Episode data from TMDB and{" "}
        <a href="https://www.tvmaze.com" target="_blank" rel="noreferrer">
          TVmaze.com
        </a>
      </span>
    </span>
  );
}
