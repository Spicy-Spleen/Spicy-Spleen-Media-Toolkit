// Name for Kodi, main-process side of the page: gathers files, asks TMDB/TVmaze, checks the
// episode order, builds the preview, runs jobs and the undo history. One instance per app run
// (answers are cached for the session). The page talks to it only through the IPC messages.

import * as fs from "node:fs";
import * as path from "node:path";
import { destinationToPreview, type DestinationChoice } from "../../shared/kodiNaming/destination";
import type { OrderChoice } from "../../shared/kodiNaming/episodeOrder";
import { buildPreview, findMovies, groupByShow, movieRow, type InputFile, type Preview, type PreviewRow } from "../../shared/kodiNaming/matcher";
import { canSelect, notMovedList, type OrderSummary } from "../../shared/kodiNaming/screen";
import type { JobSetup, RenameAgainChange } from "../../shared/kodiNaming/renameAgain";
import type { EpisodeInfo, ShowMatch } from "../../shared/kodiNaming/types";
import { readEmbeddedTitles } from "./embeddedTitle";
import { gatherKodiFiles } from "./gather";
import { checkEpisodeOrder, judgeOrder, previewInputsFor, type OrderCheck } from "./order";
import { EpisodeLookup, createEpisodeLookup, type SearchAnswer } from "./providers/fallback";
import { CANCELLED_MESSAGE, ProviderError, type FetchLike } from "./providers/http";
import { TmdbProvider } from "./providers/tmdb";
import { applyRenames, checkSpace, clearRenameHistory, listUndoRecords, renameAgainPlan, undoJob, type RenameJob, type RenameResult, type SpaceCheck, type UndoResult } from "./rename";

export interface KodiGathered {
  /** Cancel was pressed while the title tags were read: nothing is shown. */
  cancelled?: boolean;
  files: InputFile[];
  root: string;
  skipped: number;
  tooDeep: number;
  overLimit: number;
  /** One per show name found (largest first); movies are left out. */
  groups: { name: string; year?: number; paths: string[] }[];
  movies: string[];
}

export interface PreparedShow {
  show: ShowMatch;
  episodes: EpisodeInfo[];
  order: OrderSummary;
}

export interface PreviewRequest {
  files: InputFile[];
  /** Movie-looking files shown as one "Skipped" row each (never renamed). */
  movies: InputFile[];
  show: ShowMatch;
  root: string;
  choice?: OrderChoice;
  destination: DestinationChoice;
  template: string;
  addKodiIds: boolean;
  picked: Record<string, { season: number; episode: number }>;
}

export type RenameAgainAnswer =
  | { ok: true; setup: JobSetup; gathered: KodiGathered; changes: RenameAgainChange[] }
  | { ok: false; message: string };

/** A finished job plus every file of its preview that was not moved, with the reason. */
export type RunResult = RenameResult & { notMoved: { from: string; reason: string; video: boolean }[] };

export type PreviewAnswer =
  | { ok: true; preview: Preview; /** The list the new names come from (for "Choose episode"). */ episodes: EpisodeInfo[]; namesFrom: ShowMatch; kodiOrder: boolean }
  | { ok: false; message: string };

const POSTER_HOSTS = ["https://image.tmdb.org/", "https://static.tvmaze.com/"];
const showKey = (s: ShowMatch) => `${s.source}:${s.id}`;

export class KodiService {
  private lookup: EpisodeLookup;
  private lookupKey: string | undefined;
  private readonly prepared = new Map<string, { episodes: EpisodeInfo[]; check: OrderCheck }>();
  private readonly posters = new Map<string, string | null>();
  /** The last preview sent to the page: a job only ever runs rows from it. */
  private lastRows: PreviewRow[] = [];
  /** The choices behind the last preview (saved with the job for "Rename again"). */
  private lastSetup: JobSetup | undefined;
  /** Lookups running now; Cancel stops them all. */
  private readonly running = new Set<AbortController>();
  /** Where progress lines go ("Getting the episode list from TMDB… season 3 of 5"; "" = done). */
  onStatus: (text: string) => void = () => {};

