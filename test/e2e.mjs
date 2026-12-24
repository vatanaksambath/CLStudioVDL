// End-to-end test: the real app (Electron) makes clips on the practice copy of Flow (test/flow-kit.mjs), in a real browser.
// Before that, test/flow-live.mjs goes through all layouts and errors of the page with the driver alone.
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { practiceFlow } from "./flow-kit.mjs";

const live = spawnSync(process.execPath, ["test/flow-live.mjs"], { stdio: "inherit" });

const flow = await practiceFlow({ layout: "panel" });
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "Zara's e2e-")), out = path.join(tmp, "result.json"), profile = path.join(tmp, "profile");
const electron = (await import("electron")).default, useXvfb = process.platform === "linux" && !process.env.DISPLAY;
if (fs.existsSync("/opt/pw-browsers/chromium") && !process.env.FAS_BROWSER) process.env.FAS_BROWSER = "/opt/pw-browsers/chromium";
if (process.platform === "linux") process.env.FAS_BROWSER_ARGS ??= "--no-sandbox";
const env = { ...process.env, FAS_E2E: "1", FAS_E2E_OUT: out, FAS_E2E_DIR: path.join(tmp, "inspect"), FAS_FLOW_URL: flow.url, FAS_SELECTORS_URL: `${flow.url}flow-map.json`, ...(process.platform === "darwin" ? {} : { HOME: tmp }) };          // on a Mac the browser finds its keychain through HOME: with another one it asks, and loads no page
const child = spawn(useXvfb ? "xvfb-run" : electron, [...(useXvfb ? ["-a", electron] : []), ".", "--no-sandbox", `--user-data-dir=${profile}`], { env, stdio: "inherit" });
const slow = setTimeout(() => { console.error("The app did not end in time."); child.kill(); }, 240_000);
const code = await new Promise(r => child.on("exit", r));
clearTimeout(slow); flow.close();

const result = fs.existsSync(out) ? JSON.parse(fs.readFileSync(out, "utf8")) : { ok: false, error: "no result" };
if (!result.ok) { console.error(result.error, flow.made); process.exit(1); }
const byName = Object.fromEntries(result.jobs.map(j => [j.name, j])), same = (job, prompt) => job?.status === "done" && fs.readFileSync(job.outputPath).equals(fs.readFileSync(flow.clips[flow.prompts().indexOf(prompt) % flow.clips.length]));
const [one, two] = ["Drone shot of a bamboo forest at sunrise, a woman walks in.", "Close-up of hands tying bamboo with vine, satisfying."];
const left = () => { try { return (process.platform === "win32" ? execFileSync("powershell", ["-NoProfile", "-Command", "Get-CimInstance Win32_Process | ForEach-Object CommandLine"], { encoding: "utf8" }) : execFileSync("ps", ["-ww", "-A", "-o", "command="], { encoding: "utf8" })).split("\n").filter(l => l.includes("flow-browser") && l.includes(path.basename(tmp))); } catch { return []; } };
for (let n = 0; n < 20 && left().length; n++) await new Promise(r => setTimeout(r, 300));
const checks = [
  ["the driver alone (all parts above)", live.status === 0],
  ["the browser is a normal one for the sign-in page", flow.hello.length === 1 && flow.hello[0].webdriver === false],
  ["every prompt arrived alone and complete", flow.prompts().slice(0, 2).join("|") === `${one}|${two}` || void console.error(flow.prompts())],
  ["shape and length as asked", JSON.stringify(flow.made.slice(0, 2).map(m => [m.aspect, m.seconds, m.count])) === JSON.stringify([["9:16", 8, 1], ["16:9", 8, 1]]) || void console.error(flow.made)],
  ["clip 1 downloaded", same(byName.EP01_S1, one)],
  ["clip 2 downloaded", same(byName.EP01_S2, two)],
  ["clip 3: error of Flow noticed, tried twice", byName.EP01_S3?.status === "failed" && byName.EP01_S3.attempts === 2 && /could not make this clip/.test(byName.EP01_S3.error) || void console.error(byName.EP01_S3)],
  ["unusual activity: the queue stops and keeps the clip", /asks for a break/.test(result.paused.why) && result.paused.job.status === "queued" && !result.paused.active && flow.prompts().filter(p => /UNUSUAL/.test(p)).length === 1 || void console.error(result.paused)],
  ["only real clicks and keys", flow.untrusted === 0],
  ["inspect files written", fs.existsSync(result.inspect.json) && fs.existsSync(result.inspect.png)],
  ["the Flow window closed with the app", left().length === 0 || void console.error(left())],
];
for (const [name, ok] of checks) console.log(`${ok ? "PASS" : "FAIL"}  ${name}`);
console.log("electron exit code", code, "| output in", tmp);
process.exit(checks.every(c => c[1]) ? 0 : 1);
