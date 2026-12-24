// Clip Cutter R4 prototype (docs/24 G): beats and strong hits of a song, for the AI's montage plan.
// Pure: FFmpeg decodes the song to raw mono samples (beatAnalysisArgs); analyzeBeats does the rest in plain math.
// The main process runs FFmpeg (src/main/beats.ts). Not connected to any screen yet.
//
// How it works (classic onset/beat tracking, no extra library):
//  1. Spectrum every HOP samples; "onset strength" = how much louder each frequency got since the last frame
//     (spectral flux on log magnitudes). Drums, claps and drops make tall peaks.
//  2. Tempo: the time gap at which the onset strength best repeats itself (autocorrelation), preferring ~100 BPM
//     so a song isn't read at double or half speed without reason.
//  3. Beats: the best chain of strong onsets about one beat apart (dynamic programming, Ellis 2007).
//  4. Strong hits, two kinds merged:
//     - accented beats: in the clap band (2-8 kHz), beats clearly harder than the beats beside them where every
//       other beat is the strong one (the claps of a break); at the beat's time;
//     - standout onsets: on plain (not squashed) loudness, onsets far above the music around them and above the
//       song's typical onset (a drop, one big clap); at their own time.
// Tuned 2026-12-04 on made-up drum tracks (beats.test.ts) and the NEFFEX song of docs/21 (test/beats.slow.ts).

/** Sample rate FFmpeg decodes to. 22,050 Hz covers everything drums and claps need. */
export const BEAT_RATE = 22050;
/** Spectrum size and step: 1024 samples (46 ms) every 256 (11.6 ms). */
export const FFT_SIZE = 1024;
export const HOP = 256;
/** Tempo range searched, BPM. */
export const BPM_MIN = 60;
export const BPM_MAX = 200;

/** The song's first sound track as raw mono 32-bit float samples at BEAT_RATE on stdout. */
export function beatAnalysisArgs(input: string): string[] {
  return ["-hide_banner", "-v", "error", "-nostdin", "-i", input, "-map", "0:a:0", "-vn", "-ac", "1", "-ar", String(BEAT_RATE), "-f", "f32le", "pipe:1"];
}

export interface BeatAnalysis {
  /** Song length in seconds. */
  durationSec: number;
  /** Tempo, beats per minute, 1 decimal. */
  bpm: number;
  /** Every beat, seconds, 2 decimals. */
  beats: number[];
  /** Strong hits (claps, drops, big snares) in time order. */
  hits: Hit[];
}

export interface Hit {
  /** Seconds, 2 decimals. */
  t: number;
  /**
   * 1-10 within this song: how far the hit stands out from the music around it (plain loudness), 10 = the song's
   * biggest hit. So the AI can put the biggest payoffs on the biggest hits.
   */
  strength: number;
}

const round2 = (t: number) => Math.round(t * 100) / 100;

/** In-place radix-2 FFT (re, im of length n, a power of two). */
function fft(re: Float64Array, im: Float64Array, cos: Float64Array, sin: Float64Array): void {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      [re[i], re[j]] = [re[j], re[i]];
      [im[i], im[j]] = [im[j], im[i]];
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const step = n / len;
    for (let i = 0; i < n; i += len) {
      for (let k = 0; k < len / 2; k++) {
        const c = cos[k * step];
        const s = sin[k * step];
        const a = i + k;
        const b = a + len / 2;
        const tr = re[b] * c + im[b] * s;
        const ti = im[b] * c - re[b] * s;
        re[b] = re[a] - tr;
        im[b] = im[a] - ti;
        re[a] += tr;
        im[a] += ti;
      }
    }
  }
}

/**
 * How much the spectrum is squashed before comparing frames, for beats and accents: log(1 + LOG_GAIN x level).
 * Squashing makes quiet parts count (beats there too); 10 still lets a louder clap count for a bit more.
 */
export const LOG_GAIN = 10;
/** Claps and snares stand out best in this band (kick drums and bass don't reach it). */
export const CLAP_BAND_HZ: [number, number] = [2000, 8000];

/**
 * Onset strength per frame (frame f is centred at frameTime(f)), one spectrum pass for all three:
 * `full` 0-8 kHz squashed (above 8 kHz is mostly hiss), `clap` CLAP_BAND_HZ squashed, `loud` 0-8 kHz plain level.
 */
