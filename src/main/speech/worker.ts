// The speech process: hears, sorts voices, takes voices out of music, and speaks. All of it on this computer, without internet.
// It is a program of its own (client.ts starts and stops it), because this work needs much memory and blocks everything while it runs:
// the window stays smooth, "Stop" works at once, and a crash here cannot close the app.
import fs from "node:fs";
import path from "node:path";
import { COPY, loadEngine, type Engine, type Heard, type Recognizer, type Separator, type Tts, type VoicePrint } from "./engine";
import { chunksOf, genderOf, groupVoices, linesFromLetters, linesFromSentences, looksBroken, pitchOf, spokenLetters, tidy, womanScore, type HeardLine, type Span } from "./lines";
import { untarBz2 } from "./unpack";

const RATE = 16000;
export interface ListenJob { sound: string; vad: string; kind: "whisper" | "letters"; dir: string; name: string; language: string; threads: number; skip?: string[] }          // skip = languages this model cannot write: it stops when it hears one of them
export interface ListenResult { language: string; lines: HeardLine[]; speech: Span[]; seconds: number; unclear: number }
export interface WhoJob { sound: string; vad: string; model: string; lines: Span[]; count: number; threads: number }
export interface WhoResult { parts: (Span & { speaker: number })[][]; people: { pitch: number; gender: "male" | "female" | "unknown"; seconds: number }[] }
export interface SeparateJob { sound: string; out: string; voices: string; vocals: string; music: string; threads: number }
export interface SpeakJob { text: string; voice: number; language: string; speed: number; dir: string; out: string; threads: number }
export interface UnpackJob { archive: string; dir: string; files: string[] }
export interface Jobs {
  about: { in: Record<string, never>; out: { version: string } };
  unpack: { in: UnpackJob; out: string[] };
  listen: { in: ListenJob; out: ListenResult };
  speech: { in: { sound: string; vad: string }; out: Span[] };
  who: { in: WhoJob; out: WhoResult };
  separate: { in: SeparateJob; out: { seconds: number } };
  speak: { in: SpeakJob; out: { seconds: number } };
}
type Tell = (share: number) => Promise<void>;

let engine: Engine | null = null;
const E = () => (engine ??= loadEngine());
// one loaded model of each kind stays in memory, so the next line does not have to wait for it
const loaded = new Map<string, { key: string; it: unknown }>();
function keep<T>(kind: string, key: string, make: () => T): T {
  const have = loaded.get(kind);
  if (have?.key === key) return have.it as T;
  loaded.delete(kind);
  const it = make(); loaded.set(kind, { key, it });
  return it;
}

/**
 * Loads a model from its folder. The engine cannot open files whose folder has letters like in "C:\Users\សុខា" on Windows,
 * so this process goes into the folder for a moment and gives the engine only the names of the files.
 */
function inside<T>(dir: string, make: () => T): T {
  const was = process.cwd();
  process.chdir(dir);
  try { return make(); } finally { process.chdir(was); }
}

/** Sound of the whole video: one track, 16,000 values per second, 16 bit (made by ffmpeg). */
function readSound(file: string): Int16Array { const b = fs.readFileSync(file); return new Int16Array(b.buffer, b.byteOffset, b.byteLength >> 1); }
const part = (s: Int16Array, from: number, to: number) => { const a = Math.max(0, Math.round(from * RATE)), b = Math.min(s.length, Math.round(to * RATE)), out = new Float32Array(Math.max(0, b - a)); for (let i = 0; i < out.length; i++) out[i] = s[a + i] / 32768; return out; };

/** The parts where somebody speaks. */
async function findSpeech(s: Int16Array, vad: string, tell?: Tell): Promise<Span[]> {
  const W = 512, out: Span[] = [], v = inside(path.dirname(vad), () => new (E().Vad)({ sileroVad: { model: path.basename(vad), threshold: 0.45, minSpeechDuration: 0.2, minSilenceDuration: 0.25, maxSpeechDuration: 20, windowSize: W }, sampleRate: RATE, numThreads: 1, debug: false }, 60));
  const take = () => { while (!v.isEmpty()) { const x = v.front(COPY), start = x.start / RATE; v.pop(); out.push({ start, end: start + x.samples.length / RATE }); } };
  for (let i = 0; i + W <= s.length; i += W) {
    v.acceptWaveform(part(s, i / RATE, (i + W) / RATE)); take();
    if (tell && i % (W * 2000) === 0) await tell(i / s.length);
  }
  v.flush(); take();
  // the finder starts a little late and stops a little early
  return out.map((x, i) => ({ start: Math.max(i ? out[i - 1].end : 0, x.start - 0.06), end: Math.min(out[i + 1]?.start ?? s.length / RATE, x.end + 0.08) }));
}

