// Repurpose tab: find videos -> check rights -> make 9:16 clips -> check and export; plus saved searches (Auto-fetch) and Sources.
// Nothing here posts anything: finished clips go to Review & Post and wait for the user's OK.
import type { Api, StudioState } from "../preload/preload";
import type { Settings } from "../shared/types";
import { MARKETS } from "../shared/markets";
import { CHECKED_SITES,
  CLIP_LANGUAGES, LAYOUTS, PRESETS, RIGHTS_LABEL, RIGHTS_OK, SOURCE_PLATFORMS, TEMPLATES_INFO, isFree, TEMPLATE_SETTINGS, VOICES, cleanOptions, defaultCredit, isMyAccount, platformName, postText, rightsOk,
  type ClipPreset, type ConfirmedRights, type DiscoveryMode, type DiscoveryResult, type QueuePage, type RepurposeOptions, type RightsStatus, type SourceFilters, type SourcePlatform, type SourceVideo, type StudioClip,
  type StudioJob, type StudioJobItem, type StudioSettings, type Watch,
} from "../shared/studio";
import { dubLanguage, LOCAL_VOICES } from "../shared/dub";
import { t } from "./i18n";
import { $, VIDEO_EXT, VIDEO_IMAGE_EXT, ask, copyText, dropFiles, ears, emptyState, errMsg, esc, fileUrl, fmtNum, freeVoices, icon, mmss, modal, openTab, redraw, taken, toast } from "./ui";
import { openEdit } from "./editor";
import { playUrl } from "./player";
import { clipJobChanged, exportDialog, openClip, safeZones } from "./studioClip";

const api = (window as unknown as { api: Api }).api;
const inp = (id: string) => $<HTMLInputElement>(id);
const tab = $("tab-repurpose");
let st: StudioState, settings: Settings, opts: RepurposeOptions, sub = "find";
const seen = new Map<string, SourceVideo>();        // every video shown, by id
const marked = new Set<string>();                   // ticked in the lists
const chosen = new Set<string>();                   // picked for "Make clips"
const jobs = new Map<string, StudioJob>();
const s_ = (n: number) => (n === 1 ? "" : "s");
const base = (f: string) => f.split(/[\\/]/).pop()!;
const option = (v: unknown, label: string, cur?: unknown) => `<option value="${esc(v)}" ${String(v) === String(cur) ? "selected" : ""}>${esc(label)}</option>`;

// ------------------------------------------------------------ small helpers (also used by the clip window)
/** Error with the way out. The Studio's messages already say what to do, so the general hints of ui.ts are not added. */
export function fail(title: string, e: unknown) {
  const m = errMsg(e);
  if (m === "Stopped.") return;
  const go = /Repurpose → Check rights/.test(m) ? { label: "Open Check rights", run: () => showSub("rights") } : /Repurpose → Sources|My accounts/.test(m) ? { label: "Open Sources", run: () => showSub("sources") }
    : /Settings → Connections/.test(m) ? { label: t("Open Settings"), run: () => openTab("settings", ".conns") } : undefined;
  toast(m, "error", { title, action: go });
}
/** Runs a task; the button shows that it is busy. */
export async function act<T>(title: string, fn: () => Promise<T>, b?: HTMLButtonElement | null): Promise<T | undefined> {
  if (b) { b.disabled = true; b.classList.add("busy"); }
  try { return await fn(); } catch (e) { fail(title, e); return undefined; } finally { if (b) { b.disabled = false; b.classList.remove("busy"); } }
}
const ago = (iso: string | null) => {
  if (!iso) return "";
  const h = (Date.now() - Date.parse(iso)) / 3_600_000;
  return h < 1 ? "just now" : h < 24 ? `${Math.floor(h)} h ago` : h < 24 * 60 ? `${Math.floor(h / 24)} d ago` : new Date(iso).toLocaleDateString(undefined, { month: "short", year: "numeric" });
};
const when = (iso: string) => new Date(iso).toLocaleString(undefined, { weekday: "short", hour: "2-digit", minute: "2-digit", day: "numeric", month: "short" });

async function reload() { [st, settings] = await Promise.all([api.studio.state(), api.getSettings()]); for (const j of st.jobs) jobs.set(j.job_id, j); badges(); }
async function saveStudio(p: Partial<StudioSettings>) { settings = await api.setSettings({ studio: { ...(await api.getSettings()).studio, ...p } }); st = await api.studio.state(); }
function badges() {
  const run = [...jobs.values()].filter(j => j.status === "processing" || j.status === "queued").length, todo = st.counts.unverified;
  $("rTodo").textContent = todo ? String(todo) : ""; $("rRun").textContent = run ? String(run) : ""; $("rNav").textContent = run ? String(run) : "";
}

export function showSub(name: string) {
  if (!tab.classList.contains("active")) openTab("repurpose");
  if (name !== sub && marked.size) { marked.clear(); tab.querySelectorAll<HTMLInputElement>("[data-mark]:checked").forEach(x => { x.checked = false; x.closest(".vcard")?.classList.remove("on"); }); }          // ticks belong to one page
  sub = name;
  document.querySelectorAll<HTMLButtonElement>("#rSubs button").forEach(b => b.classList.toggle("active", b.dataset.sub === name));
  tab.querySelectorAll<HTMLElement>(":scope > .sub").forEach(x => x.classList.toggle("active", x.id === `rsub-${name}`));
  document.querySelector("main")!.scrollTo(0, 0);
  if (name === "find") drawConn();
  if (name === "rights") void loadQueue();
  if (name === "make") void loadMake();
  if (name === "jobs") drawJobs();
  if (name === "auto") drawWatches();
  if (name === "sources") drawSources();
}

// ------------------------------------------------------------ one video in a list
function stateChip(v: SourceVideo): string {
  if (rightsOk(v)) return `<span class="st ready" title="${esc(v.rights?.proof || "")}">${icon("shield")} ${esc(RIGHTS_LABEL[v.rights_status])}${v.rights?.expires_on ? ` until ${esc(v.rights.expires_on)}` : ""}</span>`;
  if (RIGHTS_OK.includes(v.rights_status)) return `<span class="st failed">Permission ended ${esc(v.rights?.expires_on ?? "")}</span>`;
  if (canUse(v)) return v.license!.by === "site" ? `<span class="st ready">${icon("check")} Free to use: ${esc(v.license!.name)}</span>` : `<span class="st pending" title="Everybody can upload on ${esc(platformName(v.platform))}. Open the page and check that this person made the video.">${icon("info")} Uploader says: ${esc(v.license!.name)}</span>`;
  if (ideaOnly(v)) return `<span class="st">${icon("bulb")} Idea only, no file</span>`;
  return `<span class="st ${v.rights_status === "rejected" ? "" : "pending"}">${esc(RIGHTS_LABEL[v.rights_status])}</span>`;
}
/** The site shows an open license: one click is enough to use the video. */
const canUse = (v: SourceVideo) => !!v.license && !rightsOk(v) && v.rights_status !== "rejected";
/** Good for an idea, but the app cannot load it. */
const ideaOnly = (v: SourceVideo) => needsFile(v) && v.rights_status === "unverified";
/** The platform gives the app no file of its videos: the user adds the original one. */
const needsFile = (v: SourceVideo) => !v.file && v.platform !== "upload" && !st.platforms.find(p => p.id === v.platform)?.can.files;
function vcard(v: SourceVideo): string {
  seen.set(v.id, v);
  const ok = rightsOk(v), e = v.engagement, id = `data-id="${esc(v.id)}"`, btn = (a: string, ic: string, title: string) => `<button class="icon ghost" data-act="${a}" ${id} title="${title}">${icon(ic)}</button>`;
  const numbers = [e.views !== null ? `${fmtNum(e.views)} views` : "", e.likes !== null ? `${fmtNum(e.likes)} likes` : "", ago(v.published_at)].filter(Boolean).join(" · ");
  return `<article class="vcard ${marked.has(v.id) ? "on" : ""}" data-v="${esc(v.id)}">
    <div class="vth">${v.thumbnail_file ? `<img loading="lazy" src="${fileUrl(v.thumbnail_file)}" alt="">` : icon("film")}
      <span class="src">${esc(platformName(v.platform))}</span>${v.duration ? `<span class="vd">${mmss(v.duration)}</span>` : ""}
      <label class="vsel" title="Select"><input type="checkbox" data-mark="${esc(v.id)}" ${marked.has(v.id) ? "checked" : ""}></label>
      <button class="vplay" data-act="watch" ${id} title="${v.file ? "Play" : "Watch it on the platform"}">${icon(v.file ? "play" : "link")}</button></div>
    <div class="vb"><b class="vt" title="${esc(v.title)}">${esc(v.title)}</b>
      <div class="muted small vl">${esc(v.platform === "upload" ? "From this computer" : v.author.name)}${numbers ? ` · ${esc(numbers)}` : ""}</div>
      ${v.dimensions ? `<div class="muted small">${v.dimensions.width}×${v.dimensions.height} · ${v.orientation}</div>` : ""}
      ${v.license_hint ? `<div class="small vhint">${icon("info")} ${esc(v.license_hint)}</div>` : ""}
      ${v.duplicate_of ? `<div class="small warn">Same video as "${esc(seen.get(v.duplicate_of)?.title.slice(0, 40) ?? v.duplicate_of)}"</div>` : ""}
      <div class="vs">${stateChip(v)}${v.file ? `<span class="st" title="${esc(v.file)}">${icon("check")} On this computer</span>` : ""}</div>
      ${ok && needsFile(v) ? `<div class="small vhint">${icon("info")} ${esc(platformName(v.platform))} gives no file to the app. Add the original one: your own video from your phone, another video from its owner.</div>` : ""}
      ${ideaOnly(v) ? `<div class="small vhint">${icon("info")} ${esc(platformName(v.platform))} gives the app no file. Make your own video from the idea.</div>` : ""}
      <div class="vbtn">${ok && needsFile(v) ? `<button class="primary" data-act="attach" ${id}>${icon("clip")} Attach file</button>` : ok ? `<button class="primary" data-act="make" ${id}>Make clips</button>${v.file ? "" : `<button data-act="download" ${id}>Download</button>`}` : v.rights_status === "rejected" ? `<button data-act="rights" ${id}>Check again</button>`
    : canUse(v) ? `<button class="primary" data-act="use" ${id}>Use this video</button><button data-act="skip" ${id}>Skip</button>`
    : ideaOnly(v) ? `<button class="primary" data-act="idea" ${id}>Use the idea</button><button data-act="mine" ${id} title="It is your own video, or its owner gave you the file">I have the file</button>`
    : `<button class="primary" data-act="rights" ${id}>Check rights</button><button data-act="skip" ${id}>Skip</button>`}<span class="grow"></span>
        ${ok ? btn("rights", "shield", "Change the rights") : ""}${v.file ? btn("folder", "folder", "Show the file") : (ok && needsFile(v)) || ideaOnly(v) || canUse(v) ? "" : btn("attach", "clip", "Attach file: use the original video from this computer")}${btn("forget", "trash", "Remove from the list")}</div></div></article>`;
}
const videoIds = (el: HTMLElement) => [...el.querySelectorAll<HTMLElement>("[data-v]")].map(x => x.dataset.v!);

