// Start: the wizard (spec "Wizard", Milestone 6), the files to work on, and saved presets.
// Drop files first (optional), answer at most four questions, and the normal tool screen opens
// with those files and the settings filled in, each choice explained. The wizard only picks a
// recipe and option values (src/shared/wizard.ts); it has no encoding logic of its own.

import type { RowChange } from "../../../shared/commandRows";
import { useEffect, useMemo, useState, type DragEvent } from "react";
import { getRecipe, RECIPES } from "../../../recipes";
import type { EncoderId, OptionValues, Recipe } from "../../../recipes/types";
import { basename, dirname } from "../../../shared/output";
import { clipsFolder, inspectTarget, readyText, startItem, toRead, wizardPaths, wizardProbes, type StartItem } from "../../../shared/startFiles";
import { askedOrder, wizardStep, type WizardAnswer, type WizardOpen, type WizardResult } from "../../../shared/wizard";
import { Icon } from "../components/Icon";
import { listAllPresets, onPresetsChanged, savePreset } from "../presets";

/** Every file type some tool takes (worked out when first needed: the recipe list and this file load in a cycle). */
let allAccepts: string[] | null = null;
const ALL = () => (allAccepts ??= [...new Set(RECIPES.flatMap((r) => r.accepts))]);

const SECTION_OF: Record<Recipe["section"], WizardResult["section"]> = {
  compress: "shrink",
  publish: "publish",
  streamdeck: "streamdeck",
  transparent: "transparent",
  audio: "audio",
  utilities: "utilities",
  // My Tools are not in RECIPES, so the wizard and Start's preset list never lead there.
  custom: "utilities",
};

export interface StartHandoff {
  recipeId: string;
  section: WizardResult["section"];
  options: OptionValues;
  reasons: string[];
  title: string;
  files: string[];
  /** The user's preset these settings came from, so the tool's Preset dropdown shows its name. */
  presetName?: string;
  /** That card's advanced changes (stage 5b). */
  changes?: RowChange[];
  /** The tab "← Back" returns to on the opened tool (Screensaver's Make a stencil). */
  back?: string;
}

interface Props {
  ffmpegReady: boolean;
  gpus: EncoderId[] | null;
  onOpenTool: (h: StartHandoff) => void;
  onFileInfo: (path: string | null) => void;
  /** "Cut the best parts from my clips": Clip Cutter, with the folder of the first file dropped here. */
  onOpenClips: (folder: string | null) => void;
  /** "Organize TV episodes": Media Organizer, with the files dropped here. */
  onOpenOrganizer: (paths: string[]) => void;
  /** A preset was saved to My Tools (the sidebar item flashes). */
  onSavedToMyTools: () => void;
}


interface SavedPreset {
  recipe: Recipe;
  name: string;
  options: OptionValues;
  changes?: RowChange[];
  /** Its My Tools colour (orange when none was chosen), shown here too (owner, 2026-11-24). */
  color?: string;
}

const toolName = (id: string) => {
  const r = getRecipe(id);
  return r ? (r.shortName ?? r.name) : id;
};

/** The sidebar section each first answer leads to, so "Saved presets" can show only those. */
const GOAL_SECTION: Record<string, WizardResult["section"]> = {
  shrink: "shrink",
  publish: "publish",
  deck: "streamdeck",
  transparent: "transparent",
  audio: "audio",
  remux: "utilities",
  subtitles: "utilities",
  images: "utilities",
};

/** "your 3 files", "your folder", "your 2 folders and 1 file". */
function droppedText(items: StartItem[]): string {
  const folders = items.filter((i) => i.folder).length;
  const files = items.length - folders;
  const n = (k: number, one: string) => (k === 1 ? `1 ${one}` : `${k} ${one}s`);
  if (!files) return folders === 1 ? "your folder" : `your ${n(folders, "folder")}`;
  if (!folders) return `your ${n(files, "file")}`;
  return `your ${n(folders, "folder")} and ${n(files, "file")}`;
}

/** Answers in the order given, under their group headings (an answer without a group gets no heading). */
function groupAnswers(answers: WizardAnswer[]): { group?: string; answers: WizardAnswer[] }[] {
  const out: { group?: string; answers: WizardAnswer[] }[] = [];
  for (const a of answers) {
    const last = out[out.length - 1];
    if (last && last.group === a.group) last.answers.push(a);
    else out.push({ group: a.group, answers: [a] });
  }
  return out;
}

