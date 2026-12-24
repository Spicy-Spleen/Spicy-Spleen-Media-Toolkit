// The command rows under the My Tools command box (stages 5b-5c; engine in shared/commandRows.ts,
// editing helpers in shared/commandEdit.ts, all wording in shared/editorText.ts).
// One row per option: friendly name, explanation and raw option on the left, the value on the
// right. Two-way: a row change rewrites only that value in the command text; typing in the
// command box re-reads the rows after a short pause. Rows switched off stay in place, greyed,
// until the editor closes; ticking one puts the option back where it was. "+ Add option" offers
// the curated options, the ones that fit the command's encoder first.

import { useEffect, useMemo, useRef, useState } from "react";
import { matchRows } from "../../../shared/cardChanges";
import { addOptionList, defaultValue, infoOf, switchOff, switchOn, withOffRows, type OffRow } from "../../../shared/commandEdit";
import {
  applyToText,
  checkFormat,
  OUTPUT_TYPES,
  parseRows,
  rowControl,
  rowNotes,
  setRowValue,
  type CommandRow,
  type Detected,
  type RowControl,
} from "../../../shared/commandRows";
import { EDITOR_TEXT as T } from "../../../shared/editorText";
import type { EditorState } from "../commandHistory";
import { Icon } from "./Icon";

export interface CommandRowsProps {
  state: EditorState;
  /** A row changed the command (or the off rows, or the output type). */
  onChange: (patch: Partial<EditorState>) => void;
  /** False: the output type is set by the tool (cards) and shown locked. */
  outputEditable: boolean;
  /** Shown beside a locked output type, e.g. "set by Shrink". */
  outputLockedNote?: string;
  detected: Detected;
  /** The command as saved (or the tool's own, for cards): rows that differ are marked "Changed". */
  baseRows?: CommandRow[];
  /** Warnings for changes that override something the tool chose (cards). */
  overrides?: { option: string; text: string }[];
  /** Cards: list the tool's rows that were taken out by typing in the command. */
  listRemoved?: boolean;
  disabled?: boolean;
}

/** Same row in another reading of the text: same kind, option and occurrence. */
const sameRow = (a: CommandRow, b: CommandRow) => a.kind === b.kind && a.option === b.option && a.occurrence === b.occurrence;

