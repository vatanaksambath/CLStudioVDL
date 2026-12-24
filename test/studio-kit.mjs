// What the two click-through tests of the Repurpose tab share: the app with local stand-ins for all platforms and the AI,
// painted test videos, and short names for common steps.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { launch } from "./ui-kit.mjs";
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
  kit.win.setDefaultTimeout(12_000);
  /** The window of the app that runs now (also after a restart). */
  const win = new Proxy({}, { get: (_t, k) => { const v = kit.win[k]; return typeof v === "function" ? v.bind(kit.win) : v; } });
  const step = (...a) => kit.step(...a), shot = (...a) => kit.shot(...a), tab = t => kit.tab(t), stubDialog = f => kit.stubDialog(f), clipboard = () => kit.clipboard(), cutOff = () => kit.cutOff(), end = async name => { if (lost) { console.log(`${lost} step(s) failed before the restart`); await kit.finish(1); } await kit.end(name); };
  /** Closes the app like a user does and opens it again with the same folder. */
  const restart = async () => {
    await kit.check(); await kit.close(); lost += kit.failures();
    if (kit.problems().length) { console.error(kit.problems().join("\n")); process.exit(1); }
    kit = await start(); kit.win.setDefaultTimeout(12_000);
  };

  const sub = n => win.click(`#rSubs button[data-sub="${n}"]`), studio = (fn, ...a) => win.evaluate(([f, a]) => window.api.studio[f](...a), [fn, a]);
  const top = () => win.evaluate(() => document.querySelector("main").scrollTo(0, 0)), pics = () => win.evaluate(() => Promise.all([...document.querySelectorAll("#tab-repurpose img, .modal img")].map(i => i.decode().catch(() => undefined))));
  const still = async (name, sel) => { await pics(); await win.waitForTimeout(250); await shot(name, sel); };
  const until = (fn, arg, ms = 12_000) => win.waitForFunction(fn, arg, { timeout: ms });
  const jobDone = async id => { for (const late = Date.now() + 240_000; Date.now() < late; await win.waitForTimeout(250)) { const j = await studio("job", id); if (!["queued", "processing"].includes(j.status)) return j; } throw new Error("the job does not end"); };
  const newestJob = async () => (await studio("state")).jobs.sort((a, b) => b.created_at.localeCompare(a.created_at))[0];

  /** Paints a jungle scene, so the test videos and preview pictures look like real ones. */
  const paint = ([w, h, n]) => {
    const c = Object.assign(document.createElement("canvas"), { width: w, height: h }), x = c.getContext("2d"), P = [["#f7c873", "#f2855a", "#54707a"], ["#bfe3ea", "#7fbac6", "#3f6f68"], ["#f3b6a3", "#b06c8b", "#4a4a73"], ["#dfeccb", "#9ccba0", "#3f7a55"], ["#ffd9a0", "#e79a5f", "#7a5a44"], ["#9fb6d8", "#5c77a8", "#28365c"]][n % 6];
    let s = n * 97 + 13; const r = () => ((s = (s * 16807) % 2147483647) / 2147483647), g = x.createLinearGradient(0, 0, 0, h);
    g.addColorStop(0, P[0]); g.addColorStop(0.55, P[1]); g.addColorStop(1, P[2]); x.fillStyle = g; x.fillRect(0, 0, w, h);
    x.fillStyle = "#fff6dc"; x.beginPath(); x.arc(w * (0.25 + 0.5 * r()), h * 0.24, Math.min(w, h) * 0.07, 0, 7); x.fill();
    [["#6f9187", 0.46, 0.16], ["#48705f", 0.56, 0.12], ["#2c5143", 0.66, 0.08]].forEach(([col, y, a]) => { x.fillStyle = col; x.beginPath(); x.moveTo(0, h); for (let i = 0; i <= 14; i++) x.lineTo((w * i) / 14, h * (y - a * r())); x.lineTo(w, h); x.fill(); });
    x.fillStyle = "#1f3d31"; x.fillRect(0, h * 0.78, w, h); x.fillStyle = "#8fd0d6"; x.beginPath(); x.ellipse(w * 0.5, h * 0.93, w * 0.6, h * 0.06, 0, 0, 7); x.fill();
    const u = Math.min(w, h), hx = w * (0.35 + 0.25 * r()), hy = h * 0.8, hw = u * 0.36;
    x.fillStyle = "#c89a4e"; for (let i = 0; i < 9; i++) x.fillRect(hx - hw / 2 + (hw * i) / 9, hy - hw * 0.55, hw / 11, hw * 0.55);
    x.fillStyle = "#3a2a18"; x.fillRect(hx - hw * 0.1, hy - hw * 0.36, hw * 0.2, hw * 0.36); x.fillStyle = "#7d5a2a"; x.beginPath(); x.moveTo(hx - hw * 0.68, hy - hw * 0.5); x.lineTo(hx, hy - hw); x.lineTo(hx + hw * 0.68, hy - hw * 0.5); x.fill();
    for (let i = 0; i < 9; i++) { const px = i % 2 ? w * (0.02 + 0.2 * r()) : w * (0.78 + 0.2 * r()), pw = u * (0.014 + 0.012 * r()); x.fillStyle = ["#5f9a45", "#7fb24f", "#46813c"][i % 3]; x.fillRect(px, 0, pw, h); x.fillStyle = "#2f5a2a"; for (let y = h * r() * 0.1; y < h; y += u * 0.13) x.fillRect(px - 1, y, pw + 2, 3); for (let k = 0; k < 5; k++) { x.save(); x.translate(px + pw / 2, h * (0.05 + 0.5 * r())); x.rotate(r() * 6); x.fillStyle = "#6fae4a"; x.beginPath(); x.ellipse(u * 0.05, 0, u * 0.055, u * 0.009, 0, 0, 7); x.fill(); x.restore(); } }
    return c.toDataURL("image/jpeg", 0.9).split(",")[1];
  };
  const picture = async (name, w, h, n) => { fs.writeFileSync(at(name), Buffer.from(await win.evaluate(paint, [w, h, n]), "base64")); return at(name); };
  const x264 = ["-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p"], face = path.resolve("test/fixtures/portrait.jpg");
  /** A tone that sounds a little like speech, with a pause every few seconds. */
  const voice = (sec, hz = 180) => ["-f", "lavfi", "-i", `aevalsrc='0.4*sin(2*PI*${hz}*t)*max(0,sin(2*PI*3.5*t))*lt(mod(t,3.4),3)':d=${sec}`];

  /** Closes the setup guide and paints the videos and preview pictures of the test. */
  const media = async () => {
    await win.click("#oSkip"); await win.waitForSelector("#onb", { state: "detached" });
    const [tall, tall2, tall3] = [await picture("tall.jpg", 720, 1280, 1), await picture("tall2.jpg", 720, 1280, 3), await picture("tall3.jpg", 720, 1280, 4)];
    const covers = []; for (let i = 0; i < 6; i++) covers.push(Buffer.from(await win.evaluate(paint, [540, 960, i]), "base64"));
    let c = 0; plat.state.cover = () => covers[c++ % covers.length];
    const zoom = (img, sec, out, hz) => run("-loop", "1", "-framerate", "25", "-i", img, ...voice(sec, hz), "-vf", "scale=864:1536,crop=720:1280:x='t*5':y='t*8'", "-t", String(sec), ...x264, "-c:a", "aac", out);
    await run("-i", face, "-vf", "scale=1280:1280,crop=1280:720:0:200,gblur=26", at("room.png"));
    await run("-i", face, "-vf", "scale=720:720,format=yuva444p,geq=lum='lum(X,Y)':cb='cb(X,Y)':cr='cr(X,Y)':a='255*min(1,min(X,W-X)/90)'", at("person.png"));
    await Promise.all([
      // an "interview": the person moves slowly from the left to the right, so following the person can be seen
      run("-loop", "1", "-framerate", "25", "-i", at("room.png"), "-loop", "1", "-framerate", "25", "-i", at("person.png"), ...voice(42), "-filter_complex", "[0][1]overlay=x='280-250*cos(t/7)':y=0", "-t", "42", ...x264, "-c:a", "aac", at("Zara interview, day 40.mp4")),
      zoom(tall, 24, at("River raft.mp4"), 220), zoom(tall2, 26, at("fetched-a.mp4"), 200), zoom(tall3, 20, at("fetched-b.mp4"), 240),
      run("-loop", "1", "-framerate", "25", "-i", face, ...voice(12, 260), "-vf", "crop=288:360:36:0,scale=480:600", "-t", "12", ...x264, "-c:a", "aac", at("my reaction.mp4")),
      run("-f", "lavfi", "-i", "sine=f=262:d=30", "-f", "lavfi", "-i", "sine=f=330:d=30", "-f", "lavfi", "-i", "sine=f=392:d=30", "-filter_complex", "amix=inputs=3,volume=0.6", at("calm guitar.mp3")),
    ]);
    plat.state.files.set("*", at("fetched-a.mp4")); for (const id of ["marked-7413", "ks", "ig"]) plat.state.files.set(`${id}.mp4`, at("fetched-b.mp4"));
    must((await studio("state")).ai && (await studio("state")).hears && (await studio("state")).speaks, "the fake Gemini is not connected");
  };

  return { win, step, shot, tab, cutOff, stubDialog, clipboard, end, restart, sub, studio, top, still, until, jobDone, newestJob, media, plat, ai, at, run, tmp };
}
