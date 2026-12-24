// From "what the engine heard" to lines with exact times, and who speaks which line. Only calculations: no files, no engine.
import type { Heard } from "./engine";

export interface Span { start: number; end: number }
export interface HeardLine extends Span { text: string }

const MARK = /\p{M}/u, WIDE = /[\u3040-\u30FF\u3400-\u9FFF\uAC00-\uD7AF\uF900-\uFAFF]/;
/** Length of a text as it is spoken: a Chinese, Japanese or Korean sign takes about as long as 2.5 letters. */
export const spokenLetters = (t: string) => [...t].reduce((n, c) => n + (MARK.test(c) || /\s/.test(c) ? 0 : WIDE.test(c) ? 2.5 : 1), 0);

/** Speech longer than `max` seconds without any pause is cut into equal parts. */
export const capped = (speech: Span[], max = 28): Span[] => speech.flatMap(s => { const n = Math.ceil((s.end - s.start) / max); return n <= 1 ? [s] : Array.from({ length: n }, (_, i) => ({ start: s.start + ((s.end - s.start) * i) / n, end: s.start + ((s.end - s.start) * (i + 1)) / n })); });

/** Groups pieces of speech into parts of up to `max` seconds: the recognizer hears best with some context, but not more than 30 seconds at once. */
export function chunksOf(speech: Span[], max = 28): Span[][] {
  const out: Span[][] = [];
  for (const s of capped(speech, max)) {
    const cur = out[out.length - 1], gap = cur ? s.start - cur[cur.length - 1].end : 0, len = cur ? s.end - cur[0].start : 0;
    if (cur && len <= max && gap < 4 && !(gap > 1.2 && len > max * 0.45)) cur.push(s); else out.push([s]);
  }
  return out;
}

/** The recognizer sometimes hangs and repeats a few signs again and again ("1.9.2.1.9.2…"). */
export function looksBroken(text: string): boolean {
  const t = text.replace(/\s+/g, "");
  if (t.length < 14) return false;
  const grams = new Set<string>();
  for (let i = 0; i + 3 <= t.length; i++) grams.add(t.slice(i, i + 3));
  return grams.size / (t.length - 2) < 0.34;
}
const EMPTY = /^[\s♪♫🎵🎶.…,\-–—*]*$|^[\s♪]*[[(（【][^\])）】]*[\])）】][\s.♪]*$/u;
/** Sentences that Whisper invents when nobody speaks (it learned them from the end of many videos). */
const INVENTED = /thank(s| you)( so much)? for watching|(like and )?subscribe|subtitles? (by|made)|amara\.org|字幕|请(不吝)?(点赞|订阅)|ご視聴ありがとう|시청해\s*주셔서|mbc 뉴스|copyright ©/i;
export const isNoise = (l: HeardLine) => EMPTY.test(l.text) || (INVENTED.test(l.text) && (l.end - l.start < 2.2 || spokenLetters(l.text) / Math.max(0.2, l.end - l.start) > 28));