// ------------------------------------------------------------ 1. find
const MODES: { id: DiscoveryMode; name: string; label: string; ph: string }[] = [
  { id: "trending", name: "Trending now", label: "", ph: "" }, { id: "keyword", name: "Words", label: "Words", ph: "bamboo house" }, { id: "hashtag", name: "Hashtag", label: "Hashtag", ph: "#bamboo" },
  { id: "creator", name: "Creator", label: "Creator name or link", ph: "@name, or the link to the page" }, { id: "niche", name: "My niche", label: "Niche", ph: "jungle bamboo building" },
];
const COUNTRIES = [...new Map([["CN", "China"], ["KH", "Cambodia"], ["TH", "Thailand"], ["VN", "Vietnam"], ["ID", "Indonesia"], ["PH", "Philippines"], ["MY", "Malaysia"], ["KR", "South Korea"], ["IN", "India"], ["BR", "Brazil"], ["MX", "Mexico"], ...MARKETS.map(m => [m.code, m.name])] as [string, string][])];
const filterFields = (f: SourceFilters = {}) => `<div class="row wrap">
  <label>Views, at least <input type="number" min="0" step="1000" data-f="min_views" value="${f.min_views ?? ""}" placeholder="any" /></label>
  <label>Likes, at least <input type="number" min="0" step="100" data-f="min_likes" value="${f.min_likes ?? ""}" placeholder="any" /></label>
  <label>Longest (seconds) <input type="number" min="0" data-f="max_duration" value="${f.max_duration ?? ""}" placeholder="any" /></label>
  <label>Shortest (seconds) <input type="number" min="0" data-f="min_duration" value="${f.min_duration ?? ""}" placeholder="any" /></label>
  <label>Posted in the last <select data-f="since_days">${[["", "any time"], [1, "day"], [7, "7 days"], [30, "30 days"], [90, "90 days"]].map(([v, l]) => option(v, String(l), f.since_days ?? "")).join("")}</select></label>
  <label>Country <select data-f="region">${option("", "any country", f.region ?? "")}${COUNTRIES.map(([c, n]) => option(c, n, f.region)).join("")}</select></label>
  <label>Shape <select data-f="orientation">${[["", "any shape"], ["landscape", "wide (16:9)"], ["portrait", "portrait (9:16)"], ["square", "square"]].map(([v, l]) => option(v, l, f.orientation ?? "")).join("")}</select></label>
  <label class="chk"><input type="checkbox" data-f="cc_only" ${f.cc_only ? "checked" : ""} /> Only Creative Commons (YouTube)</label></div>`;
function readFilters(el: HTMLElement): SourceFilters {
  const f: Record<string, unknown> = {};
  el.querySelectorAll<HTMLInputElement>("[data-f]").forEach(i => { const k = i.dataset.f!, v = i.type === "checkbox" ? i.checked : i.value.trim(); if (v) f[k] = k === "region" || k === "orientation" || k === "cc_only" ? v : Number(v); });
  return f as SourceFilters;
}
const pname = (p: { id: string; name: string }) => (p.id === "other" ? "Your licensed libraries" : p.name);
const canKey = (m: DiscoveryMode) => (m === "niche" ? "keyword" : m) as "trending" | "keyword" | "hashtag" | "creator";
const platformOptions = (cur: string, m: DiscoveryMode) => option("free", "Public videos: free to use, no login", cur) + (["free", "china", "global", "local"] as const).map(g => `<optgroup label="${{ free: "Public videos, one site", china: "Chinese platforms", global: "Global platforms", local: "Other" }[g]}">${
  st.platforms.filter(p => p.group === g).map(p => option(p.id, `${pname(p)}${!p.on ? " (switched off)" : !p.can[canKey(m)] ? (g === "free" ? " (other searches only)" : " (needs a key)") : p.can.files ? "" : " (ideas only, no file)"}`, cur)).join("")}</optgroup>`).join("") + option("all", "Everything that is connected", cur);
function drawConn() {
  const m = inp("rMode").value as DiscoveryMode, mode = MODES.find(x => x.id === m)!, p = inp("rPlat").value || "free", free = p === "free" || isFree(p);
  $("rPlat").innerHTML = platformOptions(p, m);
  $("rKwL").hidden = m === "trending"; $("rKwT").textContent = mode.label; inp("rKw").placeholder = free && m === "keyword" ? "bamboo" : mode.ph;
  if (m === "niche" && !inp("rKw").value) inp("rKw").value = settings.grow.niche;
  const list = st.platforms.filter(x => x.on && x.can[canKey(m)] && (p === "all" || x.id === p || (p === "free" && CHECKED_SITES.includes(x.id)))), paid = list.some(x => x.can[canKey(m)] === "TikHub");
  const names = list.map(x => `<b>${esc(pname(x))}</b>`).join(", "), instead = 'For videos you can use, choose <button class="linkb" data-act="tofree">Public videos</button>: no login, no key.';
  $("rConn").innerHTML = p === "peertube" && list.length ? `${icon("info")} Asks ${names}: thousands of small video sites, no login. Everybody can upload there: check the page of each video before you use it. ${instead}`
    : list.length && free ? `${icon("shield")} From ${names}. You may change these videos and earn money with them, and the app gets the real file. No login.`
    : list.length === 1 && !list[0].can.files ? `Asks ${names}. It shows what is popular, but gives the app no file: good for ideas. ${instead}`
    : list.length ? `Asks ${names}.${p === "all" && list.length < 4 ? ' More platforms: <button class="linkb" data-act="sub" data-id="sources">connect them in Sources</button>.' : ""}${paid ? " TikHub takes credit from your TikHub account for every request." : ""}`
    : free ? '<span class="warn">These sites cannot be searched this way.</span> Choose <b>Words</b> above.'
    : `<span class="warn">This search needs a key.</span> <button class="linkb" data-act="sub" data-id="sources">Open Sources</button> ${instead}`;
}
const notesHtml = (r: { notes: DiscoveryResult["notes"] }) => r.notes.map(n => `<div class="hint">${icon(n.code === "tip" ? "bulb" : "info")}<span><b>${esc(platformName(n.platform))}:</b> ${esc(n.message)}</span></div>`).join("");
let foundIds: string[] = [];
function drawFound(r?: DiscoveryResult) {
  if (r) {
    foundIds = r.items.map(v => v.id); r.items.forEach(v => seen.set(v.id, v));
    const text = r.items.length ? `<div class="row"><b>${r.items.length} video${s_(r.items.length)}</b><span class="muted small">${r.added} new, ${r.updated} already in your list${r.filtered ? `, ${r.filtered} did not pass your filters` : ""}</span><span class="grow"></span><button data-act="sub" data-id="rights">Go to Check rights ${icon("arrow-right")}</button></div>` : "";
    $("rNotes").innerHTML = notesHtml(r) + text;
  }
  redraw($("rFound"), foundIds.length ? foundIds.flatMap(id => (seen.has(id) ? [vcard(seen.get(id)!)] : [])).join("") : r ? emptyState("search", "Nothing found", r.filtered ? `${r.filtered} video${s_(r.filtered)} did not pass your filters. Make the filters wider.` : isFree(inp("rPlat").value) || inp("rPlat").value === "free" ? "Try one or two simple English words, for example: bamboo." : "Try other words or another platform.") : "");
  drawBulk();
}
async function find(b: HTMLButtonElement) {
  let m = inp("rMode").value as DiscoveryMode;
  const at = inp("rPlat").value as SourcePlatform | "all" | "free";
  if (at === "free" && m === "keyword" && !inp("rKw").value.trim()) m = "trending";          // no words: the popular ones
  const r = await act("Find videos", () => api.studio.trends({ ...readFilters($("rFilters")), platform: at, mode: m, keyword: m === "trending" ? undefined : inp("rKw").value, limit: Number(inp("rLimit").value) || 20 }), b);
  if (r) { drawFound(r); void countsAgain(); }
}
async function addLinks(b: HTMLButtonElement) {
  const text = $<HTMLTextAreaElement>("rLinks").value;
  if (!text.trim()) { toast("Paste a link first.", "warn"); return; }
  const r = await act("Paste links", () => api.studio.links(text), b);
  if (r) { $<HTMLTextAreaElement>("rLinks").value = ""; drawFound(r); void countsAgain(); $("rNotes").scrollIntoView({ behavior: "smooth", block: "center" }); }
}
async function topics(b: HTMLButtonElement) {
  const at = inp("rPlat").value, p = (at === "free" || isFree(at) ? "all" : at) as SourcePlatform | "all";
  const r = await act("Hot topics", () => api.studio.topics(p, settings.grow.markets[0] ?? "US"), b);
  if (!r) return;
  $("rTopics").innerHTML = r.topics.map(t => `<button class="chip" data-topic="${esc(t.topic)}" data-p="${t.platform}" title="Search for this">${esc(platformName(t.platform))} · ${esc(t.topic)}${t.heat ? `<b>${fmtNum(t.heat)}</b>` : ""}</button>`).join("") || (r.notes.length ? "" : `<span class="muted small">No hot topics: connect a source in Sources.</span>`);
  $("rNotes").innerHTML = notesHtml(r);
}
/** Files from this computer. The user says whose they are; only then they can be edited. */
async function upload(files: string[]) {
  $("rDrop").classList.add("busy");
  const r = await act("Add videos", () => api.studio.upload(files));
  $("rDrop").classList.remove("busy");
  if (!r) return;
  if (r.errors.length) toast(r.errors.join(" "), "warn", { title: "Some files were not added" });
  const all = [...r.added, ...r.known], open = all.filter(v => !rightsOk(v)).map(v => v.id);
  all.forEach(v => seen.set(v.id, v));
  if (open.length) {
    const mine = await ask(open.length === 1 ? "Is this your own video?" : `Are these ${open.length} videos your own?`, "Say yes only when you filmed or made it yourself, and nobody else has rights to the pictures or the music.", { ok: open.length === 1 ? "Yes, it is mine" : "Yes, they are mine", cancel: "No" });
    if (!mine) { showSub("rights"); void rightsDialog(open); return; }
    if (!await act("Rights", () => api.studio.rights(open, { status: "owned", confirm: true }))) return;
  }
  makeFrom(all.map(v => v.id));
}

