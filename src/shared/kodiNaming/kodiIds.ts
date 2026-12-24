// "Add Kodi IDs to folder names" (docs/09 section 5). Separate from the layout and OFF by default.
//
// Kodi 21+ reads an ID from the TV show folder name. Checked in Kodi's own source code
// (xbmc/settings/AdvancedSettings.cpp, xbmc/video/FilenameAttributes.cpp, VideoInfoScanner.cpp):
//   pattern  [\[{]\s*(?<key>\w+)\s*[=\-](?<value>[^\]}]+)[\]}]
//   sources  tmdb | imdb | tvdb | anidb   (a trailing "id" on the key is ignored; value must be
//            letters/digits only)
// So "[tmdbid-30991]" works in Kodi, and is also the form Jellyfin reads. Kodi does NOT read
// TVmaze IDs, so a show found on TVmaze gets no ID (owner, 2026-11-24; was TheTVDB/IMDb ID).

import type { ShowMatch } from "./types";

export interface KodiIdTag {
  /** Text added to the show folder, e.g. "[tmdbid-30991]"; undefined when there is no usable ID. */
  tag?: string;
  /** Plain note for the preview when no tag (or a substitute ID) is used. */
  note?: string;
}

const SAFE_VALUE = /^[A-Za-z0-9]+$/;

function tag(key: "tmdb" | "tvdb" | "imdb", value: string | undefined): string | undefined {
  return value && SAFE_VALUE.test(value) ? `[${key}id-${value}]` : undefined;
}

export function kodiIdTag(show: ShowMatch): KodiIdTag {
  if (show.source === "tmdb") {
    const t = tag("tmdb", show.id);
    return t ? { tag: t } : { note: "No TMDB ID to add." };
  }
  // TVmaze: no ID at all (owner, 2026-11-24). Kodi can't read TVmaze IDs, and a TheTVDB/IMDb ID
  // might send Kodi's TMDB scraper to a show numbered differently from these names.
  return { note: TVMAZE_NO_ID_NOTE };
}

export const TVMAZE_NO_ID_NOTE = "Kodi can't read TVmaze IDs, so no ID is added for a show found on TVmaze.";

/** Adds the tag to the show folder. Returns the parts unchanged when the layout has no show folder. */
export function addKodiId(parts: string[], showFolderIndex: number, t: KodiIdTag): { parts: string[]; note?: string } {
  if (!t.tag) return { parts, note: t.note };
  if (showFolderIndex < 0) return { parts, note: "This layout has no show folder, so no Kodi ID was added." };
  const out = [...parts];
  if (!out[showFolderIndex].includes(t.tag)) out[showFolderIndex] = `${out[showFolderIndex]} ${t.tag}`;
  return { parts: out, note: t.note };
}

/** Kodi's own pattern, used by the tests to prove Kodi would read the tag we write. */
export const KODI_ATTRIBUTE_PAIR = /[[{]\s*(?<key>\w+)\s*[=-](?<value>[^\]}]+)[\]}]/;
export const KODI_SOURCES = ["tmdb", "imdb", "tvdb", "anidb"];

/** What Kodi would read from a folder name (mirrors FilenameAttributes.cpp), for tests. */
export function kodiWouldRead(folder: string): { source: string; id: string } | undefined {
  const m = KODI_ATTRIBUTE_PAIR.exec(folder);
  if (!m?.groups) return undefined;
  let key = m.groups.key.trim().toLowerCase();
  if (key.endsWith("id")) key = key.slice(0, -2);
  const value = m.groups.value.trim();
  if (!KODI_SOURCES.includes(key) || !SAFE_VALUE.test(value)) return undefined;
  return { source: key, id: value };
}