  constructor(
    private readonly opts: {
      tmdbKey: () => string | undefined;
      ffprobe: () => Promise<string | undefined>;
      undoDir: string;
      fetch?: FetchLike;
      /** Tests: skip the polite pauses between calls. */
      sleep?: (ms: number) => Promise<void>;
    },
  ) {
    this.lookupKey = opts.tmdbKey();
    this.lookup = createEpisodeLookup({ tmdbApiKey: this.lookupKey, fetch: opts.fetch, sleep: opts.sleep });
  }

  /** The lookup for the current key (a new key in Settings starts a fresh one). */
  private current(): EpisodeLookup {
    const key = this.opts.tmdbKey();
    if (key !== this.lookupKey) {
      this.lookupKey = key;
      this.lookup = createEpisodeLookup({ tmdbApiKey: key, fetch: this.opts.fetch, sleep: this.opts.sleep });
      this.prepared.clear();
    }
    return this.lookup;
  }

  /** Runs one cancellable step, with the progress line cleared afterwards. */
  private async op<T>(work: (signal: AbortSignal) => Promise<T>): Promise<T> {
    const c = new AbortController();
    this.running.add(c);
    try {
      return await work(c.signal);
    } finally {
      this.running.delete(c);
      if (!this.running.size) this.onStatus("");
    }
  }

  /** The page's Cancel: stops every lookup running now (a rename job is never stopped halfway). */
  cancel(): void {
    for (const c of this.running) c.abort();
  }

  async gather(paths: string[]): Promise<KodiGathered> {
    const g = gatherKodiFiles(paths);
    const ffprobe = await this.opts.ffprobe().catch(() => undefined);
    if (ffprobe && g.files.length) {
      const stopped = await this.op(async (signal) => {
        this.onStatus(`Reading the title inside each file… 0 of ${g.files.length}`);
        const tags = await readEmbeddedTitles(ffprobe, g.files.map((f) => f.path), {
          signal,
          onProgress: (done, total) => this.onStatus(`Reading the title inside each file… ${done} of ${total}`),
        }).catch(() => new Map<string, string>());
        for (const f of g.files) f.embeddedTitle = tags.get(f.path);
        return signal.aborted;
      });
      if (stopped) return { cancelled: true, files: [], root: "", skipped: 0, tooDeep: 0, overLimit: 0, groups: [], movies: [] };
    }
    return {
      files: g.files,
      root: g.root,
      skipped: g.skipped,
      tooDeep: g.tooDeep,
      overLimit: g.overLimit,
      groups: groupByShow(g.files).map((x) => ({ name: x.name, year: x.year, paths: x.files.map((f) => f.path) })),
      movies: findMovies(g.files).map((f) => f.path),
    };
  }

  /** Show search: TMDB first, TVmaze as the fallback; `onlyTvmaze` for "Search on TVmaze instead". */
  search(name: string, year: number | undefined, onlyTvmaze: boolean): Promise<SearchAnswer> {
    const lookup = this.current();
    return this.op(async (signal) => {
      this.onStatus(`Searching ${onlyTvmaze || !lookup.provider("tmdb")?.available() ? "TVmaze" : "TMDB"} for "${name}"…`);
      const use = onlyTvmaze ? new EpisodeLookup(lookup.provider("tvmaze") ? [lookup.provider("tvmaze")!] : []) : lookup;
      try {
        return await use.searchShows(name, year, { signal, onProgress: (t) => this.onStatus(t) });
      } catch (e) {
        if (e instanceof ProviderError && e.kind === "cancelled") return { matches: [], source: null, notes: [], error: { kind: "cancelled", message: CANCELLED_MESSAGE } };
        throw e;
      }
    });
  }