export function onsetStrength(samples: Float32Array, rate = BEAT_RATE): { full: Float64Array; clap: Float64Array; loud: Float64Array } {
  const frames = Math.max(0, Math.floor((samples.length - FFT_SIZE) / HOP) + 1);
  const bin = (hz: number) => Math.max(1, Math.min(FFT_SIZE / 2, Math.round((hz / rate) * FFT_SIZE)));
  const maxBin = bin(8000);
  const [clapLo, clapHi] = CLAP_BAND_HZ.map(bin);
  const win = new Float64Array(FFT_SIZE).map((_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / FFT_SIZE));
  const cos = new Float64Array(FFT_SIZE / 2).map((_, k) => Math.cos((2 * Math.PI * k) / FFT_SIZE));
  const sin = new Float64Array(FFT_SIZE / 2).map((_, k) => Math.sin((2 * Math.PI * k) / FFT_SIZE));
  const re = new Float64Array(FFT_SIZE);
  const im = new Float64Array(FFT_SIZE);
  let prev = new Float64Array(maxBin);
  let cur = new Float64Array(maxBin);
  let prevLin = new Float64Array(maxBin);
  let curLin = new Float64Array(maxBin);
  const loud = new Float64Array(frames);
  const full = new Float64Array(frames);
  const clap = new Float64Array(frames);
  for (let f = 0; f < frames; f++) {
    const o = f * HOP;
    for (let i = 0; i < FFT_SIZE; i++) {
      re[i] = samples[o + i] * win[i];
      im[i] = 0;
    }
    fft(re, im, cos, sin);
    let a = 0;
    let c = 0;
    let l = 0;
    for (let k = 1; k < maxBin; k++) {
      curLin[k] = Math.hypot(re[k], im[k]);
      cur[k] = Math.log1p(LOG_GAIN * curLin[k]);
      if (f > 0 && curLin[k] > prevLin[k]) l += curLin[k] - prevLin[k];
      const rise = f > 0 && cur[k] > prev[k] ? cur[k] - prev[k] : 0;
      a += rise;
      if (k >= clapLo && k < clapHi) c += rise;
    }
    full[f] = a;
    clap[f] = c;
    loud[f] = l;
    [prev, cur] = [cur, prev];
    [prevLin, curLin] = [curLin, prevLin];
  }
  return { full, clap, loud };
}

/** Seconds of the centre of frame f. */
const frameTime = (f: number, rate: number) => (f * HOP + FFT_SIZE / 2) / rate;

/** The envelope with its slow trend removed (minus a moving average) and scaled to unit spread. */
export function normalise(env: Float64Array, width: number): Float64Array {
  const n = env.length;
  const out = new Float64Array(n);
  const pre = new Float64Array(n + 1);
  for (let i = 0; i < n; i++) pre[i + 1] = pre[i] + env[i];
  for (let i = 0; i < n; i++) {
    const a = Math.max(0, i - width);
    const b = Math.min(n, i + width + 1);
    out[i] = Math.max(0, env[i] - (pre[b] - pre[a]) / (b - a));
  }
  let sq = 0;
  for (const v of out) sq += v * v;
  const sd = Math.sqrt(sq / Math.max(1, n)) || 1;
  for (let i = 0; i < n; i++) out[i] /= sd;
  return out;
}

/** The beat period in frames (fractional), from the autocorrelation of the envelope, weighted towards ~100 BPM. */
export function tempoPeriod(env: Float64Array, rate = BEAT_RATE): number {
  const fps = rate / HOP;
  const lo = Math.floor((60 / BPM_MAX) * fps);
  const hi = Math.ceil((60 / BPM_MIN) * fps);
  const ac = new Float64Array(hi + 2);
  for (let lag = lo - 1; lag <= hi + 1; lag++) {
    let s = 0;
    for (let i = lag; i < env.length; i++) s += env[i] * env[i - lag];
    ac[lag] = s / (env.length - lag);
  }
  // A beat period is also confirmed by its double (two beats): add half of that in.
  const score = (lag: number) => ac[lag] + 0.5 * (2 * lag <= hi + 1 ? ac[2 * lag] : acAt(env, 2 * lag));
  let best = lo;
  let bestScore = -Infinity;
  for (let lag = lo; lag <= hi; lag++) {
    const bpm = (60 * fps) / lag;
    const prior = Math.exp(-0.5 * (Math.log2(bpm / 100) / 0.9) ** 2);
    const s = score(lag) * prior;
    if (s > bestScore) {
      bestScore = s;
      best = lag;
    }
  }
  // Sub-frame precision: parabola through the peak and its neighbours.
  const [a, b, c] = [ac[best - 1], ac[best], ac[best + 1]];
  const d = a - 2 * b + c;
  return d < 0 ? best + (0.5 * (a - c)) / d : best;
}

function acAt(env: Float64Array, lag: number): number {
  if (lag >= env.length) return 0;
  let s = 0;
  for (let i = lag; i < env.length; i++) s += env[i] * env[i - lag];
  return s / (env.length - lag);
}

