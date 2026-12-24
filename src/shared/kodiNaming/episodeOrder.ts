// Episode order differences between sources (docs/09 decision 23: "Kodi-first", (b) + (c)).
//
// Some shows are numbered differently by TMDB (Kodi's default scraper, often the original
// broadcast order) and TVmaze (usually the DVD order most releases follow). Cowboy Bebop:
// Asteroid Blues is TVmaze S01E01 but TMDB S01E13.
//
// This file lines up the two lists by episode TITLE (ignoring case, punctuation and small
// differences; air dates only where the titles differ), tells whether the orders differ, guesses
// which order the user's files follow (from a title inside the file or in its name), and builds
// the one question asked per show. Pure: no I/O.

import type { EpisodeInfo, ParsedName, ProviderId } from "./types";

// ---------------------------------------------------------------------------------------------
// Titles

const ROMAN: Record<string, string> = { i: "1", ii: "2", iii: "3", iv: "4", v: "5", vi: "6", vii: "7", viii: "8", ix: "9", x: "10" };

/**
 * Lower case, no accents or punctuation, "&" → "and", no leading "the", and part numbers written
 * one way: "(Part I)", "Part 1", "(1)", "Pt. 1" all become "1".
 */
export function normalizeTitle(title: string): string {
  let t = title.normalize("NFKD").replace(/[̀-ͯ]/g, "").toLowerCase();
  t = t.replace(/&/g, " and ").replace(/['’`]/g, "");
  // Roman part numbers only where they are clearly part numbers.
  t = t.replace(/\b(?:part|pt)\.?\s+([ivx]+)\b/g, (m, r: string) => (ROMAN[r] ? ` ${ROMAN[r]}` : m));
  t = t.replace(/\(\s*([ivx]+)\s*\)/g, (m, r: string) => (ROMAN[r] ? ` ${ROMAN[r]}` : m));
  t = t.replace(/\b(?:part|pt)\.?\s*(\d+)\b/g, " $1");
  t = t.replace(/[^a-z0-9]+/g, " ").trim();
  t = t.replace(/^the\s+/, "");
  return t.replace(/\s+/g, " ");
}

function editDistance(a: string, b: string): number {
  const prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    let diag = prev[0];
    prev[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const tmp = prev[j];
      prev[j] = Math.min(prev[j] + 1, prev[j - 1] + 1, diag + (a[i - 1] === b[j - 1] ? 0 : 1));
      diag = tmp;
    }
  }
  return prev[b.length];
}

const numbersIn = (t: string) => (t.match(/\d+/g) ?? []).join(",");

/** True when every word of `short` appears in `long`, in the same order (other words may sit between). */
function wordsInOrder(short: string[], long: string[]): boolean {
  let j = 0;
  for (const w of long) if (j < short.length && w === short[j]) j++;
  return j === short.length;
}

/** titleLikeness on titles that are already normalized (normalizeTitle). */
function likenessOfNormalized(x: string, y: string): "same" | "close" | null {
  if (!x || !y) return null;
  if (x === y) return "same";
  if (numbersIn(x) !== numbersIn(y)) return null;
  const longest = Math.max(x.length, y.length);
  if (longest < 6) return null;
  // A shortened title: "Beware of Robot" / "Beware of the Robot", "Final Match: Goku vs. Tien" /
  // "Final Match: Goku vs. Tien Shinhan". At least 3 words, and at least half of the longer title.
  const wx = x.split(" ");
  const wy = y.split(" ");
  const [ws, wl] = wx.length <= wy.length ? [wx, wy] : [wy, wx];
  if (ws.length >= 3 && ws.length * 2 >= wl.length && wordsInOrder(ws, wl)) return "close";
  // Quick bound: lengths too far apart can't reach 85 % alike, so skip the slow comparison.
  if (Math.abs(x.length - y.length) / longest > 0.15) return null;
  return 1 - editDistance(x, y) / longest >= 0.85 ? "close" : null;
}

/**
 * How alike two titles are: "same" after normalizing, "close" for small spelling differences
 * ("Pierrot le Fou" / "Pierrot Le Fou!", "Colour" / "Color") or a shortened title (all words of
 * the shorter one, in order, at least 3 words), otherwise null. Titles whose numbers differ
 * ("Jupiter Jazz 1" / "Jupiter Jazz 2") never match.
 */
export function titleLikeness(a: string, b: string): "same" | "close" | null {
  return likenessOfNormalized(normalizeTitle(a), normalizeTitle(b));
}

// ---------------------------------------------------------------------------------------------
// Lining up the two lists

export interface OrderLink {
  /** The episode in the other (DVD-order) list. */
  dvd: EpisodeInfo;
  /** The same episode in the Kodi (TMDB) list; undefined when it can't be found safely. */
  kodi?: EpisodeInfo;
  /**
   * "title" / "close-title": the titles agree (a title used twice is told apart by its air date).
   * "air-date": the titles differ; only the air date agrees. "neighbours": the only episode
   * missing between two firmly linked neighbours, on both sides.
   */
  how: "title" | "close-title" | "air-date" | "neighbours" | "none";
  /**
   * Air-date links only: the episodes just before and just after are firmly linked (by title) to
   * the TMDB episodes just before and just after this one, so the link is sure.
   */
  confirmed?: boolean;
}

export interface OrderComparison {
  links: OrderLink[];
  /** True when at least one regular episode has a different number in the two lists. */
  differs: boolean;
  /** How many regular episodes have a different number. */
  moved: number;
  /** False when too few titles lined up to tell (e.g. one site has Japanese titles). */
  reliable: boolean;
}

const sameNumber = (a: EpisodeInfo, b: EpisodeInfo) => a.season === b.season && a.episode === b.episode;
export const episodeCode = (e: { season: number; episode: number }) =>
  `S${String(e.season).padStart(2, "0")}E${String(e.episode).padStart(2, "0")}`;

/**
 * Lines up each DVD-order episode with the same episode in the Kodi-order list: same title first,
 * then a close title, then (where titles differ) the same air date. One-to-one; anything
 * ambiguous stays unlinked instead of being guessed.
 */
export function compareOrders(kodiEpisodes: EpisodeInfo[], dvdEpisodes: EpisodeInfo[]): OrderComparison {
  const used = new Set<EpisodeInfo>();
  const links: OrderLink[] = dvdEpisodes.map((dvd) => ({ dvd, how: "none" }));

  // Every pair of titles is compared ONCE (Dragon Ball: 153 × 155). Before 2026-11-24 the
  // "no rival" check compared them again for every link, which took 8 seconds and froze the window.
  const kNorm = kodiEpisodes.map((k) => normalizeTitle(k.title));
  const likeness = dvdEpisodes.map((d) => {
    const x = normalizeTitle(d.title);
    return kNorm.map((y) => likenessOfNormalized(x, y));
  });

  // A title used for two episodes ("Preliminary Peril" twice): the copy that aired the same day.
  const byDate = (d: EpisodeInfo, hits: EpisodeInfo[]) => (hits.length > 1 && d.airDate ? hits.filter((k) => k.airDate === d.airDate) : hits);

  const pass = (how: OrderLink["how"], candidates: (d: EpisodeInfo, i: number) => EpisodeInfo[]) => {
    const all = links.map((l, i) => candidates(l.dvd, i));
    // Which DVD episodes want each Kodi episode (for the "no rival" check).
    const wantedBy = new Map<EpisodeInfo, number[]>();
    all.forEach((hits, i) => hits.forEach((k) => wantedBy.set(k, [...(wantedBy.get(k) ?? []), i])));
    links.forEach((l, i) => {
      if (l.kodi) return;
      const hits = all[i].filter((k) => !used.has(k));
      if (hits.length !== 1) return;
      // The other direction must be unique too: no second DVD episode wanting the same one.
      const rivals = (wantedBy.get(hits[0]) ?? []).filter((o) => o !== i && !links[o].kodi);
      if (rivals.length) return;
      l.kodi = hits[0];
      l.how = how;
      used.add(hits[0]);
    });
  };
  const titled = (kind: "same" | "close") => (d: EpisodeInfo, i: number) =>
    byDate(d, kodiEpisodes.filter((_, j) => likeness[i][j] === kind));
  pass("title", titled("same"));
  pass("close-title", titled("close"));
  pass("air-date", (d) => (d.airDate ? kodiEpisodes.filter((k) => k.airDate === d.airDate) : []));
  checkNeighbours(links, kodiEpisodes, used);

  const regular = links.filter((l) => !l.dvd.special);
  const linkedRegular = regular.filter((l) => l.kodi);
  // Specials on TVmaze have made-up numbers, so two specials never count as "moved".
  const moved = links.filter((l) => l.kodi && !(l.dvd.special && l.kodi.special) && !sameNumber(l.dvd, l.kodi)).length;
  const reliable = regular.length > 0 && linkedRegular.length / regular.length >= 0.8;
  return { links, differs: reliable && moved > 0, moved, reliable };
}

/** Regular episodes in viewing order (season 1 onward; absolute number, then season/episode). */
const inOrder = <T>(items: T[], ep: (x: T) => EpisodeInfo) =>
  items
    .filter((x) => !ep(x).special && ep(x).season >= 1)
    .sort((a, b) => (ep(a).absolute ?? 0) - (ep(b).absolute ?? 0) || ep(a).season - ep(b).season || ep(a).episode - ep(b).episode);

/**
 * Uses the neighbours (owner, 2026-11-24, rule 3). A link is "firm" when the titles agree.
 * - An air-date link whose DVD neighbours are firmly linked to the TMDB episodes right before and
 *   right after its own is confirmed (Dragon Ball "Yamcha vs. Jackie Chun" = "Quarterfinals Begin").
 * - An episode left unlinked fills a gap only when both DVD neighbours are firmly linked AND exactly
 *   one TMDB episode, not linked to anything, sits between theirs. Anything else stays unlinked.
 */
function checkNeighbours(links: OrderLink[], kodiEpisodes: EpisodeInfo[], used: Set<EpisodeInfo>): void {
  const seq = inOrder(links, (l) => l.dvd);
  const kSeq = inOrder(kodiEpisodes, (k) => k);
  const kPos = new Map(kSeq.map((k, i) => [k, i]));
  const firm = (l: OrderLink | undefined) => !!l?.kodi && (l.how === "title" || l.how === "close-title") && kPos.has(l.kodi);
  const gaps: { link: OrderLink; kodi: EpisodeInfo }[] = [];
  seq.forEach((l, i) => {
    const prev = seq[i - 1];
    const next = seq[i + 1];
    if (!firm(prev) || !firm(next)) return;
    const a = kPos.get(prev.kodi!)!;
    const b = kPos.get(next.kodi!)!;
    if (l.kodi && l.how === "air-date") {
      const at = kPos.get(l.kodi);
      if (at !== undefined && a === at - 1 && b === at + 1) l.confirmed = true;
    } else if (!l.kodi && b - a === 2 && !used.has(kSeq[a + 1])) {
      gaps.push({ link: l, kodi: kSeq[a + 1] });
    }
  });
  for (const g of gaps) {
    if (used.has(g.kodi)) continue;
    g.link.kodi = g.kodi;
    g.link.how = "neighbours";
    used.add(g.kodi);
  }
}

/** The Kodi-order episode for a DVD-order episode, if it was lined up safely. */
export function toKodiOrder(cmp: OrderComparison, dvd: EpisodeInfo): OrderLink | undefined {
  return cmp.links.find((l) => l.dvd === dvd || (sameNumber(l.dvd, dvd) && l.dvd.title === dvd.title));
}

// ---------------------------------------------------------------------------------------------
// Titles found in the file (embedded title tag or the file name)

/**
 * Which episode a piece of text names: an embedded title tag ("Asteroid Blues",
 * "Cowboy Bebop - S01E01 - Asteroid Blues") or a file name. The longest episode title found in
 * the text wins; two different episodes with equally long titles → none (no guessing). Titles
 * shorter than 4 letters are ignored, and so is anything that only repeats the show name.
 */
export function episodeFromText(text: string | undefined, episodes: EpisodeInfo[], showName = ""): EpisodeInfo | undefined {
  if (!text) return undefined;
  let hay = ` ${normalizeTitle(text.replace(/\.[a-z0-9]{2,4}$/i, ""))} `;
  const show = normalizeTitle(showName);
  if (show) hay = hay.replace(` ${show} `, " ");
  hay = hay.replace(/\bs\d{1,2}\s?e\d{1,3}\b/g, " ");
  if (!hay.trim()) return undefined;
  let best: { ep: EpisodeInfo; len: number }[] = [];
  for (const ep of episodes) {
    const t = normalizeTitle(ep.title);
    if (t.length < 4 || t === show) continue;
    if (!hay.includes(` ${t} `)) continue;
    if (!best.length || t.length > best[0].len) best = [{ ep, len: t.length }];
    else if (t.length === best[0].len && !best.some((b) => b.ep === ep)) best.push({ ep, len: t.length });
  }
  return best.length === 1 ? best[0].ep : undefined;
}

// ---------------------------------------------------------------------------------------------
// Which order the files follow, and the question

export interface FileEvidence {
  parsed: ParsedName;
  /** The container's title tag (ffprobe format tags), if any. */
  embeddedTitle?: string;
}

export interface FileOrderGuess {
  /** Files whose title agrees with the DVD numbering of their number. */
  dvd: number;
  /** Files whose title agrees with the Kodi (TMDB) numbering of their number. */
  kodi: number;
  looks: "dvd" | "kodi" | "unknown";
}

/** The number a file carries, looked up in one list (season/episode, or counted from the start). */
function episodeAtFileNumber(p: ParsedName, episodes: EpisodeInfo[]): EpisodeInfo | undefined {
  if (p.season !== undefined && p.episodes.length === 1) return episodes.find((e) => e.season === p.season && e.episode === p.episodes[0]);
  const n = p.absolute.length === 1 ? p.absolute[0] : p.season === undefined && p.episodes.length === 1 ? p.episodes[0] : undefined;
  return n === undefined ? undefined : episodes.find((e) => e.absolute === n);
}

/**
 * Looks at files that name their episode (title tag or file name) and counts which list's
 * numbering agrees with them. Files whose number means the same episode in both lists say nothing.
 */
export function guessFileOrder(files: FileEvidence[], kodiEpisodes: EpisodeInfo[], dvdEpisodes: EpisodeInfo[], showName = ""): FileOrderGuess {
  let dvd = 0;
  let kodi = 0;
  for (const f of files) {
    const text = [f.embeddedTitle, f.parsed.fileName];
    const atDvd = episodeAtFileNumber(f.parsed, dvdEpisodes);
    const atKodi = episodeAtFileNumber(f.parsed, kodiEpisodes);
    if (!atDvd && !atKodi) continue;
    for (const t of text) {
      const named = episodeFromText(t, dvdEpisodes, showName) ?? episodeFromText(t, kodiEpisodes, showName);
      if (!named) continue;
      const dvdAgrees = !!atDvd && titleLikeness(atDvd.title, named.title) !== null;
      const kodiAgrees = !!atKodi && titleLikeness(atKodi.title, named.title) !== null;
      if (dvdAgrees && !kodiAgrees) dvd++;
      else if (kodiAgrees && !dvdAgrees) kodi++;
      break; // the embedded title counts first; the file name only when there is none
    }
  }
  return { dvd, kodi, looks: dvd > kodi ? "dvd" : kodi > dvd ? "kodi" : "unknown" };
}

export type OrderChoice = "kodi" | "dvd";

export interface OrderQuestion {
  show: string;
  /** Plain-language heading for the question. */
  heading: string;
  choices: { id: OrderChoice; label: string; detail: string; recommended: boolean }[];
  /** Extra lines under the question (what the files showed). */
  evidence: string[];
}

const LABEL: Record<ProviderId, string> = { tmdb: "TMDB", tvmaze: "TVmaze" };

/**
 * The one question asked per show when the two lists number it differently. None when the
 * orders agree, when they couldn't be compared, or when the files already follow Kodi's order.
 */
export function orderQuestion(showName: string, cmp: OrderComparison, guess: FileOrderGuess, kodiSource: ProviderId = "tmdb", dvdSource: ProviderId = "tvmaze"): OrderQuestion | undefined {
  if (!cmp.differs || guess.looks === "kodi") return undefined;
  const evidence = [`${LABEL[kodiSource]} and ${LABEL[dvdSource]} number ${cmp.moved} episode${cmp.moved === 1 ? "" : "s"} of ${showName} differently.`];
  if (guess.dvd) evidence.push(`${guess.dvd} file${guess.dvd === 1 ? " names its episode" : "s name their episodes"} in a way that matches DVD order.`);
  return {
    show: showName,
    heading: `${showName} is numbered in two different orders`,
    choices: [
      {
        id: "kodi",
        // Player-neutral names (owner, 2026-11-24): "Broadcast order" (TMDB's, what media players
        // look up by default) and "DVD order" (TVmaze's, needs one player setting).
        label: "Broadcast order (recommended)",
        // Only claim the files are in DVD order when their titles showed it (owner, dry-run point A).
        detail: `${guess.looks === "dvd" ? "Your files look numbered in DVD order" : "Most releases are numbered in DVD order"}; media players look shows up in broadcast order (${LABEL[kodiSource]}). Renumber so the right episodes show.`,
        recommended: true,
      },
      { id: "dvd", label: "DVD order", detail: "Keep the DVD numbers. Your media player then needs one setting: episode order → DVD.", recommended: false },
    ],
    evidence,
  };
}

/** Note for the preview when no question was needed. */
export function orderNote(cmp: OrderComparison, guess: FileOrderGuess, kodiSource: ProviderId = "tmdb", dvdSource: ProviderId = "tvmaze"): string | undefined {
  if (!cmp.reliable) return `Couldn't compare the episode orders from ${LABEL[kodiSource]} and ${LABEL[dvdSource]}: too few titles matched.`;
  // Files already in the order Kodi uses: what the user expects, so silent (owner, 2026-11-25).
  return undefined;
}
