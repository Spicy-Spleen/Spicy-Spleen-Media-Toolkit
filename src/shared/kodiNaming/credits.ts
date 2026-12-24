// Credits the data sources require (docs/09 section 6). Shown on the About screen and beside
// results from that source. Wording fixed by TMDB's FAQ and TVmaze's licence: do not reword.

import type { ProviderId } from "./types";

export const PROVIDER_LABEL: Record<ProviderId, string> = {
  tmdb: "TMDB",
  tvmaze: "TVmaze",
};

export const CREDITS: Record<ProviderId, { text: string; url: string; licence: string }> = {
  tmdb: {
    // TMDB FAQ: "You shall place the following notice prominently on your application".
    text: "This product uses the TMDB API but is not endorsed or certified by TMDB.",
    url: "https://www.themoviedb.org",
    licence: "Free for non-commercial use with attribution (TMDB API terms). The TMDB logo must be shown, unmodified and less prominent than the app's own logo.",
  },
  tvmaze: {
    text: "Episode data from TVmaze.com",
    url: "https://www.tvmaze.com",
    licence: "CC BY-SA 4.0",
  },
};
