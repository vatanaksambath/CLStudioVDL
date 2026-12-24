// A stand-in for the speech engine (sherpa-onnx), for tests without the big model files. The app loads it through FAS_SPEECH_ENGINE.
// In the test sound every sentence is a tone of its own height; FAS_SPEECH_SAY names a JSON file that says which tone is which sentence:
//   { "language": "en", "slow": 0, "lines": [{ "hz": 200, "text": "Hello.", "who": 0 }] }
// The voices are the same in both channels of the test video, the "music" is the opposite in the right one: so it can really take them apart.
const fs = require("node:fs");
const plan = () => JSON.parse(fs.readFileSync(process.env.FAS_SPEECH_SAY, "utf8"));
const wait = ms => { if (ms > 0) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms); };
/** Every model file must be where the app says. */
const need = o => { for (const v of Object.values(o)) { if (v && typeof v === "object") need(v); else if (typeof v === "string" && /\.(onnx|txt|bin|json)$/.test(v) && !fs.existsSync(v)) throw new Error(`Please check your config. '${v}' does not exist`); } };

/** Parts with sound: [from, to] in values. */
function parts(x, rate, pause = 0.25) {
  const W = Math.round(rate * 0.032), out = []; let from = -1, quiet = 0;
  for (let i = 0; i < x.length; i += W) {
    let e = 0; const end = Math.min(x.length, i + W); for (let k = i; k < end; k++) e += x[k] * x[k];
    if (Math.sqrt(e / (end - i)) > 0.012) { if (from < 0) from = i; quiet = 0; } else if (from >= 0 && ++quiet * W >= rate * pause) { out.push([from, i - (quiet - 1) * W]); from = -1; }
  }
  if (from >= 0) out.push([from, x.length]);
  return out.filter(([a, b]) => b - a > rate * 0.1);
}
/** Height of a tone: how often it crosses zero. */
function hz(x, a, b, rate) { let n = 0, up = false, first = -1, last = -1; for (let i = a; i < b; i++) { if (!up && x[i] > 0.02) { up = true; n++; if (first < 0) first = i; last = i; } else if (up && x[i] < -0.02) up = false; } return n > 1 ? ((n - 1) * rate) / (last - first) : 0; }
const said = (x, a, b, rate) => { const h = hz(x, a, b, rate); return [...plan().lines].sort((p, q) => Math.abs(p.hz - h) - Math.abs(q.hz - h))[0]; };

class Vad {
  constructor(c) { need(c); this.x = []; this.out = []; }
  acceptWaveform(s) { this.x.push(Float32Array.from(s)); }
  flush() { const all = new Float32Array(this.x.reduce((n, p) => n + p.length, 0)); let at = 0; for (const p of this.x) { all.set(p, at); at += p.length; } this.out = parts(all, 16000).map(([a, b]) => ({ start: a, samples: all.slice(a, b) })); }
  isEmpty() { return !this.out.length; }
  front() { return this.out[0]; }
  pop() { this.out.shift(); }
}
class Stream { constructor() { this.o = {}; } setOption(k, v) { this.o[k] = v; } acceptWaveform(w) { this.w = w; } inputFinished() {} }
class OfflineRecognizer {
  constructor(c) { need(c.modelConfig); this.letters = !!c.modelConfig.omnilingual; }
  createStream() { return new Stream(); }
  decode(s) { const p = plan(); wait(p.slow ?? 0); if (p.crash) process.abort(); s.r = parts(s.w.samples, s.w.sampleRate, 0.2).map(([a, b]) => ({ a: a / s.w.sampleRate, b: b / s.w.sampleRate, text: said(s.w.samples, a, b, s.w.sampleRate).text })); }
  getResult(s) {
    const text = s.r.map(x => x.text).join(" ");
    if (!this.letters) return { text, lang: s.o.language || plan().language, segment_texts: s.r.map(x => x.text), segment_timestamps: s.r.map(x => x.a), segment_durations: s.r.map(x => x.b - x.a) };
    const tokens = [], timestamps = [];
    s.r.forEach((x, i) => { const t = [...`${i ? " " : ""}${x.text.replace(/[.,!?។]/g, "")}`]; t.forEach((c, k) => { tokens.push(c); timestamps.push(x.a + ((x.b - x.a - 0.05) * k) / t.length); }); });
    return { text, tokens, timestamps };
  }
}
class SpeakerEmbeddingExtractor {
  constructor(c) { need(c); this.dim = 8; }
  createStream() { return new Stream(); }
  isReady(s) { return s.w.samples.length > 8000; }
  compute(s) { const x = s.w.samples, l = said(x, 0, x.length, s.w.sampleRate), v = new Float32Array(8).fill(0.05); v[l.who ?? 0] = 1; return v; }
}
class OfflineSourceSeparation {
  constructor(c) { need(c); }
  process({ samples: [L, R], sampleRate }) { const v = L.map((x, i) => (x + R[i]) / 2), m = L.map((x, i) => (x - R[i]) / 2); wait(plan().slow ?? 0); return { stems: [[v, Float32Array.from(v)], [m, m.map(x => -x)]], sampleRate }; }
}
class OfflineTts {
  constructor(c) { need(c); this.numSpeakers = 10; this.sampleRate = 44100; }
  generate({ text, generationConfig: { sid } }) {
    if (/\bbreak the voice\b/i.test(text)) return { samples: new Float32Array(2000), sampleRate: 44100 };          // a text that gives no voice
    const n = Math.round(44100 * (0.2 + text.replace(/\s/g, "").length / 14)), f = sid < 5 ? 190 + sid * 12 : 100 + (sid - 5) * 9, x = new Float32Array(n);
    for (let i = 0; i < n; i++) { const t = i / 44100; x[i] = 0.35 * (0.55 + 0.45 * Math.sin(2 * Math.PI * 3.6 * t)) * (Math.sin(2 * Math.PI * f * t) + 0.3 * Math.sin(4 * Math.PI * f * t)); }
    return { samples: x, sampleRate: 44100 };
  }
}
class GenerationConfig { constructor(o) { Object.assign(this, o); } }
module.exports = { version: "test", Vad, OfflineRecognizer, SpeakerEmbeddingExtractor, OfflineSourceSeparation, OfflineTts, GenerationConfig };
