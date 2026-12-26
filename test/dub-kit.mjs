// For the click test of the Dubbing page: the app with local stand-ins for Microsoft's voices, Gemini, the speech models and the speech engine,
// and a painted video in which two people "speak" (every sentence is a tone of its own height; fake-speech.cjs knows which tone is which sentence).
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { launch, SLOW } from "./ui-kit.mjs";
import { paint, person } from "./paint.mjs";
import { ENGINE, fakeAzure, fakeModels, ffmpegRun, talk } from "./fixtures/fake-dub.mjs";
import { fakeGemini } from "./fixtures/fake-gemini.mjs";

export const must = (ok, what) => { if (!ok) throw new Error(what); };
const say = (start, end, hz, who, text, km) => ({ start, end, hz, who, text, km });
/** What the two people say, and the Khmer translation. who: 0 = woman, 1 = man. */
export const STORY = [
  say(0.6, 3.4, 200, 0, "Good morning! Today we build the roof.", "អរុណសួស្តី! ថ្ងៃនេះយើងធ្វើដំបូល។"),
  say(4.0, 6.6, 212, 0, "The bamboo dried for three weeks.", "ឫស្សីហាលថ្ងៃបីសប្តាហ៍ហើយ។"),
  say(7.2, 9.6, 104, 1, "Is it strong enough for the rain?", "វារឹងមាំល្មមទប់ភ្លៀងទេ?"),
  say(10.0, 12.8, 224, 0, "Yes. One pole carries two hundred kilos.", "ចាស៎ រឹងមាំណាស់ ព្រោះឫស្សីមួយដើមៗអាចទ្រាំទម្ងន់បានរហូតដល់ពីររយគីឡូក្រាម។"),
  say(13.1, 15.2, 114, 1, "Then I bring the long ones.", "អ៊ីចឹងខ្ញុំទៅយកដើមវែងៗ។"),
  say(16.0, 18.4, 236, 0, "Tie the rope twice around the knot.", "ចងខ្សែពីរជុំឲ្យណែន។"),
  say(19.2, 21.8, 124, 1, "My neighbours laughed at this idea.", "អ្នកជិតខាងសើចនឹងគំនិតនេះ។"),
  say(22.4, 24.8, 248, 0, "Tomorrow they will ask for the plan.", "ស្អែកពួកគេនឹងសុំប្លង់ពីយើង។"),
  say(26.0, 28.4, 134, 1, "Listen, the first rain on the new roof!", "ស្តាប់! ភ្លៀងដំបូងលើដំបូលថ្មី!"),
  say(29.0, 31.2, 260, 0, "I told you, bamboo sings.", "ខ្ញុំប្រាប់ហើយ ឫស្សីចេះច្រៀង។"),
];
export const LONG = STORY[3].km, SHORT = "ចាស៎។ មួយដើមទ្រាំបានពីររយគីឡូ។", SECONDS = 33;

