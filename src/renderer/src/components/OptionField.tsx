// Draws one recipe option. The screen never hard-codes a tool's settings; it draws whatever
// the recipe declares (spec section 5: choice, number, toggle, encoder, track lists...).

import { ENCODER_LABEL } from "../../../recipes/compressHevc";
import { joinTicked, ticked } from "../../../recipes/options";
import type { EncoderId, OptionValue, OptionValues, RecipeOption } from "../../../recipes/types";
import type { ProbeInfo } from "../../../shared/probe";
import { useFfmpeg } from "../ffmpegContext";

export interface TrackChoice {
  index: number;
  label: string;
}

export interface FieldContext {
  /** GPU encoders that passed the hardware test; null while the test is still running. */
  gpus: EncoderId[] | null;
  /** Tracks found across the files in the list, for track-list options. */
  audioTracks: TrackChoice[];
  subtitleTracks: TrackChoice[];
  /** At least one file in the list has surround (more than 2 channel) audio. */
  surroundAudio: boolean;
  /** The scanned files in the list, for choices that show what they give these files (e.g. kb/s). */
  probes: ProbeInfo[];
}

interface Props {
  option: RecipeOption;
  values: OptionValues;
  disabled: boolean;
  ctx: FieldContext;
  onChange: (id: string, value: OptionValue) => void;
  /** The number shown right under its Quality choice while that is on Custom (docs/34); More options keeps its own. */
  under?: boolean;
}

export function OptionField({ option, values, disabled, ctx, onChange, under }: Props) {
  // Both places can be on screen at once, so each needs its own id.
  const id = under ? `opt-${option.id}-under` : `opt-${option.id}`;
  const line = under && option.type === "number" ? option.overrides?.line : option.note?.(values);
  const label = option.type === "number" && option.labelFrom ? option.labelFrom(values) : option.label;
  return (
    <div className={`option-row${under ? " option-row-under" : option.type === "trackList" ? " option-row-sub" : option.type === "multi" || option.stacked ? " option-row-stacked" : ""}`} title={option.help}>
      <label className="option-label" htmlFor={id}>
        {label}
      </label>
      <div className="option-control">
        {control(option, values, disabled, ctx, onChange, id)}
        {line && <div className="option-note">{line}</div>}
      </div>
    </div>
  );
}

/** Under a gray GPU: why, in a few words, and the way to Settings (docs/36 #5). */
function WhyNoGpu() {
  const { gpuWhy, openSettings } = useFfmpeg();
  return (
    <>
      {gpuWhy ?? "Not available here"} ·{" "}
      <button
        className="tool-aside-link gpu-why-link"
        onClick={(e) => {
          e.preventDefault(); // the line sits inside the choice's label
          openSettings();
        }}
      >
        Settings
      </button>
    </>
  );
}

