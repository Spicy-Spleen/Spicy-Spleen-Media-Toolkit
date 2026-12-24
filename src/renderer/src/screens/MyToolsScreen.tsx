// My Tools (polish list, first feature after the release work): the user's own FFmpeg commands as
// tools. Each tool runs through the normal tool screen (file list, queue, progress, .partial,
// never overwrites) with a "Custom" badge. Tools are made by pasting a command, from "Save as my
// tool" in any tool's Show command, or by importing a BAT file; they can be exported and imported.
// Saved presets of the built-in tools also show here as cards ("Shrink preset"): they are stored
// with the presets (one shared store, so they still appear in that tool's Preset dropdown), and a
// card opens that tool with its settings. Presets and custom commands stay separate underneath.

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { getRecipe, RECIPES } from "../../../recipes";
import type { EncoderId, OptionValues } from "../../../recipes/types";
import {
  aiPrompt,
  CUSTOM_ACCEPTS,
  customRecipe,
  failureReport,
  confirmedInEditor,
  isTrusted,
  keepsConfirmation,
  looksLikeCommand,
  parseCommand,
  soundOnlyType,
  quoteArg,
  TOOL_COLORS,
  toolPrefix,
  validateTool,
  type BatCommand,
  type CustomTool,
} from "../../../shared/customTools";
import type { ToolTestResult, UserPreset } from "../../../shared/ipc";
import { cardBaseArgs, changesFromEdit, describeChange, findOverrides, outputExtChange, staticAutomatic } from "../../../shared/cardChanges";
import { applyToArgs, OUTPUT_CHANGE, parseRows, rowsOfArgs, type Detected, type RowChange } from "../../../shared/commandRows";
import { EDITOR_TEXT } from "../../../shared/editorText";
import { useCommandHistory } from "../commandHistory";
import { CommandRows } from "../components/CommandRows";
import { CommandTest } from "../components/CommandTest";
import { ResizableTextarea } from "../components/ResizableTextarea";
import { ConfirmCommand, Dialog } from "../components/Dialog";
import type { QueueState } from "../../../shared/queue";
import { useEscape } from "../useEscape";
import { Icon } from "../components/Icon";
import { isWebpMessage, NewerFfmpeg } from "../components/NewerFfmpeg";
import { formatBytes, formatDuration } from "../format";
import { deletePreset, listAllPresets, onPresetsChanged, updatePreset } from "../presets";
import { ToolScreen } from "./ToolScreen";

export interface ToolSeed {
  /** A command line to start from (Show command → Save as my tool). */
  command: string;
  /** The built-in tool it came from, for the suggested name. */
  from: string;
  /** The output file type when the command ends with {output} (Voice effects → Change it in Command Builder). */
  ext?: string;
  n: number;
}

interface Props {
  ffmpegReady: boolean;
  queue: QueueState;
  gpus: EncoderId[] | null;
  seed: ToolSeed | null;
  /** A preset card: open its tool with the preset's settings (and its advanced changes). */
  onOpenPreset: (recipeId: string, name: string, options: OptionValues, changes?: RowChange[]) => void;
}

type View =
  | { kind: "list" }
  | { kind: "tool"; id: string }
  | { kind: "edit"; draft: CustomTool; commandText: string; back: View; /** The request just copied for an AI (docs/28 #2). */ asked?: string }
  /** A tool card (a preset of a built-in tool): its command with advanced changes (stage 5b). */
  | { kind: "card"; preset: UserPreset };

const EMPTY: CustomTool = { version: 1, id: "", name: "", description: "", notes: "", color: "orange", args: [], outputExt: "mp4" };
/** The description is one line. */
const oneLine = (s: string) => s.replace(/\s+/g, " ").trim();
/** Puts the cursor in the Command box, ready to paste. */
const focusCommand = () => requestAnimationFrame(() => document.getElementById("tool-cmd")?.focus());
const commandOf = (args: string[]) => (args.length ? `ffmpeg ${args.map(quoteArg).join(" ")}` : "");

/** A built-in tool's name for a preset card, e.g. "Shrink". */
const presetToolName = (recipeId: string) => {
  const r = getRecipe(recipeId);
  return r ? (r.shortName ?? r.name) : recipeId;
};