export async function dubTest(folder, { azureKey = "", geminiKey = "test-gemini" } = {}) {
  const shots = path.resolve(folder);
  fs.mkdirSync(shots, { recursive: true });
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "clstudio-dub Zara's វីដេអូ-")), at = n => path.join(tmp, n);          // a difficult folder name on purpose
  const ff = (await import("ffmpeg-static")).default, [azure, models, ai] = await Promise.all([fakeAzure(), fakeModels(), fakeGemini()]);
  const story = talk(tmp, "talk", SECONDS, STORY);
  ai.state.dub = Object.fromEntries(STORY.map(l => [l.text, l.km])); ai.state.short = { [LONG]: SHORT };
  ai.state.post = { caption: "ផ្ទះឫស្សីអាចទប់ភ្លៀងបានទេ? មើលរបៀបធ្វើដំបូលនេះ។ បើជាអ្នក តើអ្នកចង់រស់នៅទីនេះទេ?", hashtags: ["#ផ្ទះឫស្សី", "#bamboohouse", "#handmade", "#offgrid"] };
  const start = () => launch({
    tmp, shots, args: ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream", "--autoplay-policy=no-user-gesture-required"],
    cleanup: async () => { await Promise.all([azure.close(), models.close(), ai.close()]); fs.rmSync(tmp, { recursive: true, force: true }); },
    env: { GEMINI_API_KEY: geminiKey, GOOGLE_GEMINI_BASE_URL: ai.base, ANTHROPIC_API_KEY: "", YOUTUBE_API_KEY: "", FB_PAGE_TOKEN: "", AZURE_SPEECH_KEY: azureKey, FAS_UPDATE_URL: `${models.base}/none`,
      FAS_AZURE_BASE: azure.base, FAS_SPEECH_BASE: models.base, FAS_SPEECH_SUMS: JSON.stringify(models.sums), FAS_SPEECH_ENGINE: ENGINE, FAS_SPEECH_SAY: story.say },
  });
  let kit = await start(), lost = 0;                       // lost = failed steps before a restart (UI_KEEP_GOING)
  /** The window of the app that runs now (also after a restart). */
  const win = new Proxy({}, { get: (_t, k) => { const v = kit.win[k]; return typeof v === "function" ? v.bind(kit.win) : v; } });
  const step = (...a) => kit.step(...a), shot = async (name, sel) => { await kit.win.evaluate(() => document.querySelectorAll(".toast").forEach(t => t.remove())); await kit.shot(name, sel); }, tab = t => kit.tab(t), stubDialog = f => kit.stubDialog(f), clipboard = () => kit.clipboard(), cutOff = () => kit.cutOff(), end = async name => { if (lost) { console.log(`${lost} step(s) failed before the restart`); await kit.finish(1); } await kit.end(name); };
  /** Files that the app opens with other programs are only written down here. */
  const ready = async () => { kit.win.setDefaultTimeout(12_000 * SLOW); await kit.app.evaluate(({ shell }) => { globalThis.opened = []; shell.openPath = async p => { globalThis.opened.push(["open", p]); return ""; }; shell.showItemInFolder = p => void globalThis.opened.push(["show", p]); shell.openExternal = async u => void globalThis.opened.push(["url", u]); }); };
  await ready();
  const opened = () => kit.app.evaluate(() => globalThis.opened.splice(0)), audible = () => kit.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.isCurrentlyAudible());
  /** Closes the app like a user does and opens it again with the same folder. */
  const restart = async () => {
    await kit.check(); await kit.close(); lost += kit.failures();
    if (kit.problems().length) { console.error(kit.problems().join("\n")); process.exit(1); }
    kit = await start(); await ready();
  };
  const until = (fn, arg, ms = 12_000) => win.waitForFunction(fn, arg, { timeout: ms * SLOW }), dub = (fn, ...a) => win.evaluate(([f, a]) => window.api.dub[f](...a), [fn, a]);
  /** The project that is open on the page. */
  const project = async () => { const l = await dub("list"); return dub("get", l[0].id); };
  const idle = (ms = 60_000) => until(() => !document.querySelector("#dWork.busy") && !document.querySelector("#dWork .dprog"), null, ms);
  const steps = () => win.$$eval(".dstep small", l => l.map(x => x.textContent));
  const seekTo = async s => { await win.evaluate(s => { document.querySelector("#dVideo").currentTime = s; }, s); await until(() => { const v = document.querySelector("#dVideo"); return !v.seeking && v.readyState > 1; }); await win.waitForTimeout(150); };

  /** Paints the test videos: two people in front of a bamboo house (wide), and a portrait video without sound. */
  const media = async () => {
    await win.click("#oSkip"); await win.waitForSelector("#onb", { state: "detached" });
    const save = async (name, draw, a) => { fs.writeFileSync(at(name), Buffer.from(await win.evaluate(draw, a), "base64")); return at(name); };
    const [wide, tall, her, him] = [await save("wide.jpg", paint, [1280, 720, 3]), await save("tall.jpg", paint, [720, 1280, 1]), await save("her.png", person, [470, 0]), await save("him.png", person, [500, 1])];
    // "tv": the range of normal videos. Without it ffmpeg 7.1 (the one of the Mac) keeps the range of the JPG, and such a rare video looks a little brighter in the player.
    const tv = "scale=out_range=tv,format=yuv420p", x264 = ["-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p"], pic = f => ["-loop", "1", "-framerate", "25", "-i", f];
    await Promise.all([
      ffmpegRun(ff, ...pic(wide), ...pic(her), ...pic(him), "-i", story.sound, "-filter_complex", `[0]gblur=3[b];[b][1]overlay=x='110+14*sin(t*1.3)':y='96+7*sin(t*2.1)'[c];[c][2]overlay=x='690+14*sin(t*1.1+2)':y='76+7*sin(t*1.9+1)',${tv}[v]`, "-map", "[v]", "-map", "3:a", "-t", String(SECONDS), ...x264, "-c:a", "aac", "-b:a", "192k", at("Zara builds the roof.mp4")),
      ffmpegRun(ff, ...pic(tall), "-t", "8", "-vf", tv, ...x264, at("silent portrait.mp4")),
      ffmpegRun(ff, "-f", "lavfi", "-i", "color=0x00000000:s=300x120,format=rgba,drawbox=x=0:y=0:w=300:h=120:color=0x2f7d4f@1:t=fill:replace=1,drawbox=x=16:y=16:w=88:h=88:color=0xf4d27a@1:t=fill:replace=1,drawbox=x=124:y=34:w=150:h=18:color=white@1:t=fill:replace=1,drawbox=x=124:y=68:w=100:h=18:color=white@1:t=fill:replace=1", "-frames:v", "1", at("logo.png")),
    ]);
  };
  /** This error message must come; it is no failure of the test. */
  const expected = async re => { await until(r => (window.__uiErrors ?? []).some(x => new RegExp(r, "i").test(x)), re.source); return win.evaluate(() => { const x = window.__uiErrors.splice(0).join("\n"); document.querySelectorAll(".toast").forEach(t => t.remove()); return x; }); };
  /** A new project: chooses the video, says whose it is, and waits for the studio. */
  const newVideo = async (name, own = true) => { await stubDialog([at(name)]); await win.click("#dDrop"); await win.waitForSelector("[name=dRight]"); await win.click(`[name=dRight][value=${own ? "own" : "permission"}]`); if (!own) await win.fill("#dRightNote", "Dara, contract of 3 March"); await win.click("#dYes"); await win.waitForSelector("#dWork:not([hidden])"); await until(() => document.querySelector("#dVideo").readyState > 1); };
  const pane = async id => { await win.click(`#dTabs [data-id="${id}"]`); await until(x => document.querySelector(`#dTabs [data-id="${x}"]`).classList.contains("active"), id); }, texts = f => win.$$eval(`.dline [data-f="${f}"]`, l => l.map(x => x.value));
  /** Chooses an entry of the small menu that opens at a button. */
  const pick = async (button, entry) => { await win.click(button); await win.waitForSelector(".menu"); await win.locator(".menu button", { hasText: entry }).first().click(); await win.waitForSelector(".menu", { state: "detached" }); };
  /** Moves a slider and lets it go. */
  const slide = (sel, x) => win.$eval(sel, (f, x) => { f.value = x; f.dispatchEvent(new Event("input", { bubbles: true })); f.dispatchEvent(new Event("change", { bubbles: true })); }, String(x));
  return { win, step, shot, tab, stubDialog, clipboard, cutOff, end, restart, opened, audible, expected, newVideo, pane, texts, pick, slide, tmp, at, ff, shots, azure, models, ai, story, until, dub, project, idle, steps, seekTo, media };
}
