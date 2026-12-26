// The Flow driver with a real browser and the practice copy of Flow (test/flow-kit.mjs): sign-in, all layouts of the page, pictures, errors, a closed window.
// npm run test:e2e runs it; node test/flow-live.mjs slider   runs only the parts with "slider" in their name.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { pathToFileURL } from "node:url";
import { build } from "esbuild";
import { practiceFlow, QUICK } from "./flow-kit.mjs";

if (process.platform === "linux" && !process.env.DISPLAY) {
  const r = spawnSync("xvfb-run", ["-a", "-s", "-screen 0 1600x1000x24", process.execPath, ...process.argv.slice(1)], { stdio: "inherit" });
  process.exit(r.status ?? 1);
}
const only = process.argv.slice(2), tmp = fs.mkdtempSync(path.join(os.tmpdir(), "Zara's flow "));          // spaces and an apostrophe on purpose
if (fs.existsSync("/opt/pw-browsers/chromium") && !process.env.FAS_BROWSER) process.env.FAS_BROWSER = "/opt/pw-browsers/chromium";
if (process.platform === "linux") process.env.FAS_BROWSER_ARGS ??= "--no-sandbox";

const file = path.join(tmp, "driver.mjs");
await build({ stdin: { contents: `export * from "./src/main/flow/driver"; export * from "./src/main/flow/browser"; export { BUNDLED } from "./src/main/flow/selectors";`, resolveDir: process.cwd(), loader: "ts" }, bundle: true, platform: "node", format: "esm", outfile: file, logLevel: "error" });
const { FlowDriver, FlowBrowser, BUNDLED, findBrowser } = await import(pathToFileURL(file).href);
console.log(`Browser: ${findBrowser()?.name} (${findBrowser()?.file})`);

const map = { ...BUNDLED, times: QUICK };
const signal = () => new AbortController().signal, sleep = ms => new Promise(r => setTimeout(r, ms));
const until = async (what, fn, ms = 20_000) => { for (const end = Date.now() + ms; Date.now() < end; await sleep(150)) { const v = await fn(); if (v) return v; } throw new Error(`Not in time: ${what}`); };
const fails = async p => { try { await p; } catch (e) { return (caught = e); } throw new Error("It should have failed."); };
let count = 0, bad = 0, caught = null;
const parts = [];