export function MyToolsScreen({ ffmpegReady, queue, gpus, seed, onOpenPreset }: Props) {
  const [tools, setTools] = useState<CustomTool[]>([]);
  const [presets, setPresets] = useState<UserPreset[]>([]);
  /** Encoders found in the user's FFmpeg: the command rows only offer these (editor rule 5). */
  const [encoders, setEncoders] = useState<string[] | undefined>(undefined);
  useEffect(() => {
    if (ffmpegReady) void window.spicy.ffmpegStatus().then((st) => setEncoders(st.ok ? st.encoders : undefined));
  }, [ffmpegReady]);
  const detected: Detected = useMemo(
    () => ({ encoders, gpu: { nvenc: { ok: !!gpus?.includes("nvenc") }, amf: { ok: !!gpus?.includes("amf") }, qsv: { ok: !!gpus?.includes("qsv") } } }),
    [encoders, gpus],
  );
  const [view, setViewState] = useState<View>({ kind: "list" });
  /** Opening an editor clears an old notice (e.g. "Saved …" from before). */
  const setView = (v: View) => {
    if (v.kind === "edit" || v.kind === "card") setNotice(null);
    setViewState(v);
  };
  /** Tools opened this session stay mounted, so their file lists survive switching. */
  const [opened, setOpened] = useState<string[]>([]);
  const [notice, setNotice] = useState<{ text: string; kind: "info" | "error" } | null>(null);
  /** docs/27 #11: the main page's Ask an AI… window. */
  const [askAi, setAskAi] = useState(false);
  const closeAskAi = useCallback(() => setAskAi(false), []);
  const [batPick, setBatPick] = useState<{ file: string; commands: BatCommand[] } | null>(null);
  const [confirm, setConfirm] = useState<{ tool: CustomTool; resolve: (ok: boolean) => void } | null>(null);
  const [askDelete, setAskDelete] = useState<CustomTool | null>(null);

  const reload = async () => setTools(await window.spicy.toolsList());
  useEffect(() => void reload(), []);
  useEffect(() => {
    // Presets of built-in tools only; kept fresh when one is saved anywhere (e.g. the wizard).
    const load = () =>
      void listAllPresets().then((all) =>
        setPresets(
          all.filter((p) => {
            const r = getRecipe(p.recipeId);
            return !!r && RECIPES.includes(r);
          }),
        ),
      );
    load();
    return onPresetsChanged(load);
  }, []);

  // "Save as my tool" from another tool's Show command.
  useEffect(() => {
    if (!seed) return;
    const parsed = parseCommand(seed.command);
    setView({
      kind: "edit",
      draft: { ...EMPTY, name: `${seed.from} (my version)`, description: `My version of ${seed.from}`, outputExt: parsed.outputExt || seed.ext || "mp4" },
      commandText: commandOf(parsed.error ? [] : parsed.args) || seed.command,
      back: { kind: "list" },
    });
  }, [seed?.n]);

  const open = (id: string) => {
    setOpened((o) => (o.includes(id) ? o : [...o, id]));
    setView({ kind: "tool", id });
  };

  /** Asks "Only run commands you understand or trust" before a command's first run. */
  const ensureTrusted = (tool: CustomTool): Promise<boolean> =>
    isTrusted(tool)
      ? Promise.resolve(true)
      : new Promise((resolve) =>
          setConfirm({
            tool,
            resolve: async (ok) => {
              setConfirm(null);
              if (ok && tool.id) {
                const t = await window.spicy.toolTrust(tool.id, JSON.stringify(tool.args));
                await reload();
                resolve(!!t);
              } else resolve(ok);
            },
          }),
        );

  const importFile = async () => {
    setNotice(null);
    const r = await window.spicy.toolImport();
    if (!r) return;
    if (r.kind === "error") setNotice({ text: r.message, kind: "error" });
    else if (r.kind === "tool") {
      await reload();
      setNotice({ text: `Imported "${r.tool.name}". Check its command: you'll be asked to confirm it before it first runs.`, kind: "info" });
      open(r.tool.id);
    } else if (r.commands.length === 1) startFromBat(r.file, r.commands[0]);
    else setBatPick({ file: r.file, commands: r.commands });
  };

  const startFromBat = (file: string, c: BatCommand) => {
    setBatPick(null);
    const name = file.split(/[\\/]/).pop()!.replace(/\.(bat|cmd)$/i, "");
    setView({
      kind: "edit",
      draft: { ...EMPTY, name, description: `From ${name}.bat`, notes: `Imported from ${file}:\n${c.line}`, outputExt: c.parsed.outputExt || "mp4" },
      commandText: c.parsed.error ? c.line : commandOf(c.parsed.args),
      back: { kind: "list" },
    });
  };

  const current = view.kind === "tool" ? tools.find((t) => t.id === view.id) ?? null : null;

  return (
    <div className="tool-screen mytools-screen">
      {view.kind !== "tool" && (
        <div className="page-heading">
          <span className="page-heading-icon">
            <Icon name="star" size={34} />
          </span>
          <h1>COMMAND BUILDER</h1>
          <span className="page-heading-divider" />
          <span className="page-heading-sub">Build, save and reuse your own tools</span>
        </div>
      )}
      {notice && <div className={`notice-bar${notice.kind === "error" ? " error" : ""}`}>{notice.text}</div>}
      {askAi && (
        <AskAiWindow
          action="Copy request and open the editor"
          onClose={closeAskAi}
          onCopied={(what, request) => {
            setAskAi(false);
            setView({ kind: "edit", draft: { ...EMPTY, description: oneLine(what) }, commandText: "", back: { kind: "list" }, asked: request });
          }}
        />
      )}

      {view.kind === "list" && (
        <ToolList
          tools={tools}
          presets={presets}
          ffmpegReady={ffmpegReady}
          onOpenPreset={(p) => onOpenPreset(p.recipeId, p.name, p.options, p.changes)}
          onEditPreset={(p) => setView({ kind: "card", preset: p })}
          onOpen={open}
          onNew={() => setView({ kind: "edit", draft: { ...EMPTY }, commandText: "", back: { kind: "list" } })}
          onImport={() => void importFile()}
          onAskAi={() => setAskAi(true)}
          onEdit={(t) => setView({ kind: "edit", draft: t, commandText: commandOf(t.args), back: { kind: "list" } })}
        />
      )}

      {view.kind === "edit" && (
        <ToolEditor
          key={view.draft.id || "new"}
          draft={view.draft}
          commandText={view.commandText}
          askedRequest={view.asked}
          ffmpegReady={ffmpegReady}
          detected={detected}
          ensureTrusted={ensureTrusted}
          onCancel={() => setView(view.back)}
          onSaved={async (t) => {
            await reload();
            setNotice({ text: `Saved "${t.name}".${isTrusted(t) ? "" : " You'll be asked to confirm its command before it first runs."}`, kind: "info" });
            open(t.id); // the open tool screen keeps its files and takes the new command
          }}
        />
      )}

      {view.kind === "card" && (
        <CardEditor
          key={`${view.preset.recipeId}/${view.preset.name}`}
          preset={view.preset}
          detected={detected}
          onClose={() => setView({ kind: "list" })}
          onOpenInTool={(p) => onOpenPreset(p.recipeId, p.name, p.options, p.changes)}
          onSaved={(text) => {
            setNotice({ text, kind: "info" });
            setView({ kind: "list" });
          }}
          onSavedAsTool={async (t) => {
            await reload();
            setNotice({ text: EDITOR_TEXT.card.savedAsTool(t.name), kind: "info" });
            open(t.id);
          }}
        />
      )}

      {/* Opened tools stay mounted (hidden) so their file lists survive switching. */}
      {opened.map((id) => {
        const t = tools.find((x) => x.id === id);
        if (!t) return null;
        return (
          <div key={id} hidden={!(view.kind === "tool" && view.id === id)} className="screen-fill">
            <ToolScreen
              recipe={customRecipe(t)}
              title={t.name.toUpperCase()}
              subtitle={t.description || "Your own FFmpeg command."}
              icon="star"
              badge={t.starter ? "Supplied" : "Custom"}
              customNotes={t.notes}
              ffmpegReady={ffmpegReady}
              queue={queue}
              gpus={gpus}
              beforeStart={() => ensureTrusted(tools.find((x) => x.id === id) ?? t)}
              headerActions={
                <>
                  <button className="btn btn-ghost" onClick={() => setView({ kind: "list" })}>
                    ← All my tools
                  </button>
                  <button className="btn btn-outline" onClick={() => setView({ kind: "edit", draft: t, commandText: commandOf(t.args), back: { kind: "tool", id } })}>
                    Edit
                  </button>
                  <button
                    className="btn btn-ghost"
                    onClick={async () => {
                      const r = await window.spicy.toolExport(id);
                      if (r) setNotice(r.ok ? { text: `Exported to ${r.path}`, kind: "info" } : { text: r.message, kind: "error" });
                    }}
                  >
                    Export…
                  </button>
                  <button className="btn btn-ghost danger" onClick={() => setAskDelete(t)}>
                    Delete
                  </button>
                </>
              }
            />
          </div>
        );
      })}
      {view.kind === "tool" && !current && <p className="muted">That tool no longer exists.</p>}

      {batPick && (
        <Dialog title="Which command?" onClose={() => setBatPick(null)}>
          <p className="muted">That BAT file has {batPick.commands.length} FFmpeg commands. Pick the one to turn into a tool.</p>
          <div className="bat-pick">
            {batPick.commands.map((c, i) => (
              <button key={i} className="bat-line" onClick={() => startFromBat(batPick.file, c)}>
                <code>{c.line}</code>
                {c.parsed.error && <span className="error-text">{c.parsed.error}</span>}
              </button>
            ))}
          </div>
        </Dialog>
      )}

      {confirm && (
        <ConfirmCommand
          command={commandOf(confirm.tool.args)}
          intro={EDITOR_TEXT.confirm.toolIntro}
          onAnswer={(ok) => confirm.resolve(ok)}
        />
      )}

      {askDelete && (
        <Dialog title={`Delete "${askDelete.name}"?`} onClose={() => setAskDelete(null)}>
          <p>The tool's file is removed from this PC. Files it made are not touched. Export it first if you may want it back.</p>
          <div className="modal-actions">
            <button className="btn btn-outline" onClick={() => setAskDelete(null)}>
              Keep it
            </button>
            <button
              className="btn btn-primary"
              onClick={async () => {
                await window.spicy.toolDelete(askDelete.id);
                setOpened((o) => o.filter((x) => x !== askDelete.id));
                setAskDelete(null);
                setView({ kind: "list" });
                await reload();
              }}
            >
              Delete
            </button>
          </div>
        </Dialog>
      )}
    </div>
  );
}

