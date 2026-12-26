import { GUIDE_URL, LATEST_API, RELEASES_URL } from "../shared/app";
import fs from "node:fs";
import path from "node:path";
import { app, BrowserWindow, clipboard, dialog, ipcMain, Menu, shell, systemPreferences } from "electron";
import { MusicService, type Variant } from "./music/service";
import { GrowService, type GrowSource } from "./grow/service";
import { StudioService, type DownloadRequest } from "./studio/service";
import { errorInfo } from "./studio/http";
import { DubService } from "./dub/service";
import type { DubExportOptions, DubListenOptions, DubRights, SpeechModelId } from "../shared/dub";
import type { ClipPatch, QueueQuery, RepurposeOptions, RightsInput, SourcePlatform, TrendQuery } from "../shared/studio";
import type { BrandKit, CalendarItem, CompilationItem, Platform, ReleaseMeta, ShortMoment, TrendItem, VideoIdea } from "../shared/grow";
import { testConnection, type ConnectionId } from "./connections";
import Anthropic from "@anthropic-ai/sdk";
import { EditorService } from "./editor/service";
import { EditAssistant } from "./editor/assistant";
import type { EditOp } from "./editor/ops";
import { duration as timelineDuration } from "./editor/timeline";
import type { ExportOptions } from "../shared/editor";
import { lyricStats, SUNO_STEPS } from "./music/songwriter";
import { bestPostTimes, upcomingSlots } from "../shared/markets";
import { JobQueue } from "./queue";
import { PreviewCopies } from "./preview";
import { FlowBrowser } from "./flow/browser";
import { FlowDriver } from "./flow/driver";
import { loadSelectors } from "./flow/selectors";
import { BUSY } from "./gemini";
import { freeChat } from "./ai/free";
import { getApiKeys, getSecret, getSettings, keysInKeychain, leaveKeychain, setApiKey, updateSettings } from "./settings";
import { generateStory, planToJobs, type StoryPlan } from "./story/story";
import { TEMPLATES } from "./story/templates";
import { machineId, verifyLicense } from "./license";
import type { Job, LogLine, NewJob, PlayerProblem, SecretName, Settings, StoryRequest } from "../shared/types";
import type { LyricLine, MusicProject, PostItem } from "../shared/music";

// files that other programs read (ffmpeg, the speech engine). In the installed app they are unpacked next to app.asar, because only the app itself can read inside it.
const outside = (...p: string[]) => path.join(app.getAppPath().replace(/app\.asar$/, "app.asar.unpacked"), ...p);
const FONTS_DIR = () => outside("assets", "fonts");          // lyrics, titles, subtitles

let ui: BrowserWindow | null = null;
let driver: FlowDriver;
let queue: JobQueue;
let music: MusicService;
let editor: EditorService;
let assistant: EditAssistant;
let grow: GrowService;
let studio: StudioService;
let dub: DubService;
let previews: PreviewCopies;
const logs: LogLine[] = [];

function log(msg: string, level: LogLine["level"] = "info"): void {
  const line = { t: Date.now(), level, msg };
  logs.push(line); if (logs.length > 500) logs.shift();
  ui?.webContents.send("log", line);
  if (process.env.FAS_E2E) console.log(`[${level}] ${msg}`);
}
BUSY.say = t => log(t, "warn");

const safeName = (s: string) => s.replace(/[^\p{L}\p{N}_ -]+/gu, "_").trim().slice(0, 80) || "untitled";

async function runJob(job: Job, signal: AbortSignal): Promise<string> {
  const s = getSettings();
  const url = await driver.generate(job.prompt, { imagePath: job.kind === "frames2video" ? job.imagePath : undefined, aspect: job.aspect, seconds: s.clipSeconds, signal });
  const dest = path.join(s.outputDir, safeName(job.project), `${safeName(job.name)}.mp4`);
  await driver.download(url, dest);
  log(`✔ Saved ${dest}`);
  return dest;
}

function createUi(): void {
  ui = new BrowserWindow({
    width: 1220, height: 820, minWidth: 980, minHeight: 640, title: "CLStudioVDL",
    backgroundColor: "#0b0d12", icon: path.join(__dirname, "..", "build", "icon.png"),   // window icon (Windows / Linux)
    webPreferences: { preload: path.join(__dirname, "preload.js"), contextIsolation: true, sandbox: true },
  });
  void ui.loadFile(path.join(__dirname, "renderer", "index.html"));
  ui.on("closed", () => { ui = null; });
}