async function listen(j: ListenJob, tell: Tell): Promise<ListenResult> {
  const s = readSound(j.sound), speech = await findSpeech(s, j.vad, x => tell(x * 0.04)), letters = j.kind === "letters";
  const out: HeardLine[] = [];
  let language = j.language, unclear = 0;
  if (!speech.length) return { language, lines: [], speech, seconds: s.length / RATE, unclear };
  const rec = keep<Recognizer>("listen", `${j.dir}|${j.threads}`, () => inside(j.dir, () => new (E().OfflineRecognizer)({ modelConfig: {
    ...(letters ? { omnilingual: { model: "model.int8.onnx" } } : { whisper: { encoder: `${j.name}-encoder.int8.onnx`, decoder: `${j.name}-decoder.int8.onnx`, language: "", task: "transcribe", enableSegmentTimestamps: true } }),
    tokens: letters ? "tokens.txt" : `${j.name}-tokens.txt`, numThreads: j.threads, debug: false, provider: "cpu" } })));
  const hear = (a: number, b: number, lang: string) => {
    const st = rec.createStream();
    if (!letters) st.setOption("language", lang);
    st.acceptWaveform({ sampleRate: RATE, samples: part(s, a, b) });
    rec.decode(st);
    return rec.getResult(st);
  };
  const chunks = chunksOf(speech, letters ? 14 : 27);
  const edges = (c: Span[]): [number, number] => [Math.max(0, c[0].start - 0.25), Math.min(s.length / RATE, c[c.length - 1].end + 0.3)];
  // the language: the first parts vote, long parts count more
  const voted = new Map<Span[], Heard>();
  if (!letters && !language) {
    const votes = new Map<string, number>();
    for (const c of [...chunks].sort((x, y) => talk(y) - talk(x)).slice(0, 3)) { const h = hear(...edges(c), ""), l = h.lang ?? ""; voted.set(c, h); if (l) votes.set(l, (votes.get(l) ?? 0) + talk(c)); await tell(0.05); }
    language = [...votes].sort((x, y) => y[1] - x[1])[0]?.[0] ?? "";
    if (j.skip?.includes(language)) return { language, lines: [], speech, seconds: s.length / RATE, unclear };
  }
  let done = 0; const all = speech.reduce((n, x) => n + x.end - x.start, 0);
  const add = (c: Span[], again: boolean) => {
    const [a, b] = edges(c), was = voted.get(c), h = was?.lang === language ? was : hear(a, b, language);
    if (looksBroken(h.text) || (c.length === 1 && !letters && spokenLetters(h.text) / (talk(c) + 0.3) > 45)) {       // it got stuck: once more in smaller parts
      if (again || c.length === 1) { unclear++; return; }
      for (const small of chunksOf(c, 9)) add(small, true);
      return;
    }
    out.push(...(letters ? linesFromLetters(h, c, a) : linesFromSentences(h, c, a)));
  };
  for (const c of chunks) { add(c, false); done += talk(c); await tell(0.04 + (0.96 * done) / all); }
  return { language, lines: tidy(out), speech, seconds: s.length / RATE, unclear };
}
const talk = (c: Span[]) => c.reduce((n, x) => n + x.end - x.start, 0);

