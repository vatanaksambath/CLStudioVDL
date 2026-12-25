// Shared by the click-through tests: starts the real app (Playwright + Electron), with a clean home folder and only local servers,
// and collects everything that must not happen: page errors, error toasts, native dialogs.
import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";
import { createRequire } from "node:module";
const { _electron } = createRequire(import.meta.url)("playwright");
/** UI_SLOW=4: every time limit is 4 times as long, for a slow computer without a graphics card (like the Macs of GitHub). */
export const SLOW = Number(process.env.UI_SLOW) || 1;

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
  await win.setViewportSize({ width: 1600, height: 1000 });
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
  const shot = (name, sel) => (sel ? win.locator(sel) : win).screenshot({ path: path.join(shots, `${name}.png`), timeout: 30_000 * SLOW });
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
  return { app, win, step, shot, tab, stubDialog, clipboard, check, close, finish, end, cutOff, problems: real, failures: () => failed };
}