export function CommandRows({ state, onChange, outputEditable, outputLockedNote, detected, baseRows, overrides, listRemoved, disabled }: CommandRowsProps) {
  const { text, ext, offs } = state;
  // Rows are read from the text a moment after typing stops (not on every key).
  const [readText, setReadText] = useState(text);
  const fromRows = useRef(false);
  useEffect(() => {
    if (text === readText) return;
    if (fromRows.current) {
      fromRows.current = false;
      setReadText(text);
      return;
    }
    const t = setTimeout(() => setReadText(text), 250);
    return () => clearTimeout(t);
  }, [text]);

  const rows = useMemo(() => parseRows(readText), [readText]);
  const notes = useMemo(() => rowNotes(rows), [rows]);
  const format = useMemo(() => checkFormat(ext, rows), [ext, rows]);
  const shown = useMemo(() => withOffRows(rows, offs), [rows, offs]);
  const [adding, setAdding] = useState(false);
  const [justAdded, setJustAdded] = useState<string | null>(null);

  // Rows that differ from the saved command (or the tool's own, for cards).
  const marks = useMemo(() => {
    if (!baseRows) return null;
    const current = rows.filter((r) => r.kind !== "program" && r.kind !== "app" && r.kind !== "output");
    const { changed, removed } = matchRows(baseRows.filter((r) => r.kind !== "output"), current);
    return {
      changed: new Set(changed.map((j) => current[j])),
      // Rows switched off here are shown in place, not in the "taken out" line.
      removed: removed.filter((r) => !offs.some((o) => o.option === r.option && o.value === r.value)),
    };
  }, [rows, baseRows, offs]);

  /** Applies a change to the CURRENT text (it may be newer than the rows on screen). */
  const edit = (patch: Partial<EditorState>) => {
    fromRows.current = true;
    if (patch.text !== undefined) setReadText(patch.text);
    onChange(patch);
  };
  const withRow = (row: CommandRow, f: (now: CommandRow) => string) => {
    const now = parseRows(text).find((r) => sameRow(r, row));
    if (!now) return;
    try {
      edit({ text: f(now) });
    } catch {
      /* a value that can't be written (e.g. ends with \ inside quotes): nothing changes */
    }
  };
  const setValue = (row: CommandRow, value: string) => (value === "" ? turnOff(row) : withRow(row, (now) => setRowValue(text, now, value)));
  const turnOff = (row: CommandRow) => {
    const r = switchOff(text, row, offs);
    if (r) edit(r);
  };
  const turnOn = (off: OffRow) => edit(switchOn(text, off, offs));
  const add = (option: string, value: string | undefined, scope: "input" | "output", name: string) => {
    edit({ text: applyToText(text, [{ op: "add", option, ...(value !== undefined ? { value } : {}), scope }]).result });
    setAdding(false);
    setJustAdded(name);
  };
  useEffect(() => {
    if (!justAdded) return;
    const t = setTimeout(() => setJustAdded(null), 3000);
    return () => clearTimeout(t);
  }, [justAdded]);

  if (!text.trim() && offs.length === 0) return null;
  return (
    <div className="cmd-rows-wrap">
      <div className="cmd-rows-head">
        <span>{T.rows.heading}</span>
        <span className="muted">{T.rows.hint}</span>
      </div>
      <div className="cmd-rows" role="list">
        {shown.map((item) => {
          if ("off" in item) return <OffRowView key={`off${item.off.id}`} off={item.off} disabled={disabled} onOn={() => turnOn(item.off)} />;
          const { row: r, index: i } = item;
          const rowNotesHere = notes.filter((n) => n.row === i);
          const changed = marks?.changed.has(r) ?? false;
          const override = changed ? overrides?.find((o) => o.option === r.option || r.option?.startsWith(o.option + ":")) : undefined;
          return (
            <div key={`${r.kind}${r.option}${r.occurrence}${r.start}`} className={`cmd-row${changed ? " changed" : ""}${r.kind === "raw" ? " raw" : ""}`} role="listitem">
              {r.kind === "option" || r.kind === "flag" ? (
                <button className="cmd-onoff" disabled={disabled} onClick={() => turnOff(r)} title={T.rows.onBoxTitle} aria-label={`${T.rows.onBoxTitle}: ${r.option}`} />
              ) : (
                <span className="cmd-onoff-space" />
              )}
              <div className="cmd-row-name">
                <div className="cmd-row-title">
                  {rowTitle(r)}
                  {r.option && <code className="cmd-row-raw">{r.option}</code>}
                  {changed && <span className="cmd-row-changed">{T.rows.changed}</span>}
                </div>
                <div className="cmd-row-explain">{rowExplain(r)}</div>
                {rowNotesHere.map((n, k) => (
                  <Note key={k} warning={n.level === "warning"} text={n.text} />
                ))}
                {override && <Note warning text={override.text} />}
                {r.kind === "output" && format.map((p, k) => <Note key={k} warning={p.level === "error"} text={p.text} />)}
              </div>
              <div className="cmd-row-control">
                <RowValue
                  row={r}
                  control={r.kind === "option" || r.kind === "flag" ? rowControl(r, rows, detected) : { type: "text" }}
                  disabled={disabled}
                  ext={ext}
                  outputEditable={outputEditable}
                  outputLockedNote={outputLockedNote}
                  onExt={(e) => edit({ ext: e })}
                  onValue={(v) => setValue(r, v)}
                />
              </div>
            </div>
          );
        })}
      </div>
      {listRemoved && marks && marks.removed.length > 0 && (
        <p className="cmd-rows-removed">
          {T.rows.removedIntro}{" "}
          {marks.removed.map((r) => (
            <code key={`${r.option}${r.occurrence}`}>
              {r.option}
              {r.value !== undefined ? ` ${r.value}` : ""}
            </code>
          ))}
        </p>
      )}
      <div className="cmd-add">
        {adding ? (
          <AddOptionPicker rows={rows} detected={detected} onAdd={add} onClose={() => setAdding(false)} />
        ) : (
          <>
            <button className="btn btn-ghost" disabled={disabled} onClick={() => setAdding(true)}>
              {T.addOption.button}
            </button>
            {justAdded && <span className="option-note">{T.addOption.added(justAdded)}</span>}
          </>
        )}
      </div>
    </div>
  );
}

function Note({ warning, text }: { warning?: boolean; text: string }) {
  return warning ? (
    <p className="warn-text">
      <Icon name="warn" size={13} /> {text}
    </p>
  ) : (
    <p className="option-note">{text}</p>
  );
}