function control(option: RecipeOption, values: OptionValues, disabled: boolean, ctx: FieldContext, onChange: Props["onChange"], id: string) {
  const value = values[option.id];
  switch (option.type) {
    case "choice": {
      const choices = option.choicesFrom?.(values) ?? option.choices;
      if (option.display === "list") {
        // Plain-language radio list: label, one-line hint, "Recommended" mark. Choices that need
        // something the files don't have (e.g. a centre channel for Clearer voices) are greyed
        // out with the reason, so people can see they exist.
        const needsSurround = (v: string) => option.requires?.[v] === "surroundAudio" && !ctx.surroundAudio;
        // Also a choice the other settings rule out (Convert images: no transparent square for JPEG), with its reason.
        const why = (v: string) =>
          needsSurround(v) ? "Needs surround audio (a center channel). These files are stereo." : (option.unavailable?.(v, values) ?? null);
        const current = why(String(value)) ? option.default : value;
        const savedUnavailable = needsSurround(String(value));
        return (
          <div className="choice-list" role="radiogroup" id={`opt-${option.id}`}>
            {choices.map(([v, label, hint]) => {
              const reason = why(v);
              const detail = option.detail?.(v, values, ctx.probes) ?? null;
              return (
                <label
                  key={v}
                  className={`choice-item${current === v ? " selected" : ""}${disabled ? " locked" : ""}${reason ? " unavailable" : ""}`}
                  title={reason ?? undefined}
                >
                  <input type="radio" checked={current === v} disabled={disabled || reason !== null} onChange={() => onChange(option.id, v)} />
                  <span className="radio-dot" />
                  <span className="choice-text">
                    <span className="choice-label">
                      {/* Name and detail are one piece of text, so "Stereo · 96 kb/s (same as your file)" wraps as a line. */}
                      <span>
                        {label}
                        {detail && <span className="choice-detail"> {detail}</span>}
                      </span>
                      {option.recommended === v && <span className="recommended">Recommended</span>}
                    </span>
                    <small>{reason ?? hint}</small>
                  </span>
                </label>
              );
            })}
            {savedUnavailable && (
              <small className="muted">Your saved choice needs surround audio; none of these files have it, so Stereo is used.</small>
            )}
          </div>
        );
      }
      if (option.display === "segmented") {
        // Four or more choices (Shrink's Quality) become two rows of two where there isn't room for one row.
        return (
          <div className="segmented-wrap">
            <div className={`segmented${choices.length >= 4 ? " segmented-grid" : ""}`} role="radiogroup" id={`opt-${option.id}`}>
              {choices.map(([v, label, sub]) => {
                const why = option.unavailable?.(v, values) ?? null;
                return (
                  <button
                    key={v}
                    role="radio"
                    aria-checked={value === v}
                    className={`segment${value === v ? " selected" : ""}`}
                    disabled={disabled || why !== null}
                    title={why ?? undefined}
                    onClick={() => onChange(option.id, v)}
                  >
                    <span>{label}</span>
                    {sub && <small>{sub}</small>}
                  </button>
                );
              })}
            </div>
          </div>
        );
      }
      return (
        <select
          id={`opt-${option.id}`}
          className="select"
          value={String(value)}
          disabled={disabled}
          onChange={(e) => onChange(option.id, e.target.value)}
        >
          {choices.map(([v, label]) => (
            <option key={v} value={v} disabled={option.unavailable?.(v, values) != null}>
              {label}
            </option>
          ))}
        </select>
      );
    }

    case "multi": {
      // Tick boxes, compact so as many as possible show at once (docs/28 #5).
      const on = ticked(value);
      return (
        <div className="multi-list" role="group" aria-label={option.label} id={`opt-${option.id}`}>
          {option.choices.map(([v, label, hint]) => (
            <label key={v} className={`choice-item multi-item${on.includes(v) ? " selected" : ""}${disabled ? " locked" : ""}`}>
              <input
                type="checkbox"
                checked={on.includes(v)}
                disabled={disabled}
                onChange={(e) => onChange(option.id, joinTicked(option, e.target.checked ? [...on, v] : on.filter((x) => x !== v)))}
              />
              <span className="multi-text">
                <strong>{label}</strong> <small>{hint}</small>
              </span>
            </label>
          ))}
        </div>
      );
    }

    case "number":
      return (
        <input
          id={id}
          className="input input-number"
          type="number"
          min={option.min}
          max={option.max}
          step={option.step ?? 1}
          value={typeof value === "number" ? value : ""}
          disabled={disabled}
          onChange={(e) => {
            const n = Number(e.target.value);
            if (e.target.value !== "" && Number.isFinite(n) && n >= option.min && n <= option.max) onChange(option.id, n);
          }}
        />
      );

    case "toggle":
      return (
        <label className="toggle">
          <input
            id={`opt-${option.id}`}
            type="checkbox"
            checked={value === true}
            disabled={disabled}
            onChange={(e) => onChange(option.id, e.target.checked)}
          />
          <span className="toggle-track" />
        </label>
      );

    case "encoder": {
      const gpus = ctx.gpus ?? [];
      const gpuChosen = value !== "cpu" && gpus.includes(value as EncoderId);
      const gpuWhy =
        ctx.gpus === null
          ? "Testing your graphics card…"
          : gpus.length === 0
            ? "No GPU encoder passed the hardware test on this PC (see Settings)."
            : undefined;
      return (
        <div className="radio-pair" role="radiogroup" id={`opt-${option.id}`}>
          <label className={`radio${!gpuChosen ? " selected" : ""}${disabled ? " locked" : ""}`}>
            <input type="radio" checked={!gpuChosen} disabled={disabled} onChange={() => onChange(option.id, "cpu")} />
            <span className="radio-dot" />
            <span className="radio-text">
              CPU<small>Smaller files · slower</small>
            </span>
          </label>
          <label className={`radio${gpuChosen ? " selected" : ""}${gpus.length === 0 ? " disabled" : ""}${disabled ? " locked" : ""}`} title={gpuWhy}>
            <input
              type="radio"
              checked={gpuChosen}
              disabled={disabled || gpus.length === 0}
              onChange={() => onChange(option.id, gpus[0])}
            />
            <span className="radio-dot" />
            <span className="radio-text">
              GPU{gpus.length === 1 ? ` · ${ENCODER_LABEL[gpus[0]]}` : ""}
              <small>{ctx.gpus === null ? "Testing…" : gpus.length ? "Faster · often bigger files" : <WhyNoGpu />}</small>
            </span>
          </label>
          {gpus.length > 1 && gpuChosen && (
            <select className="select select-small" value={String(value)} disabled={disabled} onChange={(e) => onChange(option.id, e.target.value)}>
              {gpus.map((g) => (
                <option key={g} value={g}>
                  {ENCODER_LABEL[g]}
                </option>
              ))}
            </select>
          )}
        </div>
      );
    }

    case "trackList": {
      const tracks = option.kind === "audio" ? ctx.audioTracks : ctx.subtitleTracks;
      const chosen = Array.isArray(value) ? value : [];
      if (tracks.length === 0) return <span className="muted">Add files to see their tracks.</span>;
      return (
        <div className="track-list" id={`opt-${option.id}`}>
          {tracks.map((t) => (
            <label key={t.index} className="check">
              <input
                type="checkbox"
                checked={chosen.includes(t.index)}
                disabled={disabled}
                onChange={(e) =>
                  onChange(option.id, e.target.checked ? [...chosen, t.index].sort((a, b) => a - b) : chosen.filter((i) => i !== t.index))
                }
              />
              <span>{t.label}</span>
            </label>
          ))}
        </div>
      );
    }
  }
}