function ToolList({
  tools,
  presets,
  ffmpegReady,
  onOpenPreset,
  onEditPreset,
  onOpen,
  onNew,
  onImport,
  onEdit,
  onAskAi,
}: {
  tools: CustomTool[];
  presets: UserPreset[];
  ffmpegReady: boolean;
  onOpenPreset: (p: UserPreset) => void;
  onEditPreset: (p: UserPreset) => void;
  onOpen: (id: string) => void;
  onNew: () => void;
  onImport: () => void;
  onEdit: (t: CustomTool) => void;
  /** docs/27 #11: Ask an AI… on the main page. */
  onAskAi: () => void;
}) {
  return (
    <div className="mytools-scroll">
      {/* The ways to make a new tool first (docs/34: with ten cards they fell below the edge), then the saved ones. */}
      {tools.length === 0 && presets.length === 0 ? (
        <>
        <div className="mytools-actions">
          <button className="btn btn-primary" onClick={onNew} title="Make a tool from an FFmpeg command">
            <Icon name="fileAdd" size={16} /> Paste a command
          </button>
          <button className="btn btn-outline" onClick={onImport} title="A tool file someone shared (.spicytool.json) or a BAT file with an FFmpeg command">
            <Icon name="download" size={16} /> Import a .json or .bat file…
          </button>
          <button className="btn btn-ai" onClick={onAskAi} title="Say what the tool should do: the app copies a ready-made request for Claude or another AI assistant and opens the editor for its answer">
            ✦ Ask an AI…
          </button>
        </div>
        <p className="mytools-hint">Want a card that opens Shrink or another tool? Set up that tool, then press Save… in its Preset row.</p>
          <section className="panel bracketed mytools-empty">
            <div className="panel-body">
              <h2>Make your first tool</h2>
              <p>A tool is one FFmpeg command that runs on every file you add, with the app's queue, progress bar and safety rules (it never overwrites anything).</p>
              <ul>
                <li>
                  <strong>Paste a command:</strong> paste an FFmpeg command. The app turns your input file into {"{input}"} and the output into{" "}
                  {"{output}"}, and shows what it changed.
                </li>
                <li>
                  <strong>Save as my tool:</strong> in any tool, open a file's menu → Show command → Save as my tool, then change what you like.
                </li>
                <li>
                  <strong>Import a .json or .bat file:</strong> pick a BAT file and choose its FFmpeg line, or a tool file (.json) someone shared.
                </li>
                <li>
                  <strong>Presets:</strong> in the Start wizard press "Save to Command Builder", or save a preset in any tool. It shows here as a card
                  that opens that tool with your settings.
                </li>
              </ul>
              <p className="muted">Not sure how to write the command? "Ask an AI…" copies a ready-made request for Claude or another assistant.</p>
            </div>
          </section>
        </>
      ) : (
        <>
          <h2 className="mytools-list-title">Make a new tool</h2>
        <div className="mytools-actions">
          <button className="btn btn-primary" onClick={onNew} title="Make a tool from an FFmpeg command">
            <Icon name="fileAdd" size={16} /> Paste a command
          </button>
          <button className="btn btn-outline" onClick={onImport} title="A tool file someone shared (.spicytool.json) or a BAT file with an FFmpeg command">
            <Icon name="download" size={16} /> Import a .json or .bat file…
          </button>
          <button className="btn btn-ai" onClick={onAskAi} title="Say what the tool should do: the app copies a ready-made request for Claude or another AI assistant and opens the editor for its answer">
            ✦ Ask an AI…
          </button>
        </div>
        <p className="mytools-hint">Want a card that opens Shrink or another tool? Set up that tool, then press Save… in its Preset row.</p>
          <h2 className="mytools-list-title">My tools</h2>
          <div className="tool-cards">
            {tools.map((t) => (
              <div key={t.id} className={`tool-card-wrap color-${t.color}`}>
                <button className="tool-card" onClick={() => onOpen(t.id)}>
                  <span className="tool-card-name">
                    {t.name} <span className="custom-badge">{t.starter ? "Supplied with the app" : "Custom command"}</span>
                  </span>
                  <span className="tool-card-desc">{t.description || "Your own FFmpeg command."}</span>
                  <span className="tool-card-meta">
                    → .{t.outputExt}
                    {!isTrusted(t) && " · not run yet"}
                  </span>
                </button>
                <button className="btn btn-ghost tool-card-edit" onClick={() => onEdit(t)} title="Change the command, name, color or notes">
                  Edit…
                </button>
              </div>
            ))}
            {presets.map((p) => (
              <div key={`${p.recipeId}/${p.name}`} className={`tool-card-wrap color-${p.color ?? "orange"}`}>
                <button className="tool-card preset-card" disabled={!ffmpegReady} onClick={() => onOpenPreset(p)} title={`Opens ${presetToolName(p.recipeId)} with these settings`}>
                  <span className="tool-card-name">
                    {p.name} <span className="preset-badge">Preset · {presetToolName(p.recipeId)}</span>
                  </span>
                  <span className="tool-card-desc">{p.description || `Opens ${presetToolName(p.recipeId)} with these settings.`}</span>
                  <span className="tool-card-meta">
                    {p.changes?.length ? (
                      <span className="card-changes">
                        {EDITOR_TEXT.list.cardChanges(p.changes.length)} ·{" "}
                      </span>
                    ) : null}
                    Also in the Preset list of {presetToolName(p.recipeId)}
                  </span>
                </button>
                <button className="btn btn-ghost tool-card-edit" onClick={() => onEditPreset(p)} title={EDITOR_TEXT.list.editTitle}>
                  Edit…
                </button>
              </div>
            ))}
          </div>
        </>
      )}
    </div>
  );
}