export function StartScreen({ ffmpegReady, gpus, onOpenTool, onFileInfo, onOpenClips, onOpenOrganizer, onSavedToMyTools }: Props) {
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [files, setFiles] = useState<StartItem[]>([]);
  /** Nothing in the last drop could be used: one short line says so. */
  const [unusable, setUnusable] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [presets, setPresets] = useState<SavedPreset[]>([]);
  const [presetName, setPresetName] = useState("");
  /** The name just saved to My Tools, for "Saved to Command Builder ✓" (the list there is "My tools"). */
  const [savedAs, setSavedAs] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const ctx = useMemo(() => ({ gpus: gpus ?? [], probes: wizardProbes(files), paths: wizardPaths(files) }), [gpus, files]);
  const step = wizardStep(answers, ctx);
  const asked = askedOrder(answers, ctx);
  const reading = files.some((f) => f.reading > 0);

  useEffect(() => {
    // Presets of built-in tools only (My Tools' own commands never come here).
    const load = () =>
      void listAllPresets().then((all) =>
        setPresets(all.flatMap((p) => {
          const recipe = getRecipe(p.recipeId);
          return recipe && RECIPES.includes(recipe) ? [{ recipe, name: p.name, options: p.options, changes: p.changes, color: p.color }] : [];
        })),
      );
    load();
    return onPresetsChanged(load);
  }, []);

  useEffect(() => {
    // A new result (or going back) starts fresh: saving is always a new choice.
    setSavedAs(null);
    setError(null);
    if (step.kind === "result") setPresetName(step.result.suggestedName);
  }, [step.kind === "result" ? step.result.recipeId + JSON.stringify(step.result.options) : ""]);

  // ---------- files ----------

  // A dropped folder stays one row and goes to the tool as a folder (startFiles.ts); the files inside, with every
  // subfolder, are what the questions look at.
  const addPaths = async (paths: string[]) => {
    if (!paths.length) return;
    setUnusable(false);
    const have = new Set(files.map((f) => f.path.toLowerCase()));
    const fresh: StartItem[] = [];
    for (const p of paths) {
      if (have.has(p.toLowerCase())) continue;
      const item = startItem(p, (await window.spicy.expandPaths([p], ALL(), "tree")).files);
      if (item) fresh.push({ ...item, reading: toRead(item).length });
    }
    if (!fresh.length) {
      if (!paths.every((p) => have.has(p.toLowerCase()))) setUnusable(true);
      return;
    }
    setFiles((prev) => [...prev, ...fresh]);
    for (const item of fresh) {
      for (const f of toRead(item)) {
        void window.spicy.probe(f).then((r) => {
          setFiles((prev) =>
            prev.map((x) => (x.path === item.path ? { ...x, probes: { ...x.probes, [f]: r.ok ? r.probe : null }, reading: x.reading - 1 } : x)),
          );
          // A file with a picture gets a small thumbnail in Files (folders keep their icon).
          if (!item.folder && r.ok && r.probe.video) {
            void window.spicy.thumbnail(f, r.probe.durationSec ?? null).then((thumb) =>
              setFiles((prev) => prev.map((x) => (x.path === item.path ? { ...x, thumb } : x))),
            );
          }
        });
      }
    }
  };
  const onDrop = (e: DragEvent) => {
    e.preventDefault();
    setDragging(false);
    void addPaths(Array.from(e.dataTransfer.files).map((f) => window.spicy.pathForFile(f)).filter(Boolean));
  };
  const pick = async () => {
    const res = await window.spicy.pickFiles(ALL());
    if (res) void addPaths(res.files);
  };

  // ---------- wizard ----------

  /** Screens with nothing to fill in open straight away, with the files dropped here (docs/26 A). */
  const openScreen = (screen: WizardOpen) => {
    if (screen === "inspect") onFileInfo(inspectTarget(files));
    else if (screen === "clips") onOpenClips(clipsFolder(files, dirname));
    else onOpenOrganizer(files.map((f) => f.path));
    setAnswers({});
  };
  const answer = (id: string, value: string) => {
    const next = { ...answers, [id]: value };
    const s = wizardStep(next, ctx);
    if (s.kind === "open") return openScreen(s.screen);
    setAnswers(next);
  };
  const back = () => {
    const last = asked[asked.length - 1];
    if (!last) return;
    setAnswers((a) => {
      const { [last]: _drop, ...rest } = a;
      return rest;
    });
  };
  const restart = () => setAnswers({});

  /** Saves the answers straight away (it does not wait for Open). */
  const saveToMyTools = async (r: WizardResult) => {
    setError(null);
    const name = presetName.trim();
    const res = await savePreset(r.recipeId, name, r.options);
    if (!res.ok) return setError(res.message);
    setSavedAs(name);
    onSavedToMyTools();
  };

  const open = (r: WizardResult) => {
    onOpenTool({ recipeId: r.recipeId, section: r.section, options: r.options, reasons: r.reasons, title: "Set by the wizard", files: files.map((f) => f.path), presetName: savedAs ?? undefined });
    setAnswers({});
  };

  // "Saved presets": all of them on the first question; once the path is chosen, only that tool's
  // (at the result) or that section's (on the questions in between).
  const shown =
    step.kind === "result"
      ? presets.filter((p) => p.recipe.id === step.result.recipeId)
      : answers.goal && GOAL_SECTION[answers.goal]
        ? presets.filter((p) => SECTION_OF[p.recipe.section] === GOAL_SECTION[answers.goal])
        : presets;
  const filtered = shown !== presets;

  const usePreset = (p: SavedPreset) =>
    onOpenTool({
      recipeId: p.recipe.id,
      section: SECTION_OF[p.recipe.section],
      options: p.options,
      reasons: [`Saved preset "${p.name}"`],
      title: `Preset: ${p.name}`,
      files: files.map((f) => f.path),
      presetName: p.name,
      changes: p.changes,
    });

  return (
    <div
      className={`tool-screen start-screen${dragging ? " dragging" : ""}`}
      onDragOver={(e) => {
        e.preventDefault();
        setDragging(true);
      }}
      onDragLeave={(e) => {
        if (e.currentTarget === e.target) setDragging(false);
      }}
      onDrop={onDrop}
    >
      <div className="page-heading">
        <span className="page-heading-icon">
          <Icon name="home" size={34} />
        </span>
        <h1>START</h1>
        <span className="page-heading-divider" />
        <span className="page-heading-sub">Answer a few questions to find the right tool and recommended settings.</span>
      </div>

      <div className="start-grid">
        {/* ---------- the wizard ---------- */}
        <section className="panel bracketed wizard-panel">
          <div className="panel-header">
            <h2>
              {step.kind === "question" ? (
                <>
                  Question {asked.length + 1} <span className="muted">of up to 4</span>
                </>
              ) : (
                "Ready"
              )}
            </h2>
            {asked.length > 0 && (
              <div className="wizard-nav">
                <button className="btn btn-ghost" onClick={back}>
                  ← Back
                </button>
                <button className="btn btn-ghost" onClick={restart}>
                  Start over
                </button>
              </div>
            )}
          </div>
          <div className={`panel-body wizard-body${step.kind === "question" && step.question.answers.some((a) => a.group) ? " grouped" : ""}`}>
            {step.kind === "question" && (
              <>
                <h3 className="wizard-question">{step.question.text}</h3>
                {step.question.hint && <p className="muted wizard-hint">{step.question.hint}</p>}
                {step.question.id === "tracks" && reading && <p className="muted wizard-hint">Still reading your files…</p>}
                {groupAnswers(step.question.answers).map((g) => (
                  <div key={g.group ?? "answers"} className={g.group ? "wizard-group" : undefined}>
                    {g.group && <h4 className="wizard-group-heading">{g.group}</h4>}
                    <div className={`wizard-answers${g.group ? " wizard-answers-grouped" : ""}`}>
                      {g.answers.map((a) => (
                        <button key={a.value} className="wizard-answer" onClick={() => answer(step.question.id, a.value)}>
                          <span className="wizard-answer-label">
                            {a.label}
                            {a.recommended && <span className="tag-recommended">Recommended</span>}
                          </span>
                          {a.hint && <span className="wizard-answer-hint">{a.hint}</span>}
                        </button>
                      ))}
                    </div>
                  </div>
                ))}
              </>
            )}

            {step.kind === "result" && (
              <>
                <h3 className="wizard-question">{toolName(step.result.recipeId)}</h3>
                <ul className="wizard-reasons">
                  {step.result.reasons.map((r) => (
                    <li key={r}>
                      <Icon name="check" size={16} /> {r}
                    </li>
                  ))}
                </ul>
                <div className="wizard-save">
                  <label className="wizard-save-label" htmlFor="wizard-save-name">
                    Keep these settings for next time
                  </label>
                  <div className="wizard-save-row">
                    <input
                      id="wizard-save-name"
                      className="input wizard-save-name"
                      value={presetName}
                      maxLength={60}
                      onChange={(e) => {
                        setPresetName(e.target.value);
                        setSavedAs(null);
                      }}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" && presetName.trim()) void saveToMyTools(step.result);
                      }}
                      placeholder="Name"
                    />
                    <button className="btn btn-outline" disabled={!presetName.trim() || savedAs !== null} onClick={() => void saveToMyTools(step.result)}>
                      <Icon name="star" size={16} /> Save to Command Builder
                    </button>
                  </div>
                  {savedAs !== null && (
                    <p className="saved-tick" role="status">
                      Saved to Command Builder ✓
                    </p>
                  )}
                </div>
                {error && <p className="notice notice-error">{error}</p>}
                <div className="wizard-actions">
                  <button className="btn btn-primary btn-big" disabled={!ffmpegReady} onClick={() => open(step.result)}>
                    Open {toolName(step.result.recipeId)} <Icon name="chevron" />
                  </button>
                  <span className="muted">{files.length ? `with ${droppedText(files)}` : "then add your files there"}</span>
                </div>
              </>
            )}

          </div>
        </section>

        <div className="start-side">
          {/* ---------- files ---------- */}
          <section className={`panel bracketed start-files-panel${files.length ? " loaded" : ""}`}>
            <div className="panel-header">
              <h2>
                <Icon name="fileAdd" /> {files.length ? readyText(files) : "Files"}
              </h2>
              {files.length > 0 && (
                <button
                  className="btn btn-ghost"
                  onClick={() => {
                    setFiles([]);
                    setUnusable(false);
                  }}
                >
                  Clear
                </button>
              )}
            </div>
            <div className="panel-body">
              {files.length === 0 ? (
                <div className="start-drop">
                  <Icon name="download" size={30} />
                  <p>Drop files here first (optional)</p>
                  <p className="muted">They open in the tool you pick, and the questions can mention their tracks.</p>
                  <button className="btn btn-outline" onClick={() => void pick()} disabled={!ffmpegReady}>
                    Choose files
                  </button>
                </div>
              ) : (
                <ul className={`start-files${files.length <= 2 ? " few" : ""}`}>
                  {files.map((f) => {
                    const probe = f.probes[f.path];
                    return (
                      <li key={f.path} title={f.path}>
                        <span className="start-file-thumb">
                          {f.thumb ? <img src={f.thumb} alt="" /> : <Icon name={f.folder ? "folder" : probe && !probe.video ? "audio" : "film"} size={files.length <= 2 ? 34 : 20} />}
                        </span>
                        <span className="start-file-text">
                          <span className="start-file-name">{basename(f.path)}</span>
                          <span className="muted">
                            {f.folder
                              ? `${f.inside.length} file${f.inside.length === 1 ? "" : "s"} inside`
                              : f.reading
                                ? "reading…"
                                : probe
                                  ? `${probe.audio.length} audio · ${probe.subtitles.length} subs`
                                  : "unreadable"}
                          </span>
                        </span>
                      </li>
                    );
                  })}
                </ul>
              )}
              {unusable && <p className="muted start-unusable">Nothing there can be used: no video, sound or picture files.</p>}
            </div>
          </section>

          {/* ---------- presets ---------- */}
          <section className="panel bracketed">
            <div className="panel-header">
              <h2>
                <Icon name="star" /> Saved presets
              </h2>
            </div>
            <div className="panel-body">
              {shown.length === 0 ? (
                <p className="muted">
                  {filtered && presets.length > 0
                    ? "No saved presets for this tool yet."
                    : "Presets you save (here or in a tool) appear here and in Command Builder for one click next time."}
                </p>
              ) : (
                <div className="start-presets">
                  {shown.map((p) => (
                    <button key={`${p.recipe.id}/${p.name}`} className={`start-preset user-preset color-${p.color ?? "orange"}`} onClick={() => usePreset(p)} disabled={!ffmpegReady}>
                      <span className="start-preset-name">{p.name}</span>
                      <span className="muted">{p.recipe.shortName ?? p.recipe.name}</span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          </section>
        </div>
      </div>
    </div>
  );
}
