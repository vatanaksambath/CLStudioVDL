// AI texts without a key: the user copies the request into any free AI chat (Gemini, ChatGPT, Claude) and pastes the answer back.
import { z } from "zod";
import type { FreeAsk, FreeSays } from "../../shared/types";

const MARK = "ANSWER FORMAT:";
export interface FreeOpts<T> { title: string; part?: [number, number]; busy?: boolean; signal?: AbortSignal; /** What is wrong with a complete answer (null = nothing). */ check?: (v: T) => string | null }

let show: ((a: FreeAsk | number) => void) | null = null, last = 0;
const waiting = new Map<number, { ask: FreeAsk; check: (answer: string) => string | null; stop: () => void }>();

export const freeChat = {
  /** `s` shows a request to the user; with a number it takes this request away again. */
  start(s: typeof show) { show = s; },
  ready: () => !!show,
  /** For a window that was loaded again. */
  open: (): FreeAsk[] => [...waiting.values()].map(w => w.ask),
  /** A pasted answer. Null = it is fine and the work goes on, otherwise what is wrong with it. */
  answer(id: number, text: string): FreeSays | null {
    const why = waiting.get(id)?.check(text);
    return why ? { text: why, again: /^(Paste|This is)/.test(why) ? undefined : `${why} Write the whole answer again, complete, as one JSON object in one code block, in the format I asked for.` } : null;
  },
  stop: (id: number) => waiting.get(id)?.stop(),
};

export function freeJson<T>(schema: z.ZodType<T>, system: string, user: string, o: FreeOpts<T>): Promise<T> {
  if (!show) return Promise.reject(new Error("Add a Gemini or Claude API key in Settings → Connections."));
  return new Promise<T>((resolve, reject) => {
    const id = ++last, end = () => { waiting.delete(id); o.signal?.removeEventListener("abort", stop); };
    const stop = () => { end(); show?.(id); reject(new Error("Stopped.")); };
    const ask: FreeAsk = { id, title: o.title, part: o.part, busy: o.busy, text: freeText(schema, system, user) };
    waiting.set(id, { ask, stop, check: text => { const r = readAnswer(schema, text, o.check); if (typeof r === "string") return r; end(); resolve(r.value); return null; } });
    if (o.signal?.aborted) return stop();
    o.signal?.addEventListener("abort", stop);
    show!(ask);
  });
}

/** The service of the key is only busy, or the limit of the key is used up. The request itself is fine. */
export const isBusy = (e: unknown): boolean => { const x = e as { status?: number; message?: string } | null, s = Number(x?.status ?? 0); return s === 429 || s >= 500 || /credit balance is too low/i.test(x?.message ?? ""); };
/** Works with the user's key. When its service is busy the work goes on in a free AI chat; every other problem is said at once. */
export const orFree = <T>(work: () => Promise<T>, free: (busy: boolean) => Promise<T>): Promise<T> => work().catch(e => { if (show && isBusy(e)) return free(true); throw e; });

/** Listens with Gemini. When Gemini is busy this computer listens itself, if it can (`own`). */
export const hearOrOwn = <T>(withKey: () => Promise<T>, own: (() => Promise<T>) | undefined, log: (text: string, level?: "warn") => void): Promise<T> =>
  withKey().catch(e => { if (!own || !isBusy(e)) throw e; log("Gemini is busy, so the app listens on this computer.", "warn"); return own(); });

export const freeText = (schema: z.ZodType, system: string, user: string): string => `${system}\n\n${user}\n\n${MARK} one JSON object in one code block (\`\`\`json) and nothing before or after it. ` +
  `Write everything completely, never "..." or "and so on". Keep the field names exactly as they are. JSON schema:\n${JSON.stringify({ ...z.toJSONSchema(schema), $schema: undefined })}`;

/** Reads what the user pasted: the answer with or without words around it. A text = what is wrong, in words for the user. */
export function readAnswer<T>(schema: z.ZodType<T>, answer: string, check?: (v: T) => string | null): { value: T } | string {
  const text = answer.replace(/[\uFEFF\u200B]/g, "").trim(), from = text.search(/\{|\[\s*[{"\]]/);
  if (!text) return "Paste the answer of the chat first.";
  if (text.includes(MARK)) return "This is the request, not the answer. Send it to the chat, then copy what the chat writes.";
  if (from < 0) return "This is not the answer the app needs. Copy it with the copy button at the code block of the chat.";
  const body = text.slice(from, Math.max(text.lastIndexOf("}"), text.lastIndexOf("]")) + 1);
  let j: unknown;
  for (const s of [body, repair(body)]) { try { j = JSON.parse(s); break; } catch { /* the next try */ } }
  if (j === undefined) return isCut(text.slice(from)) ? "The answer stops in the middle. A part of it is missing." : "The answer has a mistake in its form, so the app cannot read it.";
  // some chats pack the answer into one more object or into a list
  for (const v of [j, ...(j && typeof j === "object" ? Object.values(j) : [])]) { const r = schema.safeParse(v); if (r.success) return check?.(r.data) ?? { value: r.data }; }
  const i = schema.safeParse(j).error!.issues[0];
  return `Something in the answer is missing or wrong: ${i.path.join(" → ") || "its beginning"}.`;
}

/** Are there brackets that nobody closed? */
function isCut(s: string): boolean {
  let open = 0, inside = false;
  for (let i = 0; i < s.length; i++) { const c = s[i]; if (inside) { if (c === "\\") i++; else if (c === '"') inside = false; } else if (c === '"') inside = true; else if (c === "{" || c === "[") open++; else if (c === "}" || c === "]") open--; }
  return inside || open > 0;
}

/** Repairs what breaks when a text is copied by hand: curly quotes, line breaks inside a text, a quote inside a text, a comma too many. */
export function repair(given: string): string {
  const s = given.includes('"') ? given : given.replace(/[“”„]/g, '"');
  let out = "", inside = false;
  const next = (i: number) => /^\s*(.?)/s.exec(s.slice(i + 1, i + 200))![1];
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (!inside) { if (c === '"') inside = true; if (c === "," && /[}\]]/.test(next(i))) continue; out += c === "\u00A0" ? " " : c; continue; }
    if (c === "\\") { out += c + (s[++i] ?? ""); continue; }
    if (c === '"' && /^[,:}\]]?$/.test(next(i))) { inside = false; out += c; continue; }
    out += c === '"' ? '\\"' : c === "\n" ? "\\n" : c === "\t" ? "\\t" : c < " " ? "" : c;
  }
  return out;
}
