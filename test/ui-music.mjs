// UI test: launches the real app with Playwright, drives the Music Video tab and the Review tab,
// and saves screenshots. Run: npm run build && node test/ui-music.mjs [screenshotDir]
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync, spawn } from "node:child_process";
import { createRequire } from "node:module";
const { _electron } = createRequire(import.meta.url)("playwright");   // uses the installed Playwright (npm i -D playwright if missing)

const shots = path.resolve(process.argv[2] ?? "test-results/ui");
fs.mkdirSync(shots, { recursive: true });
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "fas-ui-"));
const ff = (await import("ffmpeg-static")).default;

// a 50 s "song": tone + kick on every beat at 100 BPM
const wav = path.join(tmp, "my_suno_song.wav");
execFileSync(ff, ["-v", "error", "-y", "-f", "lavfi", "-i", "sine=f=196:d=50", "-f", "lavfi", "-i", "aevalsrc='0.9*sin(2*PI*70*t)*exp(-25*mod(t,0.6))':d=50",
  "-filter_complex", "[0][1]amix=inputs=2:weights=0.3 1", "-ar", "44100", wav]);
const pics = [];
for (let i = 0; i < 6; i++) {
  const f = path.join(tmp, `pic${i}.png`);
  execFileSync(ff, ["-v", "error", "-y", "-f", "lavfi", "-i", `gradients=s=720x1280:d=1:seed=${i + 3}`, "-frames:v", "1", f]);
  pics.push(f);
}

let xvfb = null;
const env = { ...process.env, HOME: tmp, XDG_CONFIG_HOME: path.join(tmp, ".config") };
if (process.platform === "linux" && !process.env.DISPLAY) {
  xvfb = spawn("Xvfb", [":97", "-screen", "0", "1600x1000x24"], { stdio: "ignore" });
  env.DISPLAY = ":97";
  await new Promise(r => setTimeout(r, 800));
}
const electronPath = (await import("electron")).default;
const app = await _electron.launch({ executablePath: electronPath, args: [".", "--no-sandbox"], env });
const errors = [];
const win = await app.firstWindow();
win.on("pageerror", e => errors.push(String(e)));
win.on("console", m => { if (m.type() === "error") errors.push(m.text()); });
win.on("dialog", d => d.accept());
await win.setViewportSize({ width: 1500, height: 950 });
const step = async (name, fn) => {
  process.stdout.write(`• ${name} … `);
  try { await fn(); console.log("ok"); }
  catch (e) {
    console.log("FAILED");
    await win.screenshot({ path: path.join(shots, "failure.png") }).catch(() => {});
    console.error(errors.join("\n")); await app.close().catch(() => {}); xvfb?.kill(); throw e;
  }
};
const shot = (name, sel) => (sel ? win.locator(sel) : win).screenshot({ path: path.join(shots, `${name}.png`) });

await step("open Music tab and create a project", async () => {
  await win.click('button[data-tab="music"]');
  await win.click("#mNew");
  await win.waitForSelector("#mBody:not([hidden])");
});
const id = await win.$eval("#mProject", s => s.value);

