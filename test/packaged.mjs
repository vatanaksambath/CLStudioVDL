// Checks the PACKAGED app, the thing people download: it starts, opens the setup guide, finds its own fonts and ffmpeg,
// and makes a real video, thumbnails, a compilation and two 9:16 clips (Repurpose) in a folder with a difficult name.
// Run after `npm run dist:win`:  node test/packaged.mjs
//   Windows: runs release/win-unpacked/CLStudioVDL.exe
//   Linux:   runs the same app.asar in the local Electron, with the Linux ffmpeg put next to it (needs a display: xvfb-run -a)
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const { _electron } = require("playwright");
const { version } = require("../package.json");

const win = process.platform === "win32";
const built = path.resolve("release/win-unpacked");
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "clstudio Zara's វីដេអូ-"));   // space, apostrophe, Khmer letters
let resources = path.join(built, "resources"), executablePath = path.join(built, "CLStudioVDL.exe"), args = [];
const env = { ...process.env, FAS_UPDATE_URL: "" };
for (const k of ["FAS_FFMPEG", "ELECTRON_RUN_AS_NODE"]) delete env[k];
const ffmpegIn = r => path.join(r, "app.asar.unpacked", "node_modules", "ffmpeg-static", win ? "ffmpeg.exe" : "ffmpeg");
if (!win) {
  resources = path.join(tmp, "resources");
  fs.cpSync(path.join(built, "resources"), resources, { recursive: true });
  fs.copyFileSync("node_modules/ffmpeg-static/ffmpeg", ffmpegIn(resources));
  executablePath = require("electron"); args = [path.join(resources, "app.asar"), "--no-sandbox"];
  Object.assign(env, { HOME: tmp, XDG_CONFIG_HOME: path.join(tmp, ".config") });
}

