// Texts on the clips: short captions, hook, end card and credit line, placed where the app's buttons do not cover them.
// Works for Latin letters, Khmer (font included), Thai, Lao, Chinese, Japanese and Korean (fonts of the computer).
import type { CaptionLook, ClipLayout, SafeZone, TimedText } from "../../shared/studio";

export const W = 1080, H = 1920;
const r2 = (x: number) => Math.round(x * 100) / 100;

// ------------------------------------------------------------ scripts and words
const SCRIPTS: { re: RegExp; font: string; bold: boolean; wide: number; seg?: string }[] = [
  { re: /[\u1780-\u17FF\u19E0-\u19FF]/, font: "Kantumruy Pro", bold: true, wide: 0.62, seg: "km" },
  { re: /[\u0E80-\u0EFF]/, font: "Leelawadee UI", bold: true, wide: 0.55, seg: "lo" },
  { re: /[\u0E00-\u0E7F]/, font: "Leelawadee UI", bold: true, wide: 0.55, seg: "th" },
  { re: /[\u3040-\u30FF]/, font: "Yu Gothic", bold: true, wide: 1, seg: "ja" },
  { re: /[\uAC00-\uD7AF\u1100-\u11FF]/, font: "Malgun Gothic", bold: true, wide: 0.95 },
  { re: /[\u3400-\u9FFF\uF900-\uFAFF\u3000-\u303F\uFF00-\uFFEF]/, font: "Microsoft YaHei", bold: true, wide: 1, seg: "zh" },
  { re: /[\u0900-\u097F]/, font: "Nirmala UI", bold: true, wide: 0.6 },
  { re: /[\u0600-\u06FF]/, font: "Segoe UI", bold: true, wide: 0.5 },
];
const LATIN = "Montserrat ExtraBold", MARK = /\p{M}/u;
const scriptOf = (c: string) => SCRIPTS.find(s => s.re.test(c)) ?? null;
/** Letters with vowel signs of South-East Asia have no spaces between words: the reader's language is known from the letters. */
const noSpaces = (text: string) => SCRIPTS.find(s => s.seg && s.re.test(text))?.seg ?? null;

/** Removes what the video fonts cannot draw (emoji) and joins lines. */
export const plainText = (s: string) => s.replace(/[\p{Extended_Pictographic}\u{1F1E6}-\u{1F1FF}\u{1F3FB}-\u{1F3FF}\uFE0F\u200D\u20E3]/gu, "").replace(/\s+/g, " ").trim();

/** The words of a text, also for languages written without spaces. Joined together they give the text again. */
export function words(text: string): string[] {
  const seg = noSpaces(text);
  if (!seg) return text.split(/(?<=\s)/).filter(Boolean);
  const out: string[] = [];
  for (const s of new Intl.Segmenter(seg, { granularity: "word" }).segment(text)) {
    // punctuation, spaces and lone signs stay with the word before
    if (out.length && (!s.isWordLike || MARK.test(s.segment[0]))) out[out.length - 1] += s.segment; else out.push(s.segment);
  }
  return out;
}
/** Width of a text in "letters" (one normal Latin letter = 1), for line lengths and reading speed. */
export const lettersOf = (text: string) => [...text].reduce((n, c) => n + (MARK.test(c) || c === "\u200B" ? 0 : (scriptOf(c)?.wide ?? 0.62) / 0.62), 0);

/** Long lines -> short captions (about two short rows each), with times shared out by length. */
export function shortCaptions(lines: TimedText[], maxLetters = 26, minSec = 0.8): TimedText[] {
  const out: TimedText[] = [];
  for (const l of lines) {
    const text = plainText(l.text);
    if (!text || l.end <= l.start) continue;
    const chunks: string[] = [];
    for (const w of words(text)) {
      const last = chunks[chunks.length - 1];
      if (last !== undefined && lettersOf(last + w) <= maxLetters && !/[.!?…។៕。！？]\s*$/.test(last)) chunks[chunks.length - 1] = last + w; else chunks.push(w);
    }
    // a chunk that would flash by is joined with its neighbour
    const total = lettersOf(text) || 1, dur = l.end - l.start, need = (total * minSec) / dur;
    for (let i = 0; i < chunks.length && chunks.length > 1;) {
      if (lettersOf(chunks[i]) >= need) { i++; continue; }
      const j = i === chunks.length - 1 || (i > 0 && lettersOf(chunks[i - 1]) <= lettersOf(chunks[i + 1])) ? i - 1 : i;
      chunks.splice(j, 2, chunks[j] + chunks[j + 1]); i = Math.max(0, j);
    }
    let at = l.start;
    chunks.forEach((c, i) => { const end = i === chunks.length - 1 ? l.end : at + (dur * lettersOf(c)) / total; out.push({ start: r2(at), end: r2(end), text: c.trim() }); at = end; });
  }
  return tidyTimes(out);
}