function ToolEditor({
  draft,
  commandText,
  askedRequest,
  ffmpegReady,
  detected,
  ensureTrusted,
  onCancel,
  onSaved,
}: {
  draft: CustomTool;
  commandText: string;
  /** Opened by Ask an AI on the main page: the request that was copied. */
  askedRequest?: string;
  ffmpegReady: boolean;
  detected: Detected;
  ensureTrusted: (t: CustomTool) => Promise<boolean>;
  onCancel: () => void;
  onSaved: (t: CustomTool) => void;
}) {
  const [name, setName] = useState(draft.name);
  const [description, setDescription] = useState(draft.description);
  const [notes, setNotes] = useState(draft.notes);
  const [color, setColor] = useState(draft.color);
  // Command, output type and rows switched off share one undo history (Ctrl+Z / Ctrl+Y).
  const history = useCommandHistory({ text: commandText, ext: draft.outputExt, offs: [] });
  const { text, ext } = history.state;
  /** The command as it was when the editor opened: rows that differ are marked "Changed". */
  const baseRows = useMemo(() => (commandText.trim() ? parseRows(commandText).filter((r) => r.kind !== "program" && r.kind !== "app") : undefined), []);
  const [error, setError] = useState<string | null>(null);
  const [ai, setAi] = useState(false);
  const closeAi = useCallback(() => setAi(false), []);
  /** The request copied for an AI: the purple line shows until a command is pasted. */
  const [asked, setAsked] = useState<string | null>(askedRequest ?? null);
  useEffect(() => {
    if (askedRequest) focusCommand();
  }, []);
  const [testing, setTesting] = useState(false);
  const [test, setTest] = useState<(ToolTestResult & { input: string }) | null>(null);

  const parsed = useMemo(() => (text.trim() ? parseCommand(text) : null), [text]);
  // The output file type follows the pasted command until the user changes it.
  const [extTouched, setExtTouched] = useState(!!draft.id);
  // A bare {output} names no type: a sound-only command then gets its codec's (docs/28 #3). Only for a new tool, and never
  // over a type the user chose; when the command is replaced by one that isn't sound only, the first type comes back.
  const sound = parsed && !parsed.error && !parsed.outputExt && !extTouched ? soundOnlyType(parsed.args) : null;
  const soundSet = useRef(false);
  useEffect(() => {
    if (extTouched || !parsed || parsed.error) return;
    const auto = parsed.outputExt || sound?.ext || (soundSet.current ? draft.outputExt : "");
    soundSet.current = !!sound;
    if (auto && auto !== ext) history.change({ ext: auto }, { typing: true });
  }, [parsed?.outputExt, sound?.ext, !!parsed?.error]);
  const changeLines = [...(parsed?.changes ?? []), ...(sound ? [`This command saves only sound (${sound.codec}), so the output file type is .${sound.ext}.`] : [])];

  const tool: CustomTool = { ...draft, name, description, notes, color, args: parsed && !parsed.error ? parsed.args : [], outputExt: ext.replace(/^\./, "").toLowerCase() };
  const problems = parsed?.error ? [parsed.error] : validateTool(tool);
  /**
   * "Only run commands you understand or trust": asked once and remembered until the command
   * changes (owner, 2026-11-26). A saved tool's confirmation of the same command counts too.
   */
  const [confirmedArgs, setConfirmedArgs] = useState<string | null>(null);
  const confirmedAlready = confirmedInEditor({ ...draft, args: tool.args }, confirmedArgs);
  const confirmOnce = async (): Promise<boolean> => {
    if (confirmedAlready) return true;
    const ok = await ensureTrusted({ ...tool, id: "" });
    if (ok) setConfirmedArgs(JSON.stringify(tool.args));
    return ok;
  };

  const dirty = name !== draft.name || description !== draft.description || notes !== draft.notes || color !== draft.color || text !== commandText || ext !== draft.outputExt;
  const editor = useRef<HTMLDivElement>(null);
  const [askDiscard, setAskDiscard] = useState(false);
  useEscape(editor, () => (dirty ? setAskDiscard(true) : onCancel()));

  const save = async () => {
    setError(null);
    const r = await window.spicy.toolSave(tool);
    if (!r.ok) return setError(r.message);
    // Saved with the command confirmed here: the answer is kept (no question on its first run).
    const kept = keepsConfirmation(r.tool, confirmedArgs) ? await window.spicy.toolTrust(r.tool.id, JSON.stringify(r.tool.args)) : null;
    onSaved(kept ?? r.tool);
  };

  const runTest = async () => {
    setTest(null);
    const picked = await window.spicy.pickFiles(CUSTOM_ACCEPTS);
    const input = picked?.files[0];
    if (!input) return;
    if (!(await confirmOnce())) return;
    setTesting(true);
    const r = await window.spicy.toolTest(tool, input, true);
    setTesting(false);
    setTest({ ...r, input });
  };

  return (
    <div ref={editor} className="mytools-scroll" onKeyDownCapture={history.onKeyDown}>
      <section className="panel bracketed tool-editor">
        <div className="panel-header">
          <h2>{draft.id ? `Edit "${draft.name}"` : "New tool"}</h2>
        </div>
        <div className="panel-body editor-grid">
          <label className="editor-label" htmlFor="tool-name">
            Name
          </label>
          <input id="tool-name" className="input" value={name} maxLength={60} onChange={(e) => setName(e.target.value)} placeholder="e.g. Deinterlace old tapes" />

          <label className="editor-label" htmlFor="tool-desc">
            Description
          </label>
          <input id="tool-desc" className="input" value={description} maxLength={200} onChange={(e) => setDescription(e.target.value)} placeholder="One line: what it is for" />

          <span className="editor-label">Color</span>
          <div className="color-swatches" role="radiogroup" aria-label="Color">
            {TOOL_COLORS.map((c) => (
              <button key={c} role="radio" aria-checked={color === c} aria-label={c} className={`swatch color-${c}${color === c ? " on" : ""}`} onClick={() => setColor(c)} />
            ))}
          </div>

          <label className="editor-label" htmlFor="tool-cmd">
            Command
          </label>
          <div>
            {asked && <RequestCopied request={asked} />}
            <ResizableTextarea
              wrapClassName="command-sticky"
              id="tool-cmd"
              className="input command-input"
              rows={4}
              spellCheck={false}
              value={text}
              onChange={(e) => {
                if (looksLikeCommand(e.target.value)) setAsked(null);
                history.change({ text: e.target.value }, { typing: true });
              }}
              placeholder={'Paste an FFmpeg command, e.g.\nffmpeg -i "my video.mp4" -vf yadif -c:v libx264 -crf 20 result.mp4'}
            />
            <p className="option-note">Paste a whole command: the app turns your input file into {"{input}"} and the output into {"{output}"} and lists every change below.</p>
            {changeLines.length ? (
              <ul className="change-list">
                {changeLines.map((c, i) => (
                  <li key={i}>{c}</li>
                ))}
              </ul>
            ) : null}
            {parsed?.warnings.map((w, i) => (
              <p key={i} className="warn-text">
                <Icon name="warn" size={14} /> {w}
              </p>
            ))}
            <CommandRows
              state={history.state}
              onChange={(p) => {
                if (p.ext !== undefined) setExtTouched(true);
                history.change(p);
              }}
              outputEditable
              detected={detected}
              baseRows={baseRows}
            />
            <CommandTest args={parsed && !parsed.error ? parsed.args : null} confirm={confirmOnce} disabled={!ffmpegReady} />
            <p className="option-note">Results are named like "{toolPrefix(name)}_&lt;file name&gt;.{ext || "mp4"}".</p>
          </div>

          <label className="editor-label" htmlFor="tool-notes">
            Notes
          </label>
          <div>
            <ResizableTextarea id="tool-notes" className="input" rows={4} value={notes} maxLength={5000} onChange={(e) => setNotes(e.target.value)} placeholder="What this does and why: where the command came from, what each part is for, what to watch out for." />
            <p className="option-note">Only for you (and for "Ask an AI" and failure reports, which include them).</p>
          </div>
        </div>

        {test && (
          <div className={`test-result ${test.ok ? "ok" : "bad"}`}>
            {test.ok ? (
              <>
                <p>
                  <Icon name="checkCircle" size={16} /> {EDITOR_TEXT.testRun.worked(test.startSec > 0 ? formatDuration(test.startSec) : null, formatBytes(test.sizeBytes))}
                </p>
                <div className="failure-actions">
                  <button className="btn btn-outline" onClick={() => void window.spicy.toolOpenResult(test.outputPath)}>
                    <Icon name="play" size={16} /> Play the result
                  </button>
                  <button className="btn btn-ghost" onClick={() => void window.spicy.showInFolder(test.outputPath)}>
                    Open folder
                  </button>
                </div>
              </>
            ) : (
              <>
                <p className="failure-reason">
                  <Icon name="xCircle" size={16} /> {test.message}
                </p>
                {isWebpMessage(test.message) && <NewerFfmpeg />}
                {test.logTail && <pre className="failure-tail">{test.logTail}</pre>}
                {!test.cancelled && test.command && (
                  <div className="failure-actions">
                    <CopyText
                      label="Copy failure report"
                      text={() =>
                        window.spicy.ffmpegStatus().then((s) =>
                          failureReport({ toolName: name || "New tool", custom: true, notes, inputPath: test.input, command: test.command, message: test.message, logTail: test.logTail, ffmpegVersion: s.ok ? s.version : null }),
                        )
                      }
                    />
                  </div>
                )}
              </>
            )}
          </div>
        )}
        {(error || (problems.length > 0 && text.trim())) && <p className="error-text editor-error">{error ?? problems.join(" ")}</p>}

        <div className="panel-actions">
          <button className="btn btn-ai" onClick={() => setAi(true)}>
            ✦ Ask an AI…
          </button>
          {testing ? (
            <button className="btn btn-outline" onClick={() => void window.spicy.toolTestCancel()}>
              {EDITOR_TEXT.testRun.running}
            </button>
          ) : (
            <button className="btn btn-outline" onClick={() => void runTest()} disabled={!ffmpegReady || problems.length > 0} title={EDITOR_TEXT.testRun.title}>
              {EDITOR_TEXT.testRun.button}
            </button>
          )}
          <span className="spacer" />
          <button className="btn btn-outline" onClick={onCancel}>
            Cancel
          </button>
          <button className="btn btn-primary" onClick={() => void save()} disabled={problems.length > 0}>
            Save tool
          </button>
        </div>
      </section>
      {askDiscard && <DiscardChanges onKeep={() => setAskDiscard(false)} onDiscard={onCancel} />}
      {ai && (
        <AskAiWindow
          start={description}
          tool={tool}
          action="Copy request"
          onClose={closeAi}
          onCopied={(what, request) => {
            setAi(false);
            // Nothing already in the editor is changed; only an empty description is filled in.
            if (!description.trim()) setDescription(oneLine(what));
            setAsked(request);
            focusCommand();
          }}
        />
      )}
    </div>
  );
}

