import type { Api } from "../preload/preload";
import type { Job, JobKind, LogLine, Settings } from "../shared/types";
import type { StoryPlan } from "../main/story/story";
import { initMusic } from "./music";
import { initEditor } from "./editor";
import { initGrow } from "./grow";
import { initStudio } from "./studio";
import { initDub } from "./dub";
import { initFree } from "./free";
import { flowSays } from "./flowText";
import { initHome, settingsMarkets, showSettingsMarkets } from "./home";
import { AZURE_REGIONS } from "../shared/dub";
import { GUIDE_URL, newer, releaseUrl } from "../shared/app";
import { applyLang, type Lang, words } from "./i18n";
import { applyMode, applyTheme, attempt, emptyState, errMsg, hydrateIcons, openTab, showError, showShortcuts, toast } from "./ui";

const api = (window as unknown as { api: Api }).api;
const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const esc = (s: string) => s.replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!));
const val = (id: string) => ($<HTMLInputElement>(id)).value;
const num = (id: string) => Number(val(id));

// ---------- tabs ----------
document.querySelectorAll<HTMLButtonElement>(".tab").forEach(b => b.addEventListener("click", () => {
  document.querySelectorAll(".tab").forEach(x => x.classList.toggle("active", x === b));
  document.querySelectorAll(".panel").forEach(p => p.classList.toggle("active", p.id === `tab-${b.dataset.tab}`));
  if (b.dataset.tab === "settings") void loadSettings();   // always show what is saved now
}));

// ---------- log ----------
const fmt = (l: LogLine) => `${new Date(l.t).toLocaleTimeString()}  ${l.level === "info" ? "" : l.level.toUpperCase() + "  "}${l.msg}`;
const logBox = $("logBox");
const addLog = (l: LogLine) => { logBox.textContent += fmt(l) + "\n"; logBox.scrollTop = logBox.scrollHeight; };
api.logs().then(ls => ls.forEach(addLog));
api.onLog(addLog);

// ---------- flow ----------
const yes = (b: boolean | null) => (b === null ? "…" : b ? "✅ yes" : "❌ no");
async function refreshFlow() {
  const s = await api.flowStatus();
  $("stOpen").textContent = s.open ? `✅ open (${s.browser})` : "closed";
  $("stLogin").textContent = s.open ? yes(s.loggedIn) : "–";
  $("stReady").textContent = s.open && s.loggedIn ? (s.promptReady ? "✅ yes" : "not yet") : "–";
  $("stMap").textContent = s.selectorsVersion;
  $("flowSay").textContent = flowSays(s);
  $("flowDone").hidden = s.step !== "sign_in_plain";
}
const flowButton = (id: string, label: string, run: () => Promise<unknown>) => { const b = $<HTMLButtonElement>(id); b.onclick = async () => { b.disabled = true; try { await run(); } catch (e) { showError(label, e); } finally { b.disabled = false; } await refreshFlow(); }; };
flowButton("flowOpen", "Google Flow", () => api.flowOpen());
flowButton("flowDone", "Google Flow", () => api.flowSignedIn());
flowButton("flowInspect", "Inspect Flow", () => api.flowInspect());
document.querySelector('.tab[data-tab="flow"]')!.addEventListener("click", () => void refreshFlow());
setInterval(() => { if ($("tab-flow").classList.contains("active")) void refreshFlow(); }, 3000); void refreshFlow();
let flowNote: HTMLElement | null = null;          // only the newest one
api.onNotice(m => { flowNote?.remove(); flowNote = toast(m, "warn", { title: "Google Flow", ms: 0, action: { label: "Open Flow account", run: () => openTab("flow") } }); });

