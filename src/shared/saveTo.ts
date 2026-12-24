// The bottom bar's first "Save to" choice, in real folder names (docs/29 #2). Pure text logic.

import { basename } from "./output";

/** A file name no real file has, for asking a tool about its folder before any file is added. */
export const NO_FILE = "NO~FILE";

/**
 * The first "Save to" choice: which folder "same" really means for this tool. `outs`: each file's path and where its
 * tool puts it; with no file yet, one made-up file called NO_FILE.
 */
export function sameFolderText(outs: { path: string; subfolder?: string; from?: string }[]): string {
  const own = outs.filter((o) => o.subfolder);
  if (!own.length) return "Same folder as your files";
  const parts = own.map((o) => o.subfolder!.split(/[\\/]+/).filter(Boolean));
  // The folder added is itself the item, and the result goes inside it (Frame stitch: <project>\Output).
  if (own.every((o, i) => parts[i].length > 1 && parts[i][0] === basename(o.path))) return `${parts[0].slice(1).join("\\")} folder inside each folder you added`;
  const folders = [...new Set(parts.map((p) => p[0]))];
  // The folder is named after the file (Cut image grid: icons_Sprites).
  if (folders.length > 1 || folders[0].includes(NO_FILE)) return "A new folder for each file, beside it";
  // A whole folder was added and its layout is kept: one folder inside it (Convert images).
  const roots = new Set(own.map((o) => o.from));
  if (!roots.has(undefined)) return `${folders[0]} in ${roots.size > 1 ? "each" : "the"} folder you added`;
  return `${folders[0]} folder beside your files`;
}
