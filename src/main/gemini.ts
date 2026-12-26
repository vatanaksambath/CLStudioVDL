// The Gemini client for the whole app.
// Since version 3 Google's library asks the address "v1" by default. The standard text model "gemini-flash-latest", some preview models,
// voices and Gemini Omni (video) are only on "v1beta", so the app always asks "v1beta".
import { GoogleGenAI } from "@google/genai";

export const BAD_KEY = "Google does not accept this Gemini API key. Maybe it was not copied completely, it was deleted, or it is less than a minute old. Make a new one at aistudio.google.com → Get API key, and copy it with the copy button there.";

/**
 * Google answers with JSON text that nobody can read. The user gets one plain sentence with the way out; `status` stays for the code that looks at it.
 * An unknown key gives 400 API_KEY_INVALID (old kind, "AIza…") or 401 ACCESS_TOKEN_TYPE_UNSUPPORTED (new kind, "AQ.…").
 */
export function googleError(e: unknown): unknown {
  const x = e as { message?: string; status?: number; body?: unknown } | undefined, said = String(x?.message ?? e);
  // texts and pictures: the JSON is the message. Voices and videos: it is in `body`, sometimes as a list with one entry.
  const raw = typeof x?.body === "string" && x.body ? x.body : said, at = raw.search(/[[{]/);
  let g: { code?: number; message?: string; details?: { reason?: string }[] } | undefined;
  try { const j = JSON.parse(raw.slice(Math.max(at, 0))) as { error?: typeof g } | { error?: typeof g }[]; g = (Array.isArray(j) ? j[0] : j)?.error; } catch { /* not JSON */ }
  const status = Number(x?.status ?? g?.code ?? 0);
  if (!status) return e;          // not an answer of Google: no internet, stopped by the user, …
  const why = (g?.details ?? []).map(d => d.reason ?? "").join(" "), words = (g?.message ?? said.replace(/(\d+ )?API error occurred:|[[{][^]*$/g, "")).trim().split("\n")[0].slice(0, 240);
  const says = !words || words.startsWith("<") ? `error ${status}` : words;          // "<": a web page instead of an answer
  const text = status === 401 || /API_KEY_INVALID/.test(why) || /API key not valid/i.test(says) ? BAD_KEY
    : status === 403 ? `Google refuses this Gemini API key: ${says}`
    : status === 429 ? "The limit of your Gemini key is used up for now, or your plan does not include this model. Wait a while, or look at your plan at aistudio.google.com."
    : status >= 500 ? `Google has a problem right now (${says}). Try again in a few minutes.`
    : `Google could not do this: ${says}`;
  return Object.assign(new Error(text, { cause: e }), { status });
}

// ------------------------------------------------------------ "This model is currently experiencing high demand" (503)
/** How long to wait before each new try, and where to write what happens (main.ts: the Log page). */
export const BUSY = { waits: [2000, 1000, 3000, 8000, 10_000], say: (_text: string): void => {} };
const nap = (ms: number, signal?: AbortSignal) => new Promise<void>((yes, no) => {
  const stop = () => { clearTimeout(t); no(signal!.reason); }, t = setTimeout(() => { signal?.removeEventListener("abort", stop); yes(); }, ms);
  if (signal?.aborted) stop(); else signal?.addEventListener("abort", stop, { once: true });
});

/** Text models that can do the same work as `model`: the generation before it, then the small ones. "…-latest" is the newest one. */
export function otherTextModels(names: string[], model: string): string[] {
  const all = names.flatMap(x => { const m = /^(?:models\/)?(gemini-(\d+)(?:\.(\d+))?-flash(-lite)?)$/.exec(x); return m ? [{ n: m[1], v: Number(m[2]) * 1000 + Number(m[3] ?? 0), lite: !!m[4] }] : []; }).sort((a, b) => b.v - a.v);
  const own = model.replace(/^models\//, ""), isLite = /-lite/.test(own), same = /-latest$/.test(own) ? all.find(x => x.lite === isLite)?.n : own;
  const big = all.filter(x => !x.lite && x.n !== same), lite = all.filter(x => x.lite && x.n !== same);
  return [...new Set([big[0], lite[0], ...big, ...lite].flatMap(x => (x ? [x.n] : [])))];
}

/**
 * A busy model is asked again, and texts are written by another model when it stays busy. Pictures, voices and videos keep their model,
 * because it decides the look, the voice and the price; they are asked again only after 503, because then nothing was made and nothing is paid.
 */
async function patient(o: { list?: (q: object) => Promise<AsyncIterable<{ name?: string }>> }, name: string, args: unknown[], ask: (a: unknown[]) => Promise<unknown>): Promise<unknown> {
  const q = args[0] as { model?: string; config?: { abortSignal?: AbortSignal } } | undefined, signal = q?.config?.abortSignal;
  const text = name === "generateContent" && !!q?.model && !/image|banana|tts|audio|live|omni|veo/i.test(q.model), own = q?.model ?? "", models = [own];
  let last: unknown, tries = 0;
  for (const k of text ? [0, 0, 1, 2, 0, 1] : [0, 0, 0, 0]) {
    if (k && models.length === 1) try { const names: string[] = []; for await (const m of await o.list!({ config: { pageSize: 1000 } })) names.push(m.name ?? ""); models.push(...otherTextModels(names, own)); } catch { /* the list is not needed */ }
    const model = models[k];
    if (model === undefined || model === "used up") continue;
    if (tries) { BUSY.say(`Gemini is busy. Try ${tries + 1}${k ? ` with ${model}` : ""}…`); await nap(BUSY.waits[Math.min(tries, BUSY.waits.length) - 1], signal); }
    try { tries++; return await ask(k ? [{ ...q, model }, ...args.slice(1)] : args); }
    catch (e) {
      const x = googleError(e), s = Number((x as { status?: number })?.status ?? 0);
      if (s === 503 || (text && s >= 500)) last = x;
      else if (text && s === 429) { last ??= x; models[k] = "used up"; }          // every model has its own limit
      else if (!k) throw x;                                                        // another problem: say it at once
    }
  }
  if (Number((last as { status?: number })?.status) !== 503) throw last;
  const others = models.slice(1, 3).filter(m => m !== "used up");
  throw Object.assign(new Error(`Gemini has too much to do right now. The app tried ${tries} times${others.length ? `, also with ${others.join(" and ")}` : ""}. This is a problem of Google and ends by itself: wait a few minutes and press the button again.`, { cause: last }), { status: 503 });
}

/** The same part of Google's library: it tries again when Google is busy, and its errors can be read. */
const readable = <T extends object>(part: T): T => new Proxy(part, {
  get(o, name) {
    const f = Reflect.get(o, name, o) as unknown;
    if (typeof f !== "function") return f;
    const ask = (a: unknown[]) => (f as (...x: unknown[]) => unknown).apply(o, a);
    return ["generateContent", "create", "upload", "generateVideos"].includes(String(name)) ? (...a: unknown[]) => patient(o, String(name), a, async b => ask(b))
      : (...a: unknown[]) => { const r = ask(a); return r instanceof Promise ? r.catch(e => { throw googleError(e); }) : r; };
  },
});

export const gemini = (apiKey: string): GoogleGenAI => new Proxy(new GoogleGenAI({ apiKey, apiVersion: "v1beta" }), {
  get(o, name) { const v = Reflect.get(o, name, o) as unknown; return name === "models" || name === "files" || name === "interactions" ? readable(v as object) : v; },
});