  /** The chosen show's episodes and the order check (asked once per show, cached). */
  async prepare(show: ShowMatch, files: InputFile[]): Promise<{ ok: true; prepared: PreparedShow } | { ok: false; message: string; cancelled?: boolean }> {
    const r = await this.prepareChecked(show, files);
    return r.ok ? { ok: true, prepared: r.prepared } : r;
  }

  /** prepare, plus the order check made for THESE files (only the downloaded lists are cached). */
  private async prepareChecked(show: ShowMatch, files: InputFile[]): Promise<{ ok: true; prepared: PreparedShow; check: OrderCheck } | { ok: false; message: string; cancelled?: boolean }> {
    const lookup = this.current();
    try {
      let p = this.prepared.get(showKey(show));
      if (!p) {
        p = await this.op(async (signal) => {
          const opts = { signal, onProgress: (t: string) => this.onStatus(t) };
          const episodes = await lookup.getEpisodes(show, opts);
          const check = await checkEpisodeOrder(lookup, show, episodes, files, opts);
          return { episodes, check };
        });
        this.prepared.set(showKey(show), p);
      }
      const check = judgeOrder(show, p.episodes, files, p.check);
      const c = check.comparison;
      return {
        ok: true,
        check,
        prepared: {
          show,
          episodes: p.episodes,
          order: { question: check.question, notes: check.notes, moved: c?.differs ? c.moved : 0, compared: !!c?.reliable, source: show.source },
        },
      };
    } catch (e) {
      if (e instanceof ProviderError && e.kind === "cancelled") return { ok: false, message: CANCELLED_MESSAGE, cancelled: true };
      return { ok: false, message: e instanceof ProviderError ? e.message : "Couldn't get the episode list." };
    }
  }

  async preview(req: PreviewRequest): Promise<PreviewAnswer> {
    const ready = await this.prepareChecked(req.show, req.files);
    if (!ready.ok) return { ok: false, message: ready.message };
    const check = ready.check;
    const dest = destinationToPreview(req.destination);
    if (!dest.ok) return dest;
    const p = this.prepared.get(showKey(req.show))!;
    // Only a show whose two orders differ (the question) gets the DVD → TMDB conversion.
    const inputs = check.question ? previewInputsFor(req.choice ?? "kodi", req.show, p.episodes, check) : { show: req.show, episodes: p.episodes, notes: [] as string[] };
    const preview = buildPreview(req.files, inputs.show, inputs.episodes, {
      destination: dest.destination,
      root: dest.destination === "organize-here" ? req.root : dest.root,
      kodiOrder: "kodiOrder" in inputs ? inputs.kodiOrder : undefined,
      template: req.template,
      addKodiIds: req.addKodiIds,
      exists: (x) => fs.existsSync(x),
      picked: req.picked,
    });
    preview.rows.push(...req.movies.map(movieRow));
    preview.notes.push(...inputs.notes);
    this.lastRows = preview.rows;
    this.lastSetup = {
      show: req.show,
      choice: req.choice,
      destination: { mode: dest.destination, libraryFolder: req.destination.libraryFolder },
      template: req.template,
      addKodiIds: req.addKodiIds,
      root: req.root,
      picked: req.picked,
    };
    return { ok: true, preview, episodes: inputs.episodes, namesFrom: inputs.show, kodiOrder: "kodiOrder" in inputs && !!inputs.kodiOrder };
  }

  /** The last preview's rows, ticked as the page has them (only rows that can be renamed). */
  private ticked(selected: string[]): PreviewRow[] {
    const chosen = new Set(selected);
    return this.lastRows.map((r) => ({ ...r, include: chosen.has(r.source) && canSelect(r) }));
  }

  space(selected: string[]): SpaceCheck {
    return checkSpace(this.ticked(selected));
  }

