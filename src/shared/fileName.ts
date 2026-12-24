// Advanced → "File name", said in real names (docs/29 #1). Pure text logic, no window.

const PREFIX_FIRST = "{prefix}_{name}.{ext}";
const NAME_FIRST = "{name}_{prefix}.{ext}";

/** The patterns "File name" offers for a tool: its own default first, then the other way round. A default with other
 * parts (a track number, no {name}, a fixed ending) has no other way round. */
export function namePatterns(defaultPattern: string): string[] {
  if (defaultPattern === PREFIX_FIRST) return [PREFIX_FIRST, NAME_FIRST];
  if (defaultPattern === NAME_FIRST) return [NAME_FIRST, PREFIX_FIRST];
  return [defaultPattern];
}

/** The offered pattern a saved one is the same as (a missing ".{ext}" is added when the file is named), or null = "My own…". */
export function matchingPattern(pattern: string, patterns: string[]): string | null {
  const p = pattern.trim();
  return patterns.find((x) => p === x || `${p}.{ext}` === x) ?? null;
}

/** "a.mp3, b.mp3, c.mp3 and 12 more" */
export const shortList = (names: string[], max = 3): string => (names.length > max ? `${names.slice(0, max).join(", ")} and ${names.length - max} more` : names.join(", "));