// ---------- queue ----------
let images: string[] = [];
$("qPickImg").onclick = async () => { images = await api.pickImages(); $("qImgs").textContent = images.length ? `${images.length} picture(s)` : ""; };
$("qAdd").onclick = async () => {
  const prompts = val("qPrompts").split(/\n\s*\n/).map(s => s.trim()).filter(Boolean);
  const kind = val("qKind") as JobKind;
  if (!prompts.length) return;
  if (kind === "frames2video" && images.length && images.length !== prompts.length && images.length !== 1)
    return void toast(`You picked ${images.length} pictures for ${prompts.length} prompts. Pick one picture, or one per prompt.`, "warn");
  await api.queueAdd(prompts.map((prompt, i) => ({
    project: val("qProject") || "MyProject", name: `P${String(i + 1).padStart(3, "0")}`, kind, prompt, aspect: val("qAspect") || undefined,
    imagePath: kind === "frames2video" ? images[images.length === 1 ? 0 : i] : undefined,
  })));
  ($<HTMLTextAreaElement>("qPrompts")).value = "";
};
$("qStart").onclick = () => api.queueStart();
$("qStop").onclick = () => api.queueStop();
$("qClear").onclick = () => api.queueClearFinished();
$("qOpenDir").onclick = async () => api.openPath((await api.getSettings()).outputDir);

function renderJobs(jobs: Job[]) {
  const c = (st: string) => jobs.filter(j => j.status === st).length;
  $("qStats").textContent = `${c("done")} done · ${c("running")} running · ${c("queued")} waiting · ${c("failed")} failed`;
  $("qbadge").textContent = c("queued") + c("running") ? String(c("queued") + c("running")) : "";
  $("qBody").innerHTML = jobs.map((j, i) => `
    <tr>
      <td>${i + 1}</td>
      <td>${esc(j.project)}/<b>${esc(j.name)}</b>${j.kind === "frames2video" ? " 🖼️" : ""}</td>
      <td class="p">${esc(j.prompt.slice(0, 220))}${j.prompt.length > 220 ? "…" : ""}${j.error ? `<div class="err">${esc(j.error)}</div>` : ""}</td>
      <td><span class="st ${j.status}">${j.status}${j.attempts > 1 ? ` ×${j.attempts}` : ""}</span></td>
      <td>${j.outputPath ? `<button data-open="${esc(j.outputPath)}">▶</button>` : ""}
          ${j.status === "failed" || j.status === "cancelled" ? `<button data-retry="${j.id}">↻</button>` : ""}
          ${j.status === "queued" || j.status === "running" ? `<button data-cancel="${j.id}">✕</button>` : `<button data-remove="${j.id}">🗑</button>`}</td>
    </tr>`).join("") || `<tr><td colspan="5" class="emptycell">${emptyState("list", "The queue is empty", "Write a story in Story Studio and send its shots here, or paste prompts above. Each prompt becomes one Flow clip, made with your Google account.")}</td></tr>`;
}
$("qBody").addEventListener("click", e => {
  const b = (e.target as HTMLElement).closest("button");
  if (!b) return;
  if (b.dataset.open) api.openPath(b.dataset.open);
  if (b.dataset.retry) api.queueRetry(b.dataset.retry);
  if (b.dataset.cancel) api.queueCancel(b.dataset.cancel);
  if (b.dataset.remove) api.queueRemove(b.dataset.remove);
});
api.onQueue(renderJobs);
api.queueList().then(renderJobs);

// ---------- story ----------
let plan: StoryPlan | null = null;
$("sGen").onclick = async () => {
  const btn = $<HTMLButtonElement>("sGen");
  btn.disabled = true; $("sMsg").textContent = "Writing…";
  try {
    plan = await api.storyGenerate({
      idea: val("sIdea"), template: val("sTemplate"), episodes: num("sEps"), startEpisode: num("sStart"),
      scenesPerEpisode: num("sShots"), voiceLanguage: val("sVoice"), captionLanguage: val("sCap"),
      characterDna: val("sDna") || undefined,
    }) as StoryPlan;
    renderPlan(plan);
    $("sMsg").textContent = `✅ ${plan.episodes.length} episodes. Edit anything below, then send to the queue.`;
    $<HTMLButtonElement>("sQueue").disabled = false;
  } catch (e) {
    const m = errMsg(e); $("sMsg").textContent = /^Stopped/.test(m) ? "" : "❌ " + m;
  } finally { btn.disabled = false; }
};

