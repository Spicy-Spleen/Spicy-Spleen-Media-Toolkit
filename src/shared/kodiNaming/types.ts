// Shared types for "Name for Kodi" (docs/09_Name_For_Kodi_Plan.md). Pure data, no I/O.

/** Which online source an answer came from. Always shown to the user. */
export type ProviderId = "tmdb" | "tvmaze";

export type Confidence = "high" | "medium" | "low" | "none";

/** What the file-name reader found in one file name. */
export interface ParsedName {
  /** The file name as given (no folders). */
  fileName: string;
  /** Extension with the dot, lower case (".mkv"). */
  ext: string;
  /** Show name as read from the name or the folder ("" when none). */
  showName: string;
  /** Lower-case show name with punctuation removed, for grouping files by show. */
  showKey: string;
  year?: number;
  /** Season number when the name says it (S01E04, 1x04, "Season 2" folder). */
  season?: number;
  /** Episode numbers inside the season (two or more for multi-episode files). */
  episodes: number[];
  /** Absolute episode numbers (anime "Show - 27"), when no season was given. */
  absolute: number[];
  /** Air date YYYY-MM-DD (daily shows). */
  airDate?: string;
  /** The name marks a special (S00, SP, OVA, Special). */
  special: boolean;
  /** The name looks like a movie ("The Movie", "Movie 2") with no episode number: left alone. */
  movie: boolean;
  /** How the episode was found. */
  pattern: "SxE" | "NxN" | "words" | "date" | "dash-number" | "bare-number" | "special-word" | "none";
  confidence: Confidence;
  /** Plain-language notes on how the name was read (shown on unsure rows). */
  notes: string[];
}

/** A show found by a provider search. */
export interface ShowMatch {
  source: ProviderId;
  /** The provider's own ID for this show (as text). */
  id: string;
  name: string;
  year?: number;
  /** First air date YYYY-MM-DD. */
  firstAired?: string;
  network?: string;
  country?: string;
  overview?: string;
  /** Poster picture (https URL on TMDB's or TVmaze's image server), when the source has one. */
  poster?: string;
  /** IDs of the same show on other sites, when the provider lists them. */
  externalIds: { tmdb?: string; tvdb?: string; imdb?: string; tvmaze?: string };
  /** Regular episodes (no specials), when known: shown on the card and used for the fit warning. */
  episodeCount?: number;
  /** Other names the source knows for the show (original title, translations): "Digimon Savers" for "Digimon Data Squad". */
  altNames?: string[];
}

/** One episode from a provider's list. */
export interface EpisodeInfo {
  season: number;
  episode: number;
  title: string;
  airDate?: string;
  /** Position among regular episodes (season 1 onward), 1-based; undefined for specials. */
  absolute?: number;
  special: boolean;
  /** True when we made the number up (TVmaze specials have none). */
  numberGuessed?: boolean;
}
