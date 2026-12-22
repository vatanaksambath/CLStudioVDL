import fs from "node:fs";
import path from "node:path";
import { app, BrowserWindow, dialog, ipcMain, shell } from "electron";
import { JobQueue } from "./queue";
import { FlowDriver } from "./flow/driver";
import { loadSelectors } from "./flow/selectors";
import { getApiKeys, getSettings, setApiKey, updateSettings } from "./settings";
import { generateStory, planToJobs, type StoryPlan } from "./story/story";
import { TEMPLATES } from "./story/templates";
import { machineId, verifyLicense } from "./license";
import type { Job, LogLine, NewJob, Settings, StoryRequest } from "../shared/types";

let ui: BrowserWindow | null = null;
let driver: FlowDriver;
let queue: JobQueue;
const logs: LogLine[] = [];

function log(msg: string, level: LogLine["level"] = "info"): void {
  const line = { t: Date.now(), level, msg };
  logs.push(line); if (logs.length > 500) logs.shift();
  ui?.webContents.send("log", line);
  if (process.env.FAS_E2E) console.log(`[${level}] ${msg}`);
}

const safeName = (s: string) => s.replace(/[^\p{L}\p{N}_ -]+/gu, "_").trim().slice(0, 80) || "untitled";

async function runJob(job: Job, signal: AbortSignal): Promise<string> {
  const s = getSettings();
  const url = await driver.generate(job.prompt, { imagePath: job.kind === "frames2video" ? job.imagePath : undefined, signal });
  const dest = path.join(s.outputDir, safeName(job.project), `${safeName(job.name)}.mp4`);
  await driver.download(url, dest);
  log(`✔ Saved ${dest}`);
  return dest;
}

function createUi(): void {
  ui = new BrowserWindow({
    width: 1220, height: 820, minWidth: 980, minHeight: 640, title: "Flow Auto Studio",
    backgroundColor: "#0f1115",
    webPreferences: { preload: path.join(__dirname, "preload.js"), contextIsolation: true, sandbox: true },
  });
  void ui.loadFile(path.join(__dirname, "renderer", "index.html"));
  ui.on("closed", () => { ui = null; });
}

function registerIpc(): void {
  ipcMain.handle("app:info", async () => ({
    version: app.getVersion(), machineId: machineId(), templates: TEMPLATES.map(t => ({ id: t.id, name: t.name })),
    license: await verifyLicense(getSettings().licenseKey),
  }));
  ipcMain.handle("logs:get", () => logs);

  ipcMain.handle("settings:get", () => getSettings());
  ipcMain.handle("settings:set", (_e, patch: Partial<Settings>) => {
    const s = updateSettings(patch);
    queue.opts = s.queue;
    return s;
  });
  ipcMain.handle("settings:setKey", (_e, which: "gemini" | "claude", value: string) => setApiKey(which, value));
  ipcMain.handle("dialog:folder", async () => {
    const r = await dialog.showOpenDialog({ properties: ["openDirectory", "createDirectory"] });
    return r.canceled ? null : r.filePaths[0];
  });
  ipcMain.handle("dialog:images", async () => {
    const r = await dialog.showOpenDialog({ properties: ["openFile", "multiSelections"], filters: [{ name: "Images", extensions: ["png", "jpg", "jpeg", "webp"] }] });
    return r.canceled ? [] : r.filePaths;
  });
  ipcMain.handle("shell:open", (_e, p: string) => shell.openPath(p));

  ipcMain.handle("flow:open", () => { driver.open(); return true; });
  ipcMain.handle("flow:status", () => driver.status());
  ipcMain.handle("flow:inspect", async () => {
    const out = await driver.inspect(path.join(getSettings().outputDir, "_support"));
    log(`Inspect saved: ${out.json}`);
    shell.showItemInFolder(out.json);
    return out;
  });

  ipcMain.handle("queue:list", () => queue.list());
  ipcMain.handle("queue:add", (_e, jobs: NewJob[]) => queue.add(jobs));
  ipcMain.handle("queue:start", () => { queue.start(); log("Queue started"); });
  ipcMain.handle("queue:stop", () => { queue.stop(); log("Queue paused (jobs already in Flow will finish)"); });
  ipcMain.handle("queue:cancel", (_e, id: string) => queue.cancel(id));
  ipcMain.handle("queue:retry", (_e, id: string) => queue.retry(id));
  ipcMain.handle("queue:remove", (_e, id: string) => queue.remove(id));
  ipcMain.handle("queue:clearFinished", () => queue.clearFinished());

  ipcMain.handle("story:generate", async (_e, req: StoryRequest) => {
    const s = getSettings();
    log(`Writing story with ${s.ai.provider === "claude" ? s.ai.claudeModel : s.ai.geminiModel}…`);
    const plan = await generateStory(req, s.clipSeconds, s.ai, getApiKeys());
    const dir = path.join(s.outputDir, safeName(plan.seriesTitle));
    fs.mkdirSync(dir, { recursive: true });
    const f = path.join(dir, `story_EP${req.startEpisode}-${req.startEpisode + plan.episodes.length - 1}.json`);
    fs.writeFileSync(f, JSON.stringify(plan, null, 2));
    log(`Story saved: ${f}`);
    return plan;
  });
  ipcMain.handle("story:toQueue", (_e, plan: StoryPlan, dna?: string) =>
    queue.add(planToJobs(plan, safeName(plan.seriesTitle), dna)));
}

app.whenReady().then(async () => {
  const s = getSettings();
  const sel = await loadSelectors(s.selectorsUrl, app.getPath("userData"), m => log(m));
  driver = new FlowDriver(sel, s.flowUrl, log);
  queue = new JobQueue(runJob, s.queue);
  queue.on("update", (jobs: Job[]) => ui?.webContents.send("queue:update", jobs));
  registerIpc();
  if (process.env.FAS_E2E) {
    const { runE2E } = await import("./e2e");
    await runE2E({ driver, queue, log });
    return;
  }
  createUi();
  log(`Ready. Flow map version ${sel.version}.`);
});

app.on("window-all-closed", () => { if (process.platform !== "darwin") app.quit(); });
app.on("activate", () => { if (!ui) createUi(); });