/** Beat frames: the best chain of onsets about `period` frames apart (Ellis 2007 dynamic programming). */
export function trackBeats(env: Float64Array, period: number, tightness = 100): number[] {
  const n = env.length;
  if (!n) return [];
  const score = new Float64Array(n);
  const from = new Int32Array(n).fill(-1);
  const lo = Math.round(period / 2);
  const hi = Math.round(period * 2);
  for (let t = 0; t < n; t++) {
    let best = 0;
    let arg = -1;
    for (let p = t - hi; p <= t - lo; p++) {
      if (p < 0) continue;
      const s = score[p] - tightness * Math.log((t - p) / period) ** 2;
      if (arg < 0 || s > best) {
        best = s;
        arg = p;
      }
    }
    score[t] = env[t] + (arg >= 0 ? Math.max(0, best) : 0);
    from[t] = arg >= 0 && best > 0 ? arg : -1;
  }
  // End on the best-scoring frame among the last beat period's worth.
  let end = n - 1;
  for (let t = Math.max(0, n - Math.round(period)); t < n; t++) if (score[t] > score[end]) end = t;
  const beats: number[] = [];
  for (let t = end; t >= 0; t = from[t]) beats.push(t);
  beats.reverse();
  // Drop beats in silence at either end (before the music starts, after it stops).
  const level = env.reduce((a, v) => a + v, 0) / n;
  const near = (f: number) => {
    let m = 0;
    for (let i = Math.max(0, f - 2); i <= Math.min(n - 1, f + 2); i++) m = Math.max(m, env[i]);
    return m;
  };
  while (beats.length && near(beats[0]) < 0.3 * level) beats.shift();
  while (beats.length && near(beats[beats.length - 1]) < 0.3 * level) beats.pop();
  return beats;
}

/** Standout onsets: peaks far above both the song's typical peak and the peaks within ±HIT_CONTEXT_SEC. */
export const HIT_CONTEXT_SEC = 3;
export function standoutOnsets(env: Float64Array, rate = BEAT_RATE, minGapSec = 0.25): number[] {
  const fps = rate / HOP;
  const n = env.length;
  const half = Math.round(HIT_CONTEXT_SEC * fps);
  const gap = Math.round(minGapSec * fps);
  // Peaks: the highest value within ±gap (the first of equal ones).
  const peaks: number[] = [];
  for (let i = 1; i < n - 1; i++) {
    if (env[i] <= 0) continue;
    let top = true;
    for (let j = Math.max(0, i - gap); j <= Math.min(n - 1, i + gap) && top; j++) if (env[j] > env[i] || (env[j] === env[i] && j < i)) top = false;
    if (top) peaks.push(i);
  }
  if (!peaks.length) return [];
  const songTypical = median(peaks.map((p) => env[p]));
  const hits: number[] = [];
  let k0 = 0;
  for (const p of peaks) {
    while (peaks[k0] < p - half) k0++;
    const around: number[] = [];
    for (let k = k0; k < peaks.length && peaks[k] <= p + half; k++) if (peaks[k] !== p) around.push(env[peaks[k]]);
    if (env[p] >= 1.5 * songTypical && env[p] >= 1.8 * (around.length ? median(around) : 0)) hits.push(p);
  }
  return hits;
}

function median(v: number[]): number {
  if (!v.length) return 0;
  const s = [...v].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)];
}

/** How much louder an accent must be than the beats beside it, and than the song's quieter beats (clap band). */
export const ACCENT_RATIO = 1.3;
export const ACCENT_MIN = 1.2;

/**
 * Accented beats: beats where the clap band hits clearly harder than on the beats around them, in a part of the
 * song where every other beat is the strong one (the claps of a break, a snare backbeat that stands out).
 * Compares medians over ±4 beats, so one crash at a section's start doesn't hide the pattern.
 */
export function accentedBeats(clap: Float64Array, beatFrames: number[]): number[] {
  const st = beatFrames.map((f) => {
    let m = 0;
    for (let i = Math.max(0, f - 3); i <= Math.min(clap.length - 1, f + 3); i++) m = Math.max(m, clap[i]);
    return m;
  });
  // "Typical" = the quieter quarter of the song's beats: a song that claps on every other beat throughout still
  // has its claps well above it (a plain median would land on the claps themselves).
  const typical = [...st].sort((a, b) => a - b)[Math.floor(st.length / 4)] ?? 0;
  const out: number[] = [];
  for (let i = 0; i < st.length; i++) {
    const same: number[] = [];
    const other: number[] = [];
    for (let j = Math.max(0, i - 4); j <= Math.min(st.length - 1, i + 4); j++) ((j - i) % 2 === 0 ? same : other).push(st[j]);
    const beside = i === 0 ? st[1] : i === st.length - 1 ? st[i - 1] : (st[i - 1] + st[i + 1]) / 2;
    if (median(same) >= ACCENT_RATIO * median(other) && st[i] >= ACCENT_RATIO * beside && st[i] >= ACCENT_MIN * typical) out.push(beatFrames[i]);
  }
  return out;
}

