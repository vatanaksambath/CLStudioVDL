// What the two click-through tests of the Repurpose tab share: the app with local stand-ins for all platforms and the AI,
// painted test videos, and short names for common steps.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { launch, SLOW } from "./ui-kit.mjs";
import { paint, person } from "./paint.mjs";
import { fakePlatforms } from "./fixtures/fake-platforms.mjs";
import { fakeGemini } from "./fixtures/fake-gemini.mjs";

export const must = (ok, what) => { if (!ok) throw new Error(what); };

export async function studioTest(folder) {
  const shots = path.resolve(folder);
  fs.mkdirSync(shots, { recursive: true });
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "clstudio-re Zara's វីដេអូ-"));      // a difficult folder name on purpose
  const ff = (await import("ffmpeg-static")).default, at = n => path.join(tmp, n);
  const run = (...a) => new Promise((ok, no) => { const p = spawn(ff, ["-v", "error", "-y", ...a], { stdio: ["ignore", "ignore", "pipe"] }); let e = ""; p.stderr.on("data", d => (e += d)); p.on("close", c => (c ? no(new Error(e.slice(-800))) : ok())); });
  const plat = await fakePlatforms(), ai = await fakeGemini();
  const start = () => launch({
    tmp, shots, args: ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream"], cleanup: async () => { await plat.close(); await ai.close(); fs.rmSync(tmp, { recursive: true, force: true }); },
    env: { FAS_STUDIO_BASE: plat.base, GEMINI_API_KEY: "test-gemini", GOOGLE_GEMINI_BASE_URL: ai.base, YOUTUBE_API_KEY: "yt-good", ANTHROPIC_API_KEY: "", FB_PAGE_TOKEN: "", FAS_UPDATE_URL: `${plat.base}/none` },
  });
  let kit = await start(), lost = 0;                       // lost = failed steps before a restart (UI_KEEP_GOING)
  kit.win.setDefaultTimeout(12_000 * SLOW);
  /** The window of the app that runs now (also after a restart). */
  const win = new Proxy({}, { get: (_t, k) => { const v = kit.win[k]; return typeof v === "function" ? v.bind(kit.win) : v; } });
  const step = (...a) => kit.step(...a), shot = (...a) => kit.shot(...a), tab = t => kit.tab(t), stubDialog = f => kit.stubDialog(f), clipboard = () => kit.clipboard(), cutOff = () => kit.cutOff(), end = async name => { if (lost) { console.log(`${lost} step(s) failed before the restart`); await kit.finish(1); } await kit.end(name); };
  /** Closes the app like a user does and opens it again with the same folder. */
  const restart = async () => {
    await kit.check(); await kit.close(); lost += kit.failures();
    if (kit.problems().length) { console.error(kit.problems().join("\n")); process.exit(1); }
    kit = await start(); kit.win.setDefaultTimeout(12_000 * SLOW);
  };

  const sub = n => win.click(`#rSubs button[data-sub="${n}"]`), studio = (fn, ...a) => win.evaluate(([f, a]) => window.api.studio[f](...a), [fn, a]);
  const top = () => win.evaluate(() => document.querySelector("main").scrollTo(0, 0)), pics = () => win.evaluate(() => Promise.race([new Promise(r => setTimeout(r, 5000)), Promise.all([...document.querySelectorAll("#tab-repurpose img, .modal img")].map(i => i.decode().catch(() => undefined)))]).then(() => undefined));          // in a small window, pictures far below are loaded only when somebody scrolls there: not longer than 5 seconds
  const films = () => win.waitForFunction(() => [...document.querySelectorAll(".modal video")].every(v => v.readyState > 1 || v.error), null, { timeout: 5000 }).catch(() => undefined);
  const still = async (name, sel) => { await pics(); await films(); await win.waitForTimeout(await win.$(".modal video") ? 1500 : 250); await shot(name, sel); };          // the player shows its loading circle a little longer
  const until = (fn, arg, ms = 12_000) => win.waitForFunction(fn, arg, { timeout: ms * SLOW });
  const jobDone = async id => { for (const late = Date.now() + 240_000 * SLOW; Date.now() < late; await win.waitForTimeout(250)) { const j = await studio("job", id); if (!["queued", "processing"].includes(j.status)) return j; } throw new Error("the job does not end"); };
  const newestJob = async () => (await studio("state")).jobs.sort((a, b) => b.created_at.localeCompare(a.created_at))[0];

  const save = async (name, draw, a) => { fs.writeFileSync(at(name), Buffer.from(await win.evaluate(draw, a), "base64")); return at(name); }, picture = (name, w, h, n) => save(name, paint, [w, h, n]);
  const x264 = ["-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p"];
  /** A tone that sounds a little like speech, with a pause every few seconds. */
  const voice = (sec, hz = 180) => ["-f", "lavfi", "-i", `aevalsrc='0.4*sin(2*PI*${hz}*t)*max(0,sin(2*PI*3.5*t))*lt(mod(t,3.4),3)':d=${sec}`];

  /** Closes the setup guide and paints the videos and preview pictures of the test. */
  const media = async () => {
    await win.click("#oSkip"); await win.waitForSelector("#onb", { state: "detached" });
    const [tall, tall2, tall3] = [await picture("tall.jpg", 720, 1280, 1), await picture("tall2.jpg", 720, 1280, 3), await picture("tall3.jpg", 720, 1280, 4)];
    const covers = []; for (let i = 0; i < 6; i++) covers.push(Buffer.from(await win.evaluate(paint, [540, 960, i]), "base64"));
    let c = 0; plat.state.cover = () => covers[c++ % covers.length];
    const zoom = (img, sec, out, hz) => run("-loop", "1", "-framerate", "25", "-i", img, ...voice(sec, hz), "-vf", "scale=864:1536,crop=720:1280:x='t*5':y='t*8'", "-t", String(sec), ...x264, "-c:a", "aac", out);
    const [wide, her, him] = [await picture("wide.jpg", 1280, 720, 3), await save("her.png", person, [520, 0]), await save("him.png", person, [600, 1])];
    await run("-i", wide, "-vf", "gblur=7", at("room.png"));
    await Promise.all([
      // an "interview": the person moves slowly from the left to the right, so following the person can be seen
      run("-loop", "1", "-framerate", "25", "-i", at("room.png"), "-loop", "1", "-framerate", "25", "-i", her, ...voice(42), "-filter_complex", "[0][1]overlay=x='380-300*cos(t/7)':y=45", "-t", "42", ...x264, "-c:a", "aac", at("Zara interview, day 40.mp4")),
      zoom(tall, 24, at("River raft.mp4"), 220), zoom(tall2, 26, at("fetched-a.mp4"), 200), zoom(tall3, 20, at("fetched-b.mp4"), 240),
      run("-f", "lavfi", "-i", "color=0xd9b48a:s=480x600:r=25", "-loop", "1", "-framerate", "25", "-i", him, ...voice(12, 260), "-filter_complex", "[0][1]overlay=x=-60:y=20", "-t", "12", ...x264, "-c:a", "aac", at("my reaction.mp4")),
      run("-f", "lavfi", "-i", "sine=f=262:d=30", "-f", "lavfi", "-i", "sine=f=330:d=30", "-f", "lavfi", "-i", "sine=f=392:d=30", "-filter_complex", "amix=inputs=3,volume=0.6", at("calm guitar.mp3")),
    ]);
    plat.state.files.set("*", at("fetched-a.mp4")); for (const id of ["marked-7413", "ks", "ig"]) plat.state.files.set(`${id}.mp4`, at("fetched-b.mp4"));
    must((await studio("state")).ai && (await studio("state")).hears && (await studio("state")).speaks, "the fake Gemini is not connected");
  };

  return { win, step, shot, tab, cutOff, stubDialog, clipboard, end, restart, sub, studio, top, still, until, jobDone, newestJob, media, plat, ai, at, run, tmp };
}
