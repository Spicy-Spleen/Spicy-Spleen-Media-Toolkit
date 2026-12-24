// Polite JSON client for the online episode sources (docs/09 section 4): one call at a time per
// source with a minimum gap, a per-session cache, one retry after "slow down" (429), a timeout,
// and plain errors instead of crashes when offline. The fetch function can be swapped for tests.

export type ProviderErrorKind = "offline" | "no-key" | "auth" | "rate-limit" | "not-found" | "server" | "bad-data" | "cancelled";

export class ProviderError extends Error {
  constructor(
    readonly kind: ProviderErrorKind,
    message: string,
  ) {
    super(message);
    this.name = "ProviderError";
  }
}

export interface FetchResponseLike {
  status: number;
  headers: { get(name: string): string | null };
  text(): Promise<string>;
}
export type FetchLike = (url: string, init: { headers: Record<string, string>; signal?: AbortSignal }) => Promise<FetchResponseLike>;

export interface JsonClientOptions {
  /** Source name for messages ("TMDB"). */
  name: string;
  /** Minimum time between two calls to this source. */
  minIntervalMs: number;
  fetch?: FetchLike;
  timeoutMs?: number;
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
  userAgent?: string;
}

const defaultSleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** What a long lookup can be given: a Cancel button's signal, and where to say what it is doing. */
export interface LookupOptions {
  signal?: AbortSignal;
  /** Plain words for the page's progress line ("Getting the episode list from TMDB… season 3 of 5"). */
  onProgress?: (text: string) => void;
}

export const CANCELLED_MESSAGE = "Stopped.";

/** Throws the "cancelled" error when the user pressed Cancel. */
export function throwIfCancelled(signal: AbortSignal | undefined): void {
  if (signal?.aborted) throw new ProviderError("cancelled", CANCELLED_MESSAGE);
}

/** Query parameters that must never be part of a cache key or a message (keys). */
const SECRET_PARAMS = ["api_key"];

export function withoutSecrets(url: string): string {
  try {
    const u = new URL(url);
    for (const p of SECRET_PARAMS) u.searchParams.delete(p);
    return u.toString();
  } catch {
    return url;
  }
}

export class JsonClient {
  private readonly cache = new Map<string, unknown>();
  private queue: Promise<unknown> = Promise.resolve();
  private last = -Infinity;
  private readonly fetchFn: FetchLike;
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly now: () => number;
  /** Number of real network calls made (tests check the cache with it). */
  calls = 0;

  constructor(private readonly opts: JsonClientOptions) {
    this.fetchFn = opts.fetch ?? ((url, init) => fetch(url, init) as unknown as Promise<FetchResponseLike>);
    this.sleep = opts.sleep ?? defaultSleep;
    this.now = opts.now ?? Date.now;
  }

  /** GET a JSON document. Cached for the session (successful answers only). Cancel stops it. */
  get(url: string, headers: Record<string, string> = {}, signal?: AbortSignal): Promise<unknown> {
    const key = withoutSecrets(url);
    if (this.cache.has(key)) return Promise.resolve(this.cache.get(key));
    // Calls to one source run one after another, so the gap between them can be kept.
    const run = this.queue.then(() => {
      throwIfCancelled(signal);
      return this.fetchPaced(url, headers, false, signal);
    });
    this.queue = run.catch(() => undefined);
    return run.then((value) => {
      this.cache.set(key, value);
      return value;
    });
  }

  private async fetchPaced(url: string, headers: Record<string, string>, retried = false, signal?: AbortSignal): Promise<unknown> {
    const wait = this.last + this.opts.minIntervalMs - this.now();
    if (wait > 0) await this.sleep(wait);
    throwIfCancelled(signal);
    this.last = this.now();
    this.calls++;

    const name = this.opts.name;
    let res: FetchResponseLike;
    try {
      res = await this.fetchFn(url, {
        headers: { Accept: "application/json", "User-Agent": this.opts.userAgent ?? "SpicySpleenMediaToolkit", ...headers },
        signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(this.opts.timeoutMs ?? 10_000)]) : AbortSignal.timeout(this.opts.timeoutMs ?? 10_000),
      });
    } catch (e) {
      throwIfCancelled(signal);
      const timedOut = e instanceof Error && (e.name === "TimeoutError" || e.name === "AbortError");
      throw new ProviderError("offline", timedOut ? `${name} did not answer in time.` : `Can't reach ${name}. Check the internet connection.`);
    }

    if (res.status === 429 && !retried) {
      const after = Number(res.headers.get("retry-after"));
      await this.sleep(Math.min(Number.isFinite(after) && after > 0 ? after * 1000 : 2000, 10_000));
      return this.fetchPaced(url, headers, true, signal);
    }
    if (res.status === 429) throw new ProviderError("rate-limit", `${name} asked us to slow down. Try again in a minute.`);
    if (res.status === 401 || res.status === 403) throw new ProviderError("auth", `${name} refused the key. Check the key in Settings.`);
    if (res.status === 404) throw new ProviderError("not-found", `${name} has no such entry.`);
    if (res.status < 200 || res.status >= 300) throw new ProviderError("server", `${name} had a problem (error ${res.status}). Try again later.`);

    let body: string;
    try {
      body = await res.text();
    } catch (e) {
      // Cancel or the time limit while the answer was still arriving: say so, not "could not read".
      throwIfCancelled(signal);
      const timedOut = e instanceof Error && (e.name === "TimeoutError" || e.name === "AbortError");
      if (timedOut) throw new ProviderError("offline", `${name} did not answer in time.`);
      throw new ProviderError("offline", `Can't reach ${name}. Check the internet connection.`);
    }
    try {
      return JSON.parse(body);
    } catch {
      throw new ProviderError("bad-data", `${name} sent an answer we could not read.`);
    }
  }
}