// ------------------------------------------------------------ 2. rights
let filter: RightsStatus | "ready" | "" = "unverified", page = 1, list: QueuePage | null = null;
async function countsAgain() { st.counts = (await api.studio.queue({ per_page: 1 })).counts; badges(); }
async function loadQueue() {
  const r = await act("Check rights", () => api.studio.queue({ rights_status: filter, q: inp("rQ").value, platform: inp("rQPlat").value || undefined, sort: inp("rSort").value as "new", page, per_page: 24 }));
  if (!r) return;
  list = r; page = r.page;
  const c = r.counts, ready = c.owned + c.licensed + c.approved + c.public_domain, chips: [typeof filter, string, number][] = [["unverified", "To check", c.unverified], ["ready", "Ready to use", ready], ["owned", RIGHTS_LABEL.owned, c.owned], ["licensed", RIGHTS_LABEL.licensed, c.licensed], ["approved", RIGHTS_LABEL.approved, c.approved], ["public_domain", RIGHTS_LABEL.public_domain, c.public_domain], ["rejected", RIGHTS_LABEL.rejected, c.rejected]];
  $("rChips").innerHTML = chips.filter(([id, , n]) => n || id === "unverified" || id === "ready" || id === filter).map(([id, name, n]) => `<button class="chip ${filter === id ? "on" : ""}" data-filter="${id}">${esc(name)} <b>${n}</b></button>`).join("");
  redraw($("rList"), r.items.length ? r.items.map(vcard).join("") : filter === "unverified" ? emptyState("shield", "Nothing to check", "Videos you find or paste land here first. You say how you may use each one.", `<button class="primary" data-act="sub" data-id="find">${icon("search")} Find videos</button>`)
    : emptyState("film", "No videos here", filter === "ready" ? "Confirm the rights of a video first. Then you can make clips from it." : "Choose another group above.", filter === "ready" ? `<button data-filter="unverified">${icon("shield")} Check rights</button>` : ""));
  $("rPages").innerHTML = r.pages > 1 ? `<button class="icon" data-page="${page - 1}" ${page <= 1 ? "disabled" : ""} title="Back">${icon("chevron-left")}</button><span class="small muted">Page ${page} of ${r.pages}</span><button class="icon" data-page="${page + 1}" ${page >= r.pages ? "disabled" : ""} title="Next">${icon("chevron-right")}</button>` : "";
  drawBulk(); void countsAgain();
}
function drawBulk() {
  const find = $("rsub-find").classList.contains("active");          // only the bar of the page that is open
  drawBar($("rBulkF"), find ? videoIds($("rFound")) : []); drawBar($("rBulk"), find ? [] : videoIds($("rList")));
}
function drawBar(el: HTMLElement, all: string[]) {
  const n = marked.size, ids = [...marked], ready = ids.filter(id => seen.has(id) && rightsOk(seen.get(id)!)).length, free = n > 0 && ids.every(id => seen.has(id) && canUse(seen.get(id)!));
  el.hidden = !all.length;
  if (!all.length) { el.innerHTML = ""; return; }
  el.innerHTML = `<label class="chk"><input type="checkbox" data-all ${all.every(id => marked.has(id)) ? "checked" : ""}> ${n ? `<b>${n} selected</b>` : "Select all"}</label>${n ? `
    ${free ? `<button class="primary" data-act="muse">${icon("check")} Use ${n === 1 ? "this video" : `these ${n} videos`}</button>` : `<button data-act="mrights">${icon("shield")} Confirm rights</button>`}<button data-act="mskip">Skip</button>
    <button data-act="mmake" ${ready ? "" : "disabled"}>${icon("scissors")} Make clips</button><button data-act="mdown" ${ready ? "" : "disabled"}>${icon("download")} Download</button>
    <button data-act="mboth" ${ready ? "" : "disabled"} title="Download, then make clips with the settings you used last">${icon("zap")} Download + clips</button>
    <span class="grow"></span><button class="ghost" data-act="mforget">${icon("trash")} Remove</button>` : ""}`;
}
/** Shows changed videos again in every list on the page. */
function drawVideo(v: SourceVideo) { seen.set(v.id, v); tab.querySelectorAll<HTMLElement>(`[data-v="${CSS.escape(v.id)}"]`).forEach(x => { x.outerHTML = vcard(v); }); }

