// Shared UI kit: icons, toasts with friendly fixes, confirm dialog, empty states, drag-and-drop,
// theme (light/dark) and Simple/Pro mode, keyboard-shortcut help.
import type { Api } from "../preload/preload";
import type { EarModel, SpeechModelId } from "../shared/dub";
import { sentence } from "../shared/errors";
import { cmd, T, t, words } from "./i18n";
import {
  ArrowRight, AudioLines, BookOpen, Bot, CalendarDays, Captions, ChartColumn, Check, ChevronDown, ChevronLeft, ChevronRight, ChevronUp, CircleCheck, CircleHelp, CircleX, Clapperboard,
  Clock, Copy, Crop, Disc3, Download, Ear, Ellipsis, Eye, FastForward, Film, Flame, FolderOpen, Globe, House, Image, Info, Keyboard, KeyRound, Languages, Layers, Lightbulb, Link, ListChecks,
  LogIn, Mic, Monitor, Moon, Music, Package, Palette, Paperclip, PartyPopper, Pause, Play, Plus, Redo2, RefreshCw, Rewind, Rocket, Save, ScrollText, Scissors, Search, Send, Settings,
  ShieldCheck, SkipBack, SlidersHorizontal, Smartphone, Sparkles, Square, Sun, Target, Trash2, TrendingUp, TriangleAlert, Type, Undo2, Upload, UsersRound, Volume2, WandSparkles, X, Zap,
  type IconNode,
} from "lucide";

