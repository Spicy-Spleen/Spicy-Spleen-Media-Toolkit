// "Test command" (stage 5d): runs the editor's command on a 1-second clip the app makes, to a null
// output, and says "Works" or what went wrong in plain words. The user's files are never touched.

import { useState } from "react";
import { EDITOR_TEXT } from "../../../shared/editorText";
import { Icon } from "./Icon";

type Result = { ok: true } | { ok: false; message: string; logTail: string };

export function CommandTest({ args, confirm, disabled }: { args: string[] | null; confirm: () => Promise<boolean>; disabled?: boolean }) {
  const T = EDITOR_TEXT.test;
  const [running, setRunning] = useState(false);
  const [result, setResult] = useState<Result | null>(null);
  const run = async () => {
    if (!args) return;
    setResult(null);
    if (!(await confirm())) return;
    setRunning(true);
    try {
      setResult(await window.spicy.commandTest(args, true));
    } finally {
      setRunning(false);
    }
  };
  return (
    <div className="command-test">
      <button className="btn btn-outline" disabled={disabled || !args || running} onClick={() => void run()} title={T.title}>
        {running ? T.running : T.button}
      </button>
      {result?.ok && (
        <span className="command-test-ok">
          <Icon name="checkCircle" size={16} /> {T.works}
        </span>
      )}
      {result && !result.ok && (
        <div className="command-test-bad">
          <p className="failure-reason">
            <Icon name="xCircle" size={16} /> {T.failed} {result.message}
          </p>
          {result.logTail && <pre className="failure-tail">{result.logTail}</pre>}
          <p className="option-note">{T.note}</p>
        </div>
      )}
    </div>
  );
}