function renderPlan(p: StoryPlan) {
  if (!val("sDna")) ($<HTMLTextAreaElement>("sDna")).value = p.character.dna;
  $("sOut").innerHTML = `<h2>${esc(p.seriesTitle)}</h2><p class="muted">${esc(p.logline)}</p>` + p.episodes.map((ep, ei) => `
    <div class="ep">
      <h3>Episode ${ep.number}: ${esc(ep.title)}</h3>
      <div class="hook">Hook: ${esc(ep.hook)}</div>
      ${ep.scenes.map((sc, si) => `
        <div class="shot">
          <b>Shot ${sc.shot}</b> <span class="muted">${esc(sc.camera)}</span>
          <label>Picture prompt<textarea rows="2" data-e="${ei}" data-s="${si}" data-f="imagePrompt">${esc(sc.imagePrompt)}</textarea></label>
          <label>Motion prompt<textarea rows="3" data-e="${ei}" data-s="${si}" data-f="motionPrompt">${esc(sc.motionPrompt)}</textarea></label>
          <label>Voiceover<textarea rows="1" data-e="${ei}" data-s="${si}" data-f="voiceover">${esc(sc.voiceover)}</textarea></label>
        </div>`).join("")}
      <p class="small"><b>Caption:</b> ${esc(ep.caption)}<br>${esc(ep.hashtags.join(" "))}<br><b>YouTube:</b> ${esc(ep.youtubeTitle)}</p>
    </div>`).join("");
}
$("sOut").addEventListener("input", e => {
  const t = e.target as HTMLTextAreaElement;
  if (!plan || !t.dataset.f) return;
  const sc = plan.episodes[Number(t.dataset.e)].scenes[Number(t.dataset.s)] as Record<string, unknown>;
  sc[t.dataset.f] = t.value;
});
$("sQueue").onclick = async () => {
  if (!plan) return;
  const jobs = await api.storyToQueue(plan, val("sDna") || undefined);
  $("sMsg").textContent = `➕ ${jobs.length} shots added to the queue.`;
};

