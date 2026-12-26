// Checks the PACKAGED app, the thing people download: it starts, opens the setup guide, finds its own fonts and ffmpeg,
// and makes a real video, thumbnails, a compilation and two 9:16 clips (Repurpose) in a folder with a difficult name.
// Then Dubbing with the REAL speech engine: it gets the models from the internet (415 MB), speaks English with two free voices,
// hears its own video, dubs it into French, and hears the result again. Last: captions and an AI voice without any key.
// Run after `npm run dist:win` or `npm run dist:mac`:  node test/packaged.mjs          (SPEECH=0: without the real models)
//   Windows: runs a copy of release/win-unpacked
//   Mac:     opens the .dmg and copies the app out of it, like a user (works on Apple M chips and on Intel)
//   Linux:   runs the same app.asar in the local Electron, with the Linux ffmpeg and speech engine put next to it (needs a display: xvfb-run -a)
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync, spawnSync } from "node:child_process";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const { _electron } = require("playwright");
const { version } = require("../package.json");

const win = process.platform === "win32", mac = process.platform === "darwin";
const built = path.resolve("release/win-unpacked");
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "clstudio Zara's វីដេអូ-"));   // space, apostrophe, Khmer letters
const here = path.join(tmp, "app"), bundle = path.join(here, "CLStudioVDL.app"), resources = mac ? path.join(bundle, "Contents", "Resources") : path.join(here, "resources"), modules = path.join(resources, "app.asar.unpacked", "node_modules");
let executablePath = mac ? path.join(bundle, "Contents", "MacOS", "CLStudioVDL") : path.join(here, "CLStudioVDL.exe"), args = [];
const env = { ...process.env, FAS_UPDATE_URL: "" };
for (const k of ["FAS_FFMPEG", "ELECTRON_RUN_AS_NODE"]) delete env[k];
const ff = path.join(modules, "ffmpeg-static", win ? "ffmpeg.exe" : "ffmpeg");
// not fs.cpSync: on Windows, Node 22 writes to a wrong name when the path has Khmer letters
const copy = (from, to) => { fs.mkdirSync(to, { recursive: true }); for (const f of fs.readdirSync(from, { withFileTypes: true })) (f.isDirectory() ? copy : fs.copyFileSync)(path.join(from, f.name), path.join(to, f.name)); };
if (mac) {
  const disk = path.join(tmp, "disk"), sh = (...a) => { const r = spawnSync(a[0], a.slice(1), { encoding: "utf8" }); if (r.status !== 0) throw new Error(`${a.join(" ")}: ${r.status ?? r.signal ?? r.error} ${r.stderr} ${r.stdout}`.slice(0, 3000)); return r.stdout; };
  // a Mac that was just started is sometimes "busy" when it opens a disk for the first time: then once more, but a broken file fails every time
  for (let n = 1; ; n++) try { sh("hdiutil", "attach", path.resolve(`release/CLStudioVDL-${version}-mac.dmg`), "-nobrowse", "-readonly", "-mountpoint", disk); break; } catch (e) { console.log(`opening the .dmg, try ${n}: ${e.message}`); if (n === 5) throw e; await new Promise(r => setTimeout(r, 15_000)); }
  try { fs.mkdirSync(here); assert.equal(fs.readlinkSync(path.join(disk, "Applications")), "/Applications"); sh("cp", "-R", path.join(disk, "CLStudioVDL.app"), here); } finally { sh("hdiutil", "detach", disk, "-force"); }
  sh("codesign", "--verify", "--deep", "--strict", bundle);          // a broken signature would make "the app is damaged"
  for (const f of [executablePath, ff]) assert.deepEqual(sh("lipo", "-archs", f).trim().split(" ").sort(), ["arm64", "x86_64"], `${f} is for both kinds of Mac`);
  assert.doesNotMatch(sh(ff, "-hide_banner", "-buildconf"), /nonfree/, "this ffmpeg may be given to others");
} else copy(win ? built : path.join(built, "resources"), win ? here : resources);
const engines = fs.readdirSync(modules).filter(n => /^sherpa-onnx/.test(n));          // what is really in the package
if (!win && !mac) {
  fs.copyFileSync("node_modules/ffmpeg-static/ffmpeg", ff);
  copy("node_modules/sherpa-onnx-linux-x64", path.join(modules, "sherpa-onnx-linux-x64"));
  executablePath = require("electron"); args = [path.join(resources, "app.asar"), "--no-sandbox"];
  Object.assign(env, { HOME: tmp, XDG_CONFIG_HOME: path.join(tmp, ".config") });
}
const data = path.join(tmp, "app data ទិន្នន័យ");
args.push(`--user-data-dir=${data}`);          // settings and models, like in "C:\\Users\\សុខា"

