// Where renamed files go, and the rename-history wording (owner decisions 2026-11-24, docs/09).
// Pure: the screens (later) show these strings; the engine uses destinationToPreview.

/**
 * - "organize-here": Show (Year)\Season N folders are made where the files are (same drive: move).
 * - "library": into the library folder the user picked (same drive: move; other drive: copy).
 * - "rename-only": each file keeps its folder; only its name changes.
 */
export type DestinationMode = "organize-here" | "library" | "rename-only";

export interface DestinationChoice {
  /** Undefined = the default (library when one is set, otherwise organize here). */
  mode?: DestinationMode;
  /** The library folder the user picked (remembered in settings). */
  libraryFolder?: string;
}

export const DESTINATION_CHOICES: { id: DestinationMode; label: string; detail: string }[] = [
  { id: "organize-here", label: "Organize here", detail: "Show (Year)\\Season folders are made where the files are, and the files move into them." },
  {
    id: "library",
    label: "Move/copy into library folder",
    detail: "Files go into Show (Year)\\Season folders inside your library folder. Moved on the same drive; copied to another drive (the originals stay).",
  },
  { id: "rename-only", label: "Rename only", detail: "Each file stays in its folder; only its name changes." },
];

/** The row for a file that looks like a movie (it is never searched for or renamed). */
export const MOVIE_NOTE = "Looks like a movie: Kodi keeps movies in its Movies library. Left as it is (Movies mode comes later).";

/**
 * After a rename: what is left in an original folder. Nothing is ever deleted; this only says so.
 * Undefined while episodes that weren't renamed are still there.
 */
export function leftoversMessage(left: { movies: number; otherVideos: number; otherFiles: number }): string | undefined {
  if (left.otherVideos > 0) return undefined;
  const movie = left.movies === 1 ? "the movie" : left.movies > 1 ? "the movies" : "";
  if (movie && left.otherFiles) return `The original folder now holds only ${movie} and extras.`;
  if (movie) return `The original folder now holds only ${movie}.`;
  if (left.otherFiles) return "The original folder now holds only extras.";
  return "The original folder is now empty (it was not deleted).";
}

/** Shown beside the destination choice (and on "Rename only"). */
export const SHOW_FOLDER_HINT = "Kodi needs the show folder to identify the show.";

/** The default: the library folder if one is set, otherwise "Organize here". */
export function defaultDestination(libraryFolder?: string): DestinationMode {
  return libraryFolder?.trim() ? "library" : "organize-here";
}

/** The preview options for a destination, or a plain message when it can't be used yet. */
export function destinationToPreview(choice: DestinationChoice | undefined): { ok: true; destination: DestinationMode; root: string } | { ok: false; message: string } {
  const folder = choice?.libraryFolder?.trim() ?? "";
  const mode = choice?.mode ?? defaultDestination(folder);
  if (mode !== "library") return { ok: true, destination: mode, root: "" };
  if (!folder) return { ok: false, message: "Pick a library folder first." };
  return { ok: true, destination: "library", root: folder };
}

// Rename history: one entry per rename job, each with its own Undo (Name for Kodi page only;
// no Ctrl+Z there). Kept after closing: the newest 20 jobs, none older than 30 days.
export const UNDO_HISTORY_LABEL = "Undo history";
export const UNDO_JOB_LABEL = "Undo";
export const CLEAR_HISTORY_LABEL = "Clear rename history";
export const CLEAR_HISTORY_CONFIRM =
  "This removes the undo records for all past renames. Those renames can no longer be undone. Your files aren't touched.";

const pad2 = (n: number) => String(n).padStart(2, "0");
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** "today 9:52", "yesterday 18:05", "21 Nov 9:52" (local time). */
export function formatJobTime(when: Date, now: Date): string {
  const day = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const time = `${when.getHours()}:${pad2(when.getMinutes())}`;
  const days = Math.round((day(now) - day(when)) / 86_400_000);
  if (days === 0) return `today ${time}`;
  if (days === 1) return `yesterday ${time}`;
  return `${when.getDate()} ${MONTHS[when.getMonth()]}${when.getFullYear() !== now.getFullYear() ? ` ${when.getFullYear()}` : ""} ${time}`;
}

/** "Season 01", "Seasons 01-02", "Seasons 01, 03", "Specials", "Season 01 + Specials". */
export function formatSeasons(seasons: number[]): string {
  const regular = [...new Set(seasons.filter((s) => s > 0))].sort((a, b) => a - b);
  const specials = seasons.includes(0);
  let text = "";
  if (regular.length === 1) text = `Season ${pad2(regular[0])}`;
  else if (regular.length > 1) {
    const run = regular.every((s, i) => i === 0 || s === regular[i - 1] + 1);
    text = run ? `Seasons ${pad2(regular[0])}-${pad2(regular[regular.length - 1])}` : `Seasons ${regular.map(pad2).join(", ")}`;
  }
  if (specials) text = text ? `${text} + Specials` : "Specials";
  return text;
}

/** "Cowboy Bebop, Season 01: 26 files, today 9:52" (", copied" when files were copied). */
export function jobLabel(job: { show: string; seasons: number[]; files: number; copied: number }, createdAt: Date, now: Date): string {
  const what = [job.show, formatSeasons(job.seasons)].filter(Boolean).join(", ");
  const count = `${job.files} file${job.files === 1 ? "" : "s"}`;
  const copied = job.copied === 0 ? "" : job.copied === job.files ? " copied" : ` (${job.copied} copied)`;
  return `${what || "Rename"}: ${count}${copied}, ${formatJobTime(createdAt, now)}`;
}

/** The message at the end of a job that copied files to another drive. */
export function copiedMessage(copied: number, originalsFolder: string): string {
  return `Copied ${copied} file${copied === 1 ? "" : "s"}. The originals are still in ${originalsFolder}; delete them yourself after checking Kodi.`;
}

/** "1.4 GB", "820 MB". */
export function formatBytes(n: number): string {
  if (n >= 1024 ** 3) return `${(n / 1024 ** 3).toFixed(1)} GB`;
  if (n >= 1024 ** 2) return `${Math.round(n / 1024 ** 2)} MB`;
  return `${Math.max(1, Math.round(n / 1024))} KB`;
}