/** A row switched off while editing: a red ✕, struck through, where it was; clicking puts it back. */
function OffRowView({ off, disabled, onOn }: { off: OffRow; disabled?: boolean; onOn: () => void }) {
  const info = infoOf(off.option);
  return (
    <div className="cmd-row off" role="listitem">
      <button className="cmd-onoff off" disabled={disabled} onClick={onOn} title={T.rows.offBoxTitle} aria-label={`${T.rows.offBoxTitle}: ${off.option}`}>
        ✕
      </button>
      <div className="cmd-row-name">
        <div className="cmd-row-title">
          <span className="cmd-struck">{info?.name ?? (off.value === undefined ? T.rowTitles.unknownFlag : T.rowTitles.unknownOption)}</span>
          <code className="cmd-row-raw cmd-struck">{off.option}</code>
          <span className="cmd-row-off">{T.rows.off}</span>
        </div>
        <div className="cmd-row-explain">{info?.offMeaning ?? T.rows.offNote}</div>
      </div>
      <div className="cmd-row-control">{off.value !== undefined && <code className="cmd-off-value cmd-struck">{off.value}</code>}</div>
    </div>
  );
}

function AddOptionPicker({
  rows,
  detected,
  onAdd,
  onClose,
}: {
  rows: CommandRow[];
  detected: Detected;
  onAdd: (option: string, value: string | undefined, scope: "input" | "output", name: string) => void;
  onClose: () => void;
}) {
  const [search, setSearch] = useState("");
  const [showAll, setShowAll] = useState(false);
  const list = useMemo(() => addOptionList(rows, search, detected), [rows, search, detected]);
  const visible = list.filter((c) => !c.hidden);
  const held = list.filter((c) => c.hidden);
  const groups = (["fits", "general"] as const).map((fit) => ({ fit, items: visible.filter((c) => c.fit === fit) })).filter((g) => g.items.length);
  return (
    <div className="cmd-add-picker" onKeyDown={(e) => e.key === "Escape" && onClose()}>
      <div className="cmd-add-top">
        <input className="input input-small" autoFocus placeholder={T.addOption.search} value={search} onChange={(e) => setSearch(e.target.value)} aria-label={T.addOption.search} />
        <label className="cmd-add-all">
          <input type="checkbox" checked={showAll} onChange={(e) => setShowAll(e.target.checked)} /> {T.addOption.showAll}
          {held.length > 0 && <span className="muted"> ({held.length})</span>}
        </label>
        <button className="btn btn-ghost" onClick={onClose}>
          {T.addOption.close}
        </button>
      </div>
      <div className="cmd-add-list" role="listbox">
        {groups.length === 0 && !(showAll && held.length) && <p className="option-note">{T.addOption.none}</p>}
        {groups.map((g) => (
          <div key={g.fit}>
            <div className="cmd-add-group">{T.addOption[g.fit]}</div>
            {g.items.map((c) => (
              <button
                key={c.option}
                className="cmd-add-item"
                role="option"
                aria-selected={false}
                onClick={() => onAdd(c.option, defaultValue(c.info, rows, detected), c.info.inputOnly ? "input" : "output", c.info.name)}
              >
                <span className="cmd-add-name">{c.info.name}</span> <code className="cmd-row-raw">{c.option}</code>
                <span className="cmd-add-explain">{c.info.explain}</span>
              </button>
            ))}
          </div>
        ))}
        {showAll && held.length > 0 && (
          <div>
            <div className="cmd-add-group">{T.addOption.other}</div>
            {held.map((c) => (
              <button
                key={c.option}
                className="cmd-add-item dim"
                role="option"
                aria-selected={false}
                onClick={() => onAdd(c.option, defaultValue(c.info, rows, detected), c.info.inputOnly ? "input" : "output", c.info.name)}
              >
                <span className="cmd-add-name">{c.info.name}</span> <code className="cmd-row-raw">{c.option}</code>
                <span className="cmd-add-explain">{c.hidden}</span>
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

function rowTitle(r: CommandRow): string {
  if (r.kind === "input") return r.inputIndex === 0 ? T.rowTitles.input : T.rowTitles.secondInput;
  if (r.kind === "output") return T.rowTitles.output;
  if (r.kind === "raw") return T.rowTitles.raw;
  return r.info?.name ?? (r.kind === "flag" ? T.rowTitles.unknownFlag : T.rowTitles.unknownOption);
}

function rowExplain(r: CommandRow): string {
  if (r.kind === "input") {
    if (r.value === "{input}") return T.rowExplain.input;
    return r.inputIndex === 0 ? T.rowExplain.inputPasted : T.rowExplain.secondInput;
  }
  if (r.kind === "output") return T.rowExplain.output;
  if (r.kind === "raw") return `${r.reason ?? ""} ${T.rowExplain.rawSuffix}`.trim();
  if (r.info) return (r.value !== undefined && r.info.valueExplain?.[r.value]) || r.info.explain;
  return r.kind === "flag" ? T.rowExplain.unknownFlag : T.rowExplain.unknownOption;
}

function RowValue({
  row,
  control,
  disabled,
  ext,
  outputEditable,
  outputLockedNote,
  onExt,
  onValue,
}: {
  row: CommandRow;
  control: RowControl;
  disabled?: boolean;
  ext: string;
  outputEditable: boolean;
  outputLockedNote?: string;
  onExt: (ext: string) => void;
  onValue: (v: string) => void;
}) {
  if (row.kind === "input" && (row.value === "{input}" || row.inputIndex === 0)) {
    return (
      <span className="chip chip-input" title={T.chips.inputTitle}>
        {T.chips.input}
      </span>
    );
  }
  if (row.kind === "output") {
    const types = OUTPUT_TYPES.includes(ext) || !ext ? OUTPUT_TYPES : [...OUTPUT_TYPES, ext];
    return (
      <span className="cmd-output">
        <span className="chip chip-output" title={T.chips.outputTitle}>
          {T.chips.output}
        </span>
        {outputEditable ? (
          <select className="select select-small" aria-label={T.rowTitles.output} value={ext} disabled={disabled} onChange={(e) => onExt(e.target.value)}>
            {types.map((t) => (
              <option key={t} value={t}>
                .{t}
              </option>
            ))}
          </select>
        ) : (
          <span className="cmd-locked" title={outputLockedNote}>
            .{ext} {outputLockedNote && <span className="muted">· {outputLockedNote}</span>}
          </span>
        )}
      </span>
    );
  }
  if (row.kind === "raw") return <code className="cmd-raw-text">{row.value}</code>;
  if (row.kind === "flag") return <span className="cmd-on">{T.rows.on}</span>;
  if (control.type === "dropdown" && control.choices) return <ChoiceValue value={row.value ?? ""} control={control} disabled={disabled} onValue={onValue} />;
  return <TextValue value={row.value ?? ""} type={control.type} hint={control.hint} disabled={disabled} onValue={onValue} />;
}

/** A dropdown; "Other…" switches to a text box when the option allows any value. */
function ChoiceValue({ value, control, disabled, onValue }: { value: string; control: RowControl; disabled?: boolean; onValue: (v: string) => void }) {
  const [other, setOther] = useState(false);
  if (other)
    return (
      <TextValue
        value={value}
        type="text"
        disabled={disabled}
        autoFocus
        onValue={(v) => {
          setOther(false);
          onValue(v);
        }}
      />
    );
  const chosenIsRecommended = control.choices!.some((c) => c.recommended && c.value === value);
  return (
    <span className="cmd-choice">
      <select className="select select-small" value={value} disabled={disabled} onChange={(e) => (e.target.value === "\u0000other" ? setOther(true) : onValue(e.target.value))}>
        {control.choices!.map((c) => (
          <option key={c.value} value={c.value} className={c.recommended ? "option-recommended" : undefined}>
            {c.label === c.value || c.label.startsWith(c.value + " ") ? c.label : `${c.label} (${c.value})`}
            {c.notDetected ? ` · ${T.rows.notFound}` : ""}
            {c.recommended ? ` · ${T.rows.recommended}` : ""}
          </option>
        ))}
        {control.custom && <option value={"\u0000other"}>{T.rows.other}</option>}
      </select>
      {chosenIsRecommended && <span className="tag-recommended">{T.rows.recommended}</span>}
    </span>
  );
}

/**
 * A text, number or time box; the command changes when the box is left or Enter is pressed.
 * Emptying the box switches the option off (the row stays, greyed).
 */
function TextValue({ value, type, hint, disabled, autoFocus, onValue }: { value: string; type: string; hint?: string; disabled?: boolean; autoFocus?: boolean; onValue: (v: string) => void }) {
  const [draft, setDraft] = useState(value);
  useEffect(() => setDraft(value), [value]);
  const commit = () => {
    if (draft !== value) onValue(draft.trim() === "" ? "" : draft);
  };
  return (
    <span className="cmd-text-value">
      <input
        className="input input-small"
        value={draft}
        disabled={disabled}
        autoFocus={autoFocus}
        inputMode={type === "number" ? "decimal" : undefined}
        placeholder={type === "time" ? "00:00:00" : undefined}
        spellCheck={false}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === "Enter") commit();
          if (e.key === "Escape" && draft !== value) {
            e.preventDefault(); // used here: it doesn't close the editor too
            setDraft(value);
          }
        }}
      />
      {hint && <span className="cmd-hint">{hint}</span>}
    </span>
  );
}
