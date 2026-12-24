// Shared by the click-through tests: starts the real app (Playwright + Electron), with a clean home folder and only local servers,
// and collects everything that must not happen: page errors, error toasts, native dialogs.
import path from "node:path";
import { spawn } from "node:child_process";
import { createRequire } from "node:module";
const { _electron } = createRequire(import.meta.url)("playwright");

export async function launch({ tmp, shots, env = {}, args = [], cleanup = () => {} }) {
  let xvfb = null;
  const all = { ...process.env, HOME: tmp, XDG_CONFIG_HOME: path.join(tmp, ".config"), NO_PROXY: "127.0.0.1,localhost", no_proxy: "127.0.0.1,localhost", ...env };
  if (process.platform === "linux" && !process.env.DISPLAY) {
    xvfb = spawn("Xvfb", [":96", "-screen", "0", "1700x1100x24"], { stdio: "ignore" });
    all.DISPLAY = ":96";
    await new Promise(r => setTimeout(r, 800));
  }
  const app = await _electron.launch({ executablePath: (await import("electron")).default, args: [".", "--no-sandbox", ...args], env: all });
  const errors = [], win = await app.firstWindow();
  win.on("pageerror", e => errors.push(String(e)));
  win.on("console", m => { if (m.type() === "error") errors.push(m.text()); });
  win.on("dialog", d => { errors.push(`NATIVE ${d.type()}: ${d.message()}`); d.accept(); });   // the app uses its own dialogs
  await win.setViewportSize({ width: 1600, height: 1000 });
  const finish = async code => { await app.close().catch(() => {}); xvfb?.kill(); await cleanup(); process.exit(code); };
  const step = async (name, fn) => {
    process.stdout.write(`• ${name} … `);
    try { await fn(); console.log("ok"); }
    catch (e) { console.log("FAILED"); console.error(e); await win.screenshot({ path: path.join(shots, "failure.png") }).catch(() => {}); console.error(errors.join("\n")); await finish(1); }
  };
  const shot = (name, sel) => (sel ? win.locator(sel) : win).screenshot({ path: path.join(shots, `${name}.png`) });
  const tab = t => win.click(`button[data-tab="${t}"]`);
  const stubDialog = files => app.evaluate(({ dialog }, f) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: f }); }, files);
  // clicks pass through toasts; the app's own questions are answered with OK
  await win.waitForLoadState("domcontentloaded");
  await win.addStyleTag({ content: "#toasts, .toast { pointer-events: none !important; }" });
  await win.evaluate(() => {
    window.__asked = [];
    new MutationObserver(() => {
      const ok = document.querySelector("#askOk");
      if (ok && !ok.dataset.auto) { ok.dataset.auto = "1"; window.__asked.push(ok.closest(".modal").querySelector("h3").textContent); setTimeout(() => ok.click(), 60); }
    }).observe(document.body, { childList: true, subtree: true });
  });
  /** Last step: fails when an error toast, a page error or a native dialog was seen. */
  const end = async name => {
    errors.push(...(await win.evaluate(() => window.__uiErrors ?? [])).map(e => "ERROR TOAST: " + e));
    console.log("In-app questions answered OK:", (await win.evaluate(() => window.__asked)).join(" | ") || "none");
    const ids = await win.evaluate(() => { const n = {}; document.querySelectorAll("[id]").forEach(x => (n[x.id] = (n[x.id] ?? 0) + 1)); return Object.keys(n).filter(k => n[k] > 1); });
    if (ids.length) errors.push(`The same id is used twice in the page: ${ids.join(", ")}`);
    const real = errors.filter(e => !/Autofill|devtools|Electron Security Warning/i.test(e));
    if (real.length) { console.error("Page errors:\n" + real.join("\n")); await finish(1); }
    console.log(`${name} passed. Screenshots in ${shots}`);
    await finish(0);
  };
  return { app, win, step, shot, tab, stubDialog, finish, end };
}
