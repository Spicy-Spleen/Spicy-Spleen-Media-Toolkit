// The SRT files on one video's row (Subtitles → Add to a video, docs/25 step 2): each with its language, label,
// Forced, and, for a file that isn't UTF-8, the code page it is read as (a wrong guess gives wrong letters without
// any error, so it is shown and can be changed). "Add SRT files…" and dropping SRTs on the row add more.

import type { SubtitleFile } from "../../../recipes/types";
import { knownLanguages } from "../../../shared/languages";
import { CODE_PAGES, withLanguage } from "../../../shared/subtitleFiles";

const LANGUAGES = knownLanguages();
const nameOf = (p: string) => p.split(/[\\/]/).pop() ?? p;

export function SubtitleList({ subs, editable, onChange, onAdd }: { subs: SubtitleFile[]; editable: boolean; onChange: (subs: SubtitleFile[]) => void; onAdd: () => void }) {
  const set = (i: number, s: SubtitleFile) => onChange(subs.map((x, j) => (j === i ? s : x)));
  return (
    <div className="srt-list">
      {subs.map((s, i) => (
        <div key={s.path} className={`srt-line${s.problem ? " broken" : ""}`}>
          <div className="srt-head">
            <span className="srt-name" title={s.path}>
              {nameOf(s.path)}
            </span>
            {s.problem && <span className="srt-problem">{s.problem}</span>}
            {editable && (
              <button className="btn btn-ghost btn-small srt-remove" onClick={() => onChange(subs.filter((_x, j) => j !== i))} title="Remove this SRT file from the list (the file itself is not touched)">
                Remove
              </button>
            )}
          </div>
          {!s.problem && (
            <div className="srt-controls">
              <select className="select select-small srt-lang" value={s.language ?? ""} disabled={!editable} onChange={(e) => set(i, withLanguage(s, e.target.value || null))} aria-label="Language">
                <option value="">Language: Not set</option>
                {LANGUAGES.map(([code, name]) => (
                  <option key={code} value={code}>
                    {name}
                  </option>
                ))}
              </select>
              <input
                className="input input-small srt-label"
                value={s.label}
                placeholder="Label (optional)"
                disabled={!editable}
                onChange={(e) => set(i, { ...s, label: e.target.value })}
                aria-label="Label"
                title="The name players show for this track, e.g. SDH or Forced"
              />
              <label className="srt-forced" title="Forced: shown even when subtitles are off (signs and foreign speech only)">
                <input type="checkbox" checked={s.forced} disabled={!editable} onChange={(e) => set(i, { ...s, forced: e.target.checked })} /> Forced
              </label>
            </div>
          )}
          {!s.problem && s.charset && (
            <div className="srt-charset">
              Not UTF-8, read as
              <select
                className="select select-small"
                value={s.charset}
                disabled={!editable}
                onChange={(e) => set(i, { ...s, charset: e.target.value, charsetPicked: true })}
                aria-label="Text encoding"
                title="If letters look wrong in the result, pick another"
              >
                {CODE_PAGES.map(([id, name]) => (
                  <option key={id} value={id}>
                    {name}
                  </option>
                ))}
              </select>
            </div>
          )}
        </div>
      ))}
      {editable && (
        <div className="srt-add">
          <button className={`btn btn-outline btn-small${subs.length ? "" : " needs"}`} onClick={onAdd}>
            Add SRT files…
          </button>
          <span className="choice-reason">{subs.length ? "or drop more SRT files on this row" : "or drop SRT files on this row"}</span>
        </div>
      )}
    </div>
  );
}
