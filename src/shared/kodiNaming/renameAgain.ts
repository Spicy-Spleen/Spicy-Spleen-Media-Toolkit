// "Rename again" (owner, 2026-11-24): an UNDONE job in the Rename history can be reopened. It is
// not a blind redo: the page goes back to Check & rename with the same files, show, order choice,
// destination and naming, rebuilt from the files as they are now, and says what changed. The user
// checks the preview and presses Rename as usual. Pure: types and wording only.

import type { DestinationMode } from "./destination";
import type { OrderChoice } from "./episodeOrder";
import type { ShowMatch } from "./types";

/** Everything the page had chosen when the job ran (saved in the job's undo record). */
export interface JobSetup {
  show: ShowMatch;
  choice?: OrderChoice;
  destination: { mode?: DestinationMode; libraryFolder?: string };
  template: string;
  addKodiIds: boolean;
  /** The folder "Organize here" started from ("" = each file's own folder). */
  root: string;
  /** "Choose episode" picks, by file path. */
  picked: Record<string, { season: number; episode: number }>;
}

/** A file of the job that is not as the job found it. */
export interface RenameAgainChange {
  /** Where the file was before the job (where it should be again after the undo). */
  path: string;
  kind: "missing" | "changed" | "subtitle-missing";
}

export const RENAME_AGAIN_LABEL = "Rename again";
export const RENAME_AGAIN_TIP =
  "Opens Check & rename again with this job's files, show and naming, read from the files as they are now. Nothing changes until you press Rename.";
/** Shown in the history instead of the button for an undone job from before "Rename again" existed. */
export const RENAME_AGAIN_UNAVAILABLE = "This job was saved before Rename again existed. Add its files again instead.";

const fileName = (p: string) => p.slice(Math.max(p.lastIndexOf("\\"), p.lastIndexOf("/")) + 1);

export function changeText(c: RenameAgainChange): string {
  const name = fileName(c.path);
  if (c.kind === "missing") return `${name}: no longer there (moved, renamed or deleted since). Left out.`;
  if (c.kind === "subtitle-missing") return `${name}: this subtitle is no longer there, so it won't travel with its video.`;
  return `${name}: changed since this job (different size or date). Check its new name.`;
}

/** The line above the table after "Rename again" (undefined when nothing changed). */
export function renameAgainHeadline(changes: RenameAgainChange[], filesFound: number): string {
  if (!changes.length) return `Rename again: the same ${filesFound} file${filesFound === 1 ? "" : "s"}, nothing changed since. Check the names and press Rename.`;
  const n = changes.length;
  return `Rename again: ${n} thing${n === 1 ? "" : "s"} changed since this job. Check the list below and the new names.`;
}
