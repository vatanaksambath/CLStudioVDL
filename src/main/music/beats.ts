// Beat tracking without native libraries:
// spectral-flux onset envelope -> tempo by autocorrelation -> beats by dynamic programming (Ellis 2007)
// -> downbeats (bar starts, 4/4) -> loudness per beat. Pure TypeScript so it runs the same on Windows and macOS.
import type { AudioAnalysis } from "../../shared/music";

const HOP = 512;
const WIN = 1024;
const LATENCY = (WIN / 2 + HOP / 4) / 22050;   // onset peak appears ~29 ms after the frame start

function fftMag(re: Float64Array, im: Float64Array): void {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) { [re[i], re[j]] = [re[j], re[i]]; [im[i], im[j]] = [im[j], im[i]]; }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = (-2 * Math.PI) / len, wr = Math.cos(ang), wi = Math.sin(ang);
    for (let i = 0; i < n; i += len) {
      let cr = 1, ci = 0;
      for (let k = 0; k < len / 2; k++) {
        const a = i + k, b = a + len / 2;
        const tr = re[b] * cr - im[b] * ci, ti = re[b] * ci + im[b] * cr;
        re[b] = re[a] - tr; im[b] = im[a] - ti; re[a] += tr; im[a] += ti;
        const ncr = cr * wr - ci * wi; ci = cr * wi + ci * wr; cr = ncr;
      }
    }
  }
}

/** Onset strength per hop (spectral flux on a log-magnitude spectrogram). */
export function onsetEnvelope(pcm: Float32Array, rate = 22050): Float64Array {
  const frames = Math.max(0, Math.floor((pcm.length - WIN) / HOP));
  const env = new Float64Array(frames);
  const hann = new Float64Array(WIN).map((_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / WIN));
  // 24 log-spaced bands (30 Hz - 8 kHz) so broadband cymbals don't outweigh the kick and snare
  const NB = 24, binHz = rate / WIN;
  const edges = Array.from({ length: NB + 1 }, (_, i) => Math.max(1, Math.round((30 * Math.pow(8000 / 30, i / NB)) / binHz)));
  let prev = new Float64Array(NB);
  const re = new Float64Array(WIN), im = new Float64Array(WIN);
  for (let f = 0; f < frames; f++) {
    const off = f * HOP;
    for (let i = 0; i < WIN; i++) { re[i] = pcm[off + i] * hann[i]; im[i] = 0; }
    fftMag(re, im);
    const cur = new Float64Array(NB);
    let flux = 0;
    for (let b = 0; b < NB; b++) {
      const lo = edges[b], hi = Math.max(lo + 1, edges[b + 1]);
      let s = 0; for (let k = lo; k < hi && k < WIN / 2; k++) s += Math.hypot(re[k], im[k]);
      cur[b] = Math.log1p(100 * s / (hi - lo));
      const d = cur[b] - prev[b];
      if (d > 0) flux += d * (b < NB / 3 ? 1.5 : 1);   // a little extra weight on low bands (kick/bass)
    }
    env[f] = flux; prev = cur;
  }
  // remove slow trend (moving average over ~0.5 s), keep positive part, normalise
  const w = 11, out = new Float64Array(frames);
  let max = 1e-9;
  for (let i = 0; i < frames; i++) {
    let s = 0, c = 0;
    for (let j = Math.max(0, i - w); j <= Math.min(frames - 1, i + w); j++) { s += env[j]; c++; }
    out[i] = Math.max(0, env[i] - s / c);
    if (out[i] > max) max = out[i];
  }
  for (let i = 0; i < frames; i++) out[i] /= max;
  return out;
}

/** Tempo in BPM from the onset envelope.
 * Each candidate period is scored by the autocorrelation at 1x-4x that period ("comb"), so the true beat
 * beats both double tempo (whose odd multiples hit off-beats) and half tempo (tie broken by a 120 BPM prior). */
export function estimateTempo(env: Float64Array, rate: number): number {
  const fps = rate / HOP;
  const minLag = Math.floor((60 / 200) * fps), maxLag = Math.ceil((60 / 55) * fps);
  const ac = new Float64Array(4 * maxLag + 2);
  for (let lag = 1; lag < ac.length && lag < env.length; lag++) {
    let s = 0;
    for (let i = lag; i < env.length; i++) s += env[i] * env[i - lag];
    ac[lag] = s / (env.length - lag);
  }
  const at = (x: number) => { const i = Math.floor(x), f = x - i; return (ac[i] ?? 0) * (1 - f) + (ac[i + 1] ?? 0) * f; };
  let best = -1, bestLag = (60 / 120) * fps;
  for (let lag = minLag; lag <= maxLag; lag += 0.25) {
    const bpm = (60 * fps) / lag;
    const prior = Math.exp(-0.5 * (Math.log2(bpm / 120) / 1.0) ** 2);
    const comb = (at(lag) + at(2 * lag) + at(3 * lag) + at(4 * lag)) / 4;
    if (comb * prior > best) { best = comb * prior; bestLag = lag; }
  }
  // parabolic refinement around the best lag
  const a = at(bestLag - 1), b = at(bestLag), c = at(bestLag + 1), den = a - 2 * b + c;
  const lag = den < 0 ? bestLag + Math.max(-0.5, Math.min(0.5, (0.5 * (a - c)) / den)) : bestLag;
  return (60 * fps) / lag;
}

