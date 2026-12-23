// Shared UI kit: icons, toasts with friendly fixes, confirm dialog, empty states, drag-and-drop,
// theme (light/dark) and Simple/Pro mode, keyboard-shortcut help.
import type { Api } from "../preload/preload";
import {
  ArrowRight, AudioLines, BookOpen, Bot, CalendarDays, Captions, ChartColumn, Check, ChevronLeft, ChevronRight, CircleCheck, CircleHelp, CircleX, Clapperboard,
  Clock, Copy, Disc3, Download, Eye, Film, Flame, FolderOpen, Globe, House, Image, Info, Keyboard, KeyRound, Languages, Layers, Lightbulb, Link, ListChecks,
  LogIn, Mic, Monitor, Moon, Music, Package, Palette, PartyPopper, Pause, Play, Plus, RefreshCw, Rocket, ScrollText, Scissors, Search, Send, Settings,
  ShieldCheck, SlidersHorizontal, Smartphone, Sparkles, Sun, Target, Trash2, TrendingUp, TriangleAlert, Type, Upload, WandSparkles, X, Zap,
  type IconNode,
} from "lucide";

const api = (window as unknown as { api: Api }).api;
export const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
export const esc = (s: unknown) => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!));
export const errMsg = (e: unknown) => String((e as Error)?.message ?? e).replace(/^Error invoking remote method '[^']+': (Error: )?/, "");

// ------------------------------------------------------------ icons (Lucide, ISC license)
const ICONS: Record<string, IconNode> = {
  "arrow-right": ArrowRight, audio: AudioLines, book: BookOpen, bot: Bot, calendar: CalendarDays, captions: Captions, chart: ChartColumn, check: Check,
  "chevron-left": ChevronLeft, "chevron-right": ChevronRight, ok: CircleCheck, help: CircleHelp, fail: CircleX, clapper: Clapperboard, clock: Clock, copy: Copy,
  disc: Disc3, download: Download, eye: Eye, film: Film, flame: Flame, folder: FolderOpen, globe: Globe, home: House, image: Image, info: Info, keyboard: Keyboard,
  key: KeyRound, languages: Languages, layers: Layers, bulb: Lightbulb, link: Link, list: ListChecks, login: LogIn, mic: Mic, monitor: Monitor, moon: Moon,
  music: Music, package: Package, palette: Palette, party: PartyPopper, pause: Pause, play: Play, plus: Plus, refresh: RefreshCw, rocket: Rocket, log: ScrollText,
  scissors: Scissors, search: Search, send: Send, settings: Settings, shield: ShieldCheck, sliders: SlidersHorizontal, phone: Smartphone, sparkles: Sparkles,
  sun: Sun, target: Target, trash: Trash2, trending: TrendingUp, warn: TriangleAlert, type: Type, upload: Upload, wand: WandSparkles, x: X, zap: Zap,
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
}
// icons in HTML added later (innerHTML) are filled in automatically
new MutationObserver(ms => { for (const m of ms) for (const n of m.addedNodes) if (n instanceof HTMLElement) { if (n.matches("i[data-icon]")) hydrateIcons(n.parentElement ?? document); else if (n.querySelector("i[data-icon]")) hydrateIcons(n); } })
  .observe(document.documentElement, { childList: true, subtree: true });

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
  if (scrollTo) setTimeout(() => document.querySelector(scrollTo)?.scrollIntoView({ behavior: "smooth", block: "start" }), 50);
}
const toSettings = { label: "Open Settings → Connections", run: () => openTab("settings", ".conns") };

/** How to fix common problems, in plain words. */
export function fixFor(msg: string): { hint?: string; action?: Action } {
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
      <div class="mfoot"><button id="askNo">${esc(o.cancel ?? "Cancel")}</button><button id="askOk" class="${o.danger ? "danger" : "primary"}">${esc(o.ok ?? "OK")}</button></div></div>`;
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

// ------------------------------------------------------------ theme + Simple/Pro mode (saved on this computer)
type Theme = "dark" | "light";
export function applyTheme(t?: Theme) {
  const saved = (localStorage.getItem("theme") as Theme | null) ?? "dark";   // dark by default (video apps), switch any time
  const th = t ?? saved;
  document.documentElement.dataset.theme = th;
  localStorage.setItem("theme", th);
  const b = document.getElementById("themeBtn");
  if (b) { b.innerHTML = icon(th === "dark" ? "sun" : "moon"); b.title = th === "dark" ? "Light mode" : "Dark mode"; }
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
  ["Lyrics timing (tap to sync)", [["Space", "This line starts now"], ["Backspace", "Back one line"], ["Esc", "Stop"]]],
];
export function showShortcuts() {
  if (document.getElementById("kbd")) return;
  const d = document.createElement("div");
  d.className = "modal-back"; d.id = "kbd";
  d.innerHTML = `<div class="modal" role="dialog" aria-modal="true"><div class="mhead"><h3>${icon("keyboard")} Keyboard shortcuts</h3><button class="ghost icon" id="kbdX">${icon("x")}</button></div>
    <div class="kbdgrid">${SHORTCUTS.map(([g, rows]) => `<div><h4>${g}</h4>${rows.map(([k, v]) => `<div class="krow"><span>${v}</span><span>${k.split(" ").map(x => (/^[+/…]$/.test(x) ? ` ${x} ` : `<kbd>${esc(x)}</kbd>`)).join("")}</span></div>`).join("")}</div>`).join("")}</div></div>`;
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
  if (e.ctrlKey && !e.shiftKey && !e.altKey && /^[1-9]$/.test(e.key) && !typing(e.target)) {
    const tabs = [...document.querySelectorAll<HTMLButtonElement>(".nav .tab")];
    tabs[Number(e.key) - 1]?.click(); e.preventDefault();
  }
});
