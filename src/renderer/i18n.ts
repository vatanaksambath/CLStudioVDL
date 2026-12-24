// The window in English or Khmer. The English text is the key; texts without a Khmer version stay English.
import { KM, KM_SAID } from "./km";

/** On a Mac the shortcuts use ⌘ and not Ctrl, and nobody calls the computer a PC. */
export const MAC = /Mac/.test(navigator.platform);
/** Is the key for shortcuts pressed? ⌘ on a Mac, Ctrl on Windows and Linux. */
export const cmd = (e: { metaKey: boolean; ctrlKey: boolean }): boolean => (MAC ? e.metaKey && !e.ctrlKey : e.ctrlKey);
/** The English texts are written for Windows. On a Mac they get the Mac words: "Ctrl + D" -> "⌘ + D", "Undo (Ctrl+Z)" -> "Undo (⌘Z)", "this PC" -> "this Mac". */
export const macWords = (s: string): string => s.replace(/Ctrl \+ Y/g, "⇧ + ⌘ + Z").replace(/Ctrl\+Y/g, "⇧⌘Z").replace(/Ctrl(?= \+ )/g, "⌘").replace(/Ctrl\+/g, "⌘").replace(/\bDel(?= delete\b)/g, "⌫").replace(/\b(this|your|a) PC\b/gi, "$1 Mac");
export const words = (s: string): string => (MAC ? macWords(s) : s);

export type Lang = "en" | "km";
export const lang = (): Lang => (localStorage.getItem("lang") === "km" ? "km" : "en");
/** Text in the user's language. `{name}` in it is replaced by the value with this name. It is plain text: use `esc()` in HTML. */
export function t(en: string, v: Record<string, string | number> = {}): string {
  return words(lang() === "km" ? KM[en] ?? en : en).replace(/\{(\w+)\}/g, (all, k: string) => (k in v ? String(v[k]) : all));
}
/** Marks a text in a list; it is translated where it is shown (test/i18n.test.ts looks for it). */
export const T = (en: string): string => en;
/** "1 line" or "{n} lines". */
export const many = (n: number, one: string, more: string): string => t(n === 1 ? one : more, { n });

let said: { find: RegExp; names: string[]; km: string }[] | null = null;
/** Messages of the main process: every sentence that is known is shown in the user's language. `{name}` in the list stands for any text. */
export function tSaid(message: string): string {
  if (lang() !== "km") return words(message);
  said ??= Object.entries(KM_SAID).map(([en, km]) => { const names: string[] = [], find = new RegExp(en.replace(/[.*+?^$()|[\]\\]/g, "\\$&").replace(/\{(\w+)\}/g, (_, n: string) => { names.push(n); return "(.+?)"; }), "g"); return { find, names, km }; });
  return said.reduce((m, s) => m.replace(s.find, (...a: string[]) => s.km.replace(/\{(\w+)\}/g, (_, n: string) => t(a[s.names.indexOf(n) + 1]))), message);
}

/** Shows the page's fixed texts in this language: `data-t` = the text, `data-tt` = the title (its value is the English one). */
export function applyLang(l: Lang = lang()): void {
  localStorage.setItem("lang", l);
  document.documentElement.lang = l;
  document.querySelectorAll<HTMLElement>("[data-t]").forEach(x => { x.dataset.t ||= x.textContent!.trim(); x.textContent = t(x.dataset.t); });
  document.querySelectorAll<HTMLElement>("[data-tt]").forEach(x => { x.title = t(x.dataset.tt!); });
  document.querySelectorAll<HTMLElement>("[data-lang]").forEach(b => b.classList.toggle("on", b.dataset.lang === l));
  window.dispatchEvent(new Event("lang"));
}
