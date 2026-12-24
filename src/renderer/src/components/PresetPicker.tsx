// Preset row at the top of a tool's settings (spec: presets are saved option values).
// Built-in presets are the tested BAT settings; user presets are JSON files in the settings folder.
// The dropdown shows "Custom settings" whenever the options match no preset, so a preset can
// never contradict what the controls below it show (03_Mockup_Corrections).

import { useEffect, useState } from "react";
import { ENCODER_LABEL } from "../../../recipes/compressHevc";
import type { EncoderId, OptionValues, Recipe } from "../../../recipes/types";
import type { UserPreset } from "../../../shared/ipc";
import type { RowChange } from "../../../shared/commandRows";
import { sameChanges } from "../../../shared/sample";
import { choosePreset, deletePreset, editedPreset, listPresets, onPresetsChanged, savePreset, updatePreset, userPresetKey, showsPresetRow, type PresetEntry } from "../presets";

interface Props {
  recipe: Recipe;
  chosen: OptionValues;
  gpus: EncoderId[];
  disabled: boolean;
  /**
   * Replace all options; `note` explains an adjustment (e.g. GPU not available here). `changes`
   * are the picked preset's advanced changes (none for built-ins), `name` its name.
   */
  onApply: (options: OptionValues, note: string | null, changes: RowChange[], name: string) => void;
  /** The advanced changes in use now: saved with a new preset and with Update. */
  changes: RowChange[];
  /** The preset last picked (here, from My Tools, Start or the wizard), shown by name while it matches. */
  picked: string | null;
  onPick: (key: string | null) => void;
  /**
   * The user's own preset the settings come from, unchanged (its options AND advanced changes), or
   * null: a sample is named after it (Compare's caption). Built-in presets don't count.
   */
  onOwnPreset?: (p: { name: string; color: string | null } | null) => void;
  /**
   * A built-in tool (not one of the user's own Command Builder tools): its defaults are offered as "Recommended
   * settings" (docs/27 #4). Shrink has its own two built-in presets instead.
   */
  builtIn?: boolean;
}

/** A user preset carries its My Tools colour (orange when none was set). */
type Entry = PresetEntry & { color?: string };
const colorOf = (e: Entry | undefined) => (e?.user ? `var(--tool-${e.color ?? "orange"})` : undefined);

function builtIns(gpus: EncoderId[]): Entry[] {
  const list: Entry[] = [
    { key: "b:cartoon", name: "Animation · recommended", options: { content: "cartoon" }, user: false },
    { key: "b:video", name: "Live action · recommended", options: { content: "video" }, user: false },
  ];
  for (const g of gpus) {
    list.push(
      { key: `b:cartoon-${g}`, name: `Animation · fast GPU (${ENCODER_LABEL[g]})`, options: { content: "cartoon", encoder: g }, user: false },
      { key: `b:video-${g}`, name: `Live action · fast GPU (${ENCODER_LABEL[g]})`, options: { content: "video", encoder: g }, user: false },
    );
  }
  return list;
}

/** Every built-in tool's own defaults (docs/27 #4): shown whenever the settings equal them; picking it resets them. */
export const RECOMMENDED: Entry = { key: "b:recommended", name: "Recommended settings", options: {}, user: false };

