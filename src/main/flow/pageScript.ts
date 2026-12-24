// Code that runs next to the Flow page, in the browser. It only reads the page; clicks and typing are done with real mouse and key events (driver.ts).
// Keep it free of imports: it is sent as text (Function.prototype.toString()).
import type { FlowMap, Rules } from "./selectors";

export interface Tile { id: string; state: "working" | "failed" | "done"; kind: "video" | "image" | ""; title: string; video: string; picture: string; says: string }
export interface Look { url: string; load: string; has: Record<string, number>; notice: string; tiles: Tile[] }
/** The middle of an element. `cover`: something else lies on top of it. */
export interface Point { x: number; y: number; cover: string }
export interface Option { on: boolean; words: string }
export interface Slider { value: number; min: number; max: number }

/* eslint-disable */
function install(): void {
  const w = window as any;
  if (w.__cls) return;
  const load = Math.random().toString(36).slice(2, 10), ids = new WeakMap<Element, string>();
  let count = 0;
  const ICON = "mat-icon, .google-symbols, .material-icons, .material-symbols-outlined";

  const shown = (el: Element): boolean => {
    const r = el.getBoundingClientRect(), st = getComputedStyle(el);
    return r.width > 2 && r.height > 2 && st.visibility !== "hidden" && st.display !== "none" && st.opacity !== "0";
  };
  const off = (el: Element): boolean => (el as HTMLButtonElement).disabled === true || el.getAttribute("aria-disabled") === "true";
  const icons = (el: Element): string[] => (el.matches(ICON) ? [el] : []).concat(Array.from(el.querySelectorAll(ICON))).map(i => (i.textContent || "").trim());
  /** what a person reads: without the names of the icons */
  const words = (el: Element): string => { const c = el.cloneNode(true) as Element; c.querySelectorAll(ICON).forEach(i => i.remove()); return (c.textContent || "").replace(/\s+/g, " ").trim(); };
  const name = (el: Element): string => el.tagName.toLowerCase() + (el.getAttribute("class") ? "." + el.getAttribute("class")!.trim().split(/\s+/).slice(0, 2).join(".") : "");

  function all(rules: any[]): Element[] {
    for (const r of rules) {
      const re = r.text ? new RegExp(r.text, "i") : null;
      const out = Array.from(document.querySelectorAll(r.css || "button, [role='button'], a")).filter(e =>
        shown(e) && (!r.not || !e.closest(r.not)) && (!r.enabled || !off(e)) && (!r.icon || icons(e).some(i => r.icon.includes(i))) && (!re || re.test(words(e))));
      if (out.length) return out;
    }
    return [];
  }

  function point(rules: any[]): any {
    const el = all(rules).filter(e => !off(e))[0];
    if (!el) return null;
    let r = el.getBoundingClientRect();
    if (r.top < 0 || r.left < 0 || r.bottom > innerHeight || r.right > innerWidth) { el.scrollIntoView({ block: "center", inline: "center" }); r = el.getBoundingClientRect(); }
    const x = r.left + r.width / 2, y = r.top + r.height / 2, top = document.elementFromPoint(x, y);
    return { x, y, cover: top && !el.contains(top) && !top.contains(el) ? name(top) : "" };
  }

  function option(rules: any[]): any {
    const el = all(rules)[0];
    return el ? { on: ["aria-checked", "aria-pressed", "aria-selected"].some(a => el.getAttribute(a) === "true"), words: words(el) } : null;
  }

  function value(rules: any[]): string {
    const el = all(rules)[0] as any;
    return el ? String(el.value ?? el.innerText ?? "") : "";
  }
  function slider(rules: any[]): any { const el = all(rules)[0] as any; return el ? { value: Number(el.value), min: Number(el.min || 0), max: Number(el.max || 100) } : null; }
  function list(rules: any[]): string[] { return all(rules).map(words); }
  function focus(rules: any[]): void { (all(rules)[0] as HTMLElement | undefined)?.focus(); }

  /** The clips of the project, newest first. */
  function tiles(g: any): any[] {
    const boxes = Array.from(document.querySelectorAll(g.box + ", " + g.any)).filter(b => !b.parentElement?.closest(g.box + ", " + g.any));
    return boxes.map(b => {
      const has = (css: string) => b.matches(css) || !!b.querySelector(css), v = b.querySelector("video"), i = b.querySelector("img");
      const state = has(g.failed) ? "failed" : has(g.working) ? "working" : "done";
      if (!ids.has(b)) ids.set(b, load + "-" + ++count);
      return { id: ids.get(b), state, kind: has(g.video) ? "video" : has(g.image) ? "image" : "", title: (b.getAttribute("aria-label") || "").slice(0, 120),
        video: v ? v.currentSrc || v.src || "" : "", picture: (i ? i.currentSrc || i.src : "") || (v ? v.poster : "") || "", says: state === "done" ? "" : words(b).slice(0, 300) };
    });
  }

  function look(find: any, grid: any): any {
    const has: any = {};
    for (const k in find) has[k] = all(find[k]).length;
    return { url: location.href, load, has, notice: all(find.notice).map(words).filter(Boolean).join(" ").slice(0, 300), tiles: tiles(grid) };
  }

  /** Everything on the page that can be clicked or typed into, for "Inspect Flow". E-mail addresses and the name of the account are left out. */
  function dump(): any {
    const clean = (s: string | null) => s && (/^google account/i.test(s) ? "(account)" : s.replace(/[\w.+-]+@[\w-]+(\.[\w-]+)+/g, "(e-mail)"));
    const items = Array.from(document.querySelectorAll("button, [role], a, input, textarea, [contenteditable='true'], video, img, select, mat-icon"))
      .filter(e => shown(e) || (e as HTMLInputElement).type === "file").slice(0, 1200)
      .map(e => {
        const r = e.getBoundingClientRect(), inside: string[] = [];
        for (let p: Element | null = e; p; p = p.parentElement) if (p.tagName.includes("-")) inside.push(p.tagName.toLowerCase());
        return { tag: e.tagName.toLowerCase(), cls: (e.getAttribute("class") || "").slice(0, 120), inside: inside.slice(0, 4), role: e.getAttribute("role"), type: e.getAttribute("type"), icons: icons(e).slice(0, 3),
          text: clean(words(e).slice(0, 80)), aria: clean(e.getAttribute("aria-label")), state: ["aria-checked", "aria-pressed", "aria-selected", "aria-expanded"].filter(a => e.hasAttribute(a)).map(a => a + "=" + e.getAttribute(a)).join(" "),
          off: off(e), rect: [r.left, r.top, r.width, r.height].map(Math.round), src: ((e as HTMLImageElement).currentSrc || "").split("?")[0].slice(0, 60) || undefined };
      });
    const parts: any = {};
    document.querySelectorAll("*").forEach(e => { if (e.tagName.includes("-")) { const t = e.tagName.toLowerCase(); parts[t] = (parts[t] || 0) + 1; } });
    return { url: location.origin + location.pathname.replace(/[0-9a-f-]{20,}/g, "(id)"), language: document.documentElement.lang, size: [innerWidth, innerHeight], parts, items };
  }

  w.__cls = { look, point, option, value, slider, list, focus, dump };
}
/* eslint-enable */

/** The text of a call like `look({...})` with its arguments as JSON. */
export function call(fn: "look" | "point" | "option" | "value" | "slider" | "list" | "focus" | "dump", ...args: unknown[]): string {
  return `(() => { (${install.toString()})(); return window.__cls.${fn}(${args.map(a => JSON.stringify(a ?? null)).join(",")}); })()`;
}

/** Fills {seconds} and {name} into the rules. */
export function fill(rules: Rules, vars: Record<string, string>): Rules {
  return rules.map(r => (r.text ? { ...r, text: r.text.replace(/\{([a-z]+)\}/g, (_m, k: string) => (vars[k] ?? "").replace(/[.*+?^${}()|[\]\\]/g, "\\$&")) } : r));
}
export type { FlowMap };