  async run(selected: string[], show: string, onProgress: (done: number, total: number, file: string) => void): Promise<RunResult> {
    const rows = this.ticked(selected);
    const chosen = new Set(rows.filter((r) => r.include).map((r) => r.source));
    const setup = this.lastSetup && { ...this.lastSetup, picked: Object.fromEntries(Object.entries(this.lastSetup.picked).filter(([p]) => chosen.has(p))) };
    this.lastRows = []; // a preview is used once; the page builds a fresh one afterwards
    this.lastSetup = undefined;
    let result: RenameResult;
    try {
      result = await applyRenames(rows, { undoDir: this.opts.undoDir, show, setup, onProgress });
    } catch (e) {
      // The page must never stay stuck: an unexpected failure comes back as a result with an error.
      const why = e instanceof Error ? e.message : String(e);
      result = {
        undoFile: "",
        renamed: [],
        copied: [],
        skipped: [],
        leftovers: [],
        error: `The job stopped: ${why}. Some files may already have been moved; look at History to check or undo.`,
      };
    }
    // Everything in the preview that is not in its new place now, with the reason (owner, 2026-11-24).
    return { ...result, notMoved: notMovedList(rows, chosen, result) };
  }

  /**
   * "Rename again" for an undone job: its choices and its files as they are now (gathered afresh,
   * title tags included), plus what changed since. Reads only; the page then builds a preview.
   */
  async renameAgain(file: string): Promise<RenameAgainAnswer> {
    try {
      const plan = renameAgainPlan(this.ownRecord(file));
      const g = plan.files.length ? await this.gather(plan.files) : undefined;
      const files = g?.files ?? [];
      const show = plan.setup.show;
      const gathered: KodiGathered = {
        files,
        root: plan.setup.root,
        skipped: 0,
        tooDeep: 0,
        overLimit: 0,
        groups: files.length ? [{ name: show.name, year: show.year, paths: files.map((f) => f.path) }] : [],
        movies: [],
      };
      return { ok: true, setup: plan.setup, gathered, changes: plan.changes };
    } catch (e) {
      return { ok: false, message: e instanceof Error ? e.message : String(e) };
    }
  }

  /** Only our own records in our own folder. */
  private ownRecord(file: string): string {
    const target = path.resolve(file);
    if (path.dirname(target).toLowerCase() !== path.resolve(this.opts.undoDir).toLowerCase()) throw new Error("Not a rename record");
    return target;
  }

  history(): RenameJob[] {
    return listUndoRecords(this.opts.undoDir);
  }

  undo(file: string): UndoResult {
    return undoJob(this.ownRecord(file));
  }

  clearHistory(): number {
    return clearRenameHistory(this.opts.undoDir);
  }

  /** A poster as a data: URL (the page itself never loads pictures from the internet). */
  async poster(url: string): Promise<string | null> {
    if (!POSTER_HOSTS.some((h) => url.startsWith(h))) return null;
    if (this.posters.has(url)) return this.posters.get(url)!;
    let out: string | null = null;
    try {
      const res = await fetch(url, { headers: { "User-Agent": "SpicySpleenMediaToolkit" }, signal: AbortSignal.timeout(10_000) });
      const type = res.headers.get("content-type") ?? "";
      if (res.ok && /^image\/(jpeg|png|webp)/.test(type)) {
        const buf = Buffer.from(await res.arrayBuffer());
        if (buf.length < 2_000_000) out = `data:${type.split(";")[0]};base64,${buf.toString("base64")}`;
      }
    } catch {
      out = null;
    }
    this.posters.set(url, out);
    return out;
  }

  /** Settings → Test, for a key typed in the box (not yet saved) or the saved one. */
  async testKey(key: string | undefined): Promise<{ ok: true } | { ok: false; message: string }> {
    return new TmdbProvider(key?.trim() || this.opts.tmdbKey(), { fetch: this.opts.fetch, sleep: this.opts.sleep }).testKey();
  }
}
