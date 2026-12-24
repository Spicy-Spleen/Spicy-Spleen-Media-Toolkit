// What the Start screen (wizard or a saved preset) hands to a tool screen: which tool, its
// options, the files dropped on Start, and one line per choice explaining it.

import type { OptionValues } from "../../recipes/types";
import type { RowChange } from "../../shared/commandRows";

export interface Handoff {
  /** Increases on every hand-off, so the same answers twice still apply. */
  n: number;
  recipeId: string;
  options: OptionValues;
  reasons: string[];
  /** Files and folders dropped on the Start screen (may be empty). */
  files: string[];
  /** Heading of the explanation box, e.g. "Set by the wizard". */
  title: string;
  /** The user's preset these settings came from (My Tools card, Start, or saved in the wizard). */
  presetName?: string;
  /** That card's advanced changes (stage 5b), applied on top of the tool's command. */
  changes?: RowChange[];
}