// ---------- settings ----------
async function loadSettings() {
  const s = await api.getSettings();
  const set = (id: string, v: string | number) => (($<HTMLInputElement>(id)).value = String(v));
  set("aiProv", s.ai.provider); set("aiGModel", s.ai.geminiModel); set("aiCModel", s.ai.claudeModel);
  $("gKeySt").textContent = s.ai.hasGeminiKey ? "✅ saved" : "not set";
  $("cKeySt").textContent = s.ai.hasClaudeKey ? "✅ saved" : "not set";
  $("azSt").textContent = s.dub.hasAzureKey ? "✅ saved" : "not set"; $("azRegion").innerHTML = [...new Set([s.dub.azureRegion, ...AZURE_REGIONS])].sort().map(r => `<option>${esc(r)}</option>`).join(""); set("azRegion", s.dub.azureRegion);
  set("outDir", s.outputDir); set("conc", s.queue.concurrency); set("att", s.queue.maxAttempts);
  set("dMin", s.queue.delayMinMs / 1000); set("dMax", s.queue.delayMaxMs / 1000); set("clipS", s.clipSeconds); set("lic", s.licenseKey);
  const m = s.music;
  set("mvImgModel", m.imageModel); set("mvProv", m.videoProvider); set("mvFormats", (m.formats ?? ["9:16"]).join(","));
  set("mvLipProv", m.lipSyncProvider ?? "auto"); set("mvFal", m.falModel ?? "");
  $("falSt").textContent = m.hasFalKey ? "✅ saved" : "not set"; set("mvClip", m.clipSeconds); set("mvMax", m.maxScenes); set("mvConc", m.concurrency);
  ($<HTMLInputElement>("mvLip")).checked = m.lipSync;
  set("mvKModel", m.klingModel); set("mvKMode", m.klingMode); set("mvKUrl", m.klingBaseUrl); set("mvVeo", m.veoModel);
  $("kaSt").textContent = $("ksSt").textContent = m.hasKlingKeys ? "✅ saved" : "not set";
  set("fbPage", s.facebook.pageId); set("fbVer", s.facebook.graphVersion);
  ($<HTMLInputElement>("fbAi")).checked = s.facebook.discloseAi;
  $("fbSt").textContent = s.facebook.hasToken ? "✅ saved" : "not set";
  $("fbSt2").textContent = s.facebook.pageId && s.facebook.hasToken ? `Page ${s.facebook.pageId} · token ✅` : "Page ID / token not set";
  const g = s.grow;
  $("ytSt").textContent = g.hasYoutubeKey ? "✅ saved" : "not set";
  set("ytChan", g.youtubeChannelId); showSettingsMarkets(g.markets); set("sNiche", g.niche); set("sSuno", g.sunoPlan); set("sArtist", g.artist);
  set("sLangs", g.languages.join(", ")); set("sTimes", g.postTimes.join(", "));
}
// Connections: Test buttons (save first, so a key just pasted is tested)
document.querySelector(".conns")!.addEventListener("click", async e => {
  const b = (e.target as HTMLElement).closest<HTMLButtonElement>("button");
  if (!b) return;
  if (b.hasAttribute("data-goflow")) { document.querySelector<HTMLButtonElement>('.tab[data-tab="flow"]')!.click(); return; }
  const which = b.dataset.test as Parameters<typeof api.testConnection>[0] | undefined;
  if (!which) return;
  const row = b.closest<HTMLElement>(".conn")!, st = row.querySelector<HTMLElement>(".cst")!;
  if (which === "youtube" || which === "trends" || which === "azure" || row.querySelector<HTMLInputElement>("input[type=password]")?.value || (which === "kling" && (val("kAccess") || val("kSecret")))) await saveSettings(true);
  b.disabled = true; st.className = "cst"; st.textContent = "Checking…";
  try { const r = await api.testConnection(which); st.className = `cst ${r.ok ? "ok" : "bad"}`; st.textContent = `${r.ok ? "✅" : "⚠"} ${r.message}`; }
  catch (err) { st.className = "cst bad"; st.textContent = "❌ " + errMsg(err); }
  finally { b.disabled = false; }
});
$("outPick").onclick = async () => { const d = await api.pickFolder(); if (d) ($<HTMLInputElement>("outDir")).value = d; };
$("saveSet").onclick = () => void attempt("Save settings", () => saveSettings());
async function saveSettings(quiet = false) {
  const patch: Partial<Settings> = {
    outputDir: val("outDir"), clipSeconds: num("clipS"), licenseKey: val("lic"),
    queue: { concurrency: num("conc"), maxAttempts: num("att"), delayMinMs: num("dMin") * 1000, delayMaxMs: Math.max(num("dMin"), num("dMax")) * 1000 },
    ai: { provider: val("aiProv") as Settings["ai"]["provider"], geminiModel: val("aiGModel"), claudeModel: val("aiCModel"), hasGeminiKey: false, hasClaudeKey: false },
    music: { imageModel: val("mvImgModel") || "gemini-3-pro-image", formats: val("mvFormats").split(",") as Settings["music"]["formats"],
      lipSyncProvider: val("mvLipProv") as Settings["music"]["lipSyncProvider"], falModel: val("mvFal").trim() || "fal-ai/sync-lipsync/v2", hasFalKey: false, videoProvider: val("mvProv") as Settings["music"]["videoProvider"], clipSeconds: num("mvClip"),
      maxScenes: num("mvMax"), concurrency: num("mvConc"), klingModel: val("mvKModel"), klingMode: val("mvKMode") as "std" | "pro",
      klingBaseUrl: val("mvKUrl"), veoModel: val("mvVeo"), lipSync: ($<HTMLInputElement>("mvLip")).checked, hasKlingKeys: false },
    facebook: { pageId: val("fbPage").trim(), graphVersion: val("fbVer").trim() || "v24.0", discloseAi: ($<HTMLInputElement>("fbAi")).checked, hasToken: false },
    grow: { ...(await api.getSettings()).grow, niche: val("sNiche").trim(), markets: settingsMarkets(), region: settingsMarkets()[0] ?? "US", youtubeChannelId: val("ytChan").trim(),
      sunoPlan: val("sSuno") as Settings["grow"]["sunoPlan"], artist: val("sArtist").trim(),
      languages: val("sLangs").split(/[,\s]+/).filter(Boolean), postTimes: val("sTimes").split(/[,\s]+/).filter(Boolean) },
  };
  const now = (await api.getSettings()).dub;
  await api.setSettings({ ...patch, dub: { ...now, azureRegion: val("azRegion") || now.azureRegion } });
  const fresh = [...document.querySelectorAll<HTMLElement>(".conns .conn")].filter(row => row.querySelector<HTMLInputElement>("input[type=password]")?.value);
  if (val("azKey")) await api.setKey("azure", val("azKey"));
  if (val("gKey")) await api.setKey("gemini", val("gKey"));
  if (val("cKey")) await api.setKey("claude", val("cKey"));
  if (val("kAccess")) await api.setKey("klingAccess", val("kAccess"));
  if (val("kSecret")) await api.setKey("klingSecret", val("kSecret"));
  if (val("fbToken")) await api.setKey("facebook", val("fbToken"));
  if (val("falKey")) await api.setKey("fal", val("falKey"));
  if (val("ytKey")) await api.setKey("youtube", val("ytKey"));
  for (const id of ["azKey", "gKey", "cKey", "kAccess", "kSecret", "fbToken", "falKey", "ytKey"]) ($<HTMLInputElement>(id)).value = "";
  if (settingsMarkets().length) localStorage.setItem("mkSet", "1");
  await loadSettings();
  window.dispatchEvent(new Event("settings-saved"));
  $("setMsg").textContent = "✅ Saved"; setTimeout(() => ($("setMsg").textContent = ""), 2000);
  if (!quiet) { toast("Settings saved."); for (const row of fresh) row.querySelector<HTMLButtonElement>("button[data-test]")?.click(); }          // a wrong key is noticed now, not in the middle of the work
}

