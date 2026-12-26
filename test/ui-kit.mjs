// Shared by the click-through tests: starts the real app (Playwright + Electron), with a clean home folder and only local servers,
// and collects everything that must not happen: page errors, error toasts, native dialogs.
import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";
import { createRequire } from "node:module";
const { _electron } = createRequire(import.meta.url)("playwright");
/** UI_SLOW=4: every time limit is 4 times as long, for a slow computer without a graphics card (like the Macs of GitHub). */
export const SLOW = Number(process.env.UI_SLOW) || 1;
/** UI_SIZE=1220x792: the size of the window. 1220x792 is how the app opens on a Mac, 980x612 is the smallest it can be. */
export const SIZE = (([width, height]) => ({ width, height }))((process.env.UI_SIZE || "1600x1000").split("x").map(Number));

export async function launch({ tmp, shots, env = {}, args = [], cleanup = () => {} }) {
  let xvfb = null;
  const mac = process.platform === "darwin", home = mac ? {} : { HOME: tmp, XDG_CONFIG_HOME: path.join(tmp, ".config") };
  if (mac) {          // a Mac keeps its home folder, because the keychain is in it; the app gets its own folders for settings and finished videos
    const profile = path.join(tmp, "profile"), settings = path.join(profile, "settings.json");
    if (!fs.existsSync(settings)) { fs.mkdirSync(profile, { recursive: true }); fs.writeFileSync(settings, JSON.stringify({ outputDir: path.join(tmp, "Movies", "CLStudioVDL") })); }
    args = [`--user-data-dir=${profile}`, ...args];
  }
  const all = { ...process.env, ...home, NO_PROXY: "127.0.0.1,localhost", no_proxy: "127.0.0.1,localhost", ...env };
  // a Linux computer without a UTF-8 locale cannot keep page settings in a folder with a Khmer name (Windows and normal desktops can)
  if (process.platform === "linux" && !/utf-?8/i.test(all.LC_ALL || all.LANG || "")) all.LC_ALL = all.LANG = "C.UTF-8";
  if (process.platform === "linux" && !process.env.DISPLAY) {
    xvfb = spawn("Xvfb", ["-displayfd", "3", "-screen", "0", "1700x1100x24"], { stdio: ["ignore", "ignore", "ignore", "pipe"] });          // it looks for a free number itself, so two tests can run at the same time
    all.DISPLAY = await new Promise((yes, no) => { let n = ""; xvfb.stdio[3].on("data", d => { n += d; if (n.includes("\n")) yes(`:${n.trim()}`); }); xvfb.on("error", no); xvfb.on("exit", c => no(new Error(`Xvfb ended (${c})`))); });
  }
  const app = await _electron.launch({ executablePath: (await import("electron")).default, args: [".", "--no-sandbox", ...args], env: all });
  const errors = [], win = await app.firstWindow();
  win.on("pageerror", e => errors.push(String(e)));
  win.on("console", m => { if (m.type() === "error") errors.push(m.text()); });
  win.on("dialog", d => { errors.push(`NATIVE ${d.type()}: ${d.message()}`); d.accept(); });   // the app uses its own dialogs
  await win.setViewportSize(SIZE);
  /** Is something on this page wider than the window, or is a button or a field cut off by a box that cannot be scrolled? Gives a list of them. */
  const cutOff = () => win.evaluate(() => {
    const main = document.querySelector("main"), bad = main.scrollWidth - main.clientWidth > 1 ? [`the page is ${main.scrollWidth - main.clientWidth} px too wide`] : [];
    for (const x of document.querySelectorAll(".panel.active :is(button, input, select, textarea, summary), .modal :is(button, input, select, textarea)")) {
      const r = x.getBoundingClientRect(); if (!x.offsetParent || r.width < 2 || r.height < 2) continue;
      let across = true, down = true;
      for (let p = x.parentElement; p && (across || down); p = p.parentElement) {
        const c = getComputedStyle(p), b = p.getBoundingClientRect();
        if (across && p.matches("main, .etl-scroll")) across = false;                                    // the timeline is long on purpose; the page is checked above
        if (down && /auto|scroll/.test(c.overflowY)) down = false;
        if ((across && c.overflowX !== "visible" && (r.right > b.right + 2 || r.left < b.left - 2)) || (down && c.overflowY !== "visible" && (r.bottom > b.bottom + 2 || r.top < b.top - 2))) { bad.push((x.id ? "#" + x.id : x.outerHTML.slice(0, 90)) + " is cut off by ." + p.className); break; }
      }
    }
    return bad;
  });
  /** Buttons with nothing to see on them, and buttons or headings with an emoji where the app's own icon belongs. */
  const noIcon = () => win.evaluate(() => [...document.querySelectorAll(".nav button, .panel.active :is(button, legend, h2, h3, h4, summary), .modal :is(button, h2, h3, h4)")].filter(x => x.checkVisibility()).flatMap(x =>
    x.matches("button") && !x.textContent.trim() && !x.querySelector("svg, img, i, span") && !x.matches(".busy") ? [`EMPTY BUTTON: ${x.outerHTML.slice(0, 120)}`] : /^\s*\p{Extended_Pictographic}/u.test(x.textContent) ? [`EMOJI: "${x.textContent.trim().slice(0, 40)}"`] : []));
  /** What a person would call "not shown properly": text that is cut off, a label broken into two lines, a field too small for its text, things that lie over each other.
   *  tight 1.06 = texts in fields and lists are 6 percent wider: finds places that just fit here, but not on a Mac or on Windows. */
  const layout = (tight = 1) => win.evaluate(tight => {
    const bad = new Set(), pen = document.createElement("canvas").getContext("2d"), top = [...document.querySelectorAll(".modal-back .modal, .menu")].pop();
    const say = x => (x.id ? "#" + x.id : `${x.tagName.toLowerCase()}${typeof x.className === "string" && x.className.trim() ? "." + x.className.trim().split(/\s+/).slice(0, 2).join(".") : ""}`) + ` "${(x.matches("select") ? x.selectedOptions[0]?.text ?? "" : x.innerText || x.value || x.placeholder || x.title || "").trim().replace(/\s+/g, " ").slice(0, 44)}"`;
    const px = v => parseFloat(v) || 0, wide = (s, c) => { pen.font = `${c.fontStyle} ${c.fontWeight} ${c.fontSize} ${c.fontFamily}`; return pen.measureText(s).width * tight; };
    /** The part of it that can be seen. */
    const box = x => {
      let { left: l, top: t, right: r, bottom: b } = x.getBoundingClientRect(), layer = "";
      for (let p = x; p && p !== document.body; p = p.parentElement) {
        const c = getComputedStyle(p); if (/fixed|sticky|absolute/.test(c.position)) layer ||= p.className || p.id || "x";
        if (p !== x && c.overflowX !== "visible") { const q = p.getBoundingClientRect(); l = Math.max(l, q.left); r = Math.min(r, q.right); t = Math.max(t, q.top); b = Math.min(b, q.bottom); }
      }
      return { l, t, r, b, layer };
    };
    const main = document.querySelector("main"), things = [];
    if (main.scrollWidth - main.clientWidth > 1) bad.add(`WIDE: the page is ${main.scrollWidth - main.clientWidth} px too wide`);
    const nav = document.querySelector(".nav"); if (!top && nav.scrollHeight - nav.clientHeight > 1) bad.add(`MENU: ${nav.scrollHeight - nav.clientHeight} px of the menu on the left are below the window`);
    // buttons and fields next to each other stand on one line
    const field1 = "input:not([type=checkbox], [type=radio], [type=range]), select, textarea", ctl = x => (x.matches("label") ? x.querySelector(field1) : x.matches("button, input, select, .badge, .chip, .st") ? x : x.matches("td") ? x.querySelector(`${field1}, button, .badge, .chip, .st`) : null);
    for (const row of top ? top.querySelectorAll("*") : document.querySelectorAll(".panel.active *")) {
      const c = getComputedStyle(row); if (!row.checkVisibility() || !(row.matches("tr") || (/flex/.test(c.display) && !/column/.test(c.flexDirection)))) continue;
      const list = [...row.children].filter(k => k.checkVisibility()).map(k => [ctl(k), k.getBoundingClientRect()]).filter(([q]) => q && q.getBoundingClientRect().height < 60);
      for (let i = 1; i < list.length; i++) {
        const [a, P] = list[i - 1], [b, Q] = list[i], p = a.getBoundingClientRect(), q = b.getBoundingClientRect(); if (Q.left < P.right - 2 || q.top > p.bottom + 30) continue;
        const off = Math.round((q.top + q.bottom - p.top - p.bottom) / 2); if (Math.abs(off) > 4) bad.add(`NOT IN LINE: ${say(b)} is ${Math.abs(off)} px ${off < 0 ? "higher" : "lower"} than ${say(a)}`);
      }
    }
    if (top) { const r = top.getBoundingClientRect(); if (r.left < 0 || r.top < 0 || r.right > innerWidth + 1 || r.bottom > innerHeight + 1) bad.add(`OUTSIDE: ${say(top)} is bigger than the window`); }
    for (const x of top ? top.querySelectorAll("*") : document.querySelectorAll(".nav, .nav *, .panel.active *")) {
      const c = getComputedStyle(x), r = x.getBoundingClientRect(); if (r.width < 1 || r.height < 1 || c.visibility === "hidden" || c.opacity === "0" || !x.checkVisibility() || x.closest("svg, option")) continue;
      const text = [...x.childNodes].filter(n => n.nodeType === 3 && n.textContent.trim()), field = x.matches("input:not([type=checkbox], [type=radio], [type=range], [type=color], [type=file])"), select = x.matches("select"), block = c.display !== "inline";
      if (text.length && block && !field && !select && !x.matches("textarea")) {
        if (x.scrollWidth > x.clientWidth + 1) x.dispatchEvent(new PointerEvent("pointerover", { bubbles: true }));          // the app adds the whole text as a tip
        if (x.scrollWidth > x.clientWidth + 1 && !/auto|scroll/.test(c.overflowX) && !(c.textOverflow === "ellipsis" && x.closest("[title]"))) bad.add(`${c.overflowX === "visible" ? "SPILLS" : c.textOverflow === "ellipsis" ? "SHORT" : "CUT"}: ${say(x)}`);
        if (/hidden|clip/.test(c.overflowY) && x.scrollHeight > x.clientHeight + 3 && c.webkitLineClamp === "none") bad.add(`CUT BELOW: ${say(x)}`);
      }
      if (x.matches("button, .badge, .st, .chip") && text.length) {
        const g = document.createRange(), rows = new Set(); for (const n of text) { g.selectNodeContents(n); for (const q of g.getClientRects()) if (q.width > 1) rows.add(Math.round(q.top / 6)); }
        if (rows.size > 1 && !x.querySelector("small, br, b, span, div")) bad.add(`TWO LINES: ${say(x)}`);
      }
      const room = x.clientWidth - px(c.paddingLeft) - px(c.paddingRight);
      if (select && x.id !== "eProject") for (const o of x.options) if (wide(o.text, c) > room + (c.appearance === "none" ? 1 : -14)) bad.add(`SELECT: ${say(x)}${o.selected ? "" : ` when "${o.text.slice(0, 60)}" is chosen`}`);          // every choice must fit, not only the one of now
      if (field && (x.value || x.placeholder) && !/^(https?:\/\/|\/|[A-Z]:\\)/.test(x.value) && wide(x.value || x.placeholder, c) > room - (x.type === "number" ? 12 : -1)) bad.add(`${x.value ? "VALUE" : "PLACEHOLDER"}: ${say(x)}`);
      if (x.matches("img") && x.complete && !x.naturalWidth) bad.add(`PICTURE MISSING: ${say(x)}`);
      if ((x.matches("button, input, select, textarea, a, img, video") || text.length) && !x.closest(".etl-scroll, .eframe, .dstage, .toast")) { const b = box(x); if (b.r - b.l > 3 && b.b - b.t > 3) things.push([x, b]); }
    }
    for (let i = 0; i < things.length; i++) for (let k = i + 1; k < things.length; k++) {
      const [a, p] = things[i], [b, q] = things[k]; if (p.layer !== q.layer || a.contains(b) || b.contains(a) || (a.parentElement === b.parentElement && [a, b].every(x => getComputedStyle(x).display === "inline"))) continue;
      const w = Math.min(p.r, q.r) - Math.max(p.l, q.l), h = Math.min(p.b, q.b) - Math.max(p.t, q.t); if (w > 3 && h > 4) bad.add(`OVER EACH OTHER: ${say(a)} and ${say(b)}`);
    }
    return [...bad];
  }, tight).then(async list => [...list, ...await noIcon()]).catch(e => [`the check itself failed: ${e.message.split("\n")[0]}`]);
  /** Problems that are real: the noise of the test browser is left out. */
  const real = () => errors.filter(e => !/Autofill|devtools|Electron Security Warning/i.test(e));
  /** Closes the app like a user does. A test must never hang here: an app that does not end is stopped, and that is an error. */
  const close = async () => {
    const p = app.process(), ended = await Promise.race([app.close().then(() => true, () => true), new Promise(r => setTimeout(() => r(false), 20_000))]);
    if (!ended && p.exitCode === null && !p.signalCode) { errors.push("The app did not close in 20 seconds."); p.kill("SIGKILL"); }
    xvfb?.removeAllListeners("exit"); xvfb?.kill();
  };
  const finish = async code => { const n = errors.length; await close(); if (errors.length > n) { console.error(errors.at(-1)); code = 1; } await cleanup(); process.exit(code); };
  let failed = 0;
  const only = process.env.UI_STEPS && new RegExp(process.env.UI_STEPS);          // UI_STEPS='^(00|10b) ': only the steps with these names, for a quick look
  const step = async (name, fn) => {
    if (only && !only.test(name)) return;
    process.stdout.write(`• ${name} … `);
    try { await fn(); console.log("ok"); }
    catch (e) {
      console.log("FAILED"); console.error(e); console.error(errors.join("\n"));
      await win.screenshot({ path: path.join(shots, `failure${failed || ""}.png`) }).catch(() => {});
      if (!process.env.UI_KEEP_GOING) await finish(1);          // UI_KEEP_GOING=1: goes on with the next step, to see several problems in one run
      failed++; for (let i = 0; i < 2; i++) await win.keyboard.press("Escape").catch(() => {});
    }
  };
  const shot = async (name, sel) => {
    if (process.env.UI_LAYOUT) for (const b of await layout()) fs.appendFileSync(process.env.UI_LAYOUT, `${SIZE.width}\t${name}\t${b}\n`);          // UI_LAYOUT=file: writes down what is not shown properly
    for (const b of await noIcon()) errors.push(`${name}: ${b}`);
    // a player shows its loading circle a little longer than it loads: no circle in the pictures of the guide
    if (await win.evaluate(() => [...document.querySelectorAll(".panel.active video")].some(v => v.controls && v.currentSrc && v.checkVisibility()))) {
      await win.waitForFunction(() => [...document.querySelectorAll(".panel.active video")].every(v => !v.controls || !v.currentSrc || !v.checkVisibility() || v.readyState > 1 || v.error), null, { timeout: 4000 }).catch(() => undefined); await win.waitForTimeout(1200);
    }
    return (sel ? win.locator(sel) : win).screenshot({ path: path.join(shots, `${name}.png`), timeout: 30_000 * SLOW });
  };
  const tab = t => win.click(`button[data-tab="${t}"]`);
  const clipboard = () => app.evaluate(({ clipboard }) => clipboard.readText());
  const stubDialog = files => app.evaluate(({ dialog }, f) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: f }); }, files);
  // clicks pass through toasts; the app's own questions are answered with OK (with Cancel while window.__no is set), and their texts are kept
  await win.waitForLoadState("domcontentloaded");
  await win.addStyleTag({ content: "#toasts, .toast { pointer-events: none !important; }" });
  await win.evaluate(() => {
    window.__asked = []; window.__askedText = [];
    new MutationObserver(() => {
      const ok = document.querySelector("#askOk");
      if (ok && !ok.dataset.auto) { ok.dataset.auto = "1"; const m = ok.closest(".modal"); window.__asked.push(m.querySelector("h3").textContent); window.__askedText.push(m.textContent); setTimeout(() => (window.__no ? m.querySelector("#askNo") : ok).click(), 60); }
    }).observe(document.body, { childList: true, subtree: true });
  });
  /** Fails when an error toast, a page error or a native dialog was seen, or when an id is used twice. */
  const check = async () => {
    errors.push(...(await win.evaluate(() => (window.__uiErrors ?? []).splice(0))).map(e => "ERROR TOAST: " + e));
    console.log("In-app questions answered OK:", (await win.evaluate(() => window.__asked.splice(0))).join(" | ") || "none");
    const ids = await win.evaluate(() => { const n = {}; document.querySelectorAll("[id]").forEach(x => (n[x.id] = (n[x.id] ?? 0) + 1)); return Object.keys(n).filter(k => n[k] > 1); });
    if (ids.length) errors.push(`The same id is used twice in the page: ${ids.join(", ")}`);
    if (real().length) { console.error("Page errors:\n" + real().join("\n")); await finish(1); }
  };
  const end = async name => { await check(); if (failed) { console.log(`${failed} step(s) failed`); await finish(1); } console.log(`${name} passed. Screenshots in ${shots}`); await finish(0); };
  return { app, win, step, shot, tab, stubDialog, clipboard, check, close, finish, end, cutOff, problems: real, failures: () => failed, layout };
}