/** A frame index with the envelope's peak refined between frames (parabola), as seconds. */
export function peakTime(env: Float64Array, f: number, rate: number): number {
  if (f <= 0 || f >= env.length - 1) return frameTime(f, rate);
  const [a, b, c] = [env[f - 1], env[f], env[f + 1]];
  const d = a - 2 * b + c;
  const shift = d < 0 ? Math.max(-0.5, Math.min(0.5, (0.5 * (a - c)) / d)) : 0;
  return frameTime(f + shift, rate);
}

/**
 * Each hit's strength: how far its plain-loudness rise (peak within ±35 ms) stands out from the music around it,
 * on a 1-10 scale where 10 is the song's biggest hit. (Tried 2026-12-04 on the NEFFEX song: this spreads the
 * scores best, three 10s with the drop at 0:22.6 among them; scaling by the top tenth gave 25 hits a 9 or 10.)
 */
export function hitStrengths(times: number[], loud: Float64Array, rate = BEAT_RATE): Hit[] {
  const value = times.map((t) => {
    const f = Math.round((t * rate - FFT_SIZE / 2) / HOP);
    let m = 0;
    for (let i = Math.max(0, f - 3); i <= Math.min(loud.length - 1, f + 3); i++) m = Math.max(m, loud[i]);
    return m;
  });
  const top = Math.max(...value, 0) || 1;
  return times.map((t, i) => ({ t: round2(t), strength: Math.max(1, Math.min(10, Math.round((10 * value[i]) / top))) }));
}

/** One bar of the song's loudness curve: where it starts (seconds) and how loud it is (0-1, 1 = the loudest bar). */
export interface BarLoudness {
  t: number;
  v: number;
}
export const BEATS_PER_BAR = 4;

/**
 * A simple loudness curve (docs/24 A item 3): one value per bar of 4 beats, counted from the first beat, so the AI
 * can see the quiet and loud parts. An intro before the first beat longer than a second gets its own value. RMS of
 * the samples, scaled so the loudest bar is 1.
 */
export function barLoudness(samples: Float32Array, rate: number, beats: number[]): BarLoudness[] {
  const end = samples.length / rate;
  if (!beats.length || end <= 0) return [];
  const starts = beats.filter((_, i) => i % BEATS_PER_BAR === 0);
  if (starts[0] > 1) starts.unshift(0);
  const rms = starts.map((t, i) => {
    const a = Math.max(0, Math.floor(t * rate));
    const b = Math.min(samples.length, Math.floor((i + 1 < starts.length ? starts[i + 1] : end) * rate));
    let sum = 0;
    for (let k = a; k < b; k++) sum += samples[k] * samples[k];
    return b > a ? Math.sqrt(sum / (b - a)) : 0;
  });
  const top = Math.max(...rms) || 1;
  return starts.map((t, i) => ({ t: round2(t), v: round2(rms[i] / top) }));
}

/** Beats and strong hits of a song, from its raw mono samples. */
export function analyzeBeats(samples: Float32Array, rate = BEAT_RATE): BeatAnalysis {
  const durationSec = round2(samples.length / rate);
  const raw = onsetStrength(samples, rate);
  if (raw.full.length < 4 || !raw.full.some((v) => v > 1e-3)) return { durationSec, bpm: 0, beats: [], hits: [] };
  const fps = rate / HOP;
  const env = normalise(raw.full, Math.round(0.25 * fps));
  const clap = normalise(raw.clap, Math.round(0.25 * fps));
  const period = tempoPeriod(env, rate);
  const beatFrames = trackBeats(env, period);
  const exact = beatFrames.map((f) => peakTime(env, f, rate));
  // Tempo from the beats themselves: the mean of the gaps close to one period (skips and stumbles left out).
  const step = period / fps;
  const gaps = exact.slice(1).map((b, i) => b - exact[i]).filter((g) => Math.abs(g - step) < 0.25 * step);
  const meanGap = gaps.length ? gaps.reduce((a, g) => a + g, 0) / gaps.length : step;
  const bpm = exact.length >= 2 ? Math.round(600 / meanGap) / 10 : 0;
  // Strong hits: accented beats (at the beat's time) and standout onsets (at their own time), closer than
  // 0.15 s counted once (the accented beat's time wins).
  const accents = accentedBeats(clap, beatFrames).map((f) => peakTime(env, f, rate));
  const loud = normalise(raw.loud, Math.round(0.25 * fps));
  const standouts = standoutOnsets(loud, rate).map((f) => peakTime(loud, f, rate));
  const times = [...accents];
  for (const t of standouts) if (!times.some((a) => Math.abs(a - t) < 0.15)) times.push(t);
  times.sort((a, b) => a - b);
  return { durationSec, bpm, beats: exact.map(round2), hits: hitStrengths(times, loud, rate) };
}