let app;
const step = async (name, fn) => { const t = Date.now(); process.stdout.write(`• ${name} … `); await fn(); console.log(`ok (${((Date.now() - t) / 1000).toFixed(1)} s)`); };
try {
  await step("only the speech engine for this system is in the package", () => assert.deepEqual(engines.sort(), mac ? ["sherpa-onnx-darwin-arm64", "sherpa-onnx-darwin-x64", "sherpa-onnx-node"] : ["sherpa-onnx-node", "sherpa-onnx-win-x64"]));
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
    // the app's own Node: files with Khmer names are really renamed and deleted
    assert.deepEqual(await app.evaluate((_, dir) => {
      const fs = process.getBuiltinModule("node:fs"), d = `${dir}/សាកល្បង`, there = f => fs.existsSync(f);
      fs.mkdirSync(`${d}/ក`, { recursive: true }); for (const f of ["ក/១.txt", "២.txt", "៣.txt"]) fs.writeFileSync(`${d}/${f}`, "x");
      fs.renameSync(`${d}/៣.txt`, `${d}/៤.txt`); const moved = there(`${d}/៤.txt`) && !there(`${d}/៣.txt`); fs.rmSync(`${d}/២.txt`, { force: true }); const gone = !there(`${d}/២.txt`); fs.rmSync(d, { recursive: true, force: true }); return [moved, gone, !there(d)];
    }, tmp), [true, true, true]);
    assert.equal(await page.title(), "CLStudioVDL");
    assert.equal((await page.evaluate(() => window.api.info())).version, version);
    await page.click("#oSkip");
    await page.waitForSelector("#tab-home #hNew", { state: "visible" });
  });
  if (win || mac) await step("keys are saved encrypted", async () => {
    const KEY = "AIza-only-a-test-0123456789", s = await page.evaluate(k => window.api.setKey("gemini", k), KEY), saved = JSON.parse(fs.readFileSync(path.join(data, "settings.json"), "utf8")).secrets.gemini;
    assert.ok(s.ai.hasGeminiKey); assert.ok(saved && !saved.startsWith("plain:") && !Buffer.from(saved, "base64").includes(KEY), "the key can be read in the file");
    // a Mac asks for the password of its keychain after every update: so the app must not use it at all
    if (mac) { assert.match(saved, /^own:/); assert.equal(fs.statSync(path.join(data, "keys.bin")).mode & 0o777, 0o600); assert.notEqual(spawnSync("security", ["find-generic-password", "-s", "CLStudioVDL Safe Storage"]).status, 0, "the app made an entry in the keychain"); }
    else assert.equal(await app.evaluate(({ safeStorage }, x) => safeStorage.decryptString(Buffer.from(x, "base64")), saved), KEY);
    assert.ok(!(await page.evaluate(() => window.api.setKey("gemini", ""))).ai.hasGeminiKey);
  });
  if (mac) await step("Mac: menu, ⌘ keys, output folder, and the window opens again from the Dock", async () => {
    const menu = await app.evaluate(({ Menu }) => Menu.getApplicationMenu().items.map(i => i.label || i.role)), press = label => app.evaluate(({ Menu }, l) => { for (const m of Menu.getApplicationMenu().items) for (const i of m.submenu?.items ?? []) if (i.label === l) return void i.click(); throw new Error(`no menu item ${l}`); }, label);
    assert.equal(menu[0], "CLStudioVDL"); for (const m of ["File", "Edit", "View", "Window", "Help"]) assert.ok(menu.includes(m), `${m} in ${menu}`);
    assert.equal((await page.evaluate(() => window.api.getSettings())).outputDir, path.join(os.homedir(), "Movies", "CLStudioVDL"));
    await press("Settings…"); await page.waitForSelector("#tab-settings.active");
    await page.keyboard.press("Meta+1"); await page.waitForSelector("#tab-home.active");
    await press("Keyboard Shortcuts"); const help = await page.innerText("#kbd"); assert.match(help, /⌘/); assert.doesNotMatch(help, /Ctrl/); await page.keyboard.press("Escape");
    const again = app.waitForEvent("window"), closed = page.waitForEvent("close");
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].close()); await closed;
    await app.evaluate(({ app }) => void app.emit("activate"));
    page = await again; page.on("pageerror", e => errors.push(String(e))); await page.waitForSelector("#tab-home #hNew", { state: "visible" });
    if (process.env.SHOTS) { fs.mkdirSync(process.env.SHOTS, { recursive: true }); await page.waitForTimeout(800); await page.screenshot({ path: path.join(process.env.SHOTS, "0-app-home.png") }); }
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
  if (process.env.SPEECH !== "0") {
    const TALK = ["Good morning. The rain has stopped, so we can finish the roof today.", "That is great news. I will cut the long bamboo near the river.", "Please be careful. The stones are very wet and slippery."];
    const words = t => t.toLowerCase().match(/[a-zà-ÿ]{3,}/g) ?? [], film = path.join(tmp, "Zara's film.mp4");
    const hear = file => page.evaluate(async file => {
      const d = window.api.dub, id = (await d.create(file, { kind: "own", note: "" })).id, r = await d.listen(id, { with: "base", language: "", speakers: 2 }), p = await d.get(id);
      return { id, language: r.language, notes: r.notes, lines: p.lines.map(l => ({ id: l.id, start: l.start, end: l.end, text: l.text })), people: p.characters.map(c => c.gender) };
    }, file);
    await step("Dubbing: gets the real models and checks them", async () => {
      const ready = await page.evaluate(async () => { for (const m of ["voices", "base", "speakers", "music"]) await window.api.dub.getModel(m); return (await window.api.dub.state()).models.filter(m => m.ready).map(m => m.id); });
      assert.deepEqual(ready.sort(), ["base", "music", "speakers", "voices"]);
    });
    let english;
    await step("Dubbing: two free voices speak English", async () => {
      run("-f", "lavfi", "-i", "color=0x204030:s=640x360:r=25:d=18", "-f", "lavfi", "-i", "aevalsrc='0.03*sin(2*PI*220*t)+0.03*sin(2*PI*277*t)+0.03*sin(2*PI*330*t)':d=18:s=48000", "-shortest", "-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p", "-c:a", "aac", film);
      english = await page.evaluate(async ({ file, talk }) => {
        const d = window.api.dub, id = (await d.create(file, { kind: "own", note: "" })).id;
        await d.patch(id, { source: "en", target: "en", sound: { mode: "quiet" }, subs: { on: false } });
        const who = []; for (const gender of ["female", "male"]) who.push((await d.addCharacter(id, { name: gender, gender })).characters.at(-1).id);
        for (const [i, text] of talk.entries()) { const { line } = await d.addLine(id, 0.4 + i * 5.9); await d.line(id, line, { end: 5.9 + i * 5.9, text, speaker: who[i % 2] }); }
        return { made: await d.makeVoices(id), ...await d.exportVideo(id, { size: "original", subsFiles: false }) };
      }, { file: film, talk: TALK });
      assert.deepEqual(english.made, { made: 3, failed: 0 }); assert.ok(english.file.startsWith(out) && fs.statSync(english.file).size > 100_000, english.file);
    });
    let first;
    await step("Dubbing: hears every word of it, the language and the two people", async () => {
      first = await hear(english.file); const got = new Set(first.lines.flatMap(l => words(l.text))), all = TALK.flatMap(words), miss = all.filter(w => !got.has(w));
      assert.equal(first.language, "en"); assert.ok(miss.length <= all.length * 0.15, `not heard: ${miss.join(", ")} in ${JSON.stringify(first.lines)}`); assert.deepEqual([...first.people].sort(), ["female", "male"]);
    });
    await step("Dubbing: takes the old voices out, speaks French, and the finished video has only the new voices", async () => {
      const FR = [[/morning/i, "Bonjour à tous."], [/rain|roof/i, "La pluie est finie, on peut faire le toit."], [/news/i, "C'est une bonne nouvelle."], [/bamboo|river/i, "Je coupe le bambou près de la rivière."], [/careful/i, "Fais attention."], [/stone|wet|slippery/i, "Les pierres sont très mouillées."]];
      // each computer may cut the talk into other lines: every line gets only the French for its own words, else the voices are too long and speak at the same time
      const text = Object.fromEntries(first.lines.map(l => [l.id, FR.filter(([find]) => find.test(l.text)).map(x => x[1]).join(" ") || "Oui."]));
      const french = await page.evaluate(async ({ id, text }) => {
        const d = window.api.dub; await d.patch(id, { target: "fr" });
        for (const [line, translation] of Object.entries(text)) await d.line(id, line, { translation });
        return { made: await d.makeVoices(id), ...await d.exportVideo(id, { size: "original", subsFiles: true }) };
      }, { id: first.id, text });
      assert.deepEqual(french.made, { made: first.lines.length, failed: 0 }); assert.equal(french.subs.length, 4, JSON.stringify(french));
      const second = await hear(french.file), all = second.lines.map(l => l.text).join(" ").toLowerCase(), found = ["pluie", "toit", "nouvelle", "bambou", "rivière", "attention"].filter(w => all.includes(w));
      assert.equal(second.language, "fr", all); assert.ok(found.length >= 4, `French words: ${found.join(", ")} in: ${all}, made from ${JSON.stringify(text)}`); assert.ok(!/bamboo|river\b|stopped|morning|careful/.test(all), `an old voice is still there: ${all}`);
    });
    await step("Without any key: captions in the Video Editor, and a clip with captions and a free AI voice", async () => {
      const r = await page.evaluate(async ({ file, say }) => {
        const { editor: e, studio: s } = window.api, p = await e.create("Captions without a key", "16:9"); await e.importMedia(p.id, [file], true); const caps = await e.captions(p.id);
        const up = await s.upload([file]), id = up.added[0].id; await s.rights([id], { status: "owned", confirm: true });
        const { job_id } = await s.repurpose([id], { count: 1, min_sec: 8, max_sec: 12, language: "en", narration: "ai", source_volume: 0 });
        const clip = async ready => { for (let i = 0; i < 1200; i++) { const j = await s.job(job_id), c = j.items[0].clips[0]; if (!["queued", "processing"].includes(j.status) && (!c || ready(c))) return c ?? { error: j.items[0].error }; await new Promise(d => setTimeout(d, 200)); } throw new Error("the clip is not ready"); };
        const one = await clip(() => true); if (!one.clip_id) return { caps, one };
        await s.patchClip(one.clip_id, { narration_text: say }); await s.renderClip(one.clip_id);
        const two = await clip(c => c.disclosure.ai_voice && !c.needs_render && c.status !== "processing"); return { caps, one, two };
      }, { file: english.file, say: "Welcome to the forest kitchen. Every pot hangs on a strong wooden hook." });
      const all = TALK.flatMap(words), got = new Set(r.caps.project?.texts.flatMap(x => words(x.text)) ?? []);
      assert.ok(!r.caps.needs && all.filter(w => got.has(w)).length >= all.length * 0.8, "captions of the Video Editor: " + JSON.stringify([...got])); assert.ok(r.one.captions?.length > 1, "captions of the clip: " + JSON.stringify(r.one).slice(0, 500));
      const voice = (await hear(r.two.outputs[0].file)).lines.flatMap(l => words(l.text)); assert.ok(["welcome", "forest", "kitchen", "strong", "wooden"].filter(w => voice.includes(w)).length >= 4, "the AI voice is not in the clip: " + voice.join(" "));
    });
  }
  assert.deepEqual(errors, []);
  console.log(`Packaged app ${version} works on ${process.platform}.`);
} catch (e) {
  console.log("FAILED"); console.error(e); process.exitCode = 1;
} finally {
  await app?.close().catch(() => {});
  try { fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 8, retryDelay: 500 }); } catch (e) { console.log(`(The test folder could not be deleted: ${e.code})`); }
}