export function PresetPicker({ recipe, chosen, gpus, disabled, onApply, picked, onPick, changes, onOwnPreset, builtIn }: Props) {
  const [userPresets, setUserPresets] = useState<UserPreset[]>([]);
  const [mode, setMode] = useState<"idle" | "saving" | "deleting">("idle");
  const [name, setName] = useState("");
  const [error, setError] = useState<string | null>(null);
  /** "Saved ✓" for a moment after saving. */
  const [saved, setSaved] = useState(false);

  // Read the list now and again whenever a preset is saved anywhere (wizard, My Tools, another tool):
  // this screen stays mounted, so a list read only once would miss presets saved later.
  useEffect(() => {
    const reload = () => void listPresets(recipe.id).then(setUserPresets);
    reload();
    return onPresetsChanged(reload);
  }, [recipe.id]);
  useEffect(() => {
    if (!saved) return;
    const t = setTimeout(() => setSaved(false), 2500);
    return () => clearTimeout(t);
  }, [saved]);

  const entries: Entry[] = [
    // Built-in presets are Shrink's tested BAT settings; other tools only have the user's own.
    ...(recipe.id === "compress-hevc" ? builtIns(gpus) : builtIn ? [RECOMMENDED] : []),
    ...userPresets.map((p) => ({ key: userPresetKey(p.name), name: p.name, options: p.options, user: true, color: p.color })),
  ];
  const match = choosePreset(recipe, entries, chosen, picked);
  // Named in a sample's caption only while nothing was changed after loading it (settings and
  // advanced changes both as saved), so the caption always describes what was really encoded.
  const own = match?.user ? userPresets.find((p) => p.name === match.name) : undefined;
  const ownUnchanged = !!own && sameChanges(own.changes ?? [], changes);
  const ownName = ownUnchanged ? own!.name : null;
  const ownColor = ownUnchanged ? (own!.color ?? null) : null;
  useEffect(() => {
    onOwnPreset?.(ownName ? { name: ownName, color: ownColor } : null);
  }, [ownName, ownColor]);
  /** My own preset, picked and then changed: offer Update and Save as new. */
  const edited = editedPreset(recipe, entries, chosen, picked) as Entry | undefined;

  const apply = (key: string) => {
    const e = entries.find((x) => x.key === key);
    if (!e) return;
    onPick(key);
    setError(null);
    const enc = e.options.encoder as EncoderId | undefined;
    const presetChanges = (e.user ? userPresets.find((p) => p.name === e.name)?.changes : undefined) ?? [];
    if (enc && enc !== "cpu" && !gpus.includes(enc)) {
      onApply({ ...e.options, encoder: "cpu" }, `"${e.name}" uses the ${ENCODER_LABEL[enc]} GPU, which is not available on this PC, so CPU is used.`, presetChanges, e.name);
    } else onApply({ ...e.options }, null, presetChanges, e.name);
  };

  const save = async () => {
    const res = await savePreset(recipe.id, name, chosen, changes);
    if (!res.ok) return setError(res.message);
    onPick(userPresetKey(name.trim()));
    setMode("idle");
    setName("");
    setError(null);
    setSaved(true);
  };

  /** Overwrites the picked preset with the current settings (its name and colour stay). */
  const update = async () => {
    if (!edited) return;
    const res = await updatePreset(recipe.id, edited.name, { options: chosen, changes: changes.length ? changes : null });
    if (!res.ok) return setError(res.message);
    setError(null);
    setSaved(true);
  };

  const remove = async () => {
    if (match?.user) await deletePreset(recipe.id, match.name);
    setMode("idle");
  };

  if (!showsPresetRow(recipe, userPresets.length)) return null;
  return (
    <div className="option-row preset-row">
      <label className="option-label" htmlFor="preset">
        Preset
      </label>
      <div className="option-control">
        {mode === "saving" ? (
          <div className="inline-form">
            <input
              className="input"
              autoFocus
              placeholder="Name, e.g. Anime for my tablet"
              value={name}
              maxLength={60}
              onChange={(e) => setName(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") void save();
                if (e.key === "Escape") {
                  setMode("idle");
                  setError(null);
                }
              }}
            />
            <button className="btn btn-primary" onClick={() => void save()}>
              Save
            </button>
            <button className="btn btn-ghost" onClick={() => { setMode("idle"); setError(null); }}>
              Cancel
            </button>
          </div>
        ) : mode === "deleting" ? (
          <div className="inline-form">
            <span>Delete “{match?.name}”?</span>
            <button className="btn btn-outline btn-danger" onClick={() => void remove()}>
              Delete
            </button>
            <button className="btn btn-ghost" onClick={() => setMode("idle")}>
              Keep
            </button>
          </div>
        ) : (
          <div className="inline-form">
            <select id="preset" className="select" style={{ color: colorOf(match) }} value={match?.key ?? ""} disabled={disabled} onChange={(e) => apply(e.target.value)}>
              {!match && (
                <option value="" style={{ color: edited ? colorOf(edited) : "var(--text)" }}>
                  {edited ? `● ${edited.name} (changed)` : "Custom settings"}
                </option>
              )}
              {entries.some((e) => !e.user) && (
                <optgroup label="Recommended" style={{ color: "var(--text-muted)" }}>
                  {entries
                    .filter((e) => !e.user)
                    .map((e) => (
                      <option key={e.key} value={e.key} style={{ color: "var(--text)" }}>
                        {e.name}
                      </option>
                    ))}
                </optgroup>
              )}
              {userPresets.length > 0 && (
                <optgroup label="Saved presets" style={{ color: "var(--text-muted)" }}>
                  {entries
                    .filter((e) => e.user)
                    .map((e) => (
                      <option key={e.key} value={e.key} style={{ color: colorOf(e) }}>
                        ● {e.name}
                      </option>
                    ))}
                </optgroup>
              )}
            </select>
            {saved ? (
              <span className="saved-tick" role="status">
                Saved ✓
              </span>
            ) : edited ? null : match?.user ? (
              <button className="btn btn-ghost" disabled={disabled} onClick={() => setMode("deleting")} title="Delete this preset">
                Delete
              </button>
            ) : (
              <button className="btn btn-ghost" disabled={disabled || (!!match && match.key !== RECOMMENDED.key)} onClick={() => setMode("saving")} title="Save these settings as a preset">
                Save…
              </button>
            )}
          </div>
        )}
        {/* My preset, changed: its own line under the dropdown (preset names can be long). */}
        {mode === "idle" && edited && !saved && (
          <div className="preset-edit-actions">
            <button className="btn btn-outline" disabled={disabled} onClick={() => void update()} title={`Save these settings into "${edited.name}"`}>
              Update “{edited.name}”
            </button>
            <button className="btn btn-ghost" disabled={disabled} onClick={() => setMode("saving")} title="Keep the preset as it was and save these settings under a new name">
              Save as new…
            </button>
          </div>
        )}
        {error && <div className="field-error">{error}</div>}
      </div>
    </div>
  );
}