let app;
const step = async (name, fn) => { process.stdout.write(`• ${name} … `); await fn(); console.log("ok"); };
try {
  const ff = ffmpegIn(resources);
  const run = (...a) => execFileSync(ff, ["-v", "error", "-y", ...a]);
  const clip = path.join(tmp, "black clip.mp4");
  await step("its own ffmpeg runs", () => {
    run("-f", "lavfi", "-i", "color=black:s=640x360:r=30:d=4", "-f", "lavfi", "-i", "sine=f=300:d=4", "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac", clip);
  });
  /** Brightest pixel of a frame: white text on the black clip = bright, no text = dark. */
  const brightest = (file, at = 0) => {   // at: seconds (leave out for a picture)
    const raw = path.join(tmp, "frame.gray");
    run(...(at ? ["-ss", String(at)] : []), "-i", file, "-frames:v", "1", "-pix_fmt", "gray", "-f", "rawvideo", raw);
    const px = fs.readFileSync(raw);
    assert.ok(px.length > 1000, `no frame read from ${file}`);
    return px.reduce((m, v) => Math.max(m, v), 0);
  };

  const errors = [];
  let page;
  await step("the app starts and opens the setup guide", async () => {
    app = await _electron.launch({ executablePath, args, env, timeout: 90_000 });
    page = await app.firstWindow({ timeout: 90_000 });
    page.on("pageerror", e => errors.push(String(e)));
    await page.waitForSelector("#onb", { timeout: 60_000 });
    assert.equal(await page.title(), "CLStudioVDL");
    assert.equal((await page.evaluate(() => window.api.info())).version, version);
    await page.click("#oSkip");
    await page.waitForSelector("#tab-home #hNew", { state: "visible" });
  });
  await step("fonts are unpacked for ffmpeg", async () => {
    const root = await app.evaluate(({ app }) => app.getAppPath());
    assert.match(root, /app\.asar$/);
    const fonts = path.join(root.replace(/app\.asar$/, "app.asar.unpacked"), "assets", "fonts");
    assert.ok(fs.readdirSync(fonts).filter(f => f.endsWith(".ttf")).length >= 3, fonts);
  });
  const out = path.join(tmp, "My videos");
  await step("the editor exports a video with a title", async () => {
    await page.evaluate(outputDir => window.api.setSettings({ outputDir }), out);
    const r = await page.evaluate(async file => {
      const p = await window.api.editor.create("Zara's first edit", "16:9");
      await window.api.editor.importMedia(p.id, [file], true);
      await window.api.editor.apply(p.id, [{ type: "add_text", text: { text: "HELLO", start: 0, end: 2, y: 0.5, size: 14 } }]);
      return window.api.editor.exportVideo(p.id, { quality: "draft", height: 360 });
    }, clip);
    assert.ok(r.file.startsWith(out), r.file);
    assert.ok(brightest(r.file, 1) > 180, "the title is on the video");
    assert.ok(brightest(r.file, 3) < 60, "and gone after it ends");
  });
  await step("thumbnails with text", async () => {
    const files = await page.evaluate(file => window.api.grow.thumbnails({ kind: "file", file, title: "Zara's house" }, { text: "I built this alone", sizes: ["youtube"], variants: 1 }), clip);
    assert.equal(files.length, 1);
    assert.ok(brightest(files[0]) > 180, "the text is on the picture");
  });
  await step("a compilation with chapters", async () => {
    const r = await page.evaluate(file => window.api.grow.compile({ title: "Zara's mix", aspect: "16:9", fade: 0.5, nowPlaying: true, repeat: 1,
      items: [{ file, title: "One: a song", duration: 4 }, { file, title: "Two", duration: 4 }] }), clip);
    assert.ok(fs.statSync(r.file).size > 5000);
    assert.match(r.chaptersText, /0:00 One/);
  });
  await step("Repurpose: two portrait clips that follow the person, with the hook on the video, and a ZIP", async () => {
    // a wide video: a person on a dark background moves from the left to the right
    const talk = path.join(tmp, "Zara's talk.mp4");
    run("-f", "lavfi", "-i", "color=0x202830:s=1280x720:r=25:d=16", "-loop", "1", "-framerate", "25", "-i", path.resolve("test/fixtures/portrait.jpg"), "-f", "lavfi", "-i", "aevalsrc='0.4*sin(2*PI*200*t)*lt(mod(t,3.4),3)':d=16",
      "-filter_complex", "[1]scale=560:-2,crop=560:560:0:0[p];[0][p]overlay=x='60+36*t':y=120", "-t", "16", "-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p", "-c:a", "aac", talk);
    const r = await page.evaluate(async file => {
      const s = window.api.studio, up = await s.upload([file]), id = up.added[0]?.id;
      if (!id) throw new Error("not added: " + up.errors.join(" "));
      // nothing may be made before a person has confirmed the rights
      const early = await s.repurpose([id], { count: 1 }).then(() => "made", e => String(e));
      await s.rights([id], { status: "owned", confirm: true });
      const job = await s.repurpose([id], { count: 2, length: "smart", min_sec: 5, max_sec: 6 });
      for (let i = 0; i < 900; i++) {
        const j = await s.job(job.job_id);
        if (!["queued", "processing"].includes(j.status)) {
          for (const c of j.items[0].clips) await s.patchClip(c.clip_id, { reviewed: true });
          return { early, status: j.status, error: j.items[0].error, clips: j.items[0].clips.map(c => ({ file: c.outputs[0]?.file, layout: c.layout_reason, sec: c.duration_sec, start: c.start_sec, end: c.end_sec, hook: c.hook_title, error: c.error })), zip: j.status === "completed" ? await s.zip(j.job_id).then(z => z, e => String(e)) : null };
        }
        await new Promise(d => setTimeout(d, 200));
      }
      throw new Error("the job did not end in 3 minutes");
    }, talk);
    assert.match(r.early, /rights/i, "without confirmed rights nothing is made");
    assert.equal(r.status, "completed", JSON.stringify(r));
    assert.equal(r.clips.length, 2, JSON.stringify(r.clips));
    const [a, b] = [...r.clips].sort((x, y) => x.start - y.start);
    assert.ok(a.end <= b.start + 0.05, "the clips do not overlap: " + JSON.stringify(r.clips));
    for (const c of r.clips) {
      assert.equal(c.layout, "Follows the person.", "the face model is in the app: " + JSON.stringify(c));
      assert.ok(c.file.startsWith(out) && fs.statSync(c.file).size > 50_000, c.file);
      const raw = path.join(tmp, "frame.rgb");
      run("-ss", "1", "-i", c.file, "-frames:v", "1", "-pix_fmt", "gray", "-f", "rawvideo", raw);
      assert.equal(fs.statSync(raw).size, 1080 * 1920, "1080x1920");
    }
    assert.ok(r.zip?.clips === 2 && fs.statSync(r.zip.file).size > 100_000, "ZIP: " + JSON.stringify(r.zip));
  });
  assert.deepEqual(errors, []);
  console.log(`Packaged app ${version} works on ${process.platform}.`);
} catch (e) {
  console.log("FAILED"); console.error(e); process.exitCode = 1;
} finally {
  await app?.close().catch(() => {});
  fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 });
}
