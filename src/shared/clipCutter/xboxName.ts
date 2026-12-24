// Clip Cutter (docs/17): reading game, date and time from an Xbox capture's file name.
// Xbox names its clips "<Game>-YYYY_MM_DD-HH_MM_SS.mp4". Probed 2026-12-03 (docs/18): the time
// in the name is UTC (it equals the MP4's creation_time "...Z"), so the app shows it in local time.

export interface XboxName {
  game: string;
  /** The moment in the file name, read as UTC. */
  recorded: Date;
}

// A copy made by Windows or a browser still counts as an Xbox name (docs/19 F, owner 2026-12-04).
/** " (2)", "(2)", " - Copy", " - Copy (3)" at the end of a name (without extension). */
const COPY_SUFFIX = /(?:\s*\(\d+\)|\s+-\s+Copy(?:\s*\(\d+\))?)$/i;
/** The name without a copy suffix ("X - Copy.mp4" → "X.mp4"). */
export function stripCopySuffix(fileName: string): string {
  const dot = fileName.lastIndexOf(".");
  const [base, ext] = dot > 0 ? [fileName.slice(0, dot), fileName.slice(dot)] : [fileName, ""];
  return base.replace(COPY_SUFFIX, "") + ext;
}
export function hasCopySuffix(fileName: string): boolean {
  return stripCopySuffix(fileName) !== fileName;
}

const XBOX = /^(.+?)-(\d{4})_(\d{2})_(\d{2})-(\d{2})_(\d{2})_(\d{2})(?:\.[^.\\/]+)?$/;

/** Game and recording time from an Xbox file name (with or without extension), or null. */
export function parseXboxName(fileName: string): XboxName | null {
  // The copy suffix is stripped first, so game, date and time come out right.
  const m = XBOX.exec(stripCopySuffix(fileName.trim()));
  if (!m) return null;
  const [y, mo, d, h, mi, s] = m.slice(2).map(Number);
  const recorded = new Date(Date.UTC(y, mo - 1, d, h, mi, s));
  // Reject impossible dates (2026_13_40 would roll over silently).
  if (recorded.getUTCMonth() !== mo - 1 || recorded.getUTCDate() !== d || h > 23 || mi > 59 || s > 59) return null;
  const game = m[1].trim();
  return game ? { game, recorded } : null;
}

const pad = (n: number) => String(n).padStart(2, "0");

/** "2026-11-29" and "23-33-22" (no colons: they are not allowed in Windows file names). */
export function stamp(d: Date, zone: "local" | "utc" = "local"): { date: string; time: string } {
  const u = zone === "utc";
  const Y = u ? d.getUTCFullYear() : d.getFullYear();
  const M = u ? d.getUTCMonth() : d.getMonth();
  const D = u ? d.getUTCDate() : d.getDate();
  const h = u ? d.getUTCHours() : d.getHours();
  const m = u ? d.getUTCMinutes() : d.getMinutes();
  const s = u ? d.getUTCSeconds() : d.getSeconds();
  return { date: `${Y}-${pad(M + 1)}-${pad(D)}`, time: `${pad(h)}-${pad(m)}-${pad(s)}` };
}

export interface ClipIdentity {
  game: string;
  date: string;
  time: string;
  /** True when game/date/time came from an Xbox name; false = file name + modified time. */
  fromXbox: boolean;
  /** For sorting: the recording moment (Xbox) or the file's modified time. */
  sortTime: number;
}

/** What a clip is called in the list and in its new name. Non-Xbox files use their own name and modified time. */
export function clipIdentity(fileName: string, modified: Date, zone: "local" | "utc" = "local"): ClipIdentity {
  const x = parseXboxName(fileName);
  if (x) return { game: x.game, ...stamp(x.recorded, zone), fromXbox: true, sortTime: x.recorded.getTime() };
  const dot = fileName.lastIndexOf(".");
  const game = dot > 0 ? fileName.slice(0, dot) : fileName;
  return { game, ...stamp(modified, zone), fromXbox: false, sortTime: modified.getTime() };
}