/** Who speaks which line. A line that two people share comes back in parts. */
async function who(j: WhoJob, tell: Tell): Promise<WhoResult> {
  const s = readSound(j.sound), speech = await findSpeech(s, j.vad, x => tell(x * 0.1));
  const x = keep<VoicePrint>("who", `${j.model}|${j.threads}`, () => inside(path.dirname(j.model), () => new (E().SpeakerEmbeddingExtractor)({ model: path.basename(j.model), numThreads: j.threads, debug: false, provider: "cpu" })));
  const pieces: (Span & { line: number; pitch: number })[] = [], prints: (Float32Array | null)[] = [];
  for (const [i, l] of j.lines.entries()) {
    const own = speech.map(p => ({ start: Math.max(p.start, l.start), end: Math.min(p.end, l.end) })).filter(p => p.end - p.start > 0.15);
    // short pieces next to each other are one piece: a voice print needs about a second
    const list: Span[] = [];
    for (const p of own.length ? own : [l]) { const q = list[list.length - 1]; if (q && (p.start - q.end < 0.18 || q.end - q.start < 0.9 || p.end - p.start < 0.9)) q.end = p.end; else list.push({ ...p }); }
    for (const p of list) {
      const wave = part(s, p.start, Math.min(p.end, p.start + 12)); let print: Float32Array | null = null;
      if (p.end - p.start >= 0.6) { const st = x.createStream(); st.acceptWaveform({ sampleRate: RATE, samples: wave }); st.inputFinished(); if (x.isReady(st)) print = Float32Array.from(x.compute(st, COPY)); }
      pieces.push({ ...p, line: i, pitch: pitchOf(wave) }); prints.push(print);
    }
    await tell(0.1 + (0.9 * (i + 1)) / j.lines.length);
  }
  const long = pieces.map(p => p.end - p.start), of = groupVoices(prints, long, j.count);
  const parts: WhoResult["parts"] = j.lines.map(() => []);
  pieces.forEach((p, k) => { const row = parts[p.line], q = row[row.length - 1]; if (q && q.speaker === of[k]) q.end = p.end; else row.push({ start: p.start, end: p.end, speaker: of[k] }); });
  const people = Array.from({ length: Math.max(0, ...of) + 1 }, (_, n) => {
    const mine = pieces.filter((_, k) => of[k] === n), h = mine.filter(p => p.pitch).sort((a, b) => a.pitch - b.pitch), pitch = h[h.length >> 1]?.pitch ?? 0;
    return { pitch, gender: genderOf(pitch, womanScore(prints.map((p, k) => (of[k] === n ? p : null)), long)), seconds: Math.round(talk(mine) * 10) / 10 };
  });
  return { parts, people };
}

/** Takes the voices out of the sound (44.1 kHz, stereo, 16 bit) and also saves them alone (one track). Works in parts of 30 seconds that overlap, so long videos need no more memory. */
async function separate(j: SeparateJob, tell: Tell): Promise<{ seconds: number }> {
  const SR = 44100, BLOCK = 30 * SR, LAP = SR / 2, inFd = fs.openSync(j.sound, "r"), total = Math.floor(fs.statSync(j.sound).size / 4), outFd = fs.openSync(j.out, "w"), voFd = fs.openSync(j.voices, "w");
  try {
    const sep = keep<Separator>("separate", `${j.vocals}|${j.threads}`, () => inside(path.dirname(j.vocals), () => new (E().OfflineSourceSeparation)({ model: { spleeter: { vocals: path.basename(j.vocals), accompaniment: path.basename(j.music) }, numThreads: j.threads, debug: false, provider: "cpu" } })));
    // for both results, the music (stereo) and the voices alone (one track): the end of the block before, for a soft change
    let tail: Float32Array[] | null = null;
    for (let at = 0; at < total; at += BLOCK) {
      const from = Math.max(0, at - LAP), n = Math.min(total, at + BLOCK + LAP) - from, raw = Buffer.alloc(n * 4);
      fs.readSync(inFd, raw, 0, raw.length, from * 4);
      const pcm = new Int16Array(raw.buffer, raw.byteOffset, n * 2), L = new Float32Array(n), R = new Float32Array(n);
      for (let i = 0; i < n; i++) { L[i] = pcm[i * 2] / 32768; R[i] = pcm[i * 2 + 1] / 32768; }
      const [voice, music] = sep.process({ samples: [L, R], sampleRate: SR, enableExternalBuffer: COPY }).stems, vl = voice[0], vr = voice[1] ?? voice[0];
      const tracks = [music[0], music[1] ?? music[0], vl.map((x, i) => (x + (vr[i] ?? 0)) / 2)], first = at - from, count = Math.min(BLOCK, total - at), more = Math.max(0, n - first - count);
      const get = (c: Float32Array, i: number) => (i < c.length ? c[i] : 0), out = Buffer.alloc(count * 4), out2 = Buffer.alloc(count * 2);
      for (let i = 0; i < count; i++) {
        const k = tail && i < tail[0].length ? i / tail[0].length : 1, v = tracks.map((c, t) => get(c, first + i) * k + (k < 1 ? tail![t][i] * (1 - k) : 0)).map(x => Math.max(-32768, Math.min(32767, Math.round(x * 32767))));
        out.writeInt16LE(v[0], i * 4); out.writeInt16LE(v[1], i * 4 + 2); out2.writeInt16LE(v[2], i * 2);
      }
      fs.writeSync(outFd, out); fs.writeSync(voFd, out2);
      tail = more ? tracks.map(c => Float32Array.from({ length: more }, (_, i) => get(c, first + count + i))) : null;
      await tell(Math.min(1, (at + count) / total));
    }
  } finally { fs.closeSync(inFd); fs.closeSync(outFd); fs.closeSync(voFd); }
  return { seconds: total / 44100 };
}

