// Translation for dubbing: natural spoken language that can be said in the time of every line. Uses the AI the user has chosen (Gemini or Claude).
import { z } from "zod";
import { dubLangName, dubLanguage, letters, plan, roomForLetters, spoken, voiceSpeed, type DubCharacter, type DubLine, type DubProject } from "../../shared/dub";
import type { AiJson } from "../grow/ai";

export const LinesSchema = z.object({ lines: z.array(z.object({ n: z.number().describe("Number of the line."), text: z.string().describe("The new text of this line.") })) });
export const DUB_SYSTEM = `You translate the dialogue of a video for dubbing: new voices speak your translation while the old picture is shown.
- Write what native speakers of the target language would really say: natural, simple, easy to say aloud. Not word for word.
- Keep the meaning, the feeling and the jokes. Keep names, brands and numbers.
- "max" is the number of letters that can be spoken in the time of the line. Stay below it. Leave out small words before you leave out meaning. Very short lines stay very short.
- Choose words and forms of address that fit who is speaking (man, woman, child, old person) and to whom. Keep them the same in the whole video.
- A computer wrote the original text down and may have misheard a word. When a word makes no sense, use the one that fits the story.
- Only spoken words: no notes, no brackets, no quotation marks around a line, no emoji.
- A line that is already in the target language stays as it is.
Return every line with its number n. Do not join or split lines.`;
export const SHORTER_SYSTEM = `You shorten lines of a dubbed video. A voice must be able to say every line in its time, and now the lines are too long.
- Stay in the language of the line. "max" is the number of letters that can be spoken. Stay below it.
- Keep the most important meaning and the feeling, in natural spoken language. Leave out small words, repetitions and details first.
- Only spoken words: no notes, no brackets, no quotation marks around a line, no emoji.
Return every line with its number n.`;

