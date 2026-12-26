// Is everything shown properly? Opens every page at several window sizes, in both languages, light and dark, and writes down
// text that is cut off, buttons that are not in line with the fields next to them, things that lie over each other… (layout() in ui-kit.mjs).
// Run: node test/ui-look.mjs <folder for pictures> [home folder of an earlier click test, so the pages are filled]
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { launch } from "./ui-kit.mjs";

const [shots = "test-results/look", home] = process.argv.slice(2), tmp = home ?? fs.mkdtempSync(path.join(os.tmpdir(), "clstudio-look "));
fs.mkdirSync(shots, { recursive: true });
const { win, tab, layout, finish } = await launch({ tmp, shots, env: { FAS_SELECTORS_URL: "" } }), found = new Map();
const SIZES = (process.env.LOOK_SIZES || "1220x792 980x612 1440x812 1920x1050").split(" ").map(s => s.split("x").map(Number)), LOOKS = (process.env.LOOK_LOOKS || "en-simple-dark en-pro-light km-pro-dark").split(" ").map(s => s.split("-"));
await win.waitForTimeout(800);
if (await win.$("#oSkip")) await win.click("#oSkip");
for (const [lang, mode, theme] of LOOKS) {
  await win.click(`.modes [data-lang="${lang}"]`); await win.click(`.modes [data-mode="${mode}"]`);
  await win.evaluate(t => { document.documentElement.dataset.theme = t; }, theme);
  for (const t of await win.evaluate(() => [...document.querySelectorAll(".tab[data-tab]")].filter(b => b.offsetParent).map(b => b.dataset.tab))) {
    await tab(t);
    for (const s of await win.evaluate(t => { const l = [...document.querySelectorAll(`#tab-${t} .subtabs [data-sub]`)].filter(b => b.offsetParent).map(b => b.dataset.sub); return l.length ? l : [""]; }, t)) {
      if (s) await win.click(`#tab-${t} .subtabs [data-sub="${s}"]`);
      for (const [width, height] of SIZES) {
        await win.setViewportSize({ width, height });
        await win.evaluate(() => { document.querySelectorAll(".toast").forEach(x => x.remove()); document.querySelectorAll(".panel.active details").forEach(d => { d.open = true; }); }); await win.waitForTimeout(220);
        for (const b of await layout(Number(process.env.LOOK_TIGHT || 1))) found.set(`${t}${s && "/" + s}\t${b}`, [...(found.get(`${t}${s && "/" + s}\t${b}`) ?? []), `${width} ${lang} ${mode}`]);
        if (process.env.LOOK_SHOTS && new RegExp(process.env.LOOK_SHOTS).test(`${width} ${lang}-${mode}-${theme}`)) {
          const main = await win.evaluate(() => document.querySelector("main").scrollHeight);          // the whole page, not only the first part
          await win.setViewportSize({ width, height: Math.min(Math.max(height, main), 2600) }); await win.waitForTimeout(120);
          await win.screenshot({ path: path.join(shots, `${width}-${lang}-${t}${s && "-" + s}.png`) });
        }
      }
    }
  }
}
const out = [...found].map(([k, v]) => `${k}\t(${[...new Set(v)].join(", ")})`).sort();
fs.writeFileSync(path.join(shots, "found.txt"), out.join("\n") + "\n");
if (out.length) console.log(out.slice(0, 40).join("\n"));
console.log(`${out.length} places are not shown properly. List: ${path.join(shots, "found.txt")}`);
await finish(out.length ? 1 : 0);