/** No overlaps, and very short captions stay a little longer when there is room. */
export function tidyTimes(c: TimedText[], end = Infinity): TimedText[] {
  const s = [...c].filter(x => x.text.trim()).sort((a, b) => a.start - b.start), out: TimedText[] = [];
  s.forEach((x, i) => {
    const next = s[i + 1]?.start ?? end, start = Math.max(0, x.start, out[out.length - 1]?.end ?? 0);
    let stop = Math.min(x.end, next, end);
    if (stop - start < 0.9) stop = Math.min(next, end, start + 0.9);
    if (stop - start >= 0.15) out.push({ start: r2(start), end: r2(stop), text: x.text });
  });
  return out;
}

export interface TimingProblem { index: number; text: string; problem: string }
/** Captions nobody can read: too short, too fast, on top of each other, or after the end. */
export function timingProblems(c: TimedText[], duration: number): TimingProblem[] {
  const out: TimingProblem[] = [];
  c.forEach((x, i) => {
    const d = x.end - x.start, speed = lettersOf(x.text) / Math.max(0.01, d), add = (problem: string) => out.push({ index: i, text: x.text, problem });
    if (x.end > duration + 0.05) add("ends after the video");
    else if (i && x.start < c[i - 1].end - 0.02) add("is on top of the caption before");
    else if (d < 0.5) add(`shows only ${d.toFixed(1)} s`);
    else if (speed > 24) add(`too fast to read (${Math.round(speed)} letters per second)`);
  });
  return out;
}