const KINDS: { id: ConfirmedRights; name: string; text: string; proof: string }[] = [
  { id: "owned", name: "My own video", text: "You filmed or made it, and it is from your own account.", proof: "" },
  { id: "licensed", name: "I have a license", text: "A stock site, a contract, or Creative Commons.", proof: "License number, or a link to the license" },
  { id: "approved", name: "The creator said yes", text: "The creator wrote that you may edit and post it.", proof: "Who said yes, where and when. A link to the message is best" },
  { id: "public_domain", name: "Public domain", text: "Free for everyone, for example NASA or CC0.", proof: "Where it says so (link)" },
];
async function rightsDialog(ids: string[]): Promise<void> {
  const vs = () => ids.flatMap(id => (seen.has(id) ? [seen.get(id)!] : [])), first = vs()[0];
  if (!first) return;
  const many = ids.length > 1, mine = (v: SourceVideo) => v.platform === "upload" || isMyAccount(v, settings.studio.accounts), old = !many ? first.rights : null;
  let kind: ConfirmedRights | null = old?.status ?? (vs().every(mine) ? "owned" : null);
  const m = modal(`<div class="mhead"><h3>${icon("shield")} How may you use ${many ? `these ${ids.length} videos` : "this video"}?</h3><button class="ghost icon" data-x title="Close">${icon("x")}</button></div>
    <div class="small muted rwhat">${many ? vs().slice(0, 4).map(v => esc(v.title.slice(0, 50))).join(" · ") : `${esc(first.title.slice(0, 120))}<br>${esc(first.author.name)} · ${esc(platformName(first.platform))}${first.source_url ? ` · <button class="linkb" data-open>Open the page</button>` : ""}`}</div>
    ${first.license_hint && !many ? `<div class="hint">${icon("info")}<span>${esc(first.license_hint)}</span></div>` : ""}
    <div class="kinds">${KINDS.map(k => `<label class="kind"><input type="radio" name="rk" value="${k.id}" ${kind === k.id ? "checked" : ""}><span><b>${k.name}</b><small>${k.text}</small></span></label>`).join("")}</div>
    <div id="rkMore"></div>
    <label class="chk" style="margin-top:10px"><input type="checkbox" id="rkOk"> <span>I have the right to edit and post ${many ? "these videos" : "this video"}, also on pages that earn money.</span></label>
    <div id="rkErr" class="err"></div>
    <div class="mfoot"><button data-x>Cancel</button><button class="primary" id="rkSave">Save</button></div>`, "rights");
  const q = <T extends HTMLElement>(sel: string) => m.el.querySelector<T>(sel);
  const more = () => {
    const k = KINDS.find(x => x.id === kind), strangers = [...new Set(vs().filter(v => !mine(v)).map(v => v.author.name))];
    q("#rkMore")!.innerHTML = !k ? "" : k.id === "owned" ? (strangers.length ? `<div class="hint">${icon("info")}<span>${strangers.length === 1 ? `This video is by <b>${esc(strangers[0])}</b>. Is that your own account?` : "Which of these are your own accounts?"} ${strangers.slice(0, 6).map(a => `<button data-mine="${esc(a)}">Yes, "${esc(a.slice(0, 30))}" is my account</button>`).join(" ")}</span></div>` : "")
      : `<label>Proof<input id="rkProof" value="${esc(old?.proof ?? "")}" placeholder="${esc(k.proof)}" /></label>
        <div class="grid2" style="margin-top:8px"><label>Credit line${many ? "" : " (goes into the post)"}<input id="rkCredit" ${many ? 'disabled value="The name of each creator"' : `value="${esc(old?.attribution ?? defaultCredit(first))}"`} /></label>
        <label>The permission ends on (empty = never)<input id="rkEnd" type="date" value="${esc(old?.expires_on ?? "")}" /></label></div>`;
  };
  more();
  m.el.addEventListener("change", e => { const r = e.target as HTMLInputElement; if (r.name === "rk") { kind = r.value as ConfirmedRights; more(); } });
  m.el.addEventListener("input", () => { q("#rkErr")!.textContent = ""; });
  m.el.addEventListener("click", async e => {
    const b = (e.target as HTMLElement).closest<HTMLButtonElement>("button");
    if (!b) return;
    if (b.hasAttribute("data-x")) return m.close();
    if (b.hasAttribute("data-open")) return void api.openUrl(first.source_url);
    if (b.dataset.mine) { await saveStudio({ accounts: [...settings.studio.accounts, b.dataset.mine] }); return more(); }
    if (b.id !== "rkSave") return;
    const err = q("#rkErr")!;
    err.textContent = "";
    if (!kind) { err.textContent = "Choose one of the four."; return; }
    b.disabled = true;
    try {
      const r = await api.studio.rights(ids, { status: kind, proof: q<HTMLInputElement>("#rkProof")?.value, attribution: many ? undefined : q<HTMLInputElement>("#rkCredit")?.value, expires_on: q<HTMLInputElement>("#rkEnd")?.value || null, confirm: q<HTMLInputElement>("#rkOk")!.checked });
      for (const id of r.done) marked.delete(id);
      const at = [...ids];
      ids = r.errors.map(x => x.id);
      await after(r.done);
      if (ids.length) { err.innerHTML = r.errors.slice(0, 4).map(x => `${esc(x.title.slice(0, 50))}: ${esc(x.message)}`).join("<br>"); return; }
      m.close();
      toast(at.length === 1 ? "Rights saved. This video is ready." : `Rights saved for ${at.length} videos.`, "ok", { action: { label: "Make clips", run: () => makeFrom(at) } });
    } catch (x) { err.textContent = errMsg(x); } finally { b.disabled = false; }
  });
}
/** Videos with an open license: shows what the site says, and takes it with one click. */
function useDialog(ids: string[]) {
  const vs = ids.flatMap(id => { const v = seen.get(id); return v && canUse(v) ? [v] : []; }), v = vs[0];
  if (!v) return;
  const many = vs.length > 1, names = [...new Set(vs.map(x => x.license!.name))], unsure = vs.filter(x => x.license!.by !== "site");
  const m = modal(`<div class="mhead"><h3>${icon("check")} Use ${many ? `these ${vs.length} videos` : "this video"}?</h3><button class="ghost icon" data-x title="Close">${icon("x")}</button></div>
    <div class="small muted rwhat">${many ? vs.slice(0, 5).map(x => esc(x.title.slice(0, 50))).join(" · ") : `${esc(v.title.slice(0, 120))}<br>${esc(v.author.name)} · ${esc(platformName(v.platform))} · <button class="linkb" data-open="${esc(v.source_url)}">Open the page</button>`}</div>
    <div class="hint ok">${icon("shield")}<span><b>${esc(names.join(", "))}</b>${unsure.length ? " (the uploader says so)" : ""}: you may change ${many ? "them" : "it"} and post ${many ? "them" : "it"}, also on pages that earn money. ${many ? "" : `<button class="linkb" data-open="${esc(v.license!.url)}">Read the license</button>`}</span></div>
    ${unsure.length ? `<div class="hint warn">${icon("info")}<span>Everybody can upload on ${esc(platformName(unsure[0].platform))}, and only the uploader says that ${unsure.length > 1 ? "these videos are" : "this video is"} free. A copied film, TV show or song is not free, also when the page says so.</span></div>
      <label class="chk"><input type="checkbox" id="ruSeen"> <span>I opened the page${unsure.length > 1 ? " of each video" : ""}: this person made the video.</span></label>` : ""}
    ${names.some(n => /-SA/.test(n)) ? `<div class="hint">${icon("info")}<span>"SA" means: other people may use your finished clip in the same way.</span></div>` : ""}
    ${many ? `<div class="small muted">The name of each creator goes into the text of the post.</div>` : `<label>This line goes into the text of the post<textarea id="ruCredit" rows="3">${esc(v.license!.credit)}</textarea></label>`}
    <div id="ruErr" class="err"></div>
    <div class="mfoot"><button data-x>Cancel</button><button class="primary" id="ruOk">${icon("check")} Yes, use ${many ? "them" : "it"}</button></div>`, "use");
  m.el.addEventListener("click", async e => {
    const b = (e.target as HTMLElement).closest<HTMLButtonElement>("button");
    if (!b) return;
    if (b.hasAttribute("data-x")) return m.close();
    if (b.dataset.open) return void api.openUrl(b.dataset.open);
    if (b.id !== "ruOk") return;
    const seen = m.el.querySelector<HTMLInputElement>("#ruSeen");
    if (seen && !seen.checked) { m.el.querySelector("#ruErr")!.textContent = "Open the page and check whose video it is. Then tick the box."; seen.focus(); return; }
    b.disabled = true;
    try {
      const r = await api.studio.rights(vs.map(x => x.id), { status: v.license!.status, from_license: true, confirm: true, page_checked: !!seen?.checked, attribution: many ? undefined : m.el.querySelector<HTMLTextAreaElement>("#ruCredit")!.value });
      for (const id of r.done) marked.delete(id);
      await one(r.done[0] ?? v.id); await after(r.done);
      if (r.errors.length) { m.el.querySelector("#ruErr")!.textContent = r.errors[0].message; return; }
      m.close(); makeFrom(r.done);
    } catch (x) { m.el.querySelector("#ruErr")!.textContent = errMsg(x); } finally { b.disabled = false; }
  });
}
/** A video that cannot be loaded is still a good idea: Story Studio writes an own story from it. */
async function useIdea(v: SourceVideo) {
  const box = $<HTMLTextAreaElement>("sIdea"), idea = v.title.replace(/#[^\s#]+/g, " ").replace(/\s+/g, " ").trim() || v.title;
  if (box.value.trim() && box.value.trim() !== idea && !await ask("Replace the idea in Story Studio?", `There is already an idea: "${box.value.trim().slice(0, 120)}"`, { ok: "Replace" })) return;
  box.value = idea; box.dispatchEvent(new Event("input", { bubbles: true })); box.dispatchEvent(new Event("change", { bubbles: true }));
  openTab("story", "#sIdea");
  toast("Change the idea a little, so it becomes your own story. Then press Write story.", "ok", { title: "The idea is in Story Studio" });
}
/** Videos changed (rights, file): newest data for the lists and the numbers in the menu. */
async function after(ids: string[]) {
  st = await api.studio.state(); badges();
  if (sub === "rights") return loadQueue();
  for (const v of await api.studio.videos(ids)) drawVideo(v);
}
/** One video as it is now, also when no list has shown it yet. */
async function one(id: string): Promise<SourceVideo | undefined> { const [v] = await api.studio.videos([id]); if (v) seen.set(id, v); return v; }
async function skip(ids: string[]) { const r = await act("Skip", () => api.studio.rights(ids, { status: "rejected" })); if (r) { ids.forEach(id => { marked.delete(id); chosen.delete(id); }); await after(ids); } }
async function forget(ids: string[]) {
  if (!await ask(ids.length === 1 ? "Remove this video from the list?" : `Remove ${ids.length} videos from the list?`, "Files on your disk stay. The app forgets the permission you wrote down.", { ok: "Remove", danger: true })) return;
  if (await act("Remove", async () => { await api.studio.remove(ids); return true; })) { for (const id of ids) { marked.delete(id); chosen.delete(id); seen.delete(id); tab.querySelectorAll(`[data-v="${CSS.escape(id)}"]`).forEach(x => x.remove()); } if (sub === "rights") await loadQueue(); else void countsAgain(); }
}
export async function attach(id: string, b?: HTMLButtonElement) {
  const f = await api.pickVideo();
  if (!f) return;
  const v = await act("Attach file", () => api.studio.attach(id, f), b);
  if (v) { drawVideo(v); toast("The file is attached.", "ok"); }
  return v;
}
function watch(id: string) {
  const v = seen.get(id);
  if (!v) return;
  if (!v.file) return void (v.source_url ? api.openUrl(v.source_url) : toast("This video has no page to open.", "info"));
  modal(`<div class="mhead"><h3>${icon("play")}${esc(v.title.slice(0, 80))}</h3></div><video class="full" controls autoplay src="${playUrl(v.file)}"></video>`, "player");
}
async function start(ids: string[], clips: boolean, b?: HTMLButtonElement) {
  const ready = ids.filter(id => seen.has(id) && rightsOk(seen.get(id)!));
  const j = await act(clips ? "Download + clips" : "Download", () => api.studio.download(ready, clips ? { auto_repurpose: true, options: opts } : {}, ready.length > 1), b);
  if (j) { marked.clear(); newJob(j); }
}
function newJob(j: StudioJob) { jobs.set(j.job_id, j); open.add(j.job_id); badges(); showSub("jobs"); }

// ------------------------------------------------------------ 3. make clips
let ready: SourceVideo[] = [], pickQ = "";
function makeFrom(ids: string[]) { ids.forEach(id => chosen.add(id)); showSub("make"); }
async function loadMake() {
  const r = await act("Make clips", () => api.studio.queue({ rights_status: "ready", q: pickQ, per_page: 24 }));
  if (!r) return;
  ready = r.items; ready.forEach(v => seen.set(v.id, v));
  for (const id of chosen) if (!seen.has(id) || !rightsOk(seen.get(id)!)) chosen.delete(id);
  drawMake();
}
const pct = (x: number) => `${Math.round(x * 100)} %`;
const pick = <K extends keyof RepurposeOptions>(k: K, label: string, list: [unknown, string][]) => `<label>${label}<select data-o="${k}" data-k="o-${k}">${list.map(([v, l]) => option(v, l, opts[k])).join("")}</select></label>`;
const tick = (k: keyof RepurposeOptions, label: string, title = "") => `<label class="chk" title="${esc(title)}"><input type="checkbox" data-o="${k}" ${opts[k] ? "checked" : ""}> ${label}</label>`;
const slide = (k: "source_volume" | "music_volume", label: string) => `<label><span>${label} <b data-out="${k}">${pct(opts[k])}</b></span><input type="range" min="0" max="1" step="0.05" data-o="${k}" data-k="o-${k}" value="${opts[k]}"></label>`;
const LOOKS: [string, string][] = [["bold-pop", "Bold"], ["clean", "Clean"], ["boxed", "Box"], ["karaoke-yellow", "Yellow words"]];
const SAMPLE: Record<string, string> = { km: "អត្ថបទបង្ហាញដូចនេះ", zh: "字幕是这样的", ja: "字幕はこのように", ko: "자막은 이렇게" };

function phone(): string {
  const o = opts, spec = PRESETS.find(p => p.id === o.presets[0])!, safe = spec.safe, v = [...chosen].map(id => seen.get(id)).find(x => x?.thumbnail_file), img = v?.thumbnail_file ? `background-image:url('${fileUrl(v.thumbnail_file).replace(/'/g, "%27")}')` : "";
  const wide = v?.orientation !== "portrait", lay = o.layout === "auto" ? (wide ? "track" : "fill") : o.layout, y = (n: number) => `${(n / 1920) * 100}%`;
  const pic = lay === "blur" || lay === "safe-pad" ? `<div class="pi blurry" style="${img}"></div><div class="pi window" style="${img};top:${y(lay === "blur" ? safe.top + 210 : safe.top * 0.45)};bottom:${y(lay === "blur" ? 1920 - safe.top - 210 - (wide ? 608 : 1000) : safe.bottom)};left:${lay === "blur" || wide ? 0 : "14%"};right:${lay === "blur" || wide ? 0 : "14%"}"></div>`
    : lay === "split" ? `<div class="pi" style="${img};bottom:50%"></div><div class="pi close" style="${img};top:50%"></div>` : `<div class="pi" style="${img}"></div>`;
  return `<div class="phone">${pic}<div class="safes">${safeZones(o.presets[0])}</div>
    ${o.hook !== "none" ? `<div class="phook ${o.hook}" style="top:${o.hook === "card" ? "40%" : lay === "split" ? "37%" : y(safe.top + 70)}">${o.language === "km" ? "ផ្ទះឫស្សី" : "Your hook"}</div>` : ""}
    ${o.captions ? `<div class="pcap ${o.caption_look}" style="${lay === "split" ? "top:48%" : `bottom:${y(safe.bottom + 14)}`};left:${(safe.left / 1080) * 100}%;right:${(safe.right / 1080) * 100}%">${SAMPLE[o.language] ?? "Captions look <em>like this</em>"}</div>` : ""}
    ${o.pip ? `<div class="ppip ${o.pip.corner}" style="width:${o.pip.size}%">${icon("phone")}</div>` : ""}</div>`;
}
function drawMake() {
  const o = opts, el = $("rsub-make"), lay = LAYOUTS.find(l => l.id === o.layout)!, cards = (o.hook === "card" ? 1.5 : 0) + (o.outro ? 2 : 0);
  if (!ready.length && !chosen.size && !pickQ) {
    el.innerHTML = emptyState("scissors", "No video is ready yet", "Add your own video, or find one and confirm that you may use it.", `<button class="primary" data-act="sub" data-id="find">${icon("upload")} Add a video</button> ${st.counts.unverified ? `<button data-act="sub" data-id="rights">${icon("shield")} Check rights (${st.counts.unverified})</button>` : ""}`);
    return;
  }
  const extra = [...chosen].filter(id => !ready.some(v => v.id === id)).map(id => seen.get(id)!), warn = (t: string) => `<div class="hint">${icon("info")}<span>${t}</span></div>`;
  const foreign = [...chosen].some(id => seen.get(id)!.rights_status !== "owned");
  redraw(el, `<div class="rmake"><div class="rform">
    <fieldset><legend>${icon("film")} Videos</legend>
      <div class="row" style="margin:0"><span class="small muted">${chosen.size ? `${chosen.size} selected` : "Click the videos to use."}</span><span class="grow"></span><input type="search" id="rPickQ" data-k="pickq" value="${esc(pickQ)}" placeholder="Search" /></div>
      <div class="rpick">${[...extra, ...ready].map(v => `<button class="pk1 ${chosen.has(v.id) ? "on" : ""}" data-pick="${esc(v.id)}" title="${esc(v.title)}"><span class="pth">${v.thumbnail_file ? `<img src="${fileUrl(v.thumbnail_file)}" alt="">` : icon("film")}${v.duration ? `<span class="vd">${mmss(v.duration)}</span>` : ""}${chosen.has(v.id) ? `<span class="pok">${icon("check")}</span>` : ""}</span><span class="ptt">${esc(v.title)}</span></button>`).join("") || `<span class="muted small">No video fits this search.</span>`}</div></fieldset>
    <fieldset><legend>${icon("wand")} Style</legend><div class="tpls">${TEMPLATES_INFO.map(t => `<button class="tpl ${o.template === t.id ? "on" : ""}" data-tpl="${t.id}"><b>${t.name}</b><span>${esc(t.hint)}</span></button>`).join("")}</div>
      ${foreign && o.template === "light" ? warn("For videos of other people choose Commentary or Full remix: the apps show copied videos to fewer people and may not pay for them.") : ""}</fieldset>
    <fieldset><legend>${icon("scissors")} Clips</legend>
      <div class="row wrap"><label>Clips per video <input type="number" min="1" max="10" data-o="count" data-k="o-count" value="${o.count}"></label>
        ${pick("length", "Length of each clip", [["smart", "Smart: the best moments"], [15, "15 seconds"], [30, "30 seconds"], [60, "60 seconds"]])}
        ${o.length === "smart" ? `<label>From <input type="number" min="5" max="90" data-o="min_sec" data-k="o-min" value="${o.min_sec}"></label><label>to (seconds) <input type="number" min="5" max="180" data-o="max_sec" data-k="o-max" value="${o.max_sec}"></label>` : ""}</div>
      <div><span class="lab">Make files for</span><div class="chips">${PRESETS.map(p => `<button class="chip ${o.presets.includes(p.id) ? "on" : ""}" data-preset="${p.id}">${esc(p.name)}</button>`).join("")}</div></div>
      <div class="row wrap">${pick("layout", "Picture", LAYOUTS.map(l => [l.id, l.name]))}<span class="small muted grow">${esc(lay.hint)}</span></div>
      <div class="row wrap adv">${tick("zoom", "Slow zooms", "Small camera moves, so the picture never stands still")}${tick("tighten", "Cut long pauses")}${tick("credit", "Credit line on the video", "For videos of other people")}</div></fieldset>
    <fieldset><legend>${icon("captions")} Captions and texts</legend>
      <div class="row wrap">${pick("language", "Language", CLIP_LANGUAGES.map(l => [l.code, l.name]))}${pick("hook", "Hook at the start", [["text", "Text on the video"], ["card", "Title card (1.5 s)"], ["none", "None"]])}
        <label class="grow">End card (empty = none) <input data-o="outro" data-k="o-outro" value="${esc(o.outro)}" maxlength="80" placeholder="Follow for more"></label></div>
      <div class="row wrap low">${tick("captions", "Captions on the video")}${o.captions ? pick("caption_look", "Style", LOOKS) : ""}</div>
      ${o.captions && !st.hears ? `<div class="hint">${icon("ear")}<span>For automatic captions the app has to listen to the video. Without a key it does this on this computer.</span><button data-act="ears">Get the free speech model</button></div>` : ""}
      ${!st.ai ? warn("Hooks and post texts come from the video's title. With a Gemini or Claude key in Settings → Connections the app writes and translates them.") : ""}</fieldset>
    <fieldset><legend>${icon("mic")} Voice and sound</legend>
      <div class="row wrap">${pick("narration", "Voice-over", [["none", "None"], ["ai", "AI voice"], ["own", "I record my own voice"]])}${o.narration === "ai" ? pick("voice", "Speaker", VOICES.map((v, i) => [v.id, st.freeVoices ? LOCAL_VOICES[i].name : v.name])) : ""}${slide("source_volume", "Sound of the video")}</div>
      ${o.narration === "ai" && !st.speaks ? `<div class="hint">${icon("mic")}<span>Without a key the app speaks with free voices on this computer (17 languages, not Khmer).</span><button data-act="voices">Get the free voices</button></div>` : ""}
      ${o.narration === "ai" && st.freeVoices && o.language && !dubLanguage(o.language)?.free ? warn("The free voices do not speak this language. Record your own voice, or add a Gemini key in Settings → Connections.") : o.narration === "ai" && o.language === "km" ? warn("Listen to the Khmer AI voice before you post. If it does not sound right, record your own voice.") : ""}
      ${o.narration === "own" ? warn("First the clips are made. Then open each clip and record your voice while you watch it.") : ""}
      <div class="row wrap"><button data-act="music">${icon("music")} ${o.music ? esc(base(o.music)) : "Add music"}</button>${o.music ? `${slide("music_volume", "Music volume")}<button class="ghost icon" data-act="nomusic" title="Remove the music">${icon("x")}</button>` : `<span class="small muted">Only music you may use in videos that earn money. It gets quieter while somebody speaks.</span>`}</div></fieldset>
    <details class="rmore" ${o.broll.length || o.pip ? "open" : ""}><summary>${icon("layers")} Extra shots and reaction window</summary>
      <div class="row wrap"><button data-act="broll">${icon("plus")} Extra shots (B-roll)</button>${o.broll.map((f, i) => `<span class="chip">${esc(base(f))} <button class="linkb" data-act="nobroll" data-id="${i}" title="Remove">✕</button></span>`).join("")}<span class="small muted">${o.broll.length ? "" : "Your own videos or pictures, shown for a few seconds in between."}</span></div>
      <div class="row wrap"><button data-act="pip">${icon("phone")} ${o.pip ? esc(base(o.pip.file)) : "Reaction window"}</button>${o.pip ? `<label>Place <select data-pip="corner">${[["tr", "Top right"], ["tl", "Top left"], ["br", "Bottom right"], ["bl", "Bottom left"]].map(([v, l]) => option(v, l, o.pip!.corner)).join("")}</select></label><label>Size <input type="range" min="15" max="45" data-pip="size" value="${o.pip.size}"></label><label class="chk"><input type="checkbox" data-pip="sound" ${o.pip.sound ? "checked" : ""}> With its sound</label><button class="ghost icon" data-act="nopip" title="Remove">${icon("x")}</button>` : `<span class="small muted">A small window with your face or reaction over the video.</span>`}</div></details>
  </div><div class="rside">${phone()}<div class="small muted">Red: covered by the buttons and text of ${o.presets[0] === "all_9_16" ? "the apps" : esc(PRESETS.find(p => p.id === o.presets[0])!.name)}. Captions and hook stay outside.</div>
    <button class="primary lg" data-act="go" ${chosen.size ? "" : "disabled"}>${icon("scissors")} Make clips</button>
    <div class="small muted">${chosen.size ? `${chosen.size} video${s_(chosen.size)} × up to ${o.count} clip${s_(o.count)}, ${o.length === "smart" ? `${o.min_sec} to ${o.max_sec}` : o.length} s each${cards ? " with the cards" : ""}${o.presets.length > 1 ? `, ${o.presets.length} files per clip` : ""}. Clips never overlap.` : "Choose a video first."}</div></div></div>`);
}
function setOption(t: HTMLInputElement) {
  const k = t.dataset.o as keyof RepurposeOptions, v = t.type === "checkbox" ? t.checked : t.type === "number" || t.type === "range" ? Number(t.value) : t.value;
  opts = cleanOptions({ ...opts, [k]: v } as Partial<RepurposeOptions>);
  taken(t); drawMake();
}
async function pickFile(kind: "music" | "broll" | "pip") {
  if (kind === "music") { const f = await api.pickAudio(); if (f) opts = { ...opts, music: f }; }
  else {
    const f = (await api.pickMedia()).filter(x => [...VIDEO_EXT, ...VIDEO_IMAGE_EXT].includes(x.split(".").pop()!.toLowerCase()));
    if (f.length) opts = kind === "broll" ? { ...opts, broll: [...new Set([...opts.broll, ...f])].slice(0, 20) } : { ...opts, pip: { corner: "tr", size: 30, sound: true, ...opts.pip, file: f[0] } };
  }
  drawMake();
}
async function go(b: HTMLButtonElement) {
  const j = await act("Make clips", () => api.studio.repurpose([...chosen], opts), b);
  if (!j) return;
  chosen.clear();
  const { music: _m, broll: _b, pip: _p, narration_file: _n, ...last } = opts;       // files are chosen new each time: they can be gone next week
  void saveStudio({ last });
  newJob(j);
}

// ------------------------------------------------------------ 4. jobs
const open = new Set<string>(), drawn = new Map<string, string>();
const STAGE: Record<string, string> = {
  waiting: "Waiting", finding_link: "Getting the file", site_pause: "The site wants a short pause", fetching_stream: "Downloading", checking_file: "Checking the file", already_downloaded: "Already on this computer", downloaded: "Downloaded", waiting_for_render: "Waiting for its turn",
  analyzing: "Looking at the video", listening: "Listening to what is said", choosing_moments: "Choosing the best moments", writing_texts: "Writing hooks and texts", rendering_clips: "Making the clips", ready_to_export: "Clips are ready",
};
const WORD: Record<string, [string, string]> = {
  queued: ["Waiting", "scheduled"], processing: ["Working", "running"], downloading: ["Downloading", "running"], repurposing: ["Making clips", "running"], completed: ["Done", "done"], partial: ["Partly done", "pending"], failed: ["Failed", "failed"], cancelled: ["Stopped", ""], skipped: ["Skipped", ""],
};
const chip = (s: string) => `<span class="st ${WORD[s]?.[1] ?? ""}">${esc(WORD[s]?.[0] ?? s)}</span>`;
const running = (j: StudioJob) => j.status === "processing" || j.status === "queued";
const finished = (j: StudioJob) => j.items.flatMap(i => i.clips.filter(c => c.outputs.length && c.status === "ready"));
/** Everything that changes how a job looks, without the running numbers. */
const shape = (j: StudioJob) => JSON.stringify([j.status, j.items.map(i => [i.status, i.error?.message, i.notes, i.clips.map(c => [c.status, c.needs_render, c.outputs.map(o => o.file), c.hook_title, c.layout, c.start_sec, c.end_sec, c.error, c.checks.map(x => x.level)])])]);

function clipCard(j: StudioJob, c: StudioClip, n: number): string {
  const bad = c.checks.filter(x => x.level === "fail").length, tips = c.checks.filter(x => x.level === "warn").length, id = `data-id="${esc(c.clip_id)}" data-job="${j.job_id}"`, done = c.outputs.length > 0;
  return `<div class="ccard" data-clip="${esc(c.clip_id)}"><button class="cth" data-act="clip" ${id} ${done ? "" : "disabled"} title="Open">${c.thumbnail_file ? `<img src="${fileUrl(c.thumbnail_file)}" alt="">` : icon("film")}<span class="vd">${mmss(done ? c.duration_sec : c.end_sec - c.start_sec)}</span>${done ? `<span class="cplayi">${icon("play")}</span>` : ""}</button>
    <b class="vt">${esc(c.hook_title || `Clip ${n + 1}`)}</b><div class="small muted">${mmss(c.start_sec)}–${mmss(c.end_sec)} · ${esc(LAYOUTS.find(l => l.id === c.layout)?.name ?? "")}</div>
    ${c.status === "rendering" ? `<div class="prog mini" data-cp="${esc(c.clip_id)}"><div style="width:${c.progress_pct}%"></div><span>${c.progress_pct} %</span></div>` : c.status === "planned" ? `<span class="st">Waiting</span>`
    : c.status === "failed" ? `<div class="err">${esc(c.error ?? "Failed")}</div><div class="vbtn">${running(j) ? "" : `<button data-act="again" ${id}>${icon("refresh")} Try again</button>`}<button data-act="clip" ${id}>Change clip</button></div>` : `<div class="vs">${bad ? `<span class="st failed">${bad} to fix</span>` : tips ? `<span class="st pending">${tips} hint${s_(tips)}</span>` : `<span class="st done">${icon("check")} Checked</span>`}</div>
      <div class="vbtn"><button class="primary" data-act="clip" ${id}>Change clip</button><span class="grow"></span><button class="icon ghost" data-act="copypost" ${id} title="Copy the post text: caption, credit, hashtags">${icon("copy")}</button><button class="icon ghost" data-act="review" ${id} title="Send to Review &amp; Post">${icon("send")}</button><button class="icon ghost" data-act="editor" ${id} title="Open in the Video Editor">${icon("scissors")}</button></div>`}</div>`;
}
/** Notes about clips start with the clip's id. People see "Clip 1, 3: …", and the same note only once. */
function notesOf(i: StudioJobItem): string[] {
  const all = new Map<string, number[]>();
  for (const n of i.notes) { const at = i.clips.findIndex(c => n.startsWith(`${c.clip_id}: `)), text = at < 0 ? n : n.slice(i.clips[at].clip_id.length + 2); all.set(text, [...(all.get(text) ?? []), ...(at < 0 ? [] : [at + 1])]); }
  return [...all].map(([text, no]) => (no.length ? `Clip ${[...new Set(no)].join(", ")}: ${text}` : text));
}
function itemHtml(j: StudioJob, i: StudioJobItem): string {
  const e = i.error, busy = ["queued", "downloading", "repurposing"].includes(i.status) && running(j), needFile = !!e && ["no_media_link", "download_not_allowed", "corrupt_file"].includes(e.code), waits = needFile && !e!.retryable && e!.code !== "corrupt_file";
  return `<div class="jitem"><div class="jrow"><span class="src">${esc(platformName(i.platform))}</span><b class="jt">${esc(i.title)}</b>${waits ? `<span class="st pending">Needs your file</span>` : chip(i.status)}</div>
    ${busy ? `<div class="prog" data-ip="${j.job_id}/${i.item_id}"><div style="width:${i.progress_pct}%"></div><span>${esc(STAGE[i.stage] ?? i.stage)} · ${i.progress_pct} %</span></div>` : ""}
    ${e ? `<div class="row wrap jerr"><span class="${i.status === "skipped" || waits ? "muted" : "err"}">${esc(e.message)}${e.hint ? ` ${esc(e.hint)}` : ""}</span>${needFile ? `<button data-act="attachjob" data-id="${esc(i.source_id)}" data-job="${j.job_id}">${icon("clip")} Attach file</button>` : i.status === "skipped" ? `<button data-act="rights" data-id="${esc(i.source_id)}">${icon("shield")} Check rights</button>` : ""}</div>` : ""}
    ${notesOf(i).map(n => `<div class="small muted jnote">${icon("info")} ${esc(n)}</div>`).join("")}
    ${i.clips.length ? `<div class="cgridl">${i.clips.map((c, n) => clipCard(j, c, n)).join("")}</div>` : ""}
    ${i.status === "completed" && !i.clips.length ? `<div class="vbtn"><button class="primary" data-act="make" data-id="${esc(i.source_id)}">${icon("scissors")} Make clips</button><button data-act="folder" data-id="${esc(i.source_id)}">${icon("folder")} Show the file</button></div>` : ""}</div>`;
}
function jobHtml(j: StudioJob): string {
  const s = j.summary, n = finished(j).length, again = !running(j) && (s.failed || s.cancelled || s.skipped), left = [s.completed ? `${s.completed} done` : "", s.failed ? `${s.failed} failed` : "", s.cancelled ? `${s.cancelled} stopped` : "", s.skipped ? `${s.skipped} skipped` : ""].filter(Boolean).join(" · ");
  return `<details class="jobc" data-j="${j.job_id}" ${open.has(j.job_id) ? "open" : ""}><summary><b>${j.type === "repurpose" ? "Clips" : j.options ? "Download + clips" : "Download"}</b><span class="muted small">${s.total} video${s_(s.total)} · ${esc(when(j.created_at))}${left ? ` · ${left}` : ""}</span><span class="grow"></span>${chip(j.status)}</summary>
    <div class="row wrap jact">${running(j) ? `<button data-act="jstop" data-id="${j.job_id}">${icon("stop")} Stop</button>` : ""}${again ? `<button data-act="jretry" data-id="${j.job_id}">${icon("refresh")} Retry</button>` : ""}
      ${n && !running(j) ? `<button class="primary" data-act="jzip" data-id="${j.job_id}">${icon("package")} Export ZIP (${n} clip${s_(n)})</button>` : ""}<span class="grow"></span>${running(j) ? "" : `<button class="ghost" data-act="jremove" data-id="${j.job_id}">${icon("trash")} Remove from the list</button>`}</div>
    ${j.items.map(i => itemHtml(j, i)).join("")}</details>`;
}
function drawJobs() {
  const all = [...jobs.values()].sort((a, b) => b.created_at.localeCompare(a.created_at));
  if (!open.size && all.length) open.add(all[0].job_id);
  drawn.clear(); all.forEach(j => drawn.set(j.job_id, shape(j)));
  redraw($("rsub-jobs"), all.length ? `<div class="row"><span class="muted small">Finished videos and clips are kept when you stop or close the app. Retry goes on with the rest.</span><span class="grow"></span><button data-act="root">${icon("folder")} Open the folder</button></div>${all.map(jobHtml).join("")}`
    : emptyState("package", "No jobs yet", "Downloads and clips appear here with their progress. You can stop, retry, check, change and export them.", `<button class="primary" data-act="sub" data-id="make">${icon("scissors")} Make clips</button>`));
}
function jobChanged(j: StudioJob) {
  const was = jobs.get(j.job_id)?.status;
  if (!was && running(j)) open.add(j.job_id);          // a job that starts now (also one from the local API) shows its progress at once
  jobs.set(j.job_id, j); badges(); clipJobChanged(j);
  if (was && (was === "processing" || was === "queued") && !running(j) && j.status !== "cancelled") {
    void act("Job", async () => { jobs.set(j.job_id, await api.studio.job(j.job_id)); if (sub === "jobs") drawJobs(); });
    if (!tab.classList.contains("active") || sub !== "jobs") toast(j.status === "failed" ? "A Repurpose job failed." : finished(j).length ? `${finished(j).length} clip${s_(finished(j).length)} ready.` : "Download finished.", j.status === "failed" ? "warn" : "ok", { action: { label: "Open", run: () => showSub("jobs") } });
  }
  if (sub !== "jobs") return;
  const el = tab.querySelector<HTMLElement>(`[data-j="${j.job_id}"]`);
  if (!el || drawn.get(j.job_id) !== shape(j)) return drawJobs();
  const bar = (b: Element | null, p: number, t: string) => { if (b) { (b.firstElementChild as HTMLElement).style.width = `${p}%`; b.lastElementChild!.textContent = t; } };
  for (const i of j.items) {
    bar(el.querySelector(`[data-ip="${j.job_id}/${i.item_id}"]`), i.progress_pct, `${STAGE[i.stage] ?? i.stage} · ${i.progress_pct} %`);
    for (const c of i.clips) if (c.status === "rendering") bar(el.querySelector(`[data-cp="${CSS.escape(c.clip_id)}"]`), c.progress_pct, `${c.progress_pct} %`);
  }
}
/** Adds the clip to Review & Post. Open hints are shown first; red points are refused by the app. */
export async function toReview(jobId: string, clipId: string, b?: HTMLButtonElement) {
  const j = await act("Review & Post", () => api.studio.job(jobId), b), c = j?.items.flatMap(i => i.clips).find(x => x.clip_id === clipId), tips = c?.checks.filter(x => x.level === "warn") ?? [];
  if (!c || (tips.length && !await ask("Send this clip to Review & Post?", `${tips.map(t => `• ${t.label}: ${t.detail}`).join("\n")}\n\nNothing is posted now. You approve it in Review & Post.`, { ok: "Send to Review" }))) return;
  if (await act("Review & Post", () => api.studio.toReview(clipId), b)) toast("The clip waits in Review & Post. Nothing is posted until you approve it there.", "ok", { action: { label: "Open Review & Post", run: () => openTab("review") } });
}
export async function toEditor(clipId: string, b?: HTMLButtonElement): Promise<boolean> {
  const id = await act("Video Editor", () => api.studio.toEditor(clipId), b);
  if (!id) return false;
  await openEdit(id);
  return true;
}

// ------------------------------------------------------------ auto-fetch
const EVERY: [string, string][] = [["every 1h", "Every hour"], ["every 3h", "Every 3 hours"], ["every 6h", "Every 6 hours"], ["every 12h", "Every 12 hours"], ["day", "Every day at"], ["week", "Monday to Friday at"], ["cron", "Own schedule (cron)"]];
const clockOf = (s: string) => { const m = /^(\d+) (\d+) \* \* (\*|1-5)$/.exec(s); return m ? { kind: m[3] === "*" ? "day" : "week", time: `${m[2].padStart(2, "0")}:${m[1].padStart(2, "0")}` } : null; };
const inWords = (s: string) => { const c = clockOf(s), e = EVERY.find(x => x[0] === s); return e ? e[1] : c ? `${c.kind === "day" ? "Every day" : "Monday to Friday"} at ${c.time}` : s; };
function drawWatches() {
  const what = (w: Watch) => `${MODES.find(m => m.id === w.mode)!.name}${w.keyword ? `: ${w.keyword}` : ""} · ${w.platforms.map(platformName).join(", ")} · up to ${w.limit} each`;
  redraw($("rsub-auto"), `<div class="row"><span class="muted">Saved searches run by themselves while the app is open. New videos go to <b>Check rights</b>; nothing is downloaded or posted.</span><span class="grow"></span><button class="primary" data-act="wnew">${icon("plus")} New saved search</button></div>
    ${st.watches.map(w => `<div class="card wcard"><div class="chead"><h3>${esc(w.name)}</h3><label class="chk"><input type="checkbox" data-won="${w.id}" ${w.enabled ? "checked" : ""}> On</label></div>
      <div class="small muted">${esc(what(w))}</div><div class="small">${icon("clock")} ${esc(inWords(w.schedule))}${w.next_run ? ` · next: ${esc(when(w.next_run))}` : ""}${w.last_run ? ` · last: ${esc(when(w.last_run))}${w.last_result && !w.last_error ? ` (${esc(w.last_result)})` : ""}` : ""}</div>
      ${w.last_error ? `<div class="warn">${esc(w.last_error)}</div>` : ""}
      <div class="vbtn"><button data-act="wrun" data-id="${w.id}">${icon("play")} Run now</button><button data-act="wedit" data-id="${w.id}">Change</button><span class="grow"></span><button class="ghost icon" data-act="wdel" data-id="${w.id}" title="Delete">${icon("trash")}</button></div></div>`).join("")
      || emptyState("clock", "No saved search yet", "For example: trending bamboo videos on YouTube, every 6 hours.", `<button class="primary" data-act="wnew">${icon("plus")} New saved search</button>`)}`);
}
function watchDialog(w?: Watch) {
  const t = w ? clockOf(w.schedule) : null, kind = !w ? "every 6h" : t?.kind ?? (EVERY.some(e => e[0] === w.schedule) ? w.schedule : "cron");
  const m = modal(`<div class="mhead"><h3>${icon("clock")} ${w ? "Change the saved search" : "New saved search"}</h3><button class="ghost icon" data-x title="Close">${icon("x")}</button></div>
    <div class="grid2"><label>Name (empty = automatic)<input id="wName" value="${esc(w?.name ?? "")}"></label><label>Look for<select id="wMode">${MODES.map(x => option(x.id, x.name, w?.mode ?? "keyword")).join("")}</select></label></div>
    <label id="wKwL" style="margin-top:10px"><span id="wKwT">Words</span><input id="wKw" value="${esc(w?.keyword ?? "")}"></label>
    <div style="margin-top:10px"><span class="lab">Platforms</span><div class="chips" id="wPl"></div></div>
    <div class="row wrap" style="align-items:flex-end"><label>When<select id="wEvery">${EVERY.map(([v, l]) => option(v, l, kind)).join("")}</select></label><label id="wTimeL">Time<input id="wTime" type="time" value="${t?.time ?? "08:47"}"></label><label id="wCronL">Cron line<input id="wCron" class="mono" value="${esc(kind === "cron" ? w!.schedule : "0 */4 * * *")}"></label>
      <label>Videos per platform<input id="wLim" type="number" min="5" max="50" value="${w?.limit ?? 20}"></label></div>
    <details class="rmore" ${w && Object.keys(w.filters).length ? "open" : ""}><summary>Filters</summary><div id="wF">${filterFields(w?.filters)}</div></details>
    <div id="wCost" class="small muted"></div><div id="wErr" class="err"></div><div class="mfoot"><button data-x>Cancel</button><button class="primary" id="wSave">Save</button></div>`, "watch");
  const q = (id: string) => m.el.querySelector<HTMLInputElement>(`#${id}`)!, pl = new Set<string>(w?.platforms ?? []);
  const draw = () => {
    const mode = q("wMode").value as DiscoveryMode, info = MODES.find(x => x.id === mode)!, ev = q("wEvery").value;
    q("wKwL").hidden = mode === "trending"; q("wKwT").textContent = info.label; q("wKw").placeholder = info.ph; q("wTimeL").hidden = ev !== "day" && ev !== "week"; q("wCronL").hidden = ev !== "cron";
    q("wPl").innerHTML = st.platforms.map(p => { const ok = p.on && !!p.can[canKey(mode)]; return `<button class="chip ${pl.has(p.id) ? "on" : ""}" data-pl="${p.id}" ${ok || pl.has(p.id) ? "" : "disabled"} title="${ok ? "" : "Not connected for this search: see Sources"}">${esc(p.name)}</button>`; }).join("");
    const per = /^every (\d+)h$/.exec(ev), n = [...pl].filter(id => st.platforms.find(p => p.id === id)?.can[canKey(mode)] === "TikHub").length;
    q("wCost").textContent = n ? `TikHub is paid: this search asks TikHub ${per ? `about ${Math.round(24 / Number(per[1])) * n * (mode === "niche" ? 3 : 1)} times a day` : `at every run, for ${n} platform${s_(n)}`} while the app is open.` : "";
  };
  draw();
  m.el.addEventListener("change", e => { if (/^w(Mode|Every)$/.test((e.target as HTMLElement).id)) draw(); });
  m.el.addEventListener("input", () => { q("wErr").textContent = ""; });
  m.el.addEventListener("click", async e => {
    const b = (e.target as HTMLElement).closest<HTMLButtonElement>("button");
    if (!b) return;
    if (b.hasAttribute("data-x")) return m.close();
    if (b.dataset.pl) { if (!pl.delete(b.dataset.pl)) pl.add(b.dataset.pl); q("wErr").textContent = ""; return draw(); }
    if (b.id !== "wSave") return;
    const ev = q("wEvery").value, [h, mi] = q("wTime").value.split(":").map(Number), mode = q("wMode").value as DiscoveryMode;
    b.disabled = true;
    try {
      await api.studio.saveWatch({ id: w?.id, name: q("wName").value, platforms: [...pl] as SourcePlatform[], mode, keyword: mode === "trending" ? "" : q("wKw").value, filters: readFilters(q("wF")), limit: Number(q("wLim").value) || 20,
        schedule: ev === "day" ? `${mi || 0} ${h || 0} * * *` : ev === "week" ? `${mi || 0} ${h || 0} * * 1-5` : ev === "cron" ? q("wCron").value : ev, enabled: w?.enabled ?? true });
      m.close(); await reload(); drawWatches();
    } catch (x) { q("wErr").textContent = errMsg(x); b.disabled = false; }
  });
}

// ------------------------------------------------------------ sources
const ABOUT: Record<string, string> = {
  commons: "Videos of nature, building, animals, cities and science; helpers of Wikipedia check them. No key, no login.", nasa: "Videos of space and the Earth. No key, no login.",
  archive: "Old films and stock shots that its librarians checked. No key, no login.", peertube: "Thousands of small video sites. Everybody can upload there, so check the page of each video. No key, no login.",
  youtube: "Trending, search, hashtags and creators. Free key (Google allows 10,000 points a day; one search takes about 100).",
  meta: "Your own Facebook Page and Instagram videos with their files, and Instagram hashtags. Uses your Facebook token.",
  tikhub: "One key for Douyin, Kuaishou, Xiaohongshu, Bilibili, TikTok and Instagram. A paid service of another company: every request takes credit from your TikHub account, also in Auto-fetch.",
  dtk: "The free program Douyin_TikTok_Download_API on your own computer or server. Opens Douyin and TikTok links and creators.",
  bilibili: "The popular list, hot words and links. No key.",
  oembed: "Title, creator and picture of a TikTok or YouTube link. No key. Gives no file.",
  direct: "A link to a video file, for example from your own website. No key.",
  feed: "Video lists (JSON) of libraries you have a license for.",
};
function drawSources() {
  const s = settings.studio, el = $("rsub-sources"), sec = (id: string, saved: boolean, ph: string) => `<input id="${id}" type="password" data-k="${id}" placeholder="${saved ? "saved: paste to replace" : ph}" autocomplete="off">`;
  const fields: Record<string, string> = {
    youtube: `<button data-act="conn">Open Settings → Connections</button>`,
    meta: `<button data-act="conn">Open Settings → Connections</button><input id="rIg" data-k="rIg" value="${esc(s.instagramUserId)}" placeholder="Instagram account ID" title="Numbers only. It is used to search hashtags.">`,
    tikhub: `${sec("rTk", s.hasTikhubKey, "paste your TikHub key")}<input id="rTkBase" data-k="rTkBase" class="adv" value="${esc(s.tikhubBase)}" title="Address">`,
    dtk: `<input id="rDtkBase" data-k="rDtkBase" value="${esc(s.dtkBase)}" placeholder="http://127.0.0.1:8000">${sec("rDtk", s.hasDtkKey, "key (only version 5)")}`,
    feed: `<textarea id="rFeeds" data-k="rFeeds" rows="2" placeholder="My stock library | https://example.com/videos.json">${esc(s.feeds.map(f => `${f.name} | ${f.url}`).join("\n"))}</textarea>`,
  };
  const yes = (t: string | null) => (t ? `<td title="${esc(t)}" class="ok">${icon("check")}</td>` : `<td class="muted">–</td>`);
  redraw(el, `<fieldset class="conns"><legend>${icon("link")} Where videos come from</legend><div class="small muted">Free and official sources are asked first; when one cannot answer, the next one is asked. Keys are encrypted on this computer and sent only to their own service.</div>
    ${st.sources.map(x => `<div class="conn" data-src="${x.id}"><div><b>${esc(x.name)}</b><span class="muted small">${esc(ABOUT[x.id] ?? "")}</span></div><div class="cin">${fields[x.id] ?? `<span class="muted small">Nothing to set up.</span>`}</div>
      <span class="cst ${x.missing ? "muted" : "ok"}">${x.missing ? "Not connected" : "Ready"}</span>${["oembed", "direct"].includes(x.id) ? "<span></span>" : `<button data-act="test" data-id="${x.id}">Test</button>`}</div>`).join("")}
    <div class="row"><button class="primary" data-act="ssave">Save sources</button><span class="small muted">Then press Test.</span></div></fieldset>
  <div class="grid2" style="margin-top:12px"><fieldset><legend>${icon("shield")} My accounts</legend>
      <label>Names or links of your own pages, one per line<textarea id="rAcc" data-k="rAcc" rows="4" placeholder="BambooZara&#10;https://www.tiktok.com/@bamboozara">${esc(s.accounts.join("\n"))}</textarea></label><div class="small muted">Only videos from these accounts can be marked "My own video".</div>
      <label>Your page name (written into the finished files)<input id="rPageName" data-k="rPageName" value="${esc(s.handle)}" placeholder="@BambooZara"></label>
      <div class="row wrap" style="margin:0"><label>Downloads at the same time<input id="rPar" type="number" min="1" max="6" data-k="rPar" value="${s.downloadsAtOnce}"></label><label class="adv">Ask first<select id="rPref">${[["", "Free and official sources"], ["tikhub", "TikHub"], ["dtk", "My own server"]].map(([v, l]) => option(v, l, s.prefer[0] ?? "")).join("")}</select></label><label class="adv">AI voice model<input id="rTts" data-k="rTts" value="${esc(s.ttsModel)}" title="auto = the newest voice model of your Gemini key"></label></div>
      <div class="row" style="margin:0"><button data-act="ssave">Save</button></div></fieldset>
    <fieldset><legend>${icon("globe")} Platforms</legend><table class="ptable small"><thead><tr><th>On</th><th></th><th>Trending</th><th>Search</th><th>Hashtag</th><th>Creator</th><th>Links</th><th>Files</th></tr></thead><tbody>${st.platforms.map(p => `<tr><td><input type="checkbox" data-plat="${p.id}" ${p.on ? "checked" : ""}></td><td><b>${esc(p.name)}</b></td>${yes(p.can.trending)}${yes(p.can.keyword)}${yes(p.can.hashtag)}${yes(p.can.creator)}${yes(p.can.links)}${yes(p.can.files)}</tr>`).join("")}</tbody></table>
      <div class="small muted">No tick under Files: get the original from the owner and use <b>Attach file</b>. For videos of other people the app only takes files the platform itself offers for download.</div></fieldset></div>
  <fieldset style="margin-top:12px"><legend>${icon("zap")} Local API for your own tools</legend>
    <div class="small muted">Other programs on this computer (n8n, scripts) can search, download and make clips. Only this computer can reach it. Rights are still confirmed by you, here in the app.</div>
    <div class="row wrap"><label class="chk"><input type="checkbox" id="rApi" ${s.apiEnabled ? "checked" : ""}> On</label><label class="inline">Port <input id="rPort" type="number" min="1024" max="65535" value="${s.apiPort}"></label><span class="cst ${st.api.running ? "ok" : st.api.error ? "bad" : ""}">${st.api.running ? `Running at ${esc(st.api.url)}` : esc(st.api.error ?? "Off")}</span>
      <button data-act="apikey">${icon("copy")} Copy the key</button><button class="ghost" data-act="apinew">New key</button><button class="ghost" data-act="apidoc">${icon("book")} How to use it</button></div></fieldset>`);
}
async function saveSources(b?: HTMLButtonElement): Promise<boolean> {
  const lines = (id: string) => inp(id).value.split("\n").map(x => x.trim()).filter(Boolean), bad: string[] = [];
  const feeds = lines("rFeeds").flatMap(l => { const [a, u] = l.includes("|") ? l.split("|").map(x => x.trim()) : ["", l]; try { const url = new URL(u); if (!/^https?:$/.test(url.protocol)) throw 0; return [{ name: a || url.hostname, url: u }]; } catch { bad.push(l); return []; } });
  if (bad.length) { toast(`This is not a link: ${bad[0].slice(0, 80)}. Write: name | https://…`, "warn"); return false; }
  const ok = await act("Save sources", async () => {
    for (const [id, key] of [["rTk", "tikhub"], ["rDtk", "dtk"]] as const) if (inp(id).value.trim()) { await api.setKey(key, inp(id).value.trim()); inp(id).value = ""; }
    await saveStudio({ instagramUserId: inp("rIg").value.trim(), tikhubBase: inp("rTkBase").value.trim(), dtkBase: inp("rDtkBase").value.trim(), feeds, accounts: lines("rAcc"), handle: inp("rPageName").value.trim(), downloadsAtOnce: Number(inp("rPar").value) || 3, prefer: inp("rPref").value ? [inp("rPref").value] : [], ttsModel: inp("rTts").value.trim() || "auto" });
    return true;
  }, b);
  if (ok) drawSources();
  return !!ok;
}
async function testSource(id: string) {
  if (!await saveSources()) return;                 // a key that was just pasted is tested too
  const row = tab.querySelector<HTMLElement>(`[data-src="${id}"]`)!, cell = row.querySelector<HTMLElement>(".cst")!, b = row.querySelector<HTMLButtonElement>('[data-act="test"]')!;
  b.disabled = true; cell.className = "cst"; cell.textContent = "Checking…";
  try { cell.textContent = `✅ ${await api.studio.test(id)}`; cell.className = "cst ok"; } catch (e) { cell.textContent = `⚠ ${errMsg(e)}`; cell.className = "cst bad"; } finally { b.disabled = false; }
}
async function copyKey(b?: HTMLButtonElement) {
  const k = await act("API key", () => api.studio.apiKey());
  if (!k) return;
  await copyText(k, b);
  if (!b) toast("The key is copied. Paste it into your tool, and keep it secret.", "ok");
}
async function setApi(on: boolean) {
  const r = await act("Local API", () => api.studio.setApi(on, Number(inp("rPort").value) || undefined));
  await reload(); drawSources();
  if (r?.running) toast(`The local API runs at ${r.url}. Your tool needs the key.`, "ok", { action: { label: "Copy the key", run: () => void copyKey() } });
}

// ------------------------------------------------------------ clicks
type Act = (id: string, b: HTMLButtonElement) => unknown;
const jobOf = (b: HTMLElement) => b.dataset.job!, gone = () => toast("This video is not in your list any more.", "info");
const ACTS: Record<string, Act> = {
  sub: id => showSub(id), watch, rights: async id => { if (await one(id)) void rightsDialog([id]); else gone(); }, skip: id => skip([id]), make: async id => { if (await one(id)) makeFrom([id]); else gone(); }, download: (id, b) => start([id], false, b), attach: (id, b) => attach(id, b), forget: id => forget([id]),
  folder: async id => { const v = await one(id); if (v?.file) void api.showItem(v.file); else gone(); },
  use: async id => { const v = await one(id); if (!v) gone(); else if (canUse(v)) useDialog([id]); else void rightsDialog([id]); }, muse: () => useDialog([...marked]), idea: async id => { const v = await one(id); if (v) await useIdea(v); else gone(); },
  mine: async (id, b) => { if (!await one(id)) return gone(); const v = await attach(id, b); if (v && !rightsOk(v)) void rightsDialog([id]); }, tofree: () => { inp("rPlat").value = "free"; if (inp("rMode").value === "creator") inp("rMode").value = "keyword"; drawConn(); inp("rKw").focus(); },
  mrights: () => rightsDialog([...marked]), mskip: () => skip([...marked]), mforget: () => forget([...marked]), mdown: (_, b) => start([...marked], false, b), mboth: (_, b) => start([...marked], true, b), mmake: () => { const ids = [...marked].filter(id => rightsOk(seen.get(id)!)); marked.clear(); makeFrom(ids); },
  ears: async (_id, b) => { await act("Captions", async () => { if (await ears()) { st = await api.studio.state(); drawMake(); } }, b); },
  voices: async (_id, b) => { await act("AI voice", async () => { if (await freeVoices()) { st = await api.studio.state(); drawMake(); } }, b); },
  music: () => pickFile("music"), broll: () => pickFile("broll"), pip: () => pickFile("pip"), nomusic: () => { opts = { ...opts, music: null }; drawMake(); }, nopip: () => { opts = { ...opts, pip: null }; drawMake(); }, nobroll: id => { opts = { ...opts, broll: opts.broll.filter((_, i) => i !== Number(id)) }; drawMake(); },
  go: (_, b) => go(b),
  jstop: (id, b) => act("Stop", () => api.studio.cancelJob(id), b), jretry: (id, b) => act("Retry", () => api.studio.retryJob(id), b), jzip: id => exportDialog(id), root: () => api.openPath(st.root),
  jremove: async id => { if (await ask("Remove this job from the list?", "The videos and clips stay on your disk. You cannot change or export these clips here any more.", { ok: "Remove", danger: true }) && await act("Remove", async () => { await api.studio.removeJob(id); return true; })) { jobs.delete(id); badges(); drawJobs(); } },
  attachjob: async (id, b) => { if (await attach(id, b)) await act("Retry", () => api.studio.retryJob(jobOf(b))); },
  clip: (id, b) => openClip(jobOf(b), id), copypost: (id, b) => { const c = jobs.get(jobOf(b))?.items.flatMap(i => i.clips).find(x => x.clip_id === id); if (c) void copyText(postText(c), b); }, again: (id, b) => act("Make the clip again", () => api.studio.renderClip(id), b), review: (id, b) => toReview(jobOf(b), id, b), editor: (id, b) => toEditor(id, b),
  wnew: () => watchDialog(), wedit: id => watchDialog(st.watches.find(w => w.id === id)), wdel: async id => { if (await ask("Delete this saved search?", "Videos it already found stay in your list.", { ok: "Delete", danger: true })) { await act("Delete", () => api.studio.removeWatch(id)); } },
  wrun: async (id, b) => { const r = await act("Run now", () => api.studio.runWatch(id), b); if (r) { toast(`${r.added} new video${s_(r.added)}, ${r.updated} already known.`, "ok", { action: { label: "Check rights", run: () => showSub("rights") } }); void countsAgain(); } },
  conn: () => openTab("settings", ".conns"), ssave: (_, b) => saveSources(b).then(ok => { if (ok) toast("Saved.", "ok"); }), test: id => testSource(id), apikey: (_, b) => copyKey(b),
  apinew: async () => { if (await ask("Make a new API key?", "Programs that use the old key stop working until you give them the new one.", { ok: "Make a new key" }) && await act("API key", () => api.studio.newApiKey())) toast("New key made. Copy it for your tool.", "ok"); },
  apidoc: () => api.openUrl("https://github.com/vatanaksambath/CLStudioVDL/blob/main/docs/API.md"),
};

export async function initStudio() {
  await reload();
  opts = cleanOptions(settings.studio.last);
  $("rMode").innerHTML = MODES.map(m => option(m.id, m.name)).join("");
  $("rFilters").innerHTML = filterFields();
  $("rQPlat").innerHTML = option("", "All platforms") + SOURCE_PLATFORMS.map(p => option(p.id, p.name)).join("");
  inp("rMode").value = "keyword"; inp("rKw").value = settings.grow.niche.split(/[,;\n]/)[0].trim().split(/\s+/).slice(0, 2).join(" ");
  drawConn();
  $("rSubs").addEventListener("click", e => { const b = (e.target as HTMLElement).closest<HTMLButtonElement>("button[data-sub]"); if (b) showSub(b.dataset.sub!); });

  tab.addEventListener("click", e => {
    const b = (e.target as HTMLElement).closest<HTMLButtonElement>("button");
    if (!b || b.disabled) return;
    const d = b.dataset;
    if (d.act) { if (b.closest("summary")) e.preventDefault(); void ACTS[d.act]?.(d.id ?? "", b); return; }
    if (d.filter !== undefined) { filter = d.filter as typeof filter; page = 1; marked.clear(); void loadQueue(); }
    else if (d.page) { page = Number(d.page); void loadQueue(); document.querySelector("main")!.scrollTo(0, 0); }
    else if (d.topic) { inp("rMode").value = "keyword"; drawConn(); inp("rPlat").value = d.p!; inp("rKw").value = d.topic; drawConn(); void find($<HTMLButtonElement>("rFind")); }
    else if (d.pick) { if (!chosen.delete(d.pick)) chosen.add(d.pick); drawMake(); }
    else if (d.tpl) { opts = cleanOptions({ ...opts, outro: "", ...TEMPLATE_SETTINGS[d.tpl as "light"], template: d.tpl as "light" }); drawMake(); }
    else if (d.preset) { const p = d.preset as ClipPreset, has = opts.presets.includes(p), next = has ? opts.presets.filter(x => x !== p) : [...opts.presets, p]; opts = cleanOptions({ ...opts, presets: next.length ? next : [p] }); drawMake(); }
  });
  tab.addEventListener("change", e => {
    const t = e.target as HTMLInputElement, d = t.dataset;
    if (d.o) return setOption(t);
    if (d.pip && opts.pip) { opts = cleanOptions({ ...opts, pip: { ...opts.pip, [d.pip]: d.pip === "sound" ? t.checked : d.pip === "size" ? Number(t.value) : t.value } }); return drawMake(); }
    if (d.mark) { if (t.checked) marked.add(d.mark); else marked.delete(d.mark); t.closest(".vcard")?.classList.toggle("on", t.checked); return drawBulk(); }
    if (d.all !== undefined) {
      const box = t.closest("#rsub-find") ? $("rFound") : $("rList");
      for (const id of videoIds(box)) { if (t.checked) marked.add(id); else marked.delete(id); }
      redraw(box, videoIds(box).flatMap(id => (seen.has(id) ? [vcard(seen.get(id)!)] : [])).join("")); return drawBulk();
    }
    if (d.won) { const w = st.watches.find(x => x.id === d.won)!; return void act("Saved search", () => api.studio.saveWatch({ ...w, enabled: t.checked })); }
    if (d.plat) { const off = new Set(settings.studio.disabled); if (t.checked) off.delete(d.plat as SourcePlatform); else off.add(d.plat as SourcePlatform); return void act("Platforms", async () => { await saveStudio({ disabled: [...off] }); drawSources(); }); }
    if (t.id === "rMode" || t.id === "rPlat") return drawConn();
    if (t.id === "rQPlat" || t.id === "rSort") { page = 1; return void loadQueue(); }
    if (t.id === "rApi") return void setApi(t.checked);
    if (t.id === "rPort" && settings.studio.apiEnabled) return void setApi(true);
    if (t.id === "rPickQ") { pickQ = t.value.trim(); return void loadMake(); }
  });
  let typing: ReturnType<typeof setTimeout> | undefined;
  tab.addEventListener("input", e => {
    const t = e.target as HTMLInputElement;
    if (t.type === "range" && t.dataset.o) { const o = tab.querySelector(`[data-out="${t.dataset.o}"]`); if (o) o.textContent = pct(Number(t.value)); }
    if (t.id === "rQ") { clearTimeout(typing); typing = setTimeout(() => { page = 1; void loadQueue(); }, 250); }
  });
  tab.addEventListener("toggle", e => { const j = (e.target as HTMLDetailsElement).dataset?.j; if (j) { if ((e.target as HTMLDetailsElement).open) open.add(j); else open.delete(j); } }, true);
  inp("rKw").onkeydown = e => { if (e.key === "Enter") void find($<HTMLButtonElement>("rFind")); };
  $("rFind").onclick = () => void find($<HTMLButtonElement>("rFind"));
  $("rAddLinks").onclick = () => void addLinks($<HTMLButtonElement>("rAddLinks"));
  $("rHot").onclick = () => void topics($<HTMLButtonElement>("rHot"));
  const browse = async () => { const f = await api.grow.pickVideos(); if (f.length) void upload(f); };
  $("rDrop").onclick = () => void browse();
  $("rDrop").onkeydown = e => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); void browse(); } };
  dropFiles($("rDrop"), VIDEO_EXT, f => void upload(f), "video files");

  // changes that come from the main process (downloads, preview pictures, saved searches, the local API)
  let soon: ReturnType<typeof setTimeout> | undefined;
  api.studio.onLibrary(() => { clearTimeout(soon); soon = setTimeout(() => void libraryChanged(), 400); });
  api.studio.onWatches(w => { st.watches = w; if (sub === "auto") drawWatches(); });
  api.studio.onJob(jobChanged);
  api.dub.onModel(p => { if (p.what === "done") void api.studio.state().then(s => { st = s; if (sub === "make") drawMake(); }); });          // a speech model or the free voices came, also from another page
  window.addEventListener("settings-saved", () => void reload().then(() => { drawConn(); if (sub === "sources") drawSources(); }));
}
/** New preview pictures or files: only the pictures and texts of the shown cards change, so nothing jumps. */
async function libraryChanged() {
  if (!tab.classList.contains("active") || document.querySelector(".modal-back")) return void countsAgain();
  if (sub === "rights") return loadQueue();
  if (sub === "find" && foundIds.length) {
    for (const v of await api.studio.videos(foundIds)) seen.set(v.id, v);
    drawFound();
  }
  void countsAgain();
}
