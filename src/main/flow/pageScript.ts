// Code that runs INSIDE the Flow page (injected with executeJavaScript).
// Keep it dependency-free: it is serialised with Function.prototype.toString().
import type { ElementSpec } from "./selectors";

/* eslint-disable */
function install(): void {
  const w = window as any;
  if (w.__fas) return;

  const visible = (el: Element): boolean => {
    const r = (el as HTMLElement).getBoundingClientRect();
    const st = getComputedStyle(el as HTMLElement);
    return r.width > 2 && r.height > 2 && st.visibility !== "hidden" && st.display !== "none" && st.opacity !== "0";
  };
  const label = (el: Element): string =>
    ((el.getAttribute("aria-label") || "") + " " + (el.getAttribute("title") || "")).toLowerCase();
  const txt = (el: Element): string => ((el as HTMLElement).innerText || el.textContent || "").trim().toLowerCase();
  const clickables = (): Element[] =>
    Array.from(document.querySelectorAll("button, [role='button'], a, [role='menuitem'], [role='tab'], [role='option'], label"));

  function findAll(spec: any): Element[] {
    const out: Element[] = [];
    for (const css of spec.css || []) document.querySelectorAll(css).forEach(e => { if (visible(e) || css.includes("type='file'")) out.push(e); });
    if (spec.ariaLabel || spec.text) {
      for (const el of clickables()) {
        if (!visible(el)) continue;
        const l = label(el), t = txt(el);
        if ((spec.ariaLabel || []).some((a: string) => l.includes(a)) || (spec.text || []).some((x: string) => t === x || (t.length < 60 && t.includes(x)))) out.push(el);
      }
    }
    return Array.from(new Set(out));
  }

  function promptEl(promptSpec: any): HTMLElement | null {
    return (findAll(promptSpec).filter(visible)[0] as HTMLElement) || null;
  }

  function find(spec: any, promptSpec?: any): Element | null {
    let all = findAll(spec).filter(e => !(e as HTMLButtonElement).disabled && e.getAttribute("aria-disabled") !== "true");
    if (!all.length) return null;
    if (spec.nearPrompt && promptSpec) {
      const p = promptEl(promptSpec);
      if (p) {
        const pr = p.getBoundingClientRect();
        const cx = pr.right, cy = pr.top + pr.height / 2;
        all = all.sort((a, b) => {
          const ra = a.getBoundingClientRect(), rb = b.getBoundingClientRect();
          return Math.hypot(ra.left - cx, ra.top - cy) - Math.hypot(rb.left - cx, rb.top - cy);
        });
      }
    }
    return all[0];
  }

  function rect(spec: any, promptSpec?: any) {
    const el = find(spec, promptSpec) as HTMLElement | null;
    if (!el) return null;
    el.scrollIntoView({ block: "center", inline: "center" });
    const r = el.getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + r.height / 2, w: r.width, h: r.height };
  }

  function focusPrompt(promptSpec: any): boolean {
    const el = promptEl(promptSpec);
    if (!el) return false;
    el.scrollIntoView({ block: "center" });
    el.focus();
    return document.activeElement === el || el.contains(document.activeElement);
  }

  function promptValue(promptSpec: any): string {
    const el = promptEl(promptSpec) as any;
    return el ? (el.value ?? el.innerText ?? "") : "";
  }

  function videos(spec: any): string[] {
    const srcs: string[] = [];
    for (const css of spec.css || ["video"]) {
      document.querySelectorAll(css).forEach((v: any) => {
        const s = v.currentSrc || v.src || v.querySelector?.("source")?.src;
        if (s) srcs.push(s);
      });
    }
    return Array.from(new Set(srcs));
  }

  function count(spec: any): number {
    const body = (document.body?.innerText || "").toLowerCase();
    let n = 0;
    for (const t of spec.text || []) n += body.split(t).length - 1;
    return n;
  }

  function present(spec: any): boolean {
    if ((spec.urlIncludes || []).some((u: string) => location.href.includes(u))) return true;
    return findAll(spec).length > 0;
  }

  /** Snapshot of everything clickable/typable, for remote debugging ("Inspect Flow"). */
  function dump() {
    const items = Array.from(document.querySelectorAll("button, [role], a, input, textarea, [contenteditable='true'], video, select"))
      .filter(e => visible(e) || (e as HTMLInputElement).type === "file")
      .slice(0, 800)
      .map(e => {
        const r = e.getBoundingClientRect();
        return {
          tag: e.tagName.toLowerCase(), role: e.getAttribute("role"), type: e.getAttribute("type"),
          text: txt(e).slice(0, 80), aria: e.getAttribute("aria-label"), title: e.getAttribute("title"),
          placeholder: e.getAttribute("placeholder"), accept: e.getAttribute("accept"),
          disabled: (e as HTMLButtonElement).disabled || e.getAttribute("aria-disabled") === "true",
          cls: (e.getAttribute("class") || "").slice(0, 60),
          rect: [Math.round(r.left), Math.round(r.top), Math.round(r.width), Math.round(r.height)],
          src: (e as HTMLVideoElement).currentSrc || (e as HTMLVideoElement).src || undefined,
        };
      });
    return { url: location.href, title: document.title, size: [innerWidth, innerHeight], items };
  }

  async function blobToBase64(url: string): Promise<string> {
    const r = await fetch(url);
    const b = new Uint8Array(await r.arrayBuffer());
    let s = "";
    for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode.apply(null, Array.from(b.subarray(i, i + 0x8000)));
    return btoa(s);
  }

  w.__fas = { find: (s: any, p?: any) => !!find(s, p), rect, focusPrompt, promptValue, videos, count, present, dump, blobToBase64 };
}
/* eslint-enable */

export const INSTALL_SCRIPT = `(${install.toString()})();`;

/** Builds a call like `window.__fas.rect({...}, {...})` with JSON arguments. */
export function call(fn: string, ...args: unknown[]): string {
  return `(${install.toString()})(); window.__fas.${fn}(${args.map(a => JSON.stringify(a ?? null)).join(",")})`;
}

export type Rect = { x: number; y: number; w: number; h: number };
export type { ElementSpec };