const api = (window as unknown as { api: Api }).api;
export const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
export const esc = (s: unknown) => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!));
export const errMsg = (e: unknown) => sentence(String((e as Error)?.message ?? e).replace(/^Error invoking remote method '[^']+': (Error: )?/, ""));

/** A file on this computer as a link for <video>, <img> and <audio>. `fresh`: load it again although the name is the same. */
export const fileUrl = (p?: string | null, fresh = false) => (p ? "file:///" + encodeURI(p.replace(/\\/g, "/").replace(/^\//, "")).replace(/#/g, "%23").replace(/\?/g, "%3F") + (fresh ? `?v=${Date.now() % 1e7}` : "") : "");
export const fmtNum = (n: number) => (n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 1e3 ? `${(n / 1e3).toFixed(1)}K` : String(Math.round(n)));
export const mmss = (t: number) => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, "0")}`;
export async function copyText(text: string, b?: HTMLElement) {
  try { await navigator.clipboard.writeText(text); }
  catch { const t = document.createElement("textarea"); t.value = text; document.body.append(t); t.select(); document.execCommand("copy"); t.remove(); }
  if (b) flash(b, t("Copied"));
}
const looks = new WeakMap<HTMLElement, { html: string; end: number }>();
/** A button says something for a moment ("Saved") and then looks as before, with its icon, also after several quick clicks. */
export function flash(b: HTMLElement, text = t("Saved")) {
  const x = looks.get(b) ?? { html: b.innerHTML, end: 0 }; clearTimeout(x.end); looks.set(b, x);
  b.innerHTML = icon("check") + (b.textContent!.trim() ? ` ${esc(text)}` : "");          // a button that is only an icon stays small
  x.end = window.setTimeout(() => { looks.delete(b); b.innerHTML = x.html; }, 1300);
}

/** The microphone, or null when there is none or the user did not allow it. (A Mac asks the user the first time; only the main process can start that question.) */
export async function microphone(): Promise<MediaStream | null> {
  if (!(await api.microphone().catch(() => true))) return null;
  return navigator.mediaDevices.getUserMedia({ audio: true }).catch(() => null);
}

// ------------------------------------------------------------ icons (Lucide, ISC license)
const ICONS: Record<string, IconNode> = {
  "arrow-right": ArrowRight, audio: AudioLines, book: BookOpen, bot: Bot, calendar: CalendarDays, captions: Captions, chart: ChartColumn, check: Check,
  "chevron-left": ChevronLeft, "chevron-right": ChevronRight, ok: CircleCheck, help: CircleHelp, fail: CircleX, clapper: Clapperboard, clock: Clock, copy: Copy, crop: Crop,
  disc: Disc3, download: Download, ear: Ear, eye: Eye, film: Film, flame: Flame, folder: FolderOpen, globe: Globe, home: House, image: Image, info: Info, keyboard: Keyboard,
  key: KeyRound, languages: Languages, layers: Layers, bulb: Lightbulb, link: Link, list: ListChecks, login: LogIn, mic: Mic, monitor: Monitor, moon: Moon, more: Ellipsis,
  music: Music, package: Package, palette: Palette, clip: Paperclip, party: PartyPopper, pause: Pause, play: Play, plus: Plus, redo: Redo2, refresh: RefreshCw, rocket: Rocket, log: ScrollText,
  up: ChevronUp, down: ChevronDown, back: Rewind, forward: FastForward, save: Save, scissors: Scissors, search: Search, send: Send, settings: Settings, shield: ShieldCheck, sliders: SlidersHorizontal, phone: Smartphone, sparkles: Sparkles, start: SkipBack, stop: Square,
  sun: Sun, target: Target, trash: Trash2, trending: TrendingUp, warn: TriangleAlert, type: Type, undo: Undo2, upload: Upload, users: UsersRound, volume: Volume2, wand: WandSparkles, x: X, zap: Zap,
};
/** SVG markup of an icon, for HTML strings. */
export function icon(name: string, cls = ""): string {
  const node = ICONS[name];
  if (!node) return "";
  const inner = node.map(([tag, attrs]) => `<${tag} ${Object.entries(attrs).map(([k, v]) => `${k}="${v}"`).join(" ")}/>`).join("");
  return `<svg class="ic ${cls}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${inner}</svg>`;
}
/** Replaces <i data-icon="name"></i> placeholders inside `root` with SVG icons. */
export function hydrateIcons(root: ParentNode = document) {
  root.querySelectorAll<HTMLElement>("i[data-icon]").forEach(i => { i.outerHTML = icon(i.dataset.icon!, i.className); });
  ownIcons(root);
}
/** Every system draws emoji in its own way: a Mac makes blue squares of some, and yellow ones vanish on a yellow button. So buttons and headings show the app's own icon instead. */
const EMOJI: Record<string, string> = {
  "✨": "wand", "➕": "plus", "＋": "plus", "▶": "play", "⏸": "pause", "■": "stop", "⏪": "back", "⏩": "forward", "▲": "up", "▼": "down", "✕": "x", "✅": "check", "📂": "folder", "🗑": "trash", "💾": "save", "🎧": "ear", "⌨": "keyboard",
  "📱": "phone", "🖥": "monitor", "🎬": "clapper", "🖼": "image", "🎞": "film", "🎤": "mic", "✂": "scissors", "🚀": "rocket", "👁": "eye", "📥": "download", "⬆": "upload", "💬": "captions", "🎵": "music", "♪": "music", "🎛": "sliders", "🤖": "bot",
  "⚙": "settings", "💡": "bulb", "📦": "package", "🗓": "calendar", "📊": "chart", "🎨": "palette", "🔎": "search", "↻": "refresh", "📝": "type", "🌍": "globe", "🛡": "shield", "📀": "disc", "🔌": "link", "📮": "send", "📋": "copy",
};
const LEAD = new RegExp(`^\\s*(${Object.keys(EMOJI).join("|")})\\uFE0F?\\s*`, "u"), HEADS = "button, legend, h2, h3, h4, summary";
function ownIcons(root: ParentNode) {
  for (const x of [...(root instanceof HTMLElement && root.matches(HEADS) ? [root] : []), ...root.querySelectorAll<HTMLElement>(HEADS)]) {
    const n = [...x.childNodes].find(c => c.nodeType !== 3 || c.textContent!.trim()), m = n?.nodeType === 3 ? LEAD.exec(n.textContent!) : null;
    if (m) { n!.textContent = n!.textContent!.slice(m[0].length); x.insertAdjacentHTML("afterbegin", icon(EMOJI[m[1]])); }
  }
}
// icons in HTML added later (innerHTML) are filled in automatically
new MutationObserver(ms => {
  for (const m of ms) for (const n of m.addedNodes) {
    if (n instanceof HTMLElement) { hydrateIcons(n.matches("i[data-icon]") ? n.parentElement ?? document : n); }
    else if (n.nodeType === 3 && m.target instanceof HTMLElement && m.target.matches(HEADS)) ownIcons(m.target);
  }
}).observe(document.documentElement, { childList: true, subtree: true });

/** A text that is cut off ("Bamboo house, one we…") shows all of it as a tip. */
document.addEventListener("pointerover", e => {
  const x = e.target;
  if (!(x instanceof HTMLElement) || x.closest("[title]")) return;
  if (x.scrollWidth > x.clientWidth + 1 && getComputedStyle(x).textOverflow === "ellipsis") x.title = (x.textContent ?? "").trim();
});

// ------------------------------------------------------------ toasts + friendly errors
type Kind = "ok" | "info" | "warn" | "error";
interface Action { label: string; run: () => void }
function toastBox() {
  let b = document.getElementById("toasts");
  if (!b) { b = document.createElement("div"); b.id = "toasts"; b.setAttribute("role", "status"); document.body.append(b); }
  return b;
}
export function toast(message: string, kind: Kind = "ok", o: { title?: string; hint?: string; action?: Action; ms?: number } = {}) {
  const t = document.createElement("div");
  t.className = `toast ${kind}`;
  t.innerHTML = `${icon(kind === "ok" ? "ok" : kind === "error" ? "fail" : kind === "warn" ? "warn" : "info", "ti")}
    <div class="tb">${o.title ? `<b>${esc(o.title)}</b>` : ""}<div>${esc(message)}</div>${o.hint ? `<div class="th">${icon("bulb")} ${esc(o.hint)}</div>` : ""}
    ${o.action ? `<button class="tact">${esc(o.action.label)}</button>` : ""}</div><button class="tx" title="Close">${icon("x")}</button>`;
  const close = () => { t.classList.add("out"); setTimeout(() => t.remove(), 200); };
  t.querySelector<HTMLButtonElement>(".tx")!.onclick = close;
  if (o.action) t.querySelector<HTMLButtonElement>(".tact")!.onclick = () => { o.action!.run(); close(); };
  toastBox().append(t);
  if (kind === "error") ((window as unknown as { __uiErrors: string[] }).__uiErrors ??= []).push(`${o.title ?? ""}: ${message}`);
  const ms = o.ms ?? (kind === "error" ? 0 : kind === "warn" ? 9000 : 4500);
  if (ms) setTimeout(close, ms);
  return t;
}

export function openTab(tab: string, scrollTo?: string) {
  document.querySelector<HTMLButtonElement>(`.tab[data-tab="${tab}"]`)?.click();
  if (scrollTo) setTimeout(() => document.querySelector(`#tab-${tab} :is(${scrollTo})`)?.scrollIntoView({ behavior: "smooth", block: "start" }), 50);          // only on this page: other pages can have the same class
}
const toSettings = { label: "Open Settings → Connections", run: () => openTab("settings", ".conns") };

/** How to fix common problems, in plain words. */
export function fixFor(msg: string): { hint?: string; action?: Action } {
  if (/(does not accept|refuses) this .*key/i.test(msg)) return { hint: "Paste the new key in Settings → Connections and press Test.", action: toSettings };
  if (/quota/i.test(msg)) return { hint: "The free daily YouTube quota is used up. It resets at midnight Pacific time (about 3 PM in Cambodia)." };
  if (/(api key|no .*key|add (a|your) .*key|key in settings|needs a gemini or claude key)/i.test(msg)) return { hint: "Add the key once in Settings → Connections and press Test.", action: toSettings };
  if (/(401|403|unauthori[sz]ed|expired|invalid.*(key|token)|permission)/i.test(msg)) return { hint: "The key or token may be wrong or expired. Replace it in Settings → Connections.", action: toSettings };
  if (/(fetch failed|network|enotfound|econn|timed? ?out|socket|offline)/i.test(msg)) return { hint: "Check your internet connection (or VPN) and try again." };
  if (/flow window|sign in|signed in/i.test(msg)) return { hint: "Open the Flow account page and sign in with your Google account.", action: { label: "Open Flow account", run: () => openTab("flow") } };
  if (/ffmpeg|invalid data|moov atom/i.test(msg)) return { hint: "The video tool could not read a file. Try another file, or render again." };
  if (/no space|enospc/i.test(msg)) return { hint: "The disk is full. Free some space and try again." };
  return {};
}
/** Error toast with a fix (never a blocking popup). */
export function showError(label: string, e: unknown) {
  const m = errMsg(e);
  if (/stopped|cancelled|aborted/i.test(m)) return;
  const f = fixFor(m);
  toast(m, "error", { title: label, hint: f.hint, action: f.action });
}
/** Runs a task; errors become friendly toasts. */
export async function attempt<T>(label: string, fn: () => Promise<T>): Promise<T | undefined> {
  try { return await fn(); } catch (e) { showError(label, e); return undefined; }
}

// ------------------------------------------------------------ dialogs
/** Confirm dialog (Promise). `danger` makes the OK button red. */
export function ask(title: string, body = "", o: { ok?: string; cancel?: string; danger?: boolean } = {}): Promise<boolean> {
  return new Promise(resolve => {
    const d = document.createElement("div");
    d.className = "modal-back";
    d.innerHTML = `<div class="modal sm" role="dialog" aria-modal="true"><h3>${esc(title)}</h3>${body ? `<p class="mbody">${esc(body).replace(/\n/g, "<br>")}</p>` : ""}
      <div class="mfoot"><button id="askNo">${esc(o.cancel ?? t("Cancel"))}</button><button id="askOk" class="${o.danger ? "danger" : "primary"}">${esc(o.ok ?? t("OK"))}</button></div></div>`;
    const done = (v: boolean) => { d.remove(); document.removeEventListener("keydown", key, true); resolve(v); };
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") { e.stopPropagation(); done(false); } if (e.key === "Enter") { e.stopPropagation(); done(true); } };
    d.querySelector<HTMLButtonElement>("#askNo")!.onclick = () => done(false);
    d.querySelector<HTMLButtonElement>("#askOk")!.onclick = () => done(true);
    d.addEventListener("mousedown", e => { if (e.target === d) done(false); });
    document.addEventListener("keydown", key, true);
    document.body.append(d);
    d.querySelector<HTMLButtonElement>("#askOk")!.focus();
  });
}

/** Questions about the project that is open on a page. When another project was opened before the answer, the answer is no: it was not meant for that one. */
export const askAbout = (open: () => string | undefined) => async (...q: Parameters<typeof ask>): Promise<boolean> => { const id = open(); return (await ask(...q)) && open() === id; };

/** Window over the page. Closes with Esc, or a click beside it (`stay`: only with its own buttons). A field that is still being edited is saved first. */
export function modal(html: string, cls = "", onClose?: () => void, stay = false): { el: HTMLElement; close: () => void } {
  const back = document.createElement("div");
  back.className = "modal-back";
  back.innerHTML = `<div class="modal ${cls}" role="dialog" aria-modal="true">${html}</div>`;
  const close = () => { (document.activeElement as HTMLElement | null)?.blur(); back.remove(); document.removeEventListener("keydown", key, true); onClose?.(); };
  const key = (e: KeyboardEvent) => { if (e.key === "Escape" && [...document.querySelectorAll(".modal-back")].pop() === back) { e.stopPropagation(); if (!stay) close(); } };
  back.addEventListener("mousedown", e => { if (e.target === back && !stay) close(); });
  document.addEventListener("keydown", key, true);
  document.body.append(back);
  return { el: back.firstElementChild as HTMLElement, close };
}

export interface MenuItem { label: string; icon?: string; off?: boolean; run: () => void }
/** Small menu at a button (null = a line between two parts). It closes with a click beside it, Esc, or when something scrolls. */
export function menu(at: HTMLElement, items: (MenuItem | null)[]): void {
  document.querySelector(".menu")?.remove();
  const m = document.createElement("div"), list = items.filter((x, i) => x || (items.slice(0, i).some(Boolean) && items.slice(i + 1).some(Boolean) && items[i - 1])), r = at.getBoundingClientRect();
  m.className = "menu"; m.setAttribute("role", "menu");
  m.innerHTML = list.map((x, i) => (x ? `<button role="menuitem" data-i="${i}" ${x.off ? "disabled" : ""}>${icon(x.icon ?? "")}<span>${esc(x.label)}</span></button>` : "<hr />")).join("");
  const close = () => { m.remove(); for (const e of ["pointerdown", "keydown", "scroll", "resize"]) window.removeEventListener(e, away, true); };
  const born = performance.now(), away = (e: Event) => { if (e.type === "scroll" && performance.now() - born < 150) return;          // the end of a movement that began before the menu
    if (e.type === "keydown" && (e as KeyboardEvent).key !== "Escape") return; if (e.type !== "keydown" && m.contains(e.target as Node)) return; if (e.type === "keydown") e.stopPropagation(); close(); };
  m.addEventListener("click", e => { const b = (e.target as HTMLElement).closest<HTMLButtonElement>("button"); if (b && !b.disabled) { close(); list[Number(b.dataset.i)]!.run(); } });
  document.body.append(m);
  const w = m.offsetWidth, h = m.offsetHeight;
  m.style.left = `${Math.max(8, Math.min(innerWidth - w - 8, r.right - w))}px`;
  m.style.top = `${r.bottom + 4 + h > innerHeight - 8 ? Math.max(8, r.top - h - 4) : r.bottom + 4}px`;
  for (const e of ["pointerdown", "keydown", "scroll", "resize"]) window.addEventListener(e, away, true);
}

// Pages are drawn as HTML text. `redraw` changes only what is different, so a click, the cursor, typed text, scroll places and playing videos are not lost.
const mark = (n: Node) => (n instanceof Element ? `${n.nodeName}|${n.id || ["k", "v", "pick", "clip", "j", "src"].map(k => (n as HTMLElement).dataset?.[k]).find(Boolean) || n.classList[0] || ""}` : n.nodeName);
function same(from: Element, to: Element) {
  const i = from as HTMLInputElement, field = /^(INPUT|TEXTAREA)$/.test(from.nodeName), list = from.nodeName === "SELECT", first = (s: Element) => { const o = [...(s as HTMLSelectElement).options]; return (o.find(x => x.defaultSelected) ?? o[0])?.value ?? ""; };
  const shown = (e: Element) => (field ? (e as HTMLInputElement).defaultValue : list ? first(e) : ""), was = shown(from), now = shown(to), has = i.value;          // what the page showed first, what it shows next (read before `children` moves the parts of `to`), and what is in the field now
  if (!from.classList.contains("busy")) {
    for (const x of [...to.attributes]) if (from.getAttribute(x.name) !== x.value) from.setAttribute(x.name, x.value);
    for (const x of [...from.attributes]) if (!to.hasAttribute(x.name) && !(x.name === "open" && from.nodeName === "DETAILS")) from.removeAttribute(x.name);
  }
  children(from, to);
  if (list) i.value = now !== was ? now : has;
  if (!field) return;
  if (/^(checkbox|radio)$/.test(i.type)) i.checked = to.hasAttribute("checked");
  else if (now !== was) i.value = now;          // the same as before: what the user has typed since then stays
}
function children(from: Node, to: Node) {
  let old = from.firstChild;
  const list = [...to.childNodes], marks = list.map(mark);
  list.forEach((next, n) => {
    let hit = old;
    while (hit && mark(hit) !== marks[n] && (hit.nodeType !== 1 || !marks.includes(mark(hit), n + 1))) hit = hit.nextSibling;      // parts that are gone are jumped over
    if (!hit || mark(hit) !== marks[n]) { from.insertBefore(next, old); return; }
    while (old !== hit) { const gone = old!; old = gone.nextSibling; gone.remove(); }
    old = hit.nextSibling;
    if (hit instanceof Element) same(hit, next as Element); else if (hit.nodeValue !== next.nodeValue) hit.nodeValue = next.nodeValue;
  });
  while (old) { const gone: ChildNode = old; old = gone.nextSibling; gone.remove(); }
}
/** Draws a part of the page again. */
export function redraw(el: HTMLElement, html: string) {
  const a = document.activeElement as HTMLElement | null, k = a && el.contains(a) ? a.dataset.k : undefined, t = document.createElement("template");
  t.innerHTML = html; hydrateIcons(t.content);          // first the icons: the page has them already, so nothing is different
  children(el, t.content);
  if (k && !a!.isConnected) el.querySelector<HTMLElement>(`[data-k="${CSS.escape(k)}"]`)?.focus();
}
/** Call it when the app has taken over what is typed in a field: the next `redraw` shows the app's own value again (for example 180 after 500 was typed). */
export const taken = (t: HTMLInputElement) => { if (!/^(checkbox|radio)$/.test(t.type) && t.nodeName !== "SELECT") t.defaultValue = t.value; };

/** Captions without a key: the app listens on this computer. It asks before it downloads the model for it. False = the user does not want that. */
export async function ears(needs?: EarModel): Promise<boolean> {
  const key = (await api.getSettings()).ai.hasGeminiKey, m = needs ?? (key ? null : await api.dub.ear());
  if (!m?.mb) return true;
  if (!(await ask("Let the app listen on this computer?", words(`${key ? "Gemini is busy right now. " : ""}This works without a key. The app downloads a free speech model once (${m.name}, ${m.mb} MB). After that it also works without internet.`), { ok: `Download ${m.mb} MB` }))) return false;
  await getModel(m.id, "Getting the speech model"); return true;
}
/** An AI voice without a key: the user reads what the free voices are and how they may be used, then they are downloaded once. */
export async function freeVoices(): Promise<boolean> {
  const m = (await api.dub.state()).models.find(x => x.id === "voices")!; if (m.ready) return true;
  if (!(await ask("Get the free voices?", words(`10 voices for 17 languages (not Khmer): ${m.mb} MB, only once. They work without internet and without a key.\n\nYou may use them in videos that earn money too. Their license (OpenRAIL-M) has rules: write in the post that the voices are made with AI, and never use them to cheat people or to copy a real person.`), { ok: `Download ${m.mb} MB` }))) return false;
  await getModel(m.id, "Getting the free voices"); return true;
}
async function getModel(id: SpeechModelId, title: string) {
  const note = toast("0 %", "info", { title, ms: 3_600_000 }), at = note.querySelector(".tb > div")!;
  watching ||= (api.dub.onModel(p => { if (now && p.id === now.id) now.at.textContent = p.what === "download" ? `${Math.round(p.share * 100)} %` : "Unpacking…"; }), true); now = { id, at };
  try { await api.dub.getModel(id); } finally { now = null; note.remove(); }
}
let watching = false, now: { id: string; at: Element } | null = null;

// ------------------------------------------------------------ empty states
export function emptyState(ic: string, title: string, text: string, button = ""): string {
  return `<div class="empty"><div class="eico">${icon(ic)}</div><h3>${esc(title)}</h3><p>${text}</p>${button}</div>`;
}

// ------------------------------------------------------------ drag and drop of files from the computer
/** Makes `el` accept dropped files with these extensions; calls `onFiles` with their paths. */
export function dropFiles(el: HTMLElement, exts: string[], onFiles: (paths: string[]) => void, what = "files") {
  let depth = 0;
  const ok = (e: DragEvent) => [...(e.dataTransfer?.types ?? [])].includes("Files");
  el.addEventListener("dragenter", e => { if (!ok(e)) return; e.preventDefault(); depth++; el.classList.add("dropping"); el.dataset.dropWhat = what; });
  el.addEventListener("dragover", e => { if (ok(e)) e.preventDefault(); });
  el.addEventListener("dragleave", () => { if (--depth <= 0) { depth = 0; el.classList.remove("dropping"); } });
  el.addEventListener("drop", e => {
    if (!ok(e)) return;
    e.preventDefault(); e.stopPropagation(); depth = 0; el.classList.remove("dropping");
    const files = [...(e.dataTransfer?.files ?? [])].map(f => api.pathForFile(f)).filter(Boolean);
    const good = files.filter(p => exts.includes(p.split(".").pop()!.toLowerCase()));
    if (!good.length) { toast(`Drop ${what} here (${exts.map(x => "." + x).join(", ")}).`, "warn"); return; }
    onFiles(good);
  });
}
export const VIDEO_EXT = ["mp4", "mov", "webm", "mkv", "m4v"];
export const AUDIO_EXT = ["mp3", "wav", "m4a", "flac", "ogg", "aac"];
export const IMAGE_EXT = ["png", "jpg", "jpeg", "webp"];
/** Pictures that can be used inside a video (the AI services take only the ones above). */
export const VIDEO_IMAGE_EXT = [...IMAGE_EXT, "gif", "bmp", "jfif", "avif"];

// ------------------------------------------------------------ theme + Simple/Pro mode (saved on this computer)
type Theme = "dark" | "light";
export function applyTheme(to?: Theme) {
  const saved = (localStorage.getItem("theme") as Theme | null) ?? "dark";   // dark by default (video apps), switch any time
  const th = to ?? saved;
  document.documentElement.dataset.theme = th;
  localStorage.setItem("theme", th);
  const b = document.getElementById("themeBtn");
  if (b) { b.innerHTML = icon(th === "dark" ? "sun" : "moon"); b.dataset.tt = th === "dark" ? T("Light mode") : T("Dark mode"); b.title = t(b.dataset.tt); }
}
export type Mode = "simple" | "pro";
export const mode = (): Mode => (localStorage.getItem("mode") as Mode | null) ?? "simple";
export function applyMode(m: Mode = mode()) {
  localStorage.setItem("mode", m);
  document.body.classList.toggle("simple", m === "simple");
  document.querySelectorAll<HTMLButtonElement>("[data-mode]").forEach(b => b.classList.toggle("on", b.dataset.mode === m));
}

// ------------------------------------------------------------ keyboard shortcuts help (press ?)
const SHORTCUTS: [string, [string, string][]][] = [
  ["Everywhere", [["?", "Show this help"], ["Ctrl + 1 … 9", "Go to a page in the menu"], ["Esc", "Close a window"]]],
  ["Video Editor", [["Space", "Play / pause"], ["S", "Split at the playhead"], ["Delete", "Delete the selected clip / text"], ["Ctrl + Z / Ctrl + Y", "Undo / redo"],
    ["Ctrl + D", "Duplicate"], ["← / →", "Back / forward one frame"], ["Shift + ← / →", "Back / forward 1 second"], ["Home / End", "Go to the start / end"], ["Ctrl + Enter", "Send to Claude (in the Claude box)"]]],
  ["Dubbing", [["Space", "Play / pause"], ["← / →", "Back / forward 1 second"], ["Shift + ← / →", "Back / forward 5 seconds"], ["↑ / ↓", "The line before / after"], ["Enter", "In a text: save it and go to the next line"], ["Ctrl + Enter", "In a text: make this voice and hear it"], ["Ctrl + Z / Ctrl + Y", "Undo / redo"], ["Delete", "Delete the selected lines"]]],
  ["Lyrics timing (tap to sync)", [["Space", "This line starts now"], ["Backspace", "Back one line"], ["Esc", "Stop"]]],
];
export function showShortcuts() {
  if (document.getElementById("kbd")) return;
  const d = document.createElement("div");
  d.className = "modal-back"; d.id = "kbd";
  d.innerHTML = `<div class="modal" role="dialog" aria-modal="true"><div class="mhead"><h3>${icon("keyboard")} Keyboard shortcuts</h3><button class="ghost icon" id="kbdX">${icon("x")}</button></div>
    <div class="kbdgrid">${SHORTCUTS.map(([g, rows]) => `<div><h4>${g}</h4>${rows.map(([k, v]) => `<div class="krow"><span>${v}</span><span>${words(k).split(" ").map(x => (/^[+/…]$/.test(x) ? ` ${x} ` : `<kbd>${esc(x)}</kbd>`)).join("")}</span></div>`).join("")}</div>`).join("")}</div></div>`;
  const close = () => { d.remove(); document.removeEventListener("keydown", key, true); };
  const key = (e: KeyboardEvent) => { if (e.key === "Escape" || e.key === "?") { e.preventDefault(); e.stopPropagation(); close(); } };
  d.querySelector<HTMLButtonElement>("#kbdX")!.onclick = close;
  d.addEventListener("mousedown", e => { if (e.target === d) close(); });
  document.addEventListener("keydown", key, true);
  document.body.append(d);
}
const typing = (t: EventTarget | null) => !!t && /^(INPUT|TEXTAREA|SELECT)$/.test((t as HTMLElement).tagName);
document.addEventListener("keydown", e => {
  if (e.key === "?" && !typing(e.target) && !document.querySelector(".modal-back")) { e.preventDefault(); showShortcuts(); }
  if (cmd(e) && !e.shiftKey && !e.altKey && /^[1-9]$/.test(e.key) && !typing(e.target)) {
    const tabs = [...document.querySelectorAll<HTMLButtonElement>(".nav .tab")];
    tabs[Number(e.key) - 1]?.click(); e.preventDefault();
  }
});