function speak(j: SpeakJob): { seconds: number } {
  const tts = keep<Tts>("speak", `${j.dir}|${j.threads}`, () => inside(j.dir, () => new (E().OfflineTts)({ model: { supertonic: { durationPredictor: "duration_predictor.int8.onnx", textEncoder: "text_encoder.int8.onnx", vectorEstimator: "vector_estimator.int8.onnx", vocoder: "vocoder.int8.onnx", ttsJson: "tts.json", unicodeIndexer: "unicode_indexer.bin", voiceStyle: "voice.bin" }, numThreads: j.threads, debug: false, provider: "cpu" }, maxNumSentences: 1 })));
  const a = tts.generate({ text: j.text, enableExternalBuffer: COPY, generationConfig: new (E().GenerationConfig)({ sid: j.voice, speed: j.speed, numSteps: 8, extra: { lang: j.language } }) });
  const n = a.samples.length, head = Buffer.alloc(44), body = Buffer.alloc(n * 2);
  head.write("RIFF", 0); head.writeUInt32LE(36 + n * 2, 4); head.write("WAVEfmt ", 8); head.writeUInt32LE(16, 16); head.writeUInt16LE(1, 20); head.writeUInt16LE(1, 22);
  head.writeUInt32LE(a.sampleRate, 24); head.writeUInt32LE(a.sampleRate * 2, 28); head.writeUInt16LE(2, 32); head.writeUInt16LE(16, 34); head.write("data", 36); head.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i++) body.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(a.samples[i] * 32767))), i * 2);
  fs.mkdirSync(path.dirname(j.out), { recursive: true });
  fs.writeFileSync(j.out, Buffer.concat([head, body]));
  return { seconds: n / a.sampleRate };
}

const DO: { [K in keyof Jobs]: (j: Jobs[K]["in"], tell: Tell) => Promise<Jobs[K]["out"]> | Jobs[K]["out"] } = {
  about: () => ({ version: E().version }),
  unpack: (j, tell) => untarBz2(j.archive, j.dir, n => { const f = path.basename(n); return j.files.includes(f) ? f : null; }, { count: j.files.length, onProgress: x => void tell(x) }),
  speech: async (j, tell) => findSpeech(readSound(j.sound), j.vad, tell),
  listen, who, separate, speak,
};
process.on("message", async (m: { id: number; job: keyof Jobs; in: never }) => {
  let shown = -1;
  const tell: Tell = async share => { const pct = Math.floor(share * 200); if (pct === shown) return; shown = pct; process.send?.({ id: m.id, share }); await new Promise(r => setImmediate(r)); };       // the short wait lets the message out
  try { process.send?.({ id: m.id, out: await DO[m.job](m.in, tell) }); }
  catch (e) { process.send?.({ id: m.id, error: String((e as Error)?.message ?? e) }); }
});
process.on("disconnect", () => process.exit(0));          // the app has been closed
process.send?.({ ready: true });