/** Escape with changes in a Command Builder editor (docs/36 #7). Escape again, or ✕, goes on editing. */
function DiscardChanges({ onKeep, onDiscard }: { onKeep: () => void; onDiscard: () => void }) {
  return (
    <Dialog title={EDITOR_TEXT.discard.title} onClose={onKeep}>
      <p>{EDITOR_TEXT.discard.text}</p>
      <div className="modal-actions">
        <button className="btn btn-outline" onClick={onDiscard}>
          {EDITOR_TEXT.discard.discard}
        </button>
        <button className="btn btn-primary" autoFocus onClick={onKeep}>
          {EDITOR_TEXT.discard.keep}
        </button>
      </div>
    </Dialog>
  );
}

/** The request for an AI. With nothing about the tool yet, only what it should do. */
const requestFor = (what: string, tool?: CustomTool) => aiPrompt({ ...(tool ?? { name: "", notes: "", args: [], outputExt: "" }), description: what.trim() });

/**
 * docs/28 #2: the one Ask an AI window, for the main page and the editor. One orange button copies the request and goes on
 * to the editor; the request itself is folded away. If copying fails the window stays, says so and shows the request.
 */
function AskAiWindow({ start = "", tool, action, onClose, onCopied }: { start?: string; tool?: CustomTool; action: string; onClose: () => void; onCopied: (what: string, request: string) => void }) {
  const [what, setWhat] = useState(start);
  const [show, setShow] = useState(false);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  const request = requestFor(what, tool);
  const copy = async () => {
    if (await copyText(request)) return onCopied(what.trim(), request);
    setFailed(true);
    setShow(true);
  };
  return (
    <div className="modal-backdrop" onMouseDown={onClose}>
      <div className="modal bracketed askai-modal" role="dialog" aria-label="Ask an AI" onMouseDown={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <h2>Ask an AI</h2>
          <button className="icon-btn" onClick={onClose} aria-label="Close">
            ✕
          </button>
        </div>
        <p className="modal-note">Say what the tool should do. Paste the request into Claude or another AI assistant, then paste its command into the editor.</p>
        <label className="askai-what">
          <span>What should it do?</span>
          <textarea autoFocus rows={3} maxLength={1000} value={what} onChange={(e) => setWhat(e.target.value)} placeholder="For example: make every video black and white, and keep the sound" />
        </label>
        <button className="askai-show" onClick={() => setShow((v) => !v)} aria-expanded={show}>
          <Icon name="chevron" size={14} className={show ? "rot90" : ""} /> {show ? "Hide the request" : "Show the request"}
        </button>
        {failed && <p className="error-text askai-failed">{COPY_FAILED}</p>}
        {show && <pre className="modal-text askai-request">{request}</pre>}
        <div className="modal-actions">
          <button className="btn btn-outline" onClick={onClose}>
            Close
          </button>
          <button className="btn btn-primary" onClick={() => void copy()} disabled={!what.trim()}>
            {action}
          </button>
        </div>
      </div>
    </div>
  );
}

const COPY_FAILED = "Couldn't copy the request. Select the text below and press Ctrl+C.";
const copyText = (text: string) =>
  navigator.clipboard.writeText(text).then(
    () => true,
    () => false,
  );

/** The purple line above the Command box after a request was copied; it goes when a command is pasted. */
function RequestCopied({ request }: { request: string }) {
  const [state, setState] = useState<"" | "again" | "failed">("");
  useEffect(() => {
    if (state !== "again") return;
    const t = setTimeout(() => setState(""), 2000);
    return () => clearTimeout(t);
  }, [state]);
  return (
    <div className="askai-line" role="status">
      <span>{state === "failed" ? COPY_FAILED : "Request copied. Paste it into your AI, then paste its command here."}</span>
      <button className="btn btn-ai btn-small" onClick={async () => setState((await copyText(request)) ? "again" : "failed")}>
        {state === "again" ? "Copied" : "Copy again"}
      </button>
      {state === "failed" && <pre className="modal-text askai-request">{request}</pre>}
    </div>
  );
}

function CopyText({ label, text }: { label: string; text: () => Promise<string> }) {
  const [copied, setCopied] = useState<"" | "yes" | "no">("");
  return (
    <button
      className="btn btn-outline"
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(await text());
          setCopied("yes");
        } catch {
          setCopied("no");
        }
        setTimeout(() => setCopied(""), 2000);
      }}
    >
      {copied === "yes" ? "Copied" : copied === "no" ? "Couldn't copy" : label}
    </button>
  );
}