/** Beat times (seconds) by dynamic programming over the onset envelope. */
export function trackBeats(env: Float64Array, rate: number, bpm: number, tightness = 100): number[] {
  const fps = rate / HOP, period = (60 / bpm) * fps, n = env.length;
  if (!n) return [];
  const score = new Float64Array(n), back = new Int32Array(n).fill(-1);
  for (let i = 0; i < n; i++) {
    let best = -Infinity, arg = -1;
    const lo = Math.max(0, Math.round(i - 2 * period)), hi = Math.round(i - period / 2);
    for (let p = lo; p <= hi && p >= 0; p++) {
      const v = score[p] - tightness * Math.log((i - p) / period) ** 2;
      if (v > best) { best = v; arg = p; }
    }
    score[i] = env[i] + (arg >= 0 ? Math.max(0, best) : 0);
    back[i] = arg >= 0 && best > 0 ? arg : -1;
  }
  // best end point in the last period
  let end = n - 1, bestEnd = -Infinity;
  for (let i = Math.max(0, Math.floor(n - period)); i < n; i++) if (score[i] > bestEnd) { bestEnd = score[i]; end = i; }
  const beats: number[] = [];
  for (let i = end; i >= 0; i = back[i]) { beats.push(i / fps + LATENCY); if (back[i] < 0) break; }
  beats.reverse();
  // fill gaps at the start/end with the steady period (intros/outros with weak onsets)
  const step = 60 / bpm;
  while (beats.length && beats[0] - step > 0.05) beats.unshift(beats[0] - step);
  const dur = (n * HOP) / rate;
  while (beats.length && beats[beats.length - 1] + step < dur - 0.05) beats.push(beats[beats.length - 1] + step);
  return beats;
}

export function analyzePcm(pcm: Float32Array, rate = 22050): AudioAnalysis {
  const duration = pcm.length / rate;
  const env = onsetEnvelope(pcm, rate);
  let bpm = estimateTempo(env, rate);
  const beats = trackBeats(env, rate, bpm);
  if (beats.length > 8) bpm = 60 / ((beats[beats.length - 1] - beats[0]) / (beats.length - 1));
  // downbeats: choose the phase (0-3) whose beats carry the strongest onsets
  const strengthAt = (t: number) => env[Math.max(0, Math.min(env.length - 1, Math.round(((t - LATENCY) * rate) / HOP)))] ?? 0;
  let phase = 0, bestPhase = -1;
  for (let ph = 0; ph < 4; ph++) {
    let s = 0;
    for (let i = ph; i < beats.length; i += 4) s += strengthAt(beats[i]);
    if (s > bestPhase) { bestPhase = s; phase = ph; }
  }
  const downbeats = beats.filter((_, i) => i % 4 === phase);
  if (phase > 0 && beats.length) downbeats.unshift(Math.max(0, beats[phase] - (4 * 60) / bpm));
  // loudness per beat (RMS), scaled 0..1 between the 10th and 95th percentile
  const rms = beats.map((t, i) => {
    const a = Math.floor(t * rate), b = Math.min(pcm.length, Math.floor((beats[i + 1] ?? duration) * rate));
    let s = 0; for (let k = a; k < b; k++) s += pcm[k] * pcm[k];
    return Math.sqrt(s / Math.max(1, b - a));
  });
  const sorted = [...rms].sort((x, y) => x - y);
  const lo = sorted[Math.floor(sorted.length * 0.1)] ?? 0, hi = sorted[Math.floor(sorted.length * 0.95)] ?? 1;
  const energy = rms.map(v => Math.min(1, Math.max(0, (v - lo) / Math.max(1e-9, hi - lo))));
  return { duration, bpm: Math.round(bpm * 10) / 10, beats: beats.map(b => Math.round(b * 1000) / 1000), downbeats: downbeats.map(b => Math.round(b * 1000) / 1000), energy };
}

/** Manual tempo fix from the UI: 0.5 = half tempo (keep every other beat), 2 = double (add mid-beats). */
export function retempo(a: AudioAnalysis, factor: 0.5 | 2): AudioAnalysis {
  let beats: number[]; let energy: number[];
  if (factor === 0.5) {
    // keep the beat parity that contains the bar starts
    const first = a.downbeats.find(d => d > 0.01) ?? a.beats[0];
    const idx = a.beats.findIndex(b => Math.abs(b - first) < 0.02);
    const parity = idx >= 0 ? idx % 2 : 0;
    beats = a.beats.filter((_, i) => i % 2 === parity);
    energy = a.energy.filter((_, i) => i % 2 === parity);
  } else {
    beats = []; energy = [];
    a.beats.forEach((b, i) => {
      beats.push(b); energy.push(a.energy[i]);
      const n = a.beats[i + 1];
      if (n !== undefined) { beats.push(Math.round(((b + n) / 2) * 1000) / 1000); energy.push(a.energy[i]); }
    });
  }
  const d0 = a.downbeats[0] ?? beats[0] ?? 0;
  const start = Math.max(0, beats.findIndex(b => b >= d0 - 0.02));
  const downbeats = beats.filter((_, i) => i >= start && (i - start) % 4 === 0);
  if (start > 0) downbeats.unshift(beats[start % 4 === 0 ? 0 : start % 4]);
  return { ...a, bpm: Math.round(a.bpm * factor * 10) / 10, beats, energy, downbeats: [...new Set(downbeats)].sort((x, y) => x - y) };
}