/** One part: its own practice server, browser profile and driver. */
function part(name, options, run) { if (!only.length || only.some(o => name.toLowerCase().includes(o.toLowerCase()))) parts.push(() => go(name, options, run)); }
async function go(name, options, run) {
  const flow = await practiceFlow(options), dir = path.join(tmp, `p${++count}`), logs = [], notes = [], began = Date.now();
  const make = (find) => { const d = new FlowDriver(map, flow.url, new FlowBrowser(path.join(dir, "profile"), (m, l) => logs.push(`${l ?? "info"}: ${m}`), find), (m, l) => logs.push(`${l ?? "info"}: ${m}`)); d.onNotice = m => notes.push(m); return d; };
  const driver = make(), out = n => path.join(dir, `${n}.mp4`);
  /** The file is the clip of this prompt and of no other one. */
  const isClip = (f, prompt) => assert.deepEqual(fs.readFileSync(f), fs.readFileSync(flow.clips[flow.prompts().indexOf(prompt) % flow.clips.length]), `wrong file for "${prompt}"`);
  try {
    await run({ flow, driver, make, logs, notes, dir, out, isClip, clip: async (prompt, o = {}) => { const f = out(`c${flow.made.length}-${Math.random().toString(36).slice(2, 6)}`); await driver.download(await driver.generate(prompt, { signal: signal(), ...o }), f); isClip(f, prompt); return f; } });
    assert.equal(flow.untrusted, 0, "every click and key must be a real one"); assert.equal(flow.lost, 0, "the login went to another host");
    console.log(`PASS  ${name} (${((Date.now() - began) / 1000).toFixed(1)} s)`);
  } catch (e) { bad++; console.log(`FAIL  ${name}\n      ${e.stack?.split("\n").slice(0, 6).join("\n      ")}\n      log: ${logs.slice(-12).join("\n           ")}\n      made: ${JSON.stringify(flow.made)}${caught ? `\n      last expected error: ${caught.stack?.split("\n").slice(0, 4).join(" ")}` : ""}`); }
  finally { await driver.close().catch(e => console.log("      close:", e.message)); flow.close(); }
}
const picture = path.join(tmp, "Zara ស្រី.png");
fs.writeFileSync(picture, Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64"));

part("sign-in: on the real page, without the app", { user: "wait" }, async ({ flow, driver, clip, notes }) => {
  assert.deepEqual([(await driver.status()).step, (await driver.status()).open], ["closed", false]);
  await driver.open();
  const s = await until("the page about Flow", async () => { const x = await driver.status(); return x.step === "sign_in" && x.loggedIn !== null && x; });          // null = the page is not there yet (a slow computer)
  assert.equal(s.loggedIn, false);
  const e = await fails(driver.generate("too early", { signal: signal() }));
  assert.equal(e.what, "sign_in"); assert.equal(e.pause, true);
  flow.signIn();
  await until("signed in", async () => { const x = await driver.status(); return x.loggedIn === true && x.step === "ready"; });
  assert.ok(flow.hello.length > 0); assert.ok(flow.hello.every(h => h.webdriver === false), JSON.stringify(flow.hello));          // for Google it is a normal browser
  await clip("Zara ties bamboo with vine.", { aspect: "9:16", seconds: 8 });
  assert.deepEqual((({ prompt, aspect, count, seconds, mode, picture }) => ({ prompt, aspect, count, seconds, mode, picture }))(flow.made[0]), { prompt: "Zara ties bamboo with vine.", aspect: "9:16", count: 1, seconds: 8, mode: "video", picture: null });
  assert.equal(notes.length, 0);
});

part("several clips: text, new lines, wide, a clip that shows only after loading again", {}, async ({ flow, driver, clip }) => {
  await driver.open();
  await driver.generate("First shot.\n\nShe walks to the river,\n  slowly.", { aspect: "9:16", signal: signal() });
  assert.equal(flow.made[0].prompt, "First shot. She walks to the river, slowly.");
  await clip("Second shot, wide.", { aspect: "16:9", seconds: 6 });
  await clip("LATE third shot.", { aspect: "9:16", seconds: 5 });
  assert.deepEqual(flow.made.map(m => [m.aspect, m.seconds, m.count]), [["9:16", 8, 1], ["16:9", 6, 1], ["9:16", 6, 1]]);          // 5 seconds do not exist: the next longer one
  assert.equal(flow.projects.size, 1);
});

part("start pictures", {}, async ({ flow, clip }) => {
  await clip("She lifts the roof.", { imagePath: picture, aspect: "9:16" });
  await clip("She smiles.", { imagePath: picture, aspect: "9:16" });
  await clip("No picture now.", { aspect: "9:16" });
  const [a, b, c] = flow.made.map(m => m.picture);
  assert.match(a, /^clstudio-[0-9a-f]{10}\.png$/); assert.match(b, /^clstudio-[0-9a-f]{10}\.png$/); assert.notEqual(a, b); assert.equal(c, null);
  assert.ok(!flow.made.some(m => m.picture === "clstudio-0000000000.png"));
});

part("a start picture that stays also after loading again: a new project", { chip: "always" }, async ({ flow, clip }) => {
  await clip("With a picture.", { imagePath: picture });
  const e = await clip("Without a picture.").then(() => null, x => x);
  assert.ok(!e || e.pause, e?.message); assert.ok(flow.made.every(m => m.prompt !== "Without a picture." || m.picture === null));
});

part("layout with the agent panel", { layout: "panel" }, async ({ flow, clip }) => {
  await clip("Panel shot one.", { aspect: "9:16", seconds: 8 });
  await clip("Panel shot two.", { aspect: "9:16", seconds: 8, imagePath: picture });
  assert.deepEqual(flow.made.map(m => [m.mode, m.count, !!m.picture]), [["video", 1, false], ["video", 1, true]]);
});

part("layout with the / list", { layout: "command" }, async ({ flow, clip }) => {
  await clip("Command shot one.", { aspect: "9:16", seconds: 4 });
  await clip("Command shot two.", { aspect: "9:16", imagePath: picture });
  await clip("Command shot three.", { aspect: "16:9" });
  assert.deepEqual(flow.made.map(m => [m.aspect, m.count, !!m.picture]), [["9:16", 1, false], ["9:16", 1, true], ["16:9", 1, false]]);
});

part("length slider of Omni, with a plan", { model: "omni", plan: true }, async ({ flow, clip }) => {
  await clip("Fifteen seconds.", { seconds: 15 }); await clip("Three seconds.", { seconds: 3 });
  assert.deepEqual(flow.made.map(m => m.seconds), [15, 3]);
});

part("length: too long for the account or the model, nothing is sent", { model: "omni" }, async ({ flow, driver, clip }) => {
  const e = await fails(driver.generate("Too long.", { seconds: 15, signal: signal() }));
  assert.match(e.message, /Omni 1\.2 Flash.*up to 10 seconds.*set to 15/); assert.equal(e.pause, true);
  await clip("Ten seconds.", { seconds: 10 });
  flow.model = "lite";
  assert.match((await fails(driver.generate("Too long again.", { seconds: 15, signal: signal() }))).message, /Veo 3\.1 - Lite.*up to 8 seconds/);
  assert.deepEqual(flow.made.map(m => m.seconds), [10]);
});

part("not enough credits: nothing is sent, not even the picture", { model: "quality" }, async ({ flow, driver }) => {
  const e = await fails(driver.generate("Expensive.", { imagePath: picture, signal: signal() }));
  assert.equal(e.what, "credits"); assert.equal(flow.made.length, 0); assert.equal([...flow.projects.values()].flat().length, 0);
});

part("errors of Flow", {}, async ({ flow, driver, clip }) => {
  const one = p => fails(driver.generate(p, { signal: signal() }));
  const a = await one("FAIL please."), b = await one("POLICY please."), c = await one("UNUSUAL please."), d = await one("BUSY please.");
  assert.match(a.message, /could not make this clip.*Something went wrong/); assert.ok(!a.pause && !a.final);
  assert.match(b.message, /refused this prompt.*policies/); assert.ok(!b.pause);
  assert.equal(c.what, "slow_down"); assert.equal(c.pause, true); assert.equal(d.what, "slow_down");
  await clip("After the errors.");
  assert.equal(flow.made.length, 5);
});

part("two clips at the same time, the first one slower", {}, async ({ driver, out, isClip }) => {
  const get = async p => { const f = out(p); await driver.download(await driver.generate(p, { signal: signal() }), f); isClip(f, p); };
  await Promise.all(["SLOW one", "Two", "FAILS three", "Four"].map(p => (p.startsWith("FAILS") ? fails(driver.generate(p, { signal: signal() })) : get(p))));
});

part("the user opens a clip while the app waits", {}, async ({ flow, driver, out, isClip, clip }) => {
  await clip("Before.");
  const p = driver.generate("SLOW after.", { signal: signal() }); p.catch(() => undefined);
  await until("it was sent", () => flow.made.length === 2); await sleep(500);
  const page = await driver.browser.connect((await driver.browser.tabs())[0]);
  await page.send("Runtime.evaluate", { expression: `history.pushState(null, "", location.pathname + "/edit/abc"); dispatchEvent(new PopStateEvent("popstate"))` });
  const f = out("after"); await driver.download(await p, f); isClip(f, "SLOW after.");
  await clip("And one more.");
});

part("Flow asks the user something first", { terms: true }, async ({ flow, driver, notes }) => {
  const p = driver.generate("Terms.", { signal: signal() }); p.catch(() => undefined);
  await until("the notice", () => notes.length === 1); assert.match(notes[0], /asks you something/); assert.equal(flow.made.length, 0);
  flow.agree(); await p; assert.equal(flow.made.length, 1);
});

part("a click without effect is never paid twice; stop works", {}, async ({ flow, driver }) => {
  const e = await fails(driver.generate("IGNORED prompt.", { signal: signal() }));
  assert.match(e.message, /did not take the prompt/); assert.ok(!e.final);
  const ctl = new AbortController(), p = driver.generate("SLOW stop me.", { signal: ctl.signal }); p.catch(() => undefined);
  await until("sent", () => flow.made.length === 1); ctl.abort();
  assert.equal((await fails(p)).message, "cancelled");
});

part("the window is closed while Flow makes a clip", {}, async ({ flow, driver, clip }) => {
  const p = fails(driver.generate("SLOW and closed.", { signal: signal() }));
  await until("sent", () => flow.made.length === 1); await sleep(800);
  await driver.browser.close();
  const e = await p;
  assert.equal(e.final, true, "it must not be made again by itself"); assert.equal(e.pause, true); assert.match(e.message, /already sent/);
  assert.equal((await driver.status()).step, "closed");
  await clip("The next one opens the window again, still signed in.");
  assert.equal(flow.hello.length, 1, "the sign-in is remembered");
});

part("Google refuses the sign-in: a window without any line to the app", { user: "wait", refuse: 1 }, async ({ flow, driver, clip }) => {
  await driver.open(); await until("the page about Flow", async () => (await driver.status()).step === "sign_in");
  flow.signIn();
  await until("the plain window", async () => (await driver.status()).step === "sign_in_plain");
  assert.equal((await fails(driver.generate("too early", { signal: signal() }))).what, "sign_in");
  await sleep(1500); flow.signIn(); await until("the person signed in there", () => flow.logins === 1);
  await driver.signedIn();
  await until("signed in", async () => (await driver.status()).loggedIn === true);
  await clip("After the plain window.");
});

part("the app starts again while the window is still open", {}, async ({ driver, make, clip, flow }) => {
  await clip("Before the crash.");
  const second = make();
  assert.equal((await second.status()).open, true);
  await second.generate("After the crash.", { signal: signal() }); assert.equal(flow.made.length, 2);
  const e = await fails(driver.close().then(() => second.generate("x", { signal: AbortSignal.timeout(1) })));
  assert.equal(e.message, "cancelled");
});

if (process.platform === "linux") part("a browser that needs long to start, and one that does not start", {}, async ({ flow, dir }) => {
  const slow = path.join(dir, "slow.sh"); fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(slow, `#!/bin/bash\nsleep 5\nexec "${findBrowser().file}" "$@"\n`, { mode: 0o755 });
  const b = new FlowBrowser(path.join(dir, "slow"), () => undefined, () => ({ name: "Google Chrome", file: slow }), 4000);
  await b.start(flow.url); assert.equal(await b.running(), true); await b.close();
  const e = await fails(new FlowBrowser(path.join(dir, "none"), () => undefined, () => ({ name: "Google Chrome", file: "/bin/true" }), 1500).start(flow.url));
  assert.match(e.message, /Google Chrome did not start/);
});

if (process.platform !== "win32") part("the browser does not answer for some seconds", {}, async ({ driver, dir, clip }) => {
  const holder = () => Number(fs.readlinkSync(path.join(dir, "profile", "SingletonLock")).split("-").pop());
  for (const prompt of ["The first clip.", "The computer is busy with something else."]) {
    if (prompt !== "The first clip.") await clip(prompt);
    else { await driver.open(); await until("open", async () => (await driver.status()).loggedIn); }
    const pid = holder(); process.kill(pid, "SIGSTOP"); setTimeout(() => process.kill(pid, "SIGCONT"), 9000);
    await clip(`${prompt} Again.`); assert.equal(holder(), pid, "it must be the same browser, not a new one");
  }
});

if (process.platform !== "win32") part("a browser that hangs for ever is replaced", {}, async ({ driver, dir, clip }) => {
  const holder = () => Number(fs.readlinkSync(path.join(dir, "profile", "SingletonLock")).split("-").pop());
  await driver.open(); await until("open", async () => (await driver.status()).loggedIn);
  const pid = holder(); process.kill(pid, "SIGSTOP");
  assert.equal((await driver.status()).step, "closed");
  await driver.open(); assert.notEqual(holder(), pid); await clip("In the new window.");
});

part("the Flow page does not load", {}, async ({ flow, driver }) => {
  flow.close();          // like a computer without internet
  const e = await fails(driver.generate("nobody is there", { signal: signal() }));
  assert.equal(e.what, "page"); assert.equal(e.pause, true); assert.match(e.message, /did not load/); assert.equal(flow.made.length, 0);
});

part("no browser on this computer", {}, async ({ make }) => {
  const d = make(() => null);
  assert.deepEqual([(await d.status()).step, (await d.status()).browser], ["no_browser", null]);
  const e = await fails(d.open()); assert.equal(e.what, "browser"); assert.match(e.message, /google\.com\/chrome/);
});

part("Inspect Flow: two files without private details", {}, async ({ driver, clip, dir }) => {
  await clip("Look at this.");
  const { json, png } = await driver.inspect(path.join(dir, "support")), text = fs.readFileSync(json, "utf8");
  assert.ok(fs.statSync(png).size > 5000); assert.ok(!/@example\.com|Practice User/.test(text)); assert.match(text, /flow-prompt-box/); assert.ok(!/[0-9a-f]{8}-[0-9a-f]{4}-/.test(JSON.parse(text).url));
});

// on Linux three browsers at a time; on a real screen one after the other, because a window can cover another one
await Promise.all((process.platform === "linux" ? [0, 1, 2] : [0]).map(async () => { while (parts.length) await parts.shift()(); }));
try { fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 }); } catch { /* Windows can hold a file a moment longer */ }
console.log(`${count - bad} of ${count} parts passed.`);
process.exit(bad ? 1 : 0);
