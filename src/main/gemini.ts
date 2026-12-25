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

/** The same part of Google's library, with readable errors. */
const readable = <T extends object>(part: T): T => new Proxy(part, {
  get(o, name) {
    const f = Reflect.get(o, name, o) as unknown;
    return typeof f !== "function" ? f : (...a: unknown[]) => { const r = (f as (...x: unknown[]) => unknown).apply(o, a); return r instanceof Promise ? r.catch(e => { throw googleError(e); }) : r; };
  },
});

export const gemini = (apiKey: string): GoogleGenAI => new Proxy(new GoogleGenAI({ apiKey, apiVersion: "v1beta" }), {
  get(o, name) { const v = Reflect.get(o, name, o) as unknown; return name === "models" || name === "files" || name === "interactions" ? readable(v as object) : v; },
});