export const sentences = (text: string): string[] => text.split(/(?<=[.!?…។៕。！？]["'”»)」』）]*)\s+|(?<=[。！？][”」』）]*)(?=\S)/u).map(s => s.trim()).filter(Boolean);

/**
 * Puts the borders between texts into the real pauses of the speech. `want` = where the borders should be (seconds; null = not known).
 * All borders are chosen together, so that they are near their time, lie in long pauses, and nobody has to speak impossibly fast.
 * `rough`: the times in `want` can be wrong by a second or more, so a border in the middle of speech is less likely.
 * Returns one span per text; they are in order and do not cover each other.
 */
export function placeTexts(texts: string[], speech: Span[], want: (number | null)[], rough = false): Span[] {
  const first = speech[0].start, last = speech[speech.length - 1].end, n = texts.length - 1;
  if (n < 1) return [{ start: first, end: last }];
  const letters = texts.map(t => Math.max(1, spokenLetters(t))), all = letters.reduce((a, b) => a + b, 0), talk = speech.reduce((x, s) => x + s.end - s.start, 0);
  /** Moment after this many seconds of speech (pauses do not count). */
  const moment = (sec: number) => { for (const s of speech) { const d = s.end - s.start; if (sec <= d) return s.start + sec; sec -= d; } return last; };
  const spokenUntil = (t: number) => speech.reduce((x, s) => x + Math.max(0, Math.min(t, s.end) - s.start), 0);
  const gaps = speech.slice(1).map((s, i) => ({ start: speech[i].end, end: s.start })), far = (t: number, g: Span) => (t < g.start ? g.start - t : t > g.end ? t - g.end : 0);
  let sum = 0;
  const steps = letters.slice(0, n).map((x, i) => {
    sum += x;
    const fair = moment((talk * sum) / all), goal = want[i] ?? fair, known = want[i] !== null, cut = Math.min(last - 0.05, Math.max(first + 0.05, goal));
    // a border can lie in any pause; or there is none, then the next sentence follows at once. A time that is only guessed from the length of the text says little: then pauses count more
    return [...gaps.map(g => ({ start: g.start, end: g.end, cost: (known ? far(goal, g) + 0.35 * far(fair, g) : 0.6 * far(fair, g)) - 0.5 * Math.min(1, g.end - g.start) })), { start: cut, end: cut, cost: known && !rough ? 0.45 : 0.9 }, { start: fair, end: fair, cost: known ? (rough ? 0.9 : 0.6) + 0.5 * Math.abs(fair - goal) : 0.9 }].map(c => ({ ...c, talk: spokenUntil(c.start) })).sort((a, b) => a.start - b.start);
  });
  /** Too much or too little text for this time costs something. */
  const pace = (i: number, sec: number) => { const r = Math.abs(Math.log((letters[i] / all) / Math.max(1e-3, sec / talk))); return sec < 0.12 ? 9 : Math.max(0, r - 0.45) * 1.6; };
  let best = steps[0].map((c, k) => ({ cost: c.cost + pace(0, c.talk), way: [k] }));
  for (let i = 1; i < n; i++) best = steps[i].map((c, k) => {
    let r = { cost: Infinity, way: [] as number[] };
    best.forEach((p, j) => { const from = steps[i - 1][j]; if (from.end > c.start - 0.05) return; const cost = p.cost + c.cost + pace(i, c.talk - from.talk); if (cost < r.cost) r = { cost, way: [...p.way, k] }; });
    return r;
  });
  const done = best.map((p, k) => ({ ...p, cost: p.cost + pace(n, talk - steps[n - 1][k].talk) })).sort((a, b) => a.cost - b.cost)[0];
  if (!Number.isFinite(done.cost)) { let at = 0; return letters.map(x => { const start = moment((talk * at) / all); at += x; return { start, end: Math.max(start + 0.05, moment((talk * at) / all)) }; }); }          // more texts than room: shared out by length
  const cuts = done.way.map((k, i) => steps[i][k]);
  return texts.map((_, i) => ({ start: i ? cuts[i - 1].end : first, end: i < n ? cuts[i].start : last }));
}

/** Whisper: gives sentences with rough times. `at` = where this part of the sound begins. */
export function linesFromSentences(h: Heard, speech: Span[], at: number): HeardLine[] {
  let texts = (h.segment_texts ?? []).map(t => t.trim()), ends: (number | null)[] = texts.map((_, i) => at + (h.segment_timestamps?.[i] ?? 0) + (h.segment_durations?.[i] ?? 0));
  if (!texts.length) { texts = sentences(h.text); ends = texts.map(() => null); }
  const keep = texts.map((t, i) => ({ t, e: ends[i] })).filter(x => x.t);
  if (!keep.length) return [];
  const spans = placeTexts(keep.map(x => x.t), speech, keep.map(x => x.e));
  return keep.flatMap((x, i) => split({ ...spans[i], text: x.t }, inside(spans[i], speech)));
}
/** Two texts one after the other; Chinese and Japanese have no space between them. */
export const joinTexts = (a: string, b: string): string => `${a}${!a || WIDE.test(a.slice(-1)) || /[。！？，；、：]$/.test(a) ? "" : " "}${b}`;
const inside = (l: Span, speech: Span[]): Span[] => { const s = speech.map(x => ({ start: Math.max(x.start, l.start), end: Math.min(x.end, l.end) })).filter(x => x.end - x.start > 0.05); return s.length ? s : [{ ...l }]; };

/** A line with a real pause between two sentences, or a very long one, becomes several lines: then the new voice stays close to the picture. */
function split(l: HeardLine, speech: Span[]): HeardLine[] {
  const pauses = speech.slice(1).map((s, i) => s.start - speech[i].end), long = l.end - l.start > 9;
  let parts = sentences(l.text);
  if (parts.length < 2 && l.end - l.start > 13) parts = l.text.split(/(?<=[,;:،])\s+|(?<=[，；、：])/u).map(x => x.trim()).filter(Boolean);
  if (parts.length < 2 || !(long || pauses.some(p => p >= 0.6))) return [l];
  // join the sentences again to pieces of a good length
  const spans = placeTexts(parts, speech, parts.map(() => null)), out: HeardLine[] = [];
  parts.forEach((text, i) => {
    const p = out[out.length - 1], s = spans[i];
    if (p && s.start - p.end < 0.6 && s.end - p.start <= (long ? 7 : 9)) { p.text = joinTexts(p.text, text); p.end = s.end; } else out.push({ ...s, text });
  });
  return out;
}

const NO_SPACES = /[\u1780-\u17FF\u0E00-\u0EFF\u1000-\u109F\u3040-\u30FF\u3400-\u9FFF]/;
/** The model for 1,600 languages: gives single letters with exact times, no full stops. New line at every pause. */
export function linesFromLetters(h: Heard, speech: Span[], at: number, pause = 0.42, max = 7): HeardLine[] {
  const tokens = h.tokens ?? [], times = h.timestamps ?? [], ws: { text: string; start: number; end: number }[] = [];
  let open = false;
  tokens.forEach((raw, i) => {
    const t = at + (times[i] ?? 0), text = raw.replace(/[▁|]/g, " ");
    if (/^\s/.test(text) || !text.trim()) open = false;
    if (!text.trim()) return;
    // Khmer, Thai, Chinese… have no spaces between words: there a pause ends the word (but never inside a letter with its signs)
    const last = ws[ws.length - 1];
    if (open && t - last.end >= pause && NO_SPACES.test(text[0]) && !MARK.test(text[0]) && !last.text.endsWith("\u17D2")) open = false;
    if (open) { const w = ws[ws.length - 1]; w.text += text.trim(); w.end = t; } else ws.push({ text: text.trim(), start: t, end: t });
    open = !/\s$/.test(text);
  });
  if (!ws.length) return [];
  const cut = (list: typeof ws): (typeof ws)[] => {
    if (list.length < 2) return [list];
    const gaps = list.slice(1).map((w, i) => w.start - list[i].end), big = Math.max(...gaps), k = gaps.indexOf(big) + 1;
    return big >= pause || (list[list.length - 1].end - list[0].start > max && big > 0.12) ? [...cut(list.slice(0, k)), ...cut(list.slice(k))] : [list];
  };
  const joinWords = (list: typeof ws) => list.reduce((s, w, i) => s + (i && !(NO_SPACES.test(w.text[0]) && NO_SPACES.test(s.slice(-1)) && w.start - list[i - 1].end < 0.26) ? " " : "") + w.text, "");
  return cut(ws).map(list => {
    let start = list[0].start - 0.08, end = list[list.length - 1].end + 0.16;
    for (const s of speech) { if (Math.abs(s.start - start) < 0.5) start = s.start; if (Math.abs(s.end - end) < 0.5) end = s.end; }          // the exact edges of the speech
    return { start: Math.max(0, start), end: Math.max(end, start + 0.2), text: joinWords(list) };
  });
}

/** In order, without covering each other, rounded. */
export function tidy(lines: HeardLine[]): HeardLine[] {
  const out: HeardLine[] = [];
  for (const l of [...lines].sort((a, b) => a.start - b.start)) {
    const p = out[out.length - 1];
    if (p && l.start < p.end) p.end = Math.max(p.start + 0.1, l.start);
    if (l.text.trim() && !isNoise(l)) out.push({ start: Math.round(l.start * 100) / 100, end: Math.round(Math.max(l.end, l.start + 0.2) * 100) / 100, text: l.text.trim() });
  }
  return out;
}

// ------------------------------------------------------------ who speaks
/** Every line gets one speaker. A line in which two people talk is cut between their sentences. `parts` = who speaks when inside every line. */
export function linesPerSpeaker<T extends HeardLine>(lines: T[], parts: (Span & { speaker: number })[][]): (T & { speaker: number; cut?: boolean })[] {
  return lines.flatMap((l, i) => {
    const p = parts[i] ?? [], time = new Map<number, number>();
    for (const x of p) time.set(x.speaker, (time.get(x.speaker) ?? 0) + x.end - x.start);
    const most = [...time].sort((a, b) => b[1] - a[1])[0]?.[0] ?? 0, texts = time.size > 1 ? sentences(l.text) : [];
    if (texts.length < 2) return [{ ...l, speaker: most }];
    const spans = placeTexts(texts, p, texts.map(() => null)), out: (T & { speaker: number; cut?: boolean })[] = [];
    texts.forEach((text, k) => {
      const s = spans[k], mine = [...p].sort((a, b) => (Math.min(b.end, s.end) - Math.max(b.start, s.start)) - (Math.min(a.end, s.end) - Math.max(a.start, s.start)))[0].speaker, last = out[out.length - 1];
      if (last?.speaker === mine) { last.text = joinTexts(last.text, text); last.end = s.end; } else out.push({ ...l, ...s, text, speaker: mine, cut: true });
    });
    return out.length > 1 ? out.map(x => ({ ...x, start: Math.round(x.start * 100) / 100, end: Math.round(x.end * 100) / 100 })) : [{ ...l, speaker: out[0].speaker }];
  });
}

/** Languages that `languageOf` can tell by their letters. */
export const OWN_LETTERS = ["km", "lo", "my", "th", "ko", "ja", "zh", "hi", "ar", "ru"];
/** The language of a text, as far as its letters show it ("" = many languages use these letters). */
export function languageOf(text: string): string {
  const n = (re: RegExp) => (text.match(re) ?? []).length, all: [string, number][] = [["km", n(/[\u1780-\u17FF]/g)], ["lo", n(/[\u0E80-\u0EFF]/g)], ["my", n(/[\u1000-\u109F]/g)], ["th", n(/[\u0E00-\u0E7F]/g)], ["ko", n(/[\uAC00-\uD7AF]/g)], ["ja", n(/[\u3040-\u30FF]/g) * 3], ["zh", n(/[\u3400-\u9FFF]/g)], ["hi", n(/[\u0900-\u097F]/g)], ["ar", n(/[\u0600-\u06FF]/g)], ["ru", n(/[\u0400-\u04FF]/g)]];
  const [code, count] = all.sort((a, b) => b[1] - a[1])[0];
  return count > text.replace(/\s/g, "").length * 0.3 ? code : "";
}

const unit = (v: ArrayLike<number>) => { const n = Math.hypot(...Array.from(v)) || 1; return Array.from(v, x => x / n); };
const alike = (a: number[], b: number[]) => { let s = 0; for (let i = 0; i < a.length; i++) s += a[i] * b[i]; return s; };
/**
 * Sorts pieces of speech by voice. `prints` = one voice print per piece (null = too short to tell), `sec` = length of the pieces.
 * `count` = number of people (0 = find out). Returns a number per piece; the first person who speaks is 0.
 */
export function groupVoices(prints: (ArrayLike<number> | null)[], sec: number[], count = 0, limit = 0.5): number[] {
  type G = { v: number[]; sec: number; of: number[] };
  const known = prints.map(p => (p ? unit(p) : null)), groups: G[] = [];
  const mid = (a: G, b: G): G => ({ v: unit(a.v.map((x, i) => x * a.sec + b.v[i] * b.sec)), sec: a.sec + b.sec, of: [...a.of, ...b.of] });
  // very similar pieces first (long videos have thousands), then the closest groups are joined step by step
  known.map((v, i) => ({ v, i })).filter(x => x.v).sort((a, b) => sec[b.i] - sec[a.i]).forEach(({ v, i }) => {
    let best = -1, s = 0.72;
    groups.forEach((g, k) => { const x = alike(g.v, v!); if (x > s) { s = x; best = k; } });
    const g: G = { v: v!, sec: sec[i], of: [i] };
    if (best < 0) groups.push(g); else groups[best] = mid(groups[best], g);
  });
  const total = sec.reduce((a, b) => a + b, 0), pair = () => { let r = { a: 0, b: 0, s: -2 }; for (let a = 0; a < groups.length; a++) for (let b = a + 1; b < groups.length; b++) { const s = alike(groups[a].v, groups[b].v); if (s > r.s) r = { a, b, s }; } return r; };
  while (groups.length > 1) {
    const p = pair();
    if (count ? groups.length <= count : p.s < limit && groups.length <= 12) break;
    groups[p.a] = mid(groups[p.a], groups[p.b]); groups.splice(p.b, 1);
  }
  // a voice that is heard only for a moment is mostly noise, or somebody else shouting
  if (!count) for (let k = groups.length - 1; k >= 0 && groups.length > 1; k--) {
    if (groups[k].sec > Math.min(1.6, total * 0.04)) continue;
    let best = -1, s = 0.3; groups.forEach((g, j) => { if (j !== k) { const x = alike(g.v, groups[k].v); if (x > s) { s = x; best = j; } } });
    if (best >= 0) { groups[best] = mid(groups[best], groups[k]); groups.splice(k, 1); }
  }
  const of = prints.map((_, i) => groups.findIndex(g => g.of.includes(i)));
  for (let i = 0; i < of.length; i++) if (of[i] < 0) of[i] = of[i - 1] ?? of.slice(i + 1).find(x => x >= 0) ?? 0;       // too short to tell: like the piece before
  const order = [...new Set(of)];
  return of.map(x => order.indexOf(x));
}

/** Middle height of a voice in Hz (0 = not known). Men mostly speak at 85-155, women at 165-255. Only the loud moments count: between the words the music would be measured. */
export function pitchOf(x: Float32Array, rate = 16000, frames = 60): number {
  const N = Math.round(rate * 0.064), hop = N / 4, power: number[] = [], out: number[] = [];
  for (let i = 0; i + N < x.length; i += hop) { let e = 0; for (let k = 0; k < N; k++) e += x[i + k] ** 2; power.push(e / N); }
  const top = [...power].sort((a, b) => b - a)[Math.floor(power.length / 10)] ?? 0, loud = power.flatMap((e, i) => (e >= 1e-5 && e > top * 0.35 ? [i * hop] : []));
  for (let n = 0, step = Math.max(1, loud.length / frames); n < loud.length; n += step) {
    const i = loud[Math.floor(n)];
    let best = 0, lag = 0;
    for (let L = Math.floor(rate / 400); L < rate / 65; L++) {
      let a = 0, b = 0, c = 0;
      for (let k = 0; k < N - L; k += 2) { const p = x[i + k], q = x[i + k + L]; a += p * q; b += p * p; c += q * q; }
      const r = a / Math.sqrt(b * c + 1e-9);
      if (r > best + 0.02) { best = r; lag = L; }
    }
    if (best > 0.6) out.push(rate / lag);
  }
  out.sort((a, b) => a - b);
  return out.length > 2 ? Math.round(out[out.length >> 1]) : 0;
}
/**
 * Woman or man? The height is not enough: men who speak loudly are as high as women. In the voice prints of the model "speakers" (models.ts) this direction tells it.
 * It was learned from 130 people who read calmly (AudioMNIST, VCTK, LibriSpeech, and the free voices), every recording also with music under it, every person and both sides with the same weight.
 * Checked with 37 other people who are loud, angry, sad or on a stage, in English, German and Chinese: nobody wrong. The height was wrong for 7 of 100 recordings. A new model needs new numbers.
 */
const WOMAN = { bias: 0.0056, scale: 0.010545, print: Int8Array.from(Buffer.from("GAWx7CIlRkAHEDRZBtALfwjK8QcFWTMUFRUE/u8b8fHmAf//CcoFBwcgLjGuRQoKaRgLFQjZBO/WA7AZLNfjxvYeJRrk1/UPF9cg4jo85BwbF+cG4vjjXwWj7jAQDxwe0+7hFy1K5wwpDwwr7gb79PYIB//T5vYXEOU7POLq0QtPGdg8BAQdX/4M9Q32CeEdVE3j6Bfp7y/iEP7vGjLM2/rm7hYVwhvkaywbGuYP4Sfh8SQCLvFAKDfrSE0UAcYa", "base64")) };
/** More than 0 = a woman, less = a man, null = there is no voice print. `sec` = length of the pieces. */
export function womanScore(prints: (ArrayLike<number> | null)[], sec: number[]): number | null {
  let sum = 0, all = 0;
  prints.forEach((p, i) => { if (p?.length === WOMAN.print.length) { sum += sec[i] * (WOMAN.bias + WOMAN.scale * alike(unit(p), Array.from(WOMAN.print))); all += sec[i]; } });
  return all ? sum / all : null;
}
export const genderOf = (pitch: number, woman: number | null = null): "male" | "female" | "unknown" => (woman !== null ? (woman > 0 ? "female" : "male") : !pitch ? "unknown" : pitch < 160 ? "male" : "female");