/** A Mac has one menu at the top of the screen. Copy, paste and ⌘Q work only when they are in it. */
function macMenu(): void {
  const say = (what: string) => {
    if (ui) { ui.show(); ui.webContents.send("menu", what); } else { createUi(); ui!.webContents.once("did-finish-load", () => ui?.webContents.send("menu", what)); }
  };
  const line = { type: "separator" } as const;
  app.setAboutPanelOptions({ applicationName: "CLStudioVDL", applicationVersion: app.getVersion(), version: "" });
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    { label: "CLStudioVDL", submenu: [{ role: "about" }, line, { label: "Settings…", accelerator: "Command+,", click: () => say("settings") }, line, { role: "services" }, line, { role: "hide" }, { role: "hideOthers" }, { role: "unhide" }, line, { role: "quit" }] },
    { role: "fileMenu" }, { role: "editMenu" },
    { label: "View", submenu: [{ role: "resetZoom" }, { role: "zoomIn" }, { role: "zoomOut" }, line, { role: "togglefullscreen" }] },
    { role: "windowMenu" },
    { role: "help", submenu: [{ label: "User Guide", click: () => void shell.openExternal(GUIDE_URL) }, { label: "Keyboard Shortcuts", click: () => say("shortcuts") }, { label: "What's New", click: () => void shell.openExternal(RELEASES_URL) }] },
  ]));
}

