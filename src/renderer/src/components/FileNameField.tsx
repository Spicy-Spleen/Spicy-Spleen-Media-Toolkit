// Advanced → "File name" (docs/29 #1): real names to choose from; "My own…" opens the pattern box.

import { useState } from "react";
import { matchingPattern, namePatterns, shortList } from "../../../shared/fileName";

export function FileNameField({
  pattern,
  defaultPattern,
  disabled,
  names,
  onChange,
}: {
  pattern: string;
  defaultPattern: string;
  disabled: boolean;
  /** The names this pattern gives the first file in the list, with the current settings. */
  names: (pattern: string) => string[];
  onChange: (pattern: string) => void;
}) {
  // "My own…" stays open once chosen, also while what is typed happens to equal one of the choices.
  const [own, setOwn] = useState(false);
  const patterns = namePatterns(defaultPattern);
  const match = matchingPattern(pattern, patterns);
  const showOwn = own || match === null;
  // When the tool adds no word with these settings, both ways round give the same name: it is offered once.
  const offered = patterns
    .map((p) => ({ p, name: names(p)[0] }))
    .filter((c, i, all) => all.every((o, j) => j === i || o.name !== c.name || (match === null ? i < j : c.p === match)));
  const result = showOwn ? names(pattern) : [];
  return (
    // Always under its label, at full width: the name can be read, and "My own…" doesn't move the box (docs/30 #7).
    <div className="option-row option-row-stacked">
      <label className="option-label" htmlFor="opt-file-name">
        File name
      </label>
      <div className="option-control">
        <select
          id="opt-file-name"
          className="select"
          value={showOwn ? "own" : match}
          title={showOwn ? undefined : offered.find((c) => c.p === match)?.name}
          disabled={disabled}
          onChange={(e) => {
            setOwn(e.target.value === "own");
            if (e.target.value !== "own") onChange(e.target.value);
          }}
        >
          {offered.map((c) => (
            <option key={c.p} value={c.p}>
              {c.name}
            </option>
          ))}
          <option value="own">My own…</option>
        </select>
        {showOwn && (
          <>
            <input
              className="input file-name-own"
              aria-label="My own file name"
              value={pattern}
              disabled={disabled}
              onChange={(e) => {
                setOwn(true);
                onChange(e.target.value);
              }}
            />
            <p className="option-note">
              {"{name} is your file's name, {prefix} is the word this tool adds, {ext} is the file type."}
              {defaultPattern.includes("{n}") && " {n} is the number of each file."}
            </p>
            <p className="option-note file-name-result">
              {result.length > 1 ? "Results" : "Result"}: {shortList(result)}
            </p>
          </>
        )}
      </div>
    </div>
  );
}