await step("song text (as if written by AI) shows with copy buttons and full-length check", async () => {
  await win.evaluate(async id => {
    await window.api.music.patch(id, { song: {
      title: "Never Alone", concept: "A builder finds home in the wild.", genre: "acoustic folk pop", targetMinutes: 3.5,
      sunoStyle: "acoustic folk pop, 100 bpm, fingerpicked guitar, warm female vocal, hand percussion, uplifting, airy production",
      sunoExclude: "rap, heavy distortion, male vocals",
      lyrics: "[Intro]\n[Verse 1]\nBamboo in my hands at the break of day\nRiver singing softly on my way\n[Pre-Chorus]\nEvery knot I tie, every beam I raise\n[Chorus]\nI build my home where the wild things grow\nUnder jungle stars I'm never alone\n[Verse 2]\nRain on the roof that I made myself\nNo walls of stone, just the forest's wealth\n[Chorus]\nI build my home where the wild things grow\nUnder jungle stars I'm never alone\n[Bridge]\nAnd if the storm comes, let it come\n[Final Chorus]\nI build my home where the wild things grow\nUnder jungle stars I'm never alone\n[Outro]\nNever alone\n[End]",
      character: { name: "Zara", dna: "young Southeast Asian woman, long loose dark hair, white ribbed crop tank top, frayed denim shorts, brown leather tool belt" },
      visualConcept: "misty jungle river, golden hour, bamboo, warm greens and amber", caption: "She built it all by hand. Would you live here?",
      hashtags: ["#bamboo", "#aimusic", "#jungle", "#musicvideo"], youtubeTitle: "Never Alone (AI Music Video)", youtubeDescription: "Original song.",
    } });
  }, id);
  await win.selectOption("#mProject", id);
  await win.waitForFunction(() => document.querySelector("#mTitle")?.value === "Never Alone");
  await win.waitForFunction(() => /min/.test(document.querySelector("#mLyrStat")?.textContent ?? ""));
  await shot("1-song", "#st1");
});

await step("drop the Suno song: tempo and beats found", async () => {
  await win.evaluate(async ([id, f]) => window.api.music.importAudio(id, f), [id, wav]);
  await win.click("#st2 > summary");
  await win.waitForFunction(() => /BPM/.test(document.querySelector("#mAudioInfo")?.textContent ?? ""));
  await shot("2-audio", "#st2");
});

await step("lyrics timed and editable", async () => {
  await win.click("#st3 > summary");
  await win.click("#mAlignSpread");
  await win.waitForFunction(() => document.querySelectorAll("#mLyrBody tr input.tx").length === 13);
  await shot("3-lyrics", "#st3");
});

await step("plan scenes, use own pictures, animate (free zoom)", async () => {
  await win.click("#st3 > summary"); await win.click("#st2 > summary"); await win.click("#st1 > summary");
  await win.click("#st4 > summary");
  await win.click("#mPlanQuick");
  await win.waitForFunction(() => document.querySelectorAll("#mScenes .scene").length > 0);
  const n = await win.locator("#mScenes .scene").count();
  for (let i = 0; i < n; i++) await win.evaluate(async ([id, i, f]) => window.api.music.sceneMedia(id, i, "image", f), [id, i, pics[i % pics.length]]);
  await win.evaluate(async () => { const s = await window.api.getSettings(); await window.api.setSettings({ music: { ...s.music, videoProvider: "kenburns" } }); });
  await win.evaluate(async id => window.api.music.animate(id), id);
  await win.waitForFunction(() => document.querySelectorAll("#mScenes video").length > 0);
  await win.waitForTimeout(500);
  await shot("4-scenes", "#st4");
});

await step("render preview with lyrics, then send the chorus clip to Review", async () => {
  await win.click("#st4 > summary");
  await win.click("#st5 > summary");
  await win.fill("#rHandle", "@BambooZara");
  await win.click("#rDraft");
  await win.waitForSelector("#mOut video", { timeout: 240_000 });
  await win.waitForTimeout(800);
  await shot("5-export", "#st5");
  await win.click('#mOut button[data-review="hook"]');
});

await step("Review: pending until approved; approve without a Page shows a clear error", async () => {
  await win.click('button[data-tab="review"]');
  await win.waitForSelector(".post .st.pending");
  await shot("6-review", "#tab-review");
  await win.click('.post button[data-act="approve"]');
  await win.waitForSelector(".post .st.failed");
  const err = await win.textContent(".post .err");
  if (!/Connect your Facebook Page/.test(err)) throw new Error("unexpected: " + err);
});

await step("Settings shows Kling and Facebook sections", async () => {
  await win.click('button[data-tab="settings"]');
  await shot("7-settings", "#tab-settings");
});

await app.close();
xvfb?.kill();
const real = errors.filter(e => !/Autofill|devtools|Electron Security Warning/i.test(e));
if (real.length) { console.error("Page errors:\n" + real.join("\n")); process.exit(1); }
console.log(`UI test passed. Screenshots in ${shots}`);