$("fbTest").onclick = async () => {
  $("fbMsg").textContent = "Checking…";
  try { const p = await api.posts.fbCheck(); $("fbMsg").textContent = `✅ Connected to "${p.name}"`; }
  catch (e) { $("fbMsg").textContent = "❌ " + errMsg(e); }
};

// ---------- boot ----------
api.info().then((i: { version: string; machineId: string; templates: { id: string; name: string }[]; license: { plan: string; message: string } }) => {
  $("sTemplate").innerHTML = i.templates.map(t => `<option value="${t.id}">${esc(t.name)}</option>`).join("");
  $("foot").textContent = `v${i.version} · Machine ${i.machineId}`; $("foot").title = `v${i.version} (${i.license.plan}) · ${i.machineId}`;
});
// theme, Simple / Pro mode, shortcuts help
applyTheme(); applyMode(); hydrateIcons(); applyLang();
$("themeBtn").onclick = () => applyTheme(document.documentElement.dataset.theme === "dark" ? "light" : "dark");
document.querySelectorAll<HTMLButtonElement>("[data-mode]").forEach(b => b.addEventListener("click", () => {
  applyMode(b.dataset.mode as "simple" | "pro");
  toast(b.dataset.mode === "pro" ? "Pro mode: all options are shown." : "Simple mode: advanced options are hidden.", "info", { ms: 2500 });
}));
document.querySelectorAll<HTMLButtonElement>("[data-lang]").forEach(b => b.addEventListener("click", () => applyLang(b.dataset.lang as Lang)));
$("kbdBtn").onclick = () => showShortcuts();
document.querySelectorAll<HTMLElement>('[title*="Ctrl"]').forEach(x => { x.title = words(x.title); });
api.onMenu(what => (what === "shortcuts" ? showShortcuts() : openTab(what)));
$("guideBtn").onclick = () => void api.openUrl(GUIDE_URL);
// updates: "what's new" after an update, and a note when a newer version is on GitHub
async function checkUpdate(manual: boolean) {
  const cur = (await api.info()).version as string, latest = await api.latestRelease();
  if (latest && newer(latest.version, cur)) toast(`Version ${latest.version} is ready to download (you have ${cur}).`, "info", { title: "New version", ms: 15000, action: { label: "Download", run: () => void api.openUrl(latest.url) } });
  else if (manual) toast(latest ? `You have the newest version (${cur}).` : "Could not check for updates (offline, or no release yet).", latest ? "ok" : "warn");
}
$("updBtn").onclick = () => void checkUpdate(true);
void api.info().then((i: { version: string }) => {
  const seen = localStorage.getItem("lastVersion");
  if (seen && seen !== i.version && newer(i.version, seen)) toast(`Updated to ${i.version}.`, "ok", { title: "What's new", ms: 12000, action: { label: "See what's new", run: () => void api.openUrl(releaseUrl(i.version)) } });
  localStorage.setItem("lastVersion", i.version);
  setTimeout(() => { if (!document.getElementById("onb")) void checkUpdate(false); }, 15000);
});
loadSettings();
void initMusic();
void initEditor();
void initGrow();
void attempt("Repurpose", () => initStudio());
void attempt("Dubbing", () => initDub());
void attempt("Free AI chat", () => initFree());
void attempt("Home", () => initHome());