// ------------------------------------------------------------ ASS
const color = (hex: string, alpha = 0) => { const m = /^#(..)(..)(..)$/.exec(hex)!; return `&H${alpha.toString(16).padStart(2, "0")}${m[3]}${m[2]}${m[1]}`.toUpperCase(); };
const time = (t: number) => { const cs = Math.max(0, Math.round(t * 100)); return `${Math.floor(cs / 360000)}:${String(Math.floor((cs % 360000) / 6000)).padStart(2, "0")}:${String(Math.floor((cs % 6000) / 100)).padStart(2, "0")}.${String(cs % 100).padStart(2, "0")}`; };
const safeText = (s: string) => s.replace(/\\/g, "/").replace(/[{}]/g, "").replace(/\r?\n/g, " ");

/** Text with the right font for every script. */
export function styled(text: string): string {
  let out = "", cur: string | null = null;
  for (const ch of safeText(text)) {
    const s = scriptOf(ch), font = s?.font ?? LATIN;
    if (font !== cur && !(/[\s\d.,!?%:;'"()\-–—…]/.test(ch) && cur && cur !== LATIN) && !MARK.test(ch)) { out += `{\\fn${font}\\b${s?.bold ? 1 : 0}}`; cur = font; }
    out += ch;
  }
  return out;
}
/**
 * The words of a text in rows of about the same length. The renderer breaks lines only at spaces, so languages written
 * without spaces (Khmer, Thai, Chinese…) are broken here, between words.
 */
export function rows(text: string, size: number, width: number): string[][] {
  const ws = words(text), total = lettersOf(text), n = noSpaces(text) ? Math.ceil((total * size * 0.5) / width) : 1;
  if (n <= 1) return [ws];
  const out: string[][] = [[]]; let used = 0;
  for (const w of ws) {
    const l = lettersOf(w), goal = (total * out.length) / n;
    if (out[out.length - 1].length && out.length < n && used + l / 2 > goal) out.push([]);
    out[out.length - 1].push(w); used += l;
  }
  return out;
}
const inRows = (text: string, size: number, width: number) => rows(text, size, width).map(r => styled(r.join("").trim())).join("\\N");

export interface ClipTexts {
  safe: SafeZone; layout: ClipLayout; look: CaptionLook;
  captions: TimedText[];
  hook: { text: string; start: number; end: number; card: boolean } | null;
  outro: { text: string; start: number; end: number } | null;
  credit: { text: string; start: number; end: number } | null;
  handle: string;
}

/** Where things go on the 1080x1920 screen. `picture` = the video window of the layouts with a blurred background. */
export interface Places { captionBottom: number; captionMiddle: number | null; hookTop: number; hookBottom: number | null; picture: { x: number; y: number; w: number; h: number } | null }
export function places(layout: ClipLayout, safe: SafeZone, pictureAspect: number): Places {
  const bottom = H - safe.bottom, hookTop = safe.top + 70, hookBottom = null;
  // split: the faces sit in the upper half of each view, so all texts go around the line in the middle
  if (layout === "split") return { captionBottom: H / 2 + 110, captionMiddle: H / 2, hookTop, hookBottom: H / 2 - 130, picture: null };
  if (layout === "blur") {
    const h = Math.round(W / pictureAspect / 2) * 2, room = bottom - safe.top;
    const y = h + 210 + 170 <= room ? safe.top + 210 : Math.max(Math.round(safe.top * 0.5), Math.min(safe.top + 210, bottom - 170 - h));
    return { captionBottom: bottom - 14, captionMiddle: null, hookTop: Math.max(safe.top + 60, y - 160), hookBottom, picture: { x: 0, y: Math.max(0, y), w: W, h: Math.min(H, h) } };
  }
  if (layout === "safe-pad") {
    const top = Math.round(safe.top * 0.45), k = Math.min(W / pictureAspect, bottom - top), h = Math.round(k / 2) * 2, w = Math.min(W, Math.round((h * pictureAspect) / 2) * 2);
    return { captionBottom: bottom - 14, captionMiddle: null, hookTop, hookBottom, picture: { x: Math.round((W - w) / 2), y: top + Math.round((bottom - top - h) / 2), w, h } };
  }
  return { captionBottom: bottom - 14, captionMiddle: null, hookTop, hookBottom, picture: null };
}

/** The hook text stands at the top. When it would hide a face there, it goes below the face, above the captions. `faces`: top and bottom on the screen in pixels. */
export function hookClearOfFaces(p: Places, hook: string, safe: SafeZone, faces: { a: number; b: number }[]): Places {
  const text = plainText(hook);
  if (!text || !faces.length || p.hookBottom !== null || p.captionMiddle !== null) return p;
  const size = Math.min(66, hookSize(text)), high = rows(text, size, W - safe.left - safe.right - 20).length * size * 1.24 + 40, low = p.captionBottom - 240;
  const hidden = (top: number) => faces.filter(f => Math.min(f.b, top + high) - Math.max(f.a, top) > (f.b - f.a) * 0.1).length / faces.length, up = hidden(p.hookTop - 20);
  return up > 0.25 && hidden(low + 20 - high) < up - 0.2 ? { ...p, hookBottom: low } : p;
}

const hookSize = (t: string) => { const n = lettersOf(t); return n <= 22 ? 92 : n <= 44 ? 78 : n <= 80 ? 64 : 52; };
/** Rows a text needs at a font size, in the free width. */
export const rowsOf = (text: string, size: number, width: number) => Math.max(1, Math.ceil((lettersOf(text) * size * 0.64) / width));
export const LOOKS: Record<CaptionLook, { size: number; upper: boolean }> = { "bold-pop": { size: 78, upper: true }, clean: { size: 62, upper: false }, boxed: { size: 64, upper: false }, "karaoke-yellow": { size: 76, upper: true } };

export function clipAss(t: ClipTexts, p: Places): string {
  const L = LOOKS[t.look], margin = [t.safe.left + 10, t.safe.right + 10];
  const mid = (margin[0] + (W - margin[1])) / 2;               // middle of the free width, not of the screen
  const width = W - margin[0] - margin[1];
  const st = (name: string, size: number, fill: string, line: string, o: { border: number; outline: number; shadow: number; align: number }) =>
    `Style: ${name},${LATIN},${size},${fill},${fill},${line},&H90000000,0,0,0,0,100,100,0,0,${o.border},${o.outline},${o.shadow},${o.align},${margin[0]},${margin[1]},0,1`;
  const head = ["[Script Info]", "ScriptType: v4.00+", `PlayResX: ${W}`, `PlayResY: ${H}`, "WrapStyle: 0", "ScaledBorderAndShadow: yes", "YCbCr Matrix: TV.709", "",
    "[V4+ Styles]", "Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding",
    t.look === "boxed" ? st("Cap", L.size, color("#FFFFFF"), color("#000000", 0x38), { border: 3, outline: 16, shadow: 0, align: 2 }) : st("Cap", L.size, color("#FFFFFF"), color("#000000"), { border: 1, outline: t.look === "clean" ? 4 : 7, shadow: 2, align: 2 }),
    st("Hook", 78, color("#111111"), color("#FFFFFF"), { border: 3, outline: 20, shadow: 0, align: 8 }),
    st("Card", 96, color("#FFFFFF"), color("#000000"), { border: 1, outline: 6, shadow: 3, align: 5 }),
    st("Credit", 30, color("#FFFFFF", 0x20), color("#000000", 0x40), { border: 1, outline: 2, shadow: 0, align: 7 }),
    "", "[Events]", "Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text"];
  const ev: string[] = [], add = (layer: number, a: number, b: number, style: string, tags: string, text: string) => ev.push(`Dialogue: ${layer},${time(a)},${time(b)},${style},,0,0,0,,{${tags}}${text}`);
  const pos = p.captionMiddle !== null ? `\\an5\\pos(${mid},${p.captionMiddle})` : `\\an2\\pos(${mid},${p.captionBottom})`;
  for (const c of t.captions) {
    const raw = plainText(c.text), text = L.upper ? raw.toLocaleUpperCase() : raw;
    if (!text) continue;
    const size = lettersOf(text) > 34 ? Math.round(L.size * 0.8) : L.size;
    const pop = t.look === "bold-pop" ? "\\fad(40,60)\\fscx82\\fscy82\\t(0,120,\\fscx104\\fscy104)\\t(120,190,\\fscx100\\fscy100)" : t.look === "karaoke-yellow" ? "" : "\\fad(90,90)";
    if (t.look !== "karaoke-yellow") { add(5, c.start, c.end, "Cap", `${pos}\\fs${size}${pop}`, inRows(text, size, width)); continue; }
    // the word that is spoken now is yellow
    const rs = rows(text, size, width), ws = rs.flat(), total = lettersOf(text) || 1; let at = c.start;
    ws.forEach((w, i) => {
      const end = i === ws.length - 1 ? c.end : at + ((c.end - c.start) * lettersOf(w)) / total; let k = 0;
      add(5, at, end, "Cap", `${pos}\\fs${size}`, rs.map(r => r.map(x => `{\\c${color(k++ === i ? "#FFE14D" : "#FFFFFF")}}${styled(x)}`).join("")).join("\\N"));
      at = end;
    });
  }
  if (t.hook?.text) {          // no fade at the start: apps often take the first frame as the cover, and it needs the hook
    const text = plainText(t.hook.text), size = hookSize(text), big = Math.round(size * 1.25), box = Math.min(66, size);
    if (t.hook.card) add(8, t.hook.start, t.hook.end, "Card", `\\an5\\pos(${W / 2},${H * 0.42})\\fs${big}\\fad(0,120)\\fscx92\\fscy92\\t(0,220,\\fscx100\\fscy100)`, inRows(text, big, width));
    else add(8, t.hook.start, t.hook.end, "Hook", `${p.hookBottom !== null ? `\\an2\\pos(${mid},${p.hookBottom})` : `\\pos(${mid},${p.hookTop})`}\\fs${box}\\fad(0,200)`, inRows(text, box, width));
  }
  if (t.outro?.text) {
    add(8, t.outro.start, t.outro.end, "Card", `\\an5\\pos(${W / 2},${H * 0.42})\\fs${hookSize(t.outro.text)}\\fad(180,0)`, inRows(plainText(t.outro.text), hookSize(t.outro.text), width));
    if (t.handle) add(8, t.outro.start, t.outro.end, "Card", `\\an5\\pos(${W / 2},${H * 0.42 + 170})\\fs54\\c${color("#FFE14D")}\\fad(180,0)`, styled(plainText(t.handle)));
  }
  if (t.credit?.text) add(3, t.credit.start, t.credit.end, "Credit", `\\pos(${t.safe.left + 8},${t.safe.top + 4})`, styled(plainText(t.credit.text)));
  return [...head, ...ev].join("\n") + "\n";
}