type Work = Pick<DubProject, "name" | "lines" | "characters" | "media" | "source" | "target">;
/** Without the number in front, and without quotation marks around the whole text. */
const clean = (t: string) => { const x = t.replace(/^\s*\d+\s*[.):]\s*(?=\D)/, "").replace(/\s+/g, " ").trim(); return (/^["“”«»„「『]([^"“”«»„「」『』]*)["“”«»」』]$/.exec(x)?.[1] ?? x).trim(); };
const person = (c: DubCharacter | undefined) => (c ? `${c.name}${c.gender === "unknown" || new RegExp(`\\b${c.gender === "male" ? "man|boy|hero" : "woman|girl|heroine"}\\b`, "i").test(c.name) ? "" : c.gender === "male" ? " (man)" : " (woman)"}${c.preset === "child" && !/child/i.test(c.name) ? " (child)" : c.preset === "old" && !/old/i.test(c.name) ? " (old)" : ""}` : "Somebody");

/** Letters that fit into every line: its own time and most of the pause after it. */
export function maxLetters(p: Work): Map<string, number> {
  const per = voiceSpeed(p), who = new Map(p.characters.map(c => [c.id, c.speed])), of = new Map(p.lines.map(l => [l.id, l.speaker]));
  return new Map(plan(p).map(x => [x.id, roomForLetters(Math.min(x.room, x.slot * 1.5 + 0.5) * (who.get(of.get(x.id)!) ?? 1), per)]));
}

/** Asks for lines by number. What is missing in the answer is asked for once more. */
async function ask(ai: AiJson, system: string, intro: string, rows: { n: number; row: string }[]): Promise<Map<number, string>> {
  const got = new Map<number, string>(), want = new Set(rows.map(r => r.n));
  for (let turn = 0; turn < 2 && got.size < rows.length; turn++) {
    const open = rows.filter(r => !got.has(r.n));
    const a = await ai(LinesSchema, system, `${intro}\n\nLINES (${open.length}):\n${open.map(r => `${r.n}. ${r.row}`).join("\n")}`);
    for (const l of a.lines) { const t = clean(l.text); if (t && want.has(l.n) && !got.has(l.n)) got.set(l.n, t); }
  }
  return got;
}

export interface TranslateOpts { signal?: AbortSignal; onDone?: (texts: Map<string, string>, done: number, total: number) => void }
const PER_REQUEST = 40;
/** Translates these lines. Every finished part is given to `onDone` at once, so nothing is lost when a later part fails. Returns how many are missing. */
export async function translateDub(p: Work, ids: string[], ai: AiJson, o: TranslateOpts = {}): Promise<number> {
  const lines = [...p.lines].sort((a, b) => a.start - b.start), want = new Set(ids), list = lines.map((l, i) => ({ l, n: i + 1 })).filter(x => want.has(x.l.id) && x.l.text.trim()), max = maxLetters(p), who = new Map(p.characters.map(c => [c.id, c])), done = new Map<string, string>();
  const into = dubLanguage(p.target), said = (l: DubLine) => done.get(l.id) ?? l.translation;
  let missing = 0;
  for (let i = 0; i < list.length; i += PER_REQUEST) {
    if (o.signal?.aborted) throw new Error("cancelled");
    const part = list.slice(i, i + PER_REQUEST), first = part[0].n - 1;
    const before = lines.slice(Math.max(0, first - 8), first).filter(l => l.text && said(l)).map(l => `${person(who.get(l.speaker))}: ${l.text} => ${said(l)}`), after = lines.slice(part[part.length - 1].n, part[part.length - 1].n + 4).map(l => `${person(who.get(l.speaker))}: ${l.text}`);
    const intro = [`FROM: ${p.source ? dubLangName(p.source) : "the language of the lines"}. INTO: ${dubLangName(p.target)}${into && into.own !== into.name ? ` (${into.own})` : ""}.`, `VIDEO: "${p.name}"`, `PEOPLE: ${[...new Set(p.lines.map(l => person(who.get(l.speaker))))].join(", ")}`,
      ...(before.length ? ["", "BEFORE THESE LINES (already translated, only to understand):", ...before] : []), ...(after.length ? ["", "AFTER THESE LINES (only to understand):", ...after] : [])].join("\n");
    const r = await ask(ai, DUB_SYSTEM, intro, part.map(({ l, n }) => ({ n, row: `[${person(who.get(l.speaker))}, ${(l.end - l.start).toFixed(1)} s, max ${max.get(l.id)}] ${l.text}` })));
    const texts = new Map(part.flatMap(x => (r.has(x.n) ? [[x.l.id, r.get(x.n)!] as const] : [])));
    for (const [id, t] of texts) done.set(id, t);
    missing += part.length - texts.size;
    o.onDone?.(texts, Math.min(list.length, i + part.length), list.length);
  }
  return missing;
}

/** Shorter texts for lines whose voice does not fit. */
export async function shortenLines(p: Work, ids: string[], ai: AiJson, o: TranslateOpts = {}): Promise<number> {
  const lines = [...p.lines].sort((a, b) => a.start - b.start), pl = new Map(plan(p).map(x => [x.id, x])), want = new Set(ids), per = voiceSpeed(p), who = new Map(p.characters.map(c => [c.id, c]));
  const list = lines.map((l, i) => ({ l, n: i + 1, text: spoken(p, l) })).filter(x => want.has(x.l.id) && x.text);
  let missing = 0;
  for (let i = 0; i < list.length; i += PER_REQUEST) {
    if (o.signal?.aborted) throw new Error("cancelled");
    const part = list.slice(i, i + PER_REQUEST);
    const r = await ask(ai, SHORTER_SYSTEM, `LANGUAGE: ${dubLangName(p.target)}\nVIDEO: "${p.name}"`, part.map(({ l, n, text }) => {
      const x = pl.get(l.id)!, speed = who.get(l.speaker)?.speed ?? 1, now = letters(text);
      // the voice that is there tells best how much must go
      const max = Math.max(3, Math.min(now - 1, Math.floor(l.voice ? (now * x.room * speed * 1.08) / l.voice.seconds : roomForLetters(x.room * speed, per))));
      return { n, row: `[max ${max}, now ${now}] ${text}` };
    }));
    // a text that did not get shorter is no help
    const texts = new Map(part.flatMap(x => { const t = r.get(x.n); return t && letters(t) < letters(x.text) ? [[x.l.id, t] as const] : []; }));
    missing += part.length - texts.size;
    o.onDone?.(texts, Math.min(list.length, i + part.length), list.length);
  }
  return missing;
}