/**
 * Edit for a tool card (a saved preset of Shrink or another tool), stage 5b. Shows the full
 * command: the tool's own command for its settings, plus the card's advanced changes. Editing
 * the command or its rows stores row-level changes on the card (it stays a tool card). An edit
 * that can't be stored that way is explained, with "Save as new custom tool"; the card itself is
 * never turned into something else. Ctrl+Z / Ctrl+Y undo and redo (stage 5c).
 */
function CardEditor({
  preset,
  detected,
  onClose,
  onOpenInTool,
  onSaved,
  onSavedAsTool,
}: {
  preset: UserPreset;
  detected: Detected;
  onClose: () => void;
  onOpenInTool: (p: UserPreset) => void;
  onSaved: (message: string) => void;
  onSavedAsTool: (t: CustomTool) => void;
}) {
  const T = EDITOR_TEXT.card;
  const recipe = getRecipe(preset.recipeId)!;
  const toolName = presetToolName(preset.recipeId);
  const base = useMemo(() => cardBaseArgs(recipe, preset.options), [preset]);
  const baseRows = useMemo(() => (base ? rowsOfArgs(base.args) : undefined), [base]);
  const savedChanges = preset.changes ?? [];
  const startText = base ? commandOf([...applyToArgs(base.args, savedChanges).result, "{output}"]) : "";
  const [name, setName] = useState(preset.name);
  const [color, setColor] = useState(preset.color ?? "orange");
  const [description, setDescription] = useState(preset.description ?? "");
  const startExt = outputExtChange(savedChanges) ?? base?.ext ?? "";
  const history = useCommandHistory({ text: startText, ext: startExt, offs: [] });
  const { text, ext } = history.state;
  const [askTest, setAskTest] = useState<{ command: string; resolve: (ok: boolean) => void } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);

  // What the command box says now, as changes to the tool's own command.
  const parsed = useMemo(() => (text.trim() ? parseCommand(text) : null), [text]);
  const editedArgs = parsed && !parsed.error ? parsed.args.filter((a, i, all) => !(i === all.length - 1 && a === "{output}")) : null;
  const fromText = base && editedArgs ? changesFromEdit(base.args, editedArgs) : null;
  // The output file type is an advanced change too (stage 5d), kept after the option changes.
  const extChange: RowChange[] = base && ext && ext !== base.ext ? [{ op: "set", option: OUTPUT_CHANGE, value: ext }] : [];
  const result = fromText?.ok ? { ok: true as const, changes: [...fromText.changes, ...extChange] } : fromText;
  const changes: RowChange[] = result?.ok ? result.changes : savedChanges;
  const overrides = useMemo(
    () => (base && result?.ok ? findOverrides(base.args, result.changes, staticAutomatic(recipe, preset.options)).map((o) => ({ option: o.change.option, text: o.text })) : []),
    [base, result?.ok ? JSON.stringify(result.changes) : ""],
  );
  const dirty = text !== startText || ext !== startExt || name.trim() !== preset.name || color !== (preset.color ?? "orange") || description.trim() !== (preset.description ?? "");
  const editor = useRef<HTMLDivElement>(null);
  const [askDiscard, setAskDiscard] = useState(false);
  useEscape(editor, () => (dirty ? setAskDiscard(true) : onClose()));
  const canSave = !!name.trim() && (!base || (!!result?.ok && !parsed?.error));

  const save = async () => {
    setError(null);
    const r = await updatePreset(preset.recipeId, preset.name, {
      name: name.trim() === preset.name ? undefined : name,
      color,
      description: description.trim() === (preset.description ?? "") ? undefined : description.trim() || null,
      ...(base && result?.ok ? { changes: result.changes.length ? result.changes : null } : {}),
    });
    if (!r.ok) return setError(r.message);
    onSaved(T.saved(name.trim(), base && result?.ok ? result.changes.length : savedChanges.length));
  };

  const saveAsTool = async () => {
    if (!parsed || parsed.error || !base) return;
    const tool: CustomTool = {
      ...EMPTY,
      name: T.customName(name.trim() || preset.name).slice(0, 60),
      description: T.customDescription(toolName, preset.name),
      notes: T.customNotes(toolName, preset.name, result && !result.ok ? result.needsCustomTool : ""),
      color,
      args: parsed.args,
      outputExt: ext || base.ext,
    };
    const r = await window.spicy.toolSave(tool);
    if (r.ok) onSavedAsTool(r.tool);
    else setError(r.message);
  };

  return (
    <div ref={editor} className="mytools-scroll" onKeyDownCapture={history.onKeyDown}>
      <section className="panel bracketed tool-editor">
        <div className="panel-header">
          <h2>
            {T.heading(preset.name)} <span className="preset-badge">{T.badge(toolName)}</span>
          </h2>
        </div>
        <div className="panel-body editor-grid">
          <label className="editor-label" htmlFor="card-name">
            Name
          </label>
          <input id="card-name" className="input" value={name} maxLength={60} onChange={(e) => setName(e.target.value)} />

          <label className="editor-label" htmlFor="card-desc">
            Description
          </label>
          <input id="card-desc" className="input" value={description} maxLength={200} onChange={(e) => setDescription(e.target.value)} placeholder="Optional: one line, shown on the card" />

          <span className="editor-label">Color</span>
          <div className="color-swatches" role="radiogroup" aria-label="Color">
            {TOOL_COLORS.map((c) => (
              <button key={c} role="radio" aria-checked={color === c} aria-label={c} className={`swatch color-${c}${color === c ? " on" : ""}`} onClick={() => setColor(c)} />
            ))}
          </div>

          <span className="editor-label">{T.settingsLabel(toolName)}</span>
          <div>
            <button className="btn btn-outline" onClick={() => onOpenInTool(preset)}>
              {T.openInTool(toolName)}
            </button>
            <p className="option-note">
              {T.settingsNote(toolName, preset.name)}
              {dirty ? T.unsavedNote : ""}
            </p>
          </div>

          <label className="editor-label" htmlFor="card-cmd">
            Command
          </label>
          {base ? (
            <div>
              <ResizableTextarea
                wrapClassName="command-sticky"
                id="card-cmd"
                className="input command-input"
                rows={4}
                spellCheck={false}
                value={text}
                onChange={(e) => history.change({ text: e.target.value }, { typing: true })}
              />
              <p className="option-note">{T.commandNote(toolName, savedChanges.length > 0 || changes.length > 0)}</p>
              {parsed?.error && <p className="error-text">{parsed.error}</p>}
              <CommandRows
                state={history.state}
                onChange={(p) => history.change(p)}
                outputEditable
                detected={detected}
                baseRows={baseRows}
                overrides={overrides}
                listRemoved
              />
              <CommandTest
                args={parsed && !parsed.error ? parsed.args : null}
                confirm={async () => {
                  if (!result?.ok || result.changes.length === 0) return true; // the tool's own command
                  if (await window.spicy.cardTrusted(preset.recipeId, preset.options, result.changes)) return true;
                  const ok = await new Promise<boolean>((resolve) => setAskTest({ command: text, resolve }));
                  setAskTest(null);
                  if (ok) await window.spicy.cardTrust(preset.recipeId, preset.options, result.changes);
                  return ok;
                }}
              />
              {result?.ok && (
                <p className="option-note card-change-summary">{result.changes.length ? T.summary(result.changes.length, result.changes.map(describeChange).join(" · ")) : T.noChanges(toolName)}</p>
              )}
              {result && !result.ok && (
                <div className="needs-custom">
                  <p className="warn-text">
                    <Icon name="warn" size={14} /> {T.cantKeep(toolName, result.needsCustomTool)}
                  </p>
                  <p className="option-note">{T.cantKeepHelp(toolName)}</p>
                  <button className="btn btn-outline" onClick={() => void saveAsTool()}>
                    {T.saveAsCustom}
                  </button>
                </div>
              )}
            </div>
          ) : (
            <p className="option-note">{T.noCommand(toolName)}</p>
          )}
        </div>
        {error && <p className="error-text editor-error">{error}</p>}
        {askDiscard && <DiscardChanges onKeep={() => setAskDiscard(false)} onDiscard={onClose} />}
        {askTest && <ConfirmCommand command={askTest.command} intro={EDITOR_TEXT.confirm.cardIntro(toolName, result?.ok ? result.changes.length : 0)} onAnswer={askTest.resolve} />}
        <div className="panel-actions">
          {deleting ? (
            <>
              <span>{T.deleteAsk(preset.name, toolName)}</span>
              <span className="spacer" />
              <button className="btn btn-outline" onClick={() => setDeleting(false)}>
                {T.keep}
              </button>
              <button
                className="btn btn-primary"
                onClick={async () => {
                  await deletePreset(preset.recipeId, preset.name);
                  onClose();
                }}
              >
                {T.delete}
              </button>
            </>
          ) : (
            <>
              <button className="btn btn-ghost danger" onClick={() => setDeleting(true)}>
                {T.deleteButton}
              </button>
              <span className="spacer" />
              <button className="btn btn-outline" onClick={onClose}>
                {T.cancel}
              </button>
              <button className="btn btn-primary" disabled={!canSave} onClick={() => void save()} title={result && !result.ok ? T.saveBlocked : undefined}>
                {T.save}
              </button>
            </>
          )}
        </div>
      </section>
    </div>
  );
}