function registerIpc(): void {
  // AI texts without a key: the window shows the request, and the user brings the answer of a free AI chat
  freeChat.start(a => ui?.webContents.send("free:ask", a));
  ipcMain.handle("free:open", () => freeChat.open());
  ipcMain.handle("free:answer", (_e, id: number, text: string) => freeChat.answer(id, String(text)));
  ipcMain.handle("free:stop", (_e, id: number) => freeChat.stop(id));
  ipcMain.handle("free:paste", () => clipboard.readText());
  ipcMain.handle("app:info", async () => ({
    version: app.getVersion(), machineId: machineId(), templates: TEMPLATES.map(t => ({ id: t.id, name: t.name })),
    license: await verifyLicense(getSettings().licenseKey),
  }));
  ipcMain.handle("logs:get", () => logs);
  // a Mac asks the user for the microphone; the tests use a microphone that is not real, there is nothing to ask
  ipcMain.handle("app:microphone", () => process.platform !== "darwin" || app.commandLine.hasSwitch("use-fake-device-for-media-stream") || systemPreferences.askForMediaAccess("microphone"));

  ipcMain.handle("settings:get", () => getSettings());
  ipcMain.handle("settings:set", (_e, patch: Partial<Settings>) => {
    const s = updateSettings(patch);
    queue.opts = s.queue;
    return s;
  });
  ipcMain.handle("keys:inKeychain", () => keysInKeychain());
  ipcMain.handle("keys:leaveKeychain", (_e, move: boolean) => leaveKeychain(move));
  ipcMain.handle("settings:setKey", (_e, which: SecretName, value: string) => {
    if (!["gemini", "claude", "klingAccess", "klingSecret", "facebook", "fal", "youtube", "tikhub", "dtk", "azure"].includes(which)) throw new Error("Unknown key");
    return setApiKey(which, value);
  });
  ipcMain.handle("dialog:folder", async () => {
    const r = await dialog.showOpenDialog({ properties: ["openDirectory", "createDirectory"] });
    return r.canceled ? null : r.filePaths[0];
  });
  ipcMain.handle("dialog:images", async () => {
    const r = await dialog.showOpenDialog({ properties: ["openFile", "multiSelections"], filters: [{ name: "Images", extensions: ["png", "jpg", "jpeg", "webp"] }] });
    return r.canceled ? [] : r.filePaths;
  });
  ipcMain.handle("shell:open", (_e, p: string) => shell.openPath(p));
  ipcMain.handle("shell:show", (_e, p: string) => shell.showItemInFolder(p));
  // newest release on GitHub (for "a new version is available"); null when offline or none yet
  ipcMain.handle("app:latest", async () => {
    const url = process.env.FAS_UPDATE_URL ?? LATEST_API;
    if (!url) return null;
    try {
      const r = await fetch(url, { headers: { Accept: "application/vnd.github+json", "User-Agent": "CLStudioVDL-app" }, signal: AbortSignal.timeout(8000) });
      if (!r.ok) return null;
      const j = await r.json() as { tag_name?: string; html_url?: string; body?: string };
      return j.tag_name ? { version: j.tag_name.replace(/^v/, ""), url: j.html_url ?? RELEASES_URL, notes: (j.body ?? "").slice(0, 3000) } : null;
    } catch { return null; }
  });
  ipcMain.handle("shell:external", (_e, url: string) => {
    if (!/^https:\/\//.test(url)) throw new Error("Only https links can be opened.");
    return shell.openExternal(url);
  });
  const pick = (name: string, extensions: string[], multi = false) => async () => {
    const r = await dialog.showOpenDialog({ properties: multi ? ["openFile", "multiSelections"] : ["openFile"], filters: [{ name, extensions }] });
    return r.canceled ? (multi ? [] : null) : (multi ? r.filePaths : r.filePaths[0]);
  };
  ipcMain.handle("dialog:audio", pick("Audio", ["mp3", "wav", "m4a", "flac", "ogg"]));
  ipcMain.handle("dialog:media", pick("Video, pictures, sound", ["mp4", "mov", "webm", "mkv", "m4v", "png", "jpg", "jpeg", "webp", "gif", "bmp", "jfif", "avif", "mp3", "wav", "m4a", "aac", "flac", "ogg"], true));

  // small copies of files that a player in the window cannot show
  ipcMain.handle("preview:get", (_e, file: string, problem: PlayerProblem) => previews.get(file, problem));
  ipcMain.handle("preview:more", (_e, files: string[]) => previews.more(files));

  // ---------- video editor ----------
  ipcMain.handle("editor:list", () => editor.list());
  ipcMain.handle("editor:get", (_e, id: string) => editor.get(id));
  ipcMain.handle("editor:create", (_e, name: string, aspect: "9:16" | "16:9" | "1:1" | "4:5") => editor.create(name, aspect));
  ipcMain.handle("editor:rename", (_e, id: string, name: string) => editor.rename(id, name));
  ipcMain.handle("editor:remove", (_e, id: string) => { editor.remove(id); assistant.reset(id); });
  ipcMain.handle("editor:apply", (_e, id: string, ops: EditOp[]) => editor.apply(id, ops));
  ipcMain.handle("editor:undo", (_e, id: string) => editor.undoStep(id));
  ipcMain.handle("editor:redo", (_e, id: string) => editor.redoStep(id));
  ipcMain.handle("editor:import", (_e, id: string, files: string[], add: boolean) => editor.importMedia(id, files, add));
  ipcMain.handle("editor:thumbs", (_e, id: string) => editor.thumbs(id));
  ipcMain.handle("editor:filmstrip", (_e, id: string, mediaId: string) => editor.filmstrip(id, mediaId));
  ipcMain.handle("editor:silences", (_e, id: string, min?: number, db?: number) => editor.silences(id, min, db));
  ipcMain.handle("editor:captions", (_e, id: string, style?: "bold-pop" | "clean" | "boxed" | "karaoke-yellow", words?: number, lang?: string) => editor.autoCaptions(id, style, words, lang));
  ipcMain.handle("editor:export", (_e, id: string, o: ExportOptions) => editor.export(id, o));
  ipcMain.handle("editor:cancel", (_e, id: string) => { editor.cancel(id); assistant.stop(id); });
  ipcMain.handle("editor:fromMusic", (_e, musicId: string, v?: 0 | 1) => editor.fromMusic(music.get(musicId), v ?? 0));
  ipcMain.handle("editor:queuePost", (_e, id: string, title: string, caption: string) => {
    const p = editor.get(id);
    if (!p.lastExport) throw new Error("Export the video first.");
    return music.queueFile(p.lastExport, title, caption, p.canvas.aspect, timelineDuration(p), id);
  });
  ipcMain.handle("ai:send", (_e, id: string, text: string) => assistant.send(id, text, ev => ui?.webContents.send("editor:chat", { id, ...ev })));
  ipcMain.handle("ai:reset", (_e, id: string) => assistant.reset(id));
  ipcMain.handle("ai:history", (_e, id: string) => assistant.history(id));
  ipcMain.handle("dialog:lrc", pick("Lyrics", ["lrc"]));
  ipcMain.handle("dialog:image", pick("Images", ["png", "jpg", "jpeg", "webp"]));
  ipcMain.handle("dialog:video", pick("Video", ["mp4", "mov", "webm"]));

  ipcMain.handle("flow:open", async () => { await driver.open(); return true; });
  ipcMain.handle("flow:signedIn", async () => { await driver.signedIn(); return true; });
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
  // ---------- music video ----------
  ipcMain.handle("music:list", () => music.list());
  ipcMain.handle("music:get", (_e, id: string) => music.get(id));
  ipcMain.handle("music:create", (_e, idea: string) => music.create(idea));
  ipcMain.handle("music:patch", (_e, id: string, patch: Partial<MusicProject>) => music.patch(id, patch));
  ipcMain.handle("music:remove", (_e, id: string) => music.remove(id));
  ipcMain.handle("music:cancel", (_e, id: string) => music.cancel(id));
  ipcMain.handle("music:sunoSteps", () => SUNO_STEPS);
  ipcMain.handle("music:lyricStats", (_e, text: string) => lyricStats(text));
  ipcMain.handle("music:writeSong", (_e, id: string, req: Parameters<MusicService["writeSong"]>[1]) => music.writeSong(id, req));
  ipcMain.handle("music:importAudio", (_e, id: string, file: string) => music.importAudio(id, file));
  ipcMain.handle("music:retempo", (_e, id: string, f: 0.5 | 2) => music.retempo(id, f));
  ipcMain.handle("music:syncLyrics", (_e, id: string, mode: "ai" | "spread", text?: string) => music.syncLyrics(id, mode, text));
  ipcMain.handle("music:setLyrics", (_e, id: string, lines: LyricLine[]) => music.setLyrics(id, lines));
  ipcMain.handle("music:importLrc", (_e, id: string, file: string) => music.importLrc(id, file));
  ipcMain.handle("music:exportLrc", (_e, id: string) => { const f = music.exportLrc(id); shell.showItemInFolder(f); return f; });
  ipcMain.handle("music:addRefs", (_e, id: string, files: string[]) => music.addRefs(id, files));
  ipcMain.handle("music:removeRef", (_e, id: string, file: string) => music.removeRef(id, file));
  ipcMain.handle("music:plan", (_e, id: string, ai: boolean) => music.planStoryboard(id, ai));
  ipcMain.handle("music:images", (_e, id: string, ids?: number[], force?: boolean, v?: Variant) => music.generateImages(id, ids, force, v));
  ipcMain.handle("music:animate", (_e, id: string, ids?: number[], force?: boolean, v?: Variant) => music.animate(id, ids, force, v));
  ipcMain.handle("music:lipSync", (_e, id: string, ids?: number[], v?: Variant) => music.lipSync(id, ids, v));
  ipcMain.handle("music:importVocals", (_e, id: string, file: string) => music.importVocals(id, file));
  ipcMain.handle("music:sceneMedia", (_e, id: string, scene: number, kind: "image" | "clip", file: string, v?: Variant) => music.setSceneMedia(id, scene, kind, file, v ?? 0));
  ipcMain.handle("music:estimate", (_e, id: string) => music.estimate(id));
  ipcMain.handle("music:render", (_e, id: string, q: "draft" | "final", which?: "all" | "main" | "alt") => music.render(id, q, which));
  ipcMain.handle("music:queuePost", (_e, id: string, kind: "full" | "hook" | "alt") => music.queuePost(id, kind));
  ipcMain.handle("conn:test", (_e, which: ConnectionId) => testConnection(which, { music, flow: () => driver.status() }));
  ipcMain.handle("posts:list", () => music.posts());
  ipcMain.handle("posts:byHand", (_e, id: string) => music.postedByHand(id));
  ipcMain.handle("posts:update", (_e, id: string, patch: Partial<PostItem>) => music.updatePost(id, patch));
  // approve = safety check first; a failed check blocks, warnings need the user's OK (acceptWarnings)
  ipcMain.handle("posts:approve", (_e, id: string, acceptWarnings?: boolean) => grow.approve(id, !!acceptWarnings));
  ipcMain.handle("posts:safety", (_e, id: string) => grow.safety(id));
  ipcMain.handle("posts:safetyAll", () => grow.safetyReports());
  ipcMain.handle("posts:reject", (_e, id: string) => music.rejectPost(id));
  ipcMain.handle("posts:remove", (_e, id: string) => music.removePost(id));
  ipcMain.handle("fb:check", () => music.fb().check());
  ipcMain.handle("fb:times", () => { const g = getSettings().grow; return upcomingSlots(g.markets, g.postTimes); });
  ipcMain.handle("grow:bestTimes", (_e, codes: string[], n: number) => bestPostTimes(codes, n));

  // ---------- grow ----------
  ipcMain.handle("grow:trends", (_e, o: { youtube: boolean; niche: boolean; google: boolean; manual?: string }) => grow.trends(o));
  ipcMain.handle("grow:ideas", (_e, items: TrendItem[], count: number) => grow.ideas(items, count));
  ipcMain.handle("grow:ideaToMusic", (_e, idea: VideoIdea, brandId?: string) => grow.ideaToMusic(idea, brandId));
  ipcMain.handle("grow:postPack", (_e, src: GrowSource, isShort?: boolean) => grow.postPack(src, isShort));
  ipcMain.handle("grow:thumbnails", (_e, src: GrowSource, o: Parameters<GrowService["thumbnails"]>[1]) => grow.thumbnails(src, o));
  ipcMain.handle("grow:moments", (_e, src: GrowSource, n: number, min: number, max: number) => grow.moments(src, n, min, max));
  ipcMain.handle("grow:shorts", (_e, src: GrowSource, m: ShortMoment[], o: Parameters<GrowService["makeShorts"]>[2]) => grow.makeShorts(src, m, o));
  ipcMain.handle("grow:queueClip", (_e, file: string, title: string, src: GrowSource) => grow.queueClip(file, title, src));
  ipcMain.handle("grow:compSources", () => grow.compilationSources());
  ipcMain.handle("grow:compile", (_e, o: { title: string; items: CompilationItem[]; aspect: "16:9" | "9:16" | "1:1"; fade: number; nowPlaying: boolean; repeat: number; brandId?: string }) => grow.compilation(o));
  ipcMain.handle("grow:subtitles", (_e, src: GrowSource, langs: string[], burn?: string) => grow.subtitles(src, langs, burn));
  ipcMain.handle("grow:release", (_e, id: string, meta: ReleaseMeta, cover?: string) => grow.release(id, meta, cover));
  ipcMain.handle("grow:brands", () => grow.listBrands());
  ipcMain.handle("grow:saveBrand", (_e, k: Partial<BrandKit> & { name: string }) => grow.saveBrand(k));
  ipcMain.handle("grow:removeBrand", (_e, id: string) => grow.removeBrand(id));
  ipcMain.handle("grow:applyBrand", (_e, musicId: string, brandId: string) => grow.applyBrand(musicId, brandId));
  ipcMain.handle("grow:brandVideos", (_e, musicId: string) => grow.brandVideos(musicId));
  ipcMain.handle("grow:calendar", () => grow.listCalendar());
  ipcMain.handle("grow:planWeek", (_e, o: { start: string; days: number; perDay: number; platforms: Platform[]; ideas: VideoIdea[] }) => grow.planWeek(o));
  ipcMain.handle("grow:updateCal", (_e, id: string, p: Partial<CalendarItem>) => grow.updateCalendar(id, p));
  ipcMain.handle("grow:removeCal", (_e, id: string) => grow.removeCalendar(id));
  ipcMain.handle("grow:calSongs", (_e, ids: string[], write: boolean) => grow.calendarSongs(ids, write));
  ipcMain.handle("grow:calVideos", (_e, ids: string[]) => grow.calendarVideos(ids));
  ipcMain.handle("grow:calReview", (_e, ids: string[]) => grow.toReview(ids));
  ipcMain.handle("grow:refreshStats", () => grow.refreshStats());
  ipcMain.handle("grow:stats", () => grow.statsView());
  ipcMain.handle("grow:cancel", () => grow.cancel());
  ipcMain.handle("dialog:anyVideo", pick("Video", ["mp4", "mov", "webm", "mkv", "m4v"], true));

  // ---------- repurpose ----------
  // the window gets errors as one text: what happened and what to do next
  const plain = (area: string) => <A extends unknown[]>(name: string, fn: (...a: A) => unknown) => ipcMain.handle(`${area}:${name}`, async (_e, ...a: unknown[]) => {
    try { return await fn(...(a as A)); } catch (e) { const i = errorInfo(e); throw new Error(i.hint ? `${i.message} ${i.hint}` : i.message); }
  });
  const st = plain("studio"), db = plain("dub");
  st("state", () => studio.state());
  st("trends", (q: TrendQuery) => studio.trends(q));
  st("links", (text: string) => studio.links(text));
  st("topics", (p: SourcePlatform | "all", region: string) => studio.topics(p, region));
  st("queue", (q: QueueQuery) => studio.queue(q));
  st("videos", (ids: string[]) => studio.videos(ids));
  st("rights", (ids: string[], r: RightsInput) => studio.setRights(ids, r));
  st("upload", (files: string[]) => studio.upload(files));
  st("attach", (id: string, file: string) => studio.attach(id, file));
  st("remove", (ids: string[]) => studio.removeSources(ids));
  st("saveWatch", (w: Parameters<StudioService["saveWatch"]>[0]) => studio.saveWatch(w));
  st("removeWatch", (id: string) => studio.removeWatch(id));
  st("runWatch", (id: string) => studio.runWatch(id));
  st("download", (ids: string[], r?: DownloadRequest, batch?: boolean) => studio.download(ids, r, batch));
  st("repurpose", (ids: string[], o?: Partial<RepurposeOptions>) => studio.repurpose(ids, o));
  st("job", (id: string) => studio.job(id));
  st("cancelJob", (id: string) => studio.jobs.cancel(id));
  st("retryJob", (id: string) => studio.jobs.retry(id));
  st("removeJob", (id: string) => studio.jobs.remove(id));
  st("patchClip", (id: string, p: ClipPatch) => studio.patchClip(id, p));
  st("clipSource", (id: string) => studio.clipSource(id));
  st("renderClip", (id: string) => studio.renderClip(id));
  st("cancelClip", (id: string) => studio.jobs.cancelClip(id));
  st("recording", (id: string, data: Uint8Array, ext: string) => studio.saveRecording(id, data, ext));
  st("zip", (jobId: string) => studio.zip(jobId));
  st("toReview", (clipId: string) => studio.toReview(clipId));
  st("toEditor", (clipId: string) => studio.toEditor(clipId));
  st("test", (id: string) => studio.testSource(id));
  st("apiKey", () => studio.apiKey());
  st("newApiKey", () => studio.newApiKey());
  st("setApi", (on: boolean, port?: number) => studio.setApi(on, port));

  // ---------- dubbing ----------
  type D = DubService;
  db("state", () => dub.state());
  db("list", () => dub.list());
  db("get", (id: string) => dub.view(id));
  db("create", (video: string, r: Pick<DubRights, "kind" | "note">) => dub.create(video, r));
  db("relink", (id: string, video: string) => dub.relink(id, video));
  db("remove", (id: string) => dub.remove(id));
  db("patch", (id: string, x: Parameters<D["patch"]>[1]) => dub.patch(id, x));
  db("logo", (id: string, file: string) => dub.setLogo(id, file));
  db("undo", (id: string) => dub.undoStep(id));
  db("redo", (id: string) => dub.redoStep(id));
  db("line", (id: string, line: string, x: Parameters<D["setLine"]>[2]) => dub.setLine(id, line, x));
  db("speaker", (id: string, lines: string[], c: string) => dub.setSpeaker(id, lines, c));
  db("addLine", (id: string, at: number) => dub.addLine(id, at));
  db("removeLines", (id: string, lines: string[]) => dub.removeLines(id, lines));
  db("split", (id: string, line: string, at?: number) => dub.splitLine(id, line, at));
  db("join", (id: string, lines: string[]) => dub.joinLines(id, lines));
  db("addCharacter", (id: string, x: Parameters<D["addCharacter"]>[1]) => dub.addCharacter(id, x));
  db("character", (id: string, c: string, x: Parameters<D["setCharacter"]>[2]) => dub.setCharacter(id, c, x));
  db("removeCharacter", (id: string, c: string, to?: string) => dub.removeCharacter(id, c, to));
  db("listen", (id: string, o: DubListenOptions) => dub.listen(id, o));
  db("speakers", (id: string, count: number) => dub.findSpeakers(id, count));
  db("translate", (id: string, lines?: string[], again?: boolean) => dub.translate(id, lines, again));
  db("shorten", (id: string, lines?: string[]) => dub.shorten(id, lines));
  db("voices", (lang: string) => dub.voices(lang));
  db("makeVoices", (id: string, lines?: string[], again?: boolean) => dub.makeVoices(id, lines, again));
  db("tryVoice", (id: string, c: string) => dub.tryVoice(id, c));
  db("voiceFile", (id: string, line: string, file: string) => dub.ownVoice(id, line, { file }));
  db("record", (id: string, line: string, data: Uint8Array, ext: string) => dub.ownVoice(id, line, { data, ext }));
  db("dropVoices", (id: string, lines: string[]) => dub.dropVoices(id, lines));
  db("sounds", (id: string, lines: string[]) => dub.sounds(id, lines));
  db("peekSubs", (id: string, file: string) => dub.peekSubs(id, file));
  db("importSubs", (id: string, file: string, as: "original" | "translation") => dub.importSubs(id, file, as));
  db("exportSubs", (id: string, what: "original" | "translation", format: "srt" | "vtt") => dub.exportSubs(id, what, format));
  db("prepareMusic", (id: string) => dub.prepareMusic(id));
  db("export", (id: string, o: DubExportOptions) => dub.export(id, o));
  db("toReview", (id: string) => dub.toReview(id));
  db("toEditor", (id: string) => dub.toEditor(id));
  db("cancel", (id: string) => dub.cancel(id));
  db("getModel", (m: SpeechModelId) => dub.getModel(m)); db("ear", (language?: string) => dub.ear(language));
  db("stopModel", () => dub.stopModel());
  db("removeModel", (m: SpeechModelId) => dub.removeModel(m));
  ipcMain.handle("dialog:subs", pick("Subtitles", ["srt", "vtt"]));

  ipcMain.handle("story:toQueue", (_e, plan: StoryPlan, dna?: string) =>
    queue.add(planToJobs(plan, safeName(plan.seriesTitle), dna)));
}

app.whenReady().then(async () => {
  const s = getSettings();
  const sel = await loadSelectors(s.selectorsUrl, app.getPath("userData"), m => log(m));
  driver = new FlowDriver(sel, s.flowUrl, new FlowBrowser(path.join(app.getPath("userData"), "flow-browser"), log), log);
  driver.onNotice = m => ui?.webContents.send("notice", m);
  queue = new JobQueue(runJob, s.queue);
  queue.on("update", (jobs: Job[]) => ui?.webContents.send("queue:update", jobs));
  queue.on("paused", (why: string) => { log(`Queue paused: ${why}`, "warn"); ui?.webContents.send("notice", `The queue is paused. ${why}`); });
  music = new MusicService({
    settings: getSettings, keys: getApiKeys, secret: getSecret,
    flow: () => ({ generate: (prompt, o) => driver.generate(prompt, o), download: (url, dest) => driver.download(url, dest) }),
    fontsDir: FONTS_DIR(),
    dataDir: app.getPath("userData"),
    log, emit: (ch, data) => ui?.webContents.send(ch, data),
  });
  editor = new EditorService({ settings: getSettings, keys: getApiKeys, fontsDir: FONTS_DIR(), log, hear: (file, seconds, language, o) => dub.hearFile(file, seconds, language, o),
    emit: (ch, data) => ui?.webContents.send(ch, data) });
  assistant = new EditAssistant({
    editor,
    client: () => {
      const key = getApiKeys().claudeKey;
      if (!key) throw new Error("Claude edits need a Claude API key. Add it in Settings.");
      return new Anthropic({ apiKey: key });
    },
    model: () => getSettings().ai.claudeModel,
    log,
  });
  grow = new GrowService({
    settings: getSettings, keys: getApiKeys, secret: getSecret, music, editor,
    dataDir: app.getPath("userData"), fontsDir: FONTS_DIR(), log,
    emit: (ch, data) => ui?.webContents.send(ch, data),
    // test-only endpoints (the UI test runs local fake servers); unset in normal use
    youtubeBase: process.env.FAS_YT_BASE, trendsUrl: process.env.FAS_TRENDS_URL, graphBase: process.env.FAS_GRAPH_BASE,
    clipChecks: (project, video) => studio.postChecks(project, video), repurposed: files => files.flatMap(file => { const d = dub.origin(file), known = studio.usedIn([d?.video ?? file]); return known.length ? known.map(u => ({ ...u, file: path.resolve(file) })) : d ? [d.use] : []; }),
  });
  const fake = process.env.FAS_STUDIO_BASE;       // test only: one local server that plays all platforms
  studio = new StudioService({
    settings: getSettings, updateSettings, keys: getApiKeys, secret: getSecret, setSecret: (n, v) => void setApiKey(n, v),
    dataDir: path.join(app.getPath("userData"), "studio"), fontsDir: FONTS_DIR(), faceFile: path.join(app.getAppPath(), "assets", "vision", "facefinder"), version: app.getVersion(),
    queueFile: (...a) => music.queueFile(...a), fileInUse: f => music.posts().some(p => path.resolve(p.video) === path.resolve(f)) || editor.uses(f) || dub.uses(f), editor, ear: () => (dub.ear().mb ? null : (sound, seconds) => dub.hearFile(sound, seconds)), freeVoice: names => dub.freeVoice(names), log, emit: (ch, data) => ui?.webContents.send(ch, data),
    ...(fake ? { bases: { youtube: `${fake}/yt`, graph: `${fake}/graph`, bilibili: `${fake}/bili`, bilibiliSearch: `${fake}/bilisearch`, tiktokWeb: `${fake}/ttweb`, youtubeWeb: `${fake}/ytweb`, archive: `${fake}/ia`, commons: `${fake}/wm`, nasa: `${fake}/nasa`, peertube: `${fake}/pt` } } : {}),
  });
  dub = new DubService({
    settings: getSettings, keys: getApiKeys, azureKey: () => getSecret("azure"), dataDir: app.getPath("userData"), fontsDir: FONTS_DIR(),
    speechFile: outside("dist", "speech.js"), vadFile: outside("assets", "speech", "silero_vad.onnx"),
    editor, queueFile: (...a) => music.queueFile(...a), log, emit: (ch, data) => ui?.webContents.send(ch, data),
    inUse: dir => {
      const files = (fs.readdirSync(dir, { recursive: true }) as string[]).filter(f => /\.mp4$/i.test(f)).map(f => path.resolve(dir, f)), waits = (f: string) => music.posts().some(p => path.resolve(p.video) === f && p.status !== "posted" && p.status !== "rejected");
      return files.some(waits) ? "Review & Post" : files.some(f => editor.uses(f)) ? "the Video Editor" : "";
    },
    // test only: local servers instead of Microsoft and GitHub
    test: { azureBase: process.env.FAS_AZURE_BASE, modelHome: process.env.FAS_SPEECH_BASE, modelSums: process.env.FAS_SPEECH_SUMS ? JSON.parse(process.env.FAS_SPEECH_SUMS) as Record<string, string> : undefined },
  });
  previews = new PreviewCopies(path.join(app.getPath("userData"), "preview"), p => ui?.webContents.send("preview:progress", p), m => log(m, "warn"));
  previews.clean();
  registerIpc();
  if (process.env.FAS_E2E) {
    const { runE2E } = await import("./e2e");
    await runE2E({ driver, queue, log });
    return;
  }
  if (process.platform === "darwin") macMenu();
  createUi(); started = true;
  void studio.start();
  log(`Ready. Flow map version ${sel.version}.`);
});

let started = false;
// stop running downloads and renders cleanly: they can be continued after the next start ("Retry")
let stopping = false;
app.on("before-quit", e => {
  if (stopping || !studio) return;
  e.preventDefault(); stopping = true; previews.stop(); dub.stop();
  void Promise.race([Promise.allSettled([studio.stop(), driver.close()]), new Promise(r => setTimeout(r, 4000))]).catch(() => undefined).then(() => app.quit());
});
app.on("window-all-closed", () => { if (process.platform !== "darwin") app.quit(); });
app.on("activate", () => { if (!ui && started) createUi(); });          // Mac: a click on the icon in the Dock opens the window again
