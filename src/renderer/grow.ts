// 🚀 Grow tab: trends → ideas, post kit (SEO, thumbnails, Shorts, subtitles, rights, release), compilations,
// content calendar, analytics, brand kits. Nothing here posts: videos go to Review & Post and wait for the user's OK.
import type { Api, GrowSource } from "../preload/preload";
import type { BrandKit, CalendarItem, PostPack, ShortMoment, TrendItem, VideoIdea } from "../shared/grow";
import { LANGUAGES } from "../shared/grow";
import type { MusicProject } from "../shared/music";
import { projectFormats } from "../shared/music";
import { openMusic } from "./music";
import { CPM_LABEL, clock, marketLanguages, marketsOf, zonedTime } from "../shared/markets";
import { IMAGE_EXT, VIDEO_EXT, ask, dropFiles, emptyState, icon, showError, toast } from "./ui";

const api = (window as unknown as { api: Api }).api;
const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const inp = (id: string) => $<HTMLInputElement>(id);
const esc = (s: unknown) => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!));
const errMsg = (e: unknown) => (e as Error).message.replace(/^Error invoking remote method '[^']+': (Error: )?/, "");
const fileUrl = (p?: string) => (p ? "file:///" + encodeURI(p.replace(/\\/g, "/").replace(/^\//, "")).replace(/#/g, "%23") + `?v=${Date.now() % 1e7}` : "");
const mmss = (t: number) => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, "0")}`;
const fmtNum = (n: number) => (n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 1e3 ? `${(n / 1e3).toFixed(1)}K` : String(Math.round(n)));
const mainTz = () => marketsOf(settings.grow.markets)[0]?.tz ?? "America/New_York";
const mainCity = () => marketsOf(settings.grow.markets)[0]?.city ?? "New York";
const dayIn = (t: string) => new Intl.DateTimeFormat("en-US", { timeZone: mainTz(), weekday: "short", month: "short", day: "numeric" }).format(new Date(t));

async function run<T>(label: string, fn: () => Promise<T>): Promise<T | undefined> {
  try { return await fn(); }
  catch (e) { showError(label, e); return undefined; }
}
async function withBtn<T>(b: HTMLButtonElement, label: string, fn: () => Promise<T>) {
  const t = b.textContent; b.disabled = true; b.textContent = "⏳ " + (t ?? "").replace(/^\S+\s/, "");
  try { return await run(label, fn); } finally { b.disabled = false; b.textContent = t; }
}
async function copy(text: string, b?: HTMLElement) {
  try { await navigator.clipboard.writeText(text); }
  catch { const t = document.createElement("textarea"); t.value = text; document.body.append(t); t.select(); document.execCommand("copy"); t.remove(); }
  if (b) { const o = b.textContent; b.textContent = "✅"; setTimeout(() => (b.textContent = o), 1000); }
}
// copy buttons anywhere in the tab: data-copy = id of an input/textarea, or data-copytext = the text
$("tab-grow").addEventListener("click", e => {
  const b = (e.target as HTMLElement).closest<HTMLElement>("[data-copy],[data-copytext],[data-show]");
  if (!b) return;
  if (b.dataset.show) { void api.showItem(b.dataset.show); return; }
  const el = b.dataset.copy ? document.getElementById(b.dataset.copy) as HTMLInputElement | null : null;
  void copy(el ? el.value : b.dataset.copytext ?? "", b);
});

// ------------------------------------------------------------ sub tabs + progress
function showSub(name: string) {
  document.querySelectorAll<HTMLButtonElement>("#gSubs button").forEach(b => b.classList.toggle("active", b.dataset.sub === name));
  document.querySelectorAll<HTMLElement>("#tab-grow .sub").forEach(s => s.classList.toggle("active", s.id === `sub-${name}`));
  if (name === "kit") void loadSources();
  if (name === "comp") void loadComp();
  if (name === "cal") void loadCal();
  if (name === "stats") void loadStats();
  if (name === "brand") void loadBrands();
}
$("gSubs").addEventListener("click", e => { const b = (e.target as HTMLElement).closest<HTMLButtonElement>("button[data-sub]"); if (b) showSub(b.dataset.sub!); });
api.grow.onProgress(p => {
  const on = !!p.stage && p.stage !== "idle";
  $("gBusy").hidden = !on;
  $("gStage").textContent = on ? `${p.stage}${p.total > 1 ? ` ${Math.round(p.done)}/${Math.round(p.total)}` : "…"}` : "";
  $("gBar").style.width = on ? `${Math.max(3, Math.min(100, (100 * p.done) / Math.max(1, p.total)))}%` : "0";
});
$("gStop").onclick = () => api.grow.cancel();

let settings: Awaited<ReturnType<Api["getSettings"]>>;
let brands: BrandKit[] = [];
async function saveGrow(patch: Partial<typeof settings.grow>) {
  settings = await api.getSettings();
  await api.setSettings({ grow: { ...settings.grow, ...patch } });
  settings = await api.getSettings();
}

// ------------------------------------------------------------ 1. ideas & trends
let trendItems: TrendItem[] = [];
let ideas: VideoIdea[] = [];
$("gNiche").addEventListener("change", () => saveGrow({ niche: inp("gNiche").value.trim() }));
$("gFind").onclick = () => withBtn($<HTMLButtonElement>("gFind"), "Trends", async () => {
  const r = await api.grow.trends({ youtube: inp("gSrcYt").checked, niche: inp("gSrcNiche").checked, google: inp("gSrcGoogle").checked, manual: inp("gManual").value });
  trendItems = r.items;
  $("gTrendMsg").innerHTML = `${r.items.length} trends found.` + r.errors.map(e => `<div class="err">⚠ ${esc(e)}</div>`).join("");
  $("gKw").innerHTML = r.keywords.length ? `<span class="muted small">Hot words:</span>` + r.keywords.slice(0, 16).map(k => `<span class="chip">${esc(k.word)}<b>${Math.round(k.score)}</b></span>`).join("") : "";
  $("gTrends").innerHTML = r.items.slice(0, 60).map(t => `<div class="trow"><span class="src ${t.source}">${t.source === "manual" ? "tiktok" : t.source}</span><span class="score">${Math.round(t.score)}</span>
    <span>${t.url ? `<a href="#" data-url="${esc(t.url)}">${esc(t.title)}</a>` : esc(t.title)}${t.detail ? ` <span class="muted small">· ${esc(t.detail)}</span>` : ""}</span>
    <span class="mk" title="Trending in">${(t.markets ?? []).join(" · ")}</span></div>`).join("")
    || emptyState("search", "No trends found", "Tick at least one source, add a YouTube key in Settings, or paste TikTok trends above.");
});
$("gTrends").addEventListener("click", e => { const a = (e.target as HTMLElement).closest<HTMLAnchorElement>("a[data-url]"); if (a) { e.preventDefault(); void api.openUrl(a.dataset.url!); } });
$("gIdeas").onclick = () => withBtn($<HTMLButtonElement>("gIdeas"), "Ideas", async () => {
  if (!trendItems.length && inp("gManual").value.trim()) trendItems = (await api.grow.trends({ youtube: false, niche: false, google: false, manual: inp("gManual").value })).items;
  const r = await api.grow.ideas(trendItems, Number($<HTMLSelectElement>("gCount").value));
  ideas = r.ideas;
  $("gIdeaMsg").textContent = r.madeWith === "ai" ? "Written by AI from the trends." : "Made from templates (add a Gemini or Claude key in Settings for AI ideas).";
  renderIdeas();
});
function renderIdeas() {
  $("gIdeaList").innerHTML = ideas.map((i, n) => `<div class="idea" data-n="${n}">
    <div class="row" style="margin:0"><label class="chk"><input type="checkbox" class="ideaPick" checked /></label><h4>${esc(i.title)}</h4></div>
    <span class="fmt">${esc(i.format)} · ${esc(i.genre)}</span>
    <div>${esc(i.songTheme)}</div>
    <div class="small"><b>Hook:</b> ${esc(i.hook)}</div>
    <div class="why">${esc(i.why)}</div>
    <div class="row" style="margin:0"><button class="primary" data-make="${n}">🎵 Make this song</button><button class="copy" data-copytext="${esc(`${i.title}\n${i.songTheme}\nGenre: ${i.genre}\nHook: ${i.hook}`)}">📋 Copy</button></div></div>`).join("");
  $<HTMLButtonElement>("gToCal").disabled = !ideas.length;
}
$("gIdeaList").addEventListener("click", async e => {
  const b = (e.target as HTMLElement).closest<HTMLButtonElement>("button[data-make]");
  if (!b) return;
  const p = await withBtn(b, "New song", () => api.grow.ideaToMusic(ideas[Number(b.dataset.make)], settings.grow.defaultBrand || undefined));
  if (p) await openMusic(p.id);
});
let calIdeas: VideoIdea[] = [];
$("gToCal").onclick = () => {
  calIdeas = [...document.querySelectorAll<HTMLInputElement>(".ideaPick")].map((c, n) => (c.checked ? ideas[n] : null)).filter((x): x is VideoIdea => !!x);
  inp("calIdeas").value = calIdeas.map(i => i.title).join("\n");
  showSub("cal");
};

// ------------------------------------------------------------ 2-4, 7, 10, 11: post kit
let extraFiles: string[] = [];
let projects = new Map<string, MusicProject>();
let moments: ShortMoment[] = [];
// loads run one after another, so a later reload keeps the video an earlier one selected
let loadingSources: Promise<void> = Promise.resolve();
function loadSources(select?: string): Promise<void> {
  loadingSources = loadingSources.then(() => doLoadSources(select), () => doLoadSources(select));
  return loadingSources;
}
async function doLoadSources(select?: string) {
  const sel = $<HTMLSelectElement>("kSrc"), keep = select ?? sel.value;
  const list = await api.music.list();
  projects = new Map();
  const opts: string[] = [];
  for (const x of list) {
    const p = await api.music.get(x.id).catch(() => null);
    if (!p) continue;
    projects.set(p.id, p);
    const f = projectFormats(p);
    const t = p.song?.title ?? x.title;
    opts.push(`<option value="m:${esc(p.id)}:0">🎵 ${esc(t)} · ${f[0]}${p.outputs.full ? "" : " (not rendered yet)"}</option>`);
    if (f[1]) opts.push(`<option value="m:${esc(p.id)}:1">🎵 ${esc(t)} · ${f[1]}${p.outputs.alt ? "" : " (not rendered yet)"}</option>`);
  }
  for (const f of extraFiles) opts.push(`<option value="f:${esc(f)}">📂 ${esc(f.split(/[\\/]/).pop())}</option>`);
  sel.innerHTML = opts.join("") || `<option value="">No videos yet: make a music video, or pick a file →</option>`;
  if (keep && [...sel.options].some(o => o.value === keep)) sel.value = keep;
  showSource();
}
function src(): GrowSource | null {
  const v = $<HTMLSelectElement>("kSrc").value;
  if (v.startsWith("m:")) { const [, id, n] = v.split(":"); return { kind: "music", id, variant: Number(n) as 0 | 1 }; }
  if (v.startsWith("f:")) return { kind: "file", file: v.slice(2) };
  return null;
}
const need = () => { const s = src(); if (!s) throw new Error("Choose a video first."); return s; };
const curProject = () => { const s = src(); return s?.kind === "music" ? projects.get(s.id) : undefined; };
function showSource() {
  const s = src(), p = curProject();
  const file = s?.kind === "file" ? s.file : p ? (s?.kind === "music" && s.variant === 1 ? p.outputs.alt : p.outputs.full) : undefined;
  const v = $<HTMLVideoElement>("kPrev");
  if (file) v.src = fileUrl(file); else v.removeAttribute("src");
  $("kMusicOnly").hidden = !p;
  $("kPackOut").innerHTML = ""; $("kThumbOut").innerHTML = ""; $("kMomentList").innerHTML = ""; $("kShortOut").innerHTML = ""; $("kSubOut").innerHTML = ""; $("kRelOut").innerHTML = "";
  $("kShortOpts").hidden = true; $("kPackShow").hidden = true;
  inp("kShort").checked = !!p && (s?.kind === "music" && projectFormats(p)[s.variant ?? 0] === "9:16") && (p.analysis?.duration ?? 999) <= 90;
  if (p) {
    inp("kThText").value ||= (p.song?.title ?? "").toUpperCase();
    const l = p.license;
    $<HTMLSelectElement>("kLicSrc").value = l?.source ?? "suno"; $<HTMLSelectElement>("kLicPlan").value = l?.plan ?? settings.grow.sunoPlan;
    inp("kLicDate").value = l?.madeOn ?? ""; inp("kLicUrl").value = l?.songUrl ?? ""; inp("kLicNotes").value = l?.notes ?? "";
    $("kLicSt").textContent = l ? "" : "⚠ not saved yet";
    $<HTMLSelectElement>("kBrand").value = p.brandId ?? "";
    inp("kRelArtist").value = settings.grow.artist || brands.find(b => b.id === p.brandId)?.name || "";
    inp("kRelGenre").value = p.song?.genre ?? "";
  }
}
$("kSrc").addEventListener("change", showSource);
$("kReload").onclick = () => loadSources();
$("kFile").onclick = async () => {
  const f = await api.grow.pickVideos();
  if (!f.length) return;
  extraFiles = [...new Set([...extraFiles, ...f])];
  await loadSources(`f:${f[0]}`);
};
dropFiles($("sub-kit"), VIDEO_EXT, async f => { extraFiles = [...new Set([...extraFiles, ...f])]; await loadSources(`f:${f[0]}`); toast("Video added to the post kit.", "ok", { ms: 2500 }); }, "a video");
window.addEventListener("grow-kit", async e => {
  document.querySelector<HTMLButtonElement>('.tab[data-tab="grow"]')!.click();
  showSub("kit");
  await loadSources(`m:${(e as CustomEvent<string>).detail}:0`);
});

// 2. post pack
function packHtml(p: PostPack & { file: string }) {
  const field = (id: string, label: string, v: string, rows = 0) => `<label>${label}<span class="copyrow">${rows ? `<textarea id="${id}" rows="${rows}">${esc(v)}</textarea>` : `<input id="${id}" value="${esc(v)}" />`}<button class="copy" data-copy="${id}">📋</button></span></label>`;
  return `<div class="pk">
    ${p.warnings.map(w => `<div class="warn">⚠ ${esc(w)}</div>`).join("")}
    <b>Title options (test A/B: change the title after 2-3 days if views are low)</b>
    ${p.titles.map((t, i) => field(`kT${i}`, `${String.fromCharCode(65 + i)} · ${t.length}/100`, t)).join("")}
    ${field("kDesc", "YouTube description (chapters included)", p.description, 8)}
    ${field("kTags", `YouTube tags (${p.tags.length})`, p.tags.join(", "))}
    ${field("kHash", "Hashtags", p.hashtags.join(" "))}
    ${p.chapters.length ? field("kChap", "Chapters", p.chapters.map(c => `${mmss(c.t)} ${c.title}`).join("\n"), Math.min(8, p.chapters.length)) : `<div class="muted small">No chapters (needs 3+ parts of 10 s; Shorts have none).</div>`}
    ${field("kPin", "Pinned comment", p.pinnedComment)}
    ${field("kFb", "Facebook caption", p.facebookCaption, 4)}
    ${field("kTt", "TikTok / Instagram caption", p.tiktokCaption, 3)}
    ${(p.localized ?? []).map((l, i) => `<div class="loc"><h4>${icon("languages")} ${esc(l.name)} <span class="muted small">YouTube Studio → Video → Translations → ${esc(l.name)}</span></h4>
      ${field(`kLT${i}`, "Title", l.title)}${field(`kLD${i}`, "Description", l.description, 4)}</div>`).join("")}
    <div class="muted small">${p.madeWith === "ai" ? "Written by AI" : "Made from templates (add a Gemini or Claude key for AI)"} · saved to ${esc(p.file)}</div></div>`;
}
let packFile = "";
$("kPack").onclick = () => withBtn($<HTMLButtonElement>("kPack"), "Post kit", async () => {
  const p = await api.grow.postPack(need(), inp("kShort").checked);
  packFile = p.file;
  $("kPackOut").innerHTML = packHtml(p);
  $("kPackShow").hidden = false;
});
$("kPackShow").onclick = () => packFile && api.showItem(packFile);

// 3. thumbnails
$("kThumbs").onclick = async () => {
  const sizes = [...(inp("kThYt").checked ? ["youtube" as const] : []), ...(inp("kThCover").checked ? ["cover" as const] : [])];
  if (!sizes.length) return void toast("Tick at least one size.", "warn");
  if (inp("kThAi").checked && !(await ask("Make a new AI picture?", "Nano Banana Pro uses your Gemini key and costs money (about $0.13 per picture).", { ok: "Make it" }))) return;
  await withBtn($<HTMLButtonElement>("kThumbs"), "Thumbnails", async () => {
    const files = await api.grow.thumbnails(need(), { text: inp("kThText").value, sizes, variants: Number($<HTMLSelectElement>("kThN").value), aiPicture: inp("kThAi").checked });
    $("kThumbOut").innerHTML = files.map(f => `<figure><img src="${fileUrl(f)}" data-show="${esc(f)}" title="Show file" /><span class="small muted">${esc(f.split(/[\\/]/).pop())}</span></figure>`).join("");
  });
};

// 4. auto shorts
$("kMoments").onclick = () => withBtn($<HTMLButtonElement>("kMoments"), "Moments", async () => {
  const [mn, mx] = $<HTMLSelectElement>("kShLen").value.split(",").map(Number);
  moments = await api.grow.moments(need(), Number($<HTMLSelectElement>("kShN").value), mn, mx);
  $("kMomentList").innerHTML = moments.map((m, i) => `<div class="moment" data-i="${i}"><label class="chk"><input type="checkbox" class="mPick" checked /></label>
    <b>${esc(m.label)}</b><span class="mono">${mmss(m.start)} – ${mmss(m.end)} (${Math.round(m.end - m.start)} s)</span><button class="copy" data-play="${i}">▶ Preview</button></div>`).join("") || `<p class="muted">No good moments found.</p>`;
  $("kShortOpts").hidden = !moments.length;
  inp("kHook").value ||= inp("kThText").value;
});
$("kMomentList").addEventListener("click", e => {
  const b = (e.target as HTMLElement).closest<HTMLButtonElement>("button[data-play]");
  if (!b) return;
  const v = $<HTMLVideoElement>("kPrev"), m = moments[Number(b.dataset.play)];
  v.currentTime = m.start; void v.play().catch(() => undefined);
  const stop = () => { if (v.currentTime >= m.end) { v.pause(); v.removeEventListener("timeupdate", stop); } };
  v.addEventListener("timeupdate", stop);
});
$("kCut").onclick = () => withBtn($<HTMLButtonElement>("kCut"), "Shorts", async () => {
  const picked = [...document.querySelectorAll<HTMLInputElement>(".mPick")].map((c, i) => (c.checked ? moments[i] : null)).filter((x): x is ShortMoment => !!x);
  if (!picked.length) throw new Error("Tick at least one moment.");
  const files = await api.grow.shorts(need(), picked, { hookText: inp("kHook").value, mode: $<HTMLSelectElement>("kMode").value as "auto", captions: inp("kCaps").checked });
  const title = curProject()?.song?.title ?? "Short";
  $("kShortOut").innerHTML = files.map((f, i) => `<div><video src="${fileUrl(f)}" controls preload="metadata" style="max-height:420px"></video>
    <div class="row"><button data-show="${esc(f)}">📂 Show</button><button class="primary" data-q="${esc(f)}" data-title="${esc(`${title} (${picked[i].label})`)}">📮 Send to Review</button></div></div>`).join("");
});
$("kShortOut").addEventListener("click", async e => {
  const b = (e.target as HTMLElement).closest<HTMLButtonElement>("button[data-q]");
  if (!b) return;
  const r = await withBtn(b, "Review", () => api.grow.queueClip(b.dataset.q!, b.dataset.title!, need()));
  if (r) { b.textContent = "✅ In Review"; b.disabled = true; }
});

// 7. subtitles
function renderLangs() {
  $("kLangs").innerHTML = LANGUAGES.map(l => `<label class="chk"><input type="checkbox" class="lang" value="${l.code}" ${settings.grow.languages.includes(l.code) ? "checked" : ""} /> ${esc(l.name)}</label>`).join("");
  $("kBurn").innerHTML = `<option value="">no</option>` + LANGUAGES.filter(l => l.latin).map(l => `<option value="${l.code}">${esc(l.name)}</option>`).join("");
}
$("kSubs").onclick = () => withBtn($<HTMLButtonElement>("kSubs"), "Subtitles", async () => {
  const langs = [...document.querySelectorAll<HTMLInputElement>(".lang:checked")].map(c => c.value);
  const burn = $<HTMLSelectElement>("kBurn").value || undefined;
  if (!langs.length && !burn) throw new Error("Tick at least one language.");
  const r = await api.grow.subtitles(need(), [...new Set([...langs, ...(burn ? [burn] : [])])], burn);
  $("kSubOut").innerHTML = r.srt.map(f => `<div>✅ <a href="#" data-show="${esc(f)}">${esc(f.split(/[\\/]/).pop())}</a></div>`).join("") +
    (r.burned ? `<div>🎬 Two-language video: <a href="#" data-show="${esc(r.burned)}">${esc(r.burned.split(/[\\/]/).pop())}</a></div>` : "");
});

// 10. song rights
$("kLicSave").onclick = async () => {
  const p = curProject();
  if (!p) return;
  const lic = { source: $<HTMLSelectElement>("kLicSrc").value, plan: $<HTMLSelectElement>("kLicPlan").value, madeOn: inp("kLicDate").value || undefined, songUrl: inp("kLicUrl").value.trim() || undefined, notes: inp("kLicNotes").value.trim() || undefined } as MusicProject["license"];
  const np = await run("Song rights", () => api.music.patch(p.id, { license: lic }));
  if (np) { projects.set(np.id, np); $("kLicSt").textContent = lic?.plan === "free" && lic.source === "suno" ? "⛔ Suno free plan: posting will be blocked" : "✅ Saved"; }
};
// 6. brand on a project
$("kBrandApply").onclick = async () => {
  const p = curProject(), id = $<HTMLSelectElement>("kBrand").value;
  if (!p || !id) return void toast("Choose a brand kit first (make one in Grow → Brand kits).", "warn");
  const np = await run("Brand", () => api.grow.applyBrand(p.id, id));
  if (np) { projects.set(np.id, np); $("kBrandSt").textContent = "✅ Brand applied: character, look, colors, watermark and hashtags. New pictures and renders use it."; }
};
$("kBrandVid").onclick = () => withBtn($<HTMLButtonElement>("kBrandVid"), "Brand", async () => {
  const p = curProject();
  if (!p) throw new Error("Choose a music video.");
  if (!p.brandId) throw new Error("Apply a brand kit first.");
  const np = await api.grow.brandVideos(p.id);
  projects.set(np.id, np); showSource();
});
// 11. release
let relCover = "";
$("kRelCover").onclick = async () => { const f = await api.pickImage(); if (f) { relCover = f; $("kRelCoverName").textContent = f.split(/[\\/]/).pop() ?? ""; } };
$("kRelease").onclick = () => withBtn($<HTMLButtonElement>("kRelease"), "Release", async () => {
  const p = curProject();
  if (!p) throw new Error("Choose a music video.");
  const r = await api.grow.release(p.id, { artist: inp("kRelArtist").value.trim(), genre: inp("kRelGenre").value.trim() || "Pop", language: inp("kRelLang").value.trim() || "English",
    releaseDate: inp("kRelDate").value, explicit: inp("kRelExpl").checked }, relCover || undefined);
  $("kRelOut").innerHTML = `${r.warnings.map(w => `<div class="warn">⚠ ${esc(w)}</div>`).join("")}<div>✅ ${r.files.length} files in <a href="#" data-show="${esc(r.files[0])}">${esc(r.dir)}</a></div>
    <div class="muted">${r.files.map(f => esc(f.split(/[\\/]/).pop())).join(" · ")}</div>`;
});

// ------------------------------------------------------------ 5. compilation
let compItems: { file: string; title: string; shape: string; on: boolean }[] = [];
async function loadComp() {
  const have = new Set(compItems.map(c => c.file));
  const src = await api.grow.compSources();
  for (const s of src) if (!have.has(s.file)) compItems.push({ ...s, on: s.shape === $<HTMLSelectElement>("cAspect").value });
  renderComp();
}
function renderComp() {
  $("cList").innerHTML = compItems.map((c, i) => `<div class="citem" data-i="${i}"><input type="checkbox" class="cOn" ${c.on ? "checked" : ""} />
    <input class="cT" value="${esc(c.title)}" /><span class="muted small">${esc(c.shape)}</span>
    <span><button data-mv="-1">▲</button><button data-mv="1">▼</button></span><button data-rm>✕</button></div>`).join("") || `<p class="muted">No rendered music videos yet. Add video files.</p>`;
  const n = compItems.filter(c => c.on).length;
  $("cTotal").textContent = `${n} videos ticked`;
}
$("cList").addEventListener("change", e => {
  const row = (e.target as HTMLElement).closest<HTMLElement>(".citem"); if (!row) return;
  const c = compItems[Number(row.dataset.i)];
  c.on = row.querySelector<HTMLInputElement>(".cOn")!.checked; c.title = row.querySelector<HTMLInputElement>(".cT")!.value;
  renderComp();
});
$("cList").addEventListener("click", e => {
  const b = (e.target as HTMLElement).closest<HTMLButtonElement>("button"), row = b?.closest<HTMLElement>(".citem");
  if (!b || !row) return;
  const i = Number(row.dataset.i);
  if (b.dataset.mv) { const j = i + Number(b.dataset.mv); if (j >= 0 && j < compItems.length) [compItems[i], compItems[j]] = [compItems[j], compItems[i]]; }
  if (b.hasAttribute("data-rm")) compItems.splice(i, 1);
  renderComp();
});
$("cAdd").onclick = async () => {
  const f = await api.grow.pickVideos();
  for (const file of f) compItems.push({ file, title: file.split(/[\\/]/).pop()!.replace(/\.\w+$/, "").replace(/[_-]+/g, " "), shape: "file", on: true });
  renderComp();
};
dropFiles($("sub-comp"), VIDEO_EXT, f => {
  for (const file of f) compItems.push({ file, title: file.split(/[\\/]/).pop()!.replace(/\.\w+$/, "").replace(/[_-]+/g, " "), shape: "file", on: true });
  renderComp();
}, "videos");
$("cMake").onclick = () => withBtn($<HTMLButtonElement>("cMake"), "Compilation", async () => {
  const items = compItems.filter(c => c.on).map(c => ({ file: c.file, title: c.title }));
  const r = await api.grow.compile({ title: inp("cTitle").value.trim() || "Playlist", items, aspect: $<HTMLSelectElement>("cAspect").value as "16:9", fade: Number(inp("cFade").value),
    nowPlaying: inp("cNow").checked, repeat: Number($<HTMLSelectElement>("cRepeat").value), brandId: $<HTMLSelectElement>("cBrand").value || undefined });
  $("cOut").innerHTML = `${r.warnings.map(w => `<div class="warn">⚠ ${esc(w)}</div>`).join("")}
    <div class="row"><b>✅ ${mmss(r.seconds)} long</b><button data-show="${esc(r.file)}">📂 Show file</button></div>
    <video src="${fileUrl(r.file)}" controls preload="metadata" style="max-width:640px;width:100%;border-radius:10px"></video>
    <label>Chapters for the YouTube description<span class="copyrow"><textarea id="cChap" rows="6">${esc(r.chaptersText)}</textarea><button class="copy" data-copy="cChap">📋</button></span></label>`;
});

// ------------------------------------------------------------ 8. calendar
let cal: CalendarItem[] = [];
// the same post time in up to 2 other countries with a different clock ("6:00 PM London · 7:00 PM Berlin")
function otherTimes(when: string) {
  const seen = new Set([clock(when, mainTz())]), out: string[] = [];
  for (const m of marketsOf(settings.grow.markets).slice(1)) { const c = clock(when, m.tz); if (!seen.has(c) && out.length < 2) { seen.add(c); out.push(`${c} ${esc(m.city)}`); } }
  return out.join(" · ");
}
async function loadCal(items?: CalendarItem[]) {
  cal = items ?? await api.grow.calendar();
  if (!inp("calStart").value) inp("calStart").value = new Date(Date.now() + 86400_000).toISOString().slice(0, 10);
  $("calTimes").textContent = `Times (${mainCity()}): ${settings.grow.postTimes.join(", ")}, the best hours for ${settings.grow.markets.join(", ")}. Change in Settings → Target countries.`;
  const days = new Map<string, CalendarItem[]>();
  for (const c of cal) { const d = dayIn(c.when); days.set(d, [...(days.get(d) ?? []), c]); }
  $("calList").innerHTML = [...days].map(([d, rows]) => `<div class="calday"><h3>${esc(d)}</h3>${rows.map(c => `<div class="calrow" data-id="${c.id}">
    <input type="checkbox" class="calPick" ${["idea", "making", "ready"].includes(c.status) ? "checked" : ""} />
    <span class="tm">${clock(c.when, mainTz())} ${esc(mainCity())}<span class="lt">${otherTimes(c.when)}</span></span><span>${esc(c.platform)}</span>
    <span>${esc(c.title)}${c.note ? ` <span class="muted small">· ${esc(c.note)}</span>` : ""}</span>
    <span class="st ${c.status}">${c.status}</span>
    <span>${c.musicId ? `<button data-open="${esc(c.musicId)}">Open</button>` : ""}${c.status !== "skipped" ? `<button data-skip>Skip</button>` : ""}<button data-del>🗑</button></span></div>`).join("")}</div>`).join("")
    || emptyState("calendar", "Nothing planned yet", `Pick ideas and press Plan: videos are spread over the week at the best times for your countries (${esc(settings.grow.markets.join(", "))}).`);
}
$("calPlan").onclick = () => withBtn($<HTMLButtonElement>("calPlan"), "Plan", async () => {
  const lines = inp("calIdeas").value.split("\n").map(s => s.trim()).filter(Boolean);
  const list: VideoIdea[] = lines.map(l => calIdeas.find(i => i.title === l) ?? { title: l, songTheme: l, genre: "", hook: "", why: "", format: "music" });
  const platforms = [...document.querySelectorAll<HTMLInputElement>(".calPf:checked")].map(c => c.value) as CalendarItem["platform"][];
  if (!platforms.length) throw new Error("Tick at least one platform.");
  const start = inp("calStart").value;   // YYYY-MM-DD; times are US Eastern
  await loadCal(await api.grow.planWeek({ start, days: Number(inp("calDays").value), perDay: Number($<HTMLSelectElement>("calPer").value), platforms, ideas: list }));
});
const picked = () => [...document.querySelectorAll<HTMLInputElement>(".calPick:checked")].map(c => c.closest<HTMLElement>(".calrow")!.dataset.id!);
$("calList").addEventListener("click", async e => {
  const b = (e.target as HTMLElement).closest<HTMLButtonElement>("button"), row = b?.closest<HTMLElement>(".calrow");
  if (!b || !row) return;
  const id = row.dataset.id!;
  if (b.dataset.open) return openMusic(b.dataset.open);
  if (b.hasAttribute("data-skip")) await loadCal(await api.grow.updateCal(id, { status: "skipped" }));
  if (b.hasAttribute("data-del")) await loadCal(await api.grow.removeCal(id));
});
$("calSongs").onclick = () => withBtn($<HTMLButtonElement>("calSongs"), "Songs", async () => {
  const ids = picked(); if (!ids.length) throw new Error("Tick some rows.");
  await loadCal(await api.grow.calSongs(ids, inp("calWrite").checked));
  $("calMsg").textContent = "✅ Music projects made. Next: make each song on suno.com with the lyrics and style from Music Video step ①, then drop the MP3 in step ②.";
});
$("calVideos").onclick = async () => {
  const ids = picked(); if (!ids.length) return void toast("Tick some rows first.", "warn");
  const s = settings.music;
  const paid = s.videoProvider === "veo" || s.videoProvider === "kling" || s.imageModel !== "none";
  if (!(await ask(`Make the videos for ${ids.length} row(s)?`, `This makes pictures (${s.imageModel}) and clips (${s.videoProvider})${paid ? ", which use your paid AI credits/accounts" : ""}, then renders. Songs must already be loaded (step 2). It can take a long time.`, { ok: "Make the videos" }))) return;
  await withBtn($<HTMLButtonElement>("calVideos"), "Videos", async () => loadCal(await api.grow.calVideos(ids)));
};
$("calReview").onclick = () => withBtn($<HTMLButtonElement>("calReview"), "Review", async () => {
  const ids = picked(); if (!ids.length) throw new Error("Tick some rows.");
  await loadCal(await api.grow.calReview(ids));
  $("calMsg").textContent = "✅ Sent to Review & Post with their planned times. Nothing is posted until you approve each one there.";
});

// ------------------------------------------------------------ 9. analytics
async function loadStats(fresh = false) {
  marketGuide();
  const v = fresh ? (await api.grow.refreshStats(), await api.grow.stats()) : await api.grow.stats();
  const l = v.latest;
  $("stWhen").textContent = l ? `Updated ${new Date(l.at).toLocaleString()}${v.previousAt ? ` · gains since ${new Date(v.previousAt).toLocaleString()}` : ""}` : "Not loaded yet.";
  $("stErr").innerHTML = (l?.errors ?? []).map(e => `<div>⚠ ${esc(e)}</div>`).join("");
  $("stGoals").innerHTML = v.goals.map(g => `<div class="goal"><b>${esc(g.label)}</b> <span class="mono">${g.have.toLocaleString()} / ${g.need.toLocaleString()}</span>
    <div class="bar"><div style="width:${Math.min(100, (100 * g.have) / g.need)}%"></div></div></div>`).join("");
  if (!l) { $("stKpi").innerHTML = ""; $("stIns").innerHTML = ""; $("stBars").innerHTML = ""; $("stTable").innerHTML = ""; return; }
  const views = l.rows.reduce((a, r) => a + r.views, 0);
  const since30 = l.rows.filter(r => Date.now() - Date.parse(r.published) < 28 * 86400_000).reduce((a, r) => a + r.views, 0);
  $("stKpi").innerHTML = [
    ...l.channels.map(c => `<div class="card"><div class="k">${c.platform === "youtube" ? "YouTube subscribers" : "Facebook followers"}</div><div class="v">${fmtNum(c.followers)}</div><div class="k">${esc(c.name)}</div></div>`),
    `<div class="card"><div class="k">Views (recent videos)</div><div class="v">${fmtNum(views)}</div></div>`,
    `<div class="card"><div class="k">Views, videos of the last 28 days</div><div class="v">${fmtNum(since30)}</div></div>`,
  ].join("");
  $("stIns").innerHTML = v.insights.map(i => `<div class="ins"><b>${esc(i.label)}</b><span class="small muted">${esc(i.detail)}</span></div>`).join("");
  const perDay = l.rows.map(r => ({ r, d: r.views / Math.max(1, (l.at - Date.parse(r.published)) / 86400_000) })).sort((a, b) => b.d - a.d).slice(0, 8);
  const max = Math.max(1, ...perDay.map(x => x.d));
  $("stBars").innerHTML = perDay.map(x => `<div class="hbar"><span class="t">${x.r.platform === "youtube" ? "▶" : "f"} ${esc(x.r.title)}</span><div class="b" style="width:${(100 * x.d) / max}%"></div><span class="mono">${fmtNum(x.d)}/day</span></div>`).join("");
  $("stTable").innerHTML = `<tr><th></th><th>Video</th><th>Posted</th><th>Length</th><th>Views</th><th>+ since last</th><th>Likes</th><th>Avg watch</th></tr>` +
    [...l.rows].sort((a, b) => Date.parse(b.published) - Date.parse(a.published)).map(r => `<tr><td>${r.platform === "youtube" ? "▶ YT" : "f FB"}</td>
      <td>${r.url ? `<a href="#" data-url="${esc(r.url)}">${esc(r.title)}</a>` : esc(r.title)}</td><td>${new Date(r.published).toLocaleDateString()}</td><td>${mmss(r.seconds)}</td>
      <td>${r.views.toLocaleString()}</td><td>${v.gained[`${r.platform}:${r.id}`] !== undefined ? "+" + v.gained[`${r.platform}:${r.id}`].toLocaleString() : ""}</td>
      <td>${r.likes ?? ""}</td><td>${r.avgViewSec ? `${Math.round(r.avgViewSec)} s` : ""}</td></tr>`).join("");
}
function marketGuide() {
  const ms = marketsOf(settings.grow.markets);
  $("stMarkets").innerHTML = `<table class="jobs mtable"><tr><th>Country</th><th>Ad rates (estimate)</th><th>Languages</th><th>Your post times there</th></tr>
    ${ms.map(m => `<tr><td><b>${m.code}</b> ${esc(m.name)}</td><td><span class="tier ${m.cpm}">${CPM_LABEL[m.cpm]}</span></td><td>${m.langs.map(l => esc(LANGUAGES.find(x => x.code === l)?.name ?? "English")).join(", ")}</td>
      <td class="mono">${settings.grow.postTimes.map(t => { const [h, mi] = t.split(":").map(Number); return clock(zonedTime(new Date(), 0, h, mi, mainTz()), m.tz); }).join(", ")}</td></tr>`).join("")}</table>
    <div class="hint">${icon("info")}<span>Views and earnings <b>per country</b> are only in your own dashboards (the API keys here cannot read them): YouTube Studio → Analytics → Audience → Top geographies, and Revenue → by country. Facebook: Professional dashboard → Insights → Audience → Top countries. Ad-rate tiers are a rough guide from public advertiser reports; real CPM depends on niche, season and platform.</span></div>
    <div class="row"><button data-url2="https://studio.youtube.com/">${icon("chart")} Open YouTube Studio</button><button data-url2="https://business.facebook.com/latest/insights/">${icon("chart")} Open Meta insights</button></div>
    ${marketLanguages(settings.grow.markets).length ? `<p class="muted small">Tip: add subtitles (${marketLanguages(settings.grow.markets).map(l => esc(LANGUAGES.find(x => x.code === l)?.name ?? l)).join(", ")}) and translated titles from Post kit, so viewers in these countries find and watch your videos.</p>` : ""}`;
}
$("stMarkets").addEventListener("click", e => { const b = (e.target as HTMLElement).closest<HTMLButtonElement>("[data-url2]"); if (b) void api.openUrl(b.dataset.url2!); });
$("stRefresh").onclick = () => withBtn($<HTMLButtonElement>("stRefresh"), "Analytics", () => loadStats(true));
$("stTable").addEventListener("click", e => { const a = (e.target as HTMLElement).closest<HTMLAnchorElement>("a[data-url]"); if (a) { e.preventDefault(); void api.openUrl(a.dataset.url!); } });

// ------------------------------------------------------------ 6. brand kits
let form: { logo?: string; intro?: string; outro?: string; refs: string[] } = { refs: [] };
const base = (f?: string) => (f ? f.split(/[\\/]/).pop()! : "");
function brandOptions() {
  const o = `<option value="">(none)</option>` + brands.map(b => `<option value="${b.id}">${esc(b.name)}</option>`).join("");
  for (const id of ["kBrand", "cBrand", "bDefault"]) { const s = $<HTMLSelectElement>(id), v = s.value; s.innerHTML = o; s.value = v; }
  $<HTMLSelectElement>("bDefault").value = settings.grow.defaultBrand;
}
async function loadBrands() {
  brands = await api.grow.brands();
  brandOptions();
  $("bList").innerHTML = brands.map(b => `<div class="bcard" data-id="${b.id}">${b.logo ? `<img src="${fileUrl(b.logo)}" />` : `<div class="ph" style="width:56px">🎨</div>`}
    <div><b>${esc(b.name)}</b> <span class="muted small">${esc(b.handle)}</span>
      <div class="small muted">${b.characters.map(c => esc(c.name)).join(", ") || "no character"} · ${b.intro ? "intro ✓" : "no intro"} · ${b.outro ? "outro ✓" : "no outro"}</div>
      <div class="row" style="margin:4px 0"><button data-edit>Edit</button></div></div></div>`).join("") || `<div style="grid-column:1/-1">${emptyState("palette", "No brand kits yet", "A brand kit keeps your character, look, colors, logo and intro/outro the same in every video.", `<button class="primary" id="bNew2">${icon("plus")} New brand kit</button>`)}</div>`;
  document.getElementById("bNew2")?.addEventListener("click", () => openForm());
}
function openForm(b?: BrandKit) {
  $("bForm").hidden = false;
  inp("bId").value = b?.id ?? ""; inp("bName").value = b?.name ?? ""; inp("bHandle").value = b?.handle ?? "";
  inp("bColor").value = b?.lyricColor ?? "#ffffff"; inp("bHi").value = b?.highlightColor ?? "#ffc83c";
  $<HTMLSelectElement>("bPos").value = b?.logoPos ?? "tr"; inp("bSize").value = String(b?.logoSize ?? 12);
  const c = b?.characters[0];
  inp("bChar").value = c?.name ?? ""; inp("bDna").value = c?.dna ?? ""; inp("bStyle").value = b?.style ?? ""; inp("bTags").value = (b?.hashtags ?? []).join(" ");
  form = { logo: b?.logo, intro: b?.intro, outro: b?.outro, refs: c?.refs ?? [] };
  showFiles();
  $("bForm").scrollIntoView({ block: "nearest" });
}
function showFiles() {
  $("bLogoN").textContent = base(form.logo) || "none"; $("bIntroN").textContent = base(form.intro) || "none"; $("bOutroN").textContent = base(form.outro) || "none";
  $("bRefsN").textContent = form.refs.map(base).join(", ") || "none";
  brandPreview();
}
// live 9:16 preview of the brand kit (logo place/size, watermark, lyric colors)
function brandPreview() {
  const img = $<HTMLImageElement>("bPrevLogo"), size = Math.min(30, Math.max(5, Number(inp("bSize").value) || 12)), pos = $<HTMLSelectElement>("bPos").value;
  img.hidden = !form.logo;
  if (form.logo) { img.src = fileUrl(form.logo); img.style.width = `${size}%`; img.style.top = pos.startsWith("t") ? "4%" : ""; img.style.bottom = pos.startsWith("b") ? "4%" : ""; img.style.left = pos.endsWith("l") ? "4%" : ""; img.style.right = pos.endsWith("r") ? "4%" : ""; }
  $("bPrevH").textContent = inp("bHandle").value;
  $("bPrevCap").style.color = inp("bColor").value;
  ($("bPrevCap").querySelector("span") as HTMLElement).style.color = inp("bHi").value;
}
for (const id of ["bSize", "bPos", "bHandle", "bColor", "bHi"]) $(id).addEventListener("input", brandPreview);
dropFiles($("bLogo").parentElement!, [...IMAGE_EXT, ...VIDEO_EXT], f => {
  const pic = f.find(x => IMAGE_EXT.includes(x.split(".").pop()!.toLowerCase())), vid = f.find(x => VIDEO_EXT.includes(x.split(".").pop()!.toLowerCase()));
  if (pic) form.logo = pic;
  if (vid) { if (!form.intro) form.intro = vid; else form.outro = vid; }
  showFiles();
}, "a logo picture or an intro/outro video");
$("bNew").onclick = () => openForm();
$("bCancel").onclick = () => ($("bForm").hidden = true);
$("bList").addEventListener("click", e => { const card = (e.target as HTMLElement).closest<HTMLElement>(".bcard"); if (card && (e.target as HTMLElement).matches("button[data-edit]")) openForm(brands.find(b => b.id === card.dataset.id)); });
$("bLogo").onclick = async () => { const f = await api.pickImage(); if (f) { form.logo = f; showFiles(); } };
$("bIntro").onclick = async () => { const f = await api.pickVideo(); if (f) { form.intro = f; showFiles(); } };
$("bOutro").onclick = async () => { const f = await api.pickVideo(); if (f) { form.outro = f; showFiles(); } };
$("bRefs").onclick = async () => { const f = await api.pickImages(); if (f.length) { form.refs = f.slice(0, 3); showFiles(); } };
$("bSave").onclick = () => withBtn($<HTMLButtonElement>("bSave"), "Brand kit", async () => {
  const b = await api.grow.saveBrand({ id: inp("bId").value || undefined, name: inp("bName").value, handle: inp("bHandle").value, logo: form.logo ?? "", intro: form.intro ?? "", outro: form.outro ?? "",
    logoPos: $<HTMLSelectElement>("bPos").value as BrandKit["logoPos"], logoSize: Number(inp("bSize").value), lyricColor: inp("bColor").value, highlightColor: inp("bHi").value,
    style: inp("bStyle").value, hashtags: inp("bTags").value.split(/[\s,]+/).filter(Boolean),
    characters: inp("bChar").value.trim() || inp("bDna").value.trim() ? [{ name: inp("bChar").value.trim() || "Character", dna: inp("bDna").value.trim(), refs: form.refs }] : [] });
  inp("bId").value = b.id;
  if (!settings.grow.defaultBrand) await saveGrow({ defaultBrand: b.id });
  await loadBrands();
  $("bForm").hidden = true;
});
$("bDel").onclick = async () => {
  const id = inp("bId").value;
  if (!id || !(await ask("Delete this brand kit?", "Videos already made keep their look.", { ok: "Delete", danger: true }))) return;
  await api.grow.removeBrand(id);
  if (settings.grow.defaultBrand === id) await saveGrow({ defaultBrand: "" });
  $("bForm").hidden = true; await loadBrands();
};
$("bDefault").addEventListener("change", () => saveGrow({ defaultBrand: $<HTMLSelectElement>("bDefault").value }));

// ------------------------------------------------------------ boot
export async function initGrow() {
  settings = await api.getSettings();
  inp("gNiche").value = settings.grow.niche;
  $("gMk").textContent = `(${settings.grow.markets.join(", ")})`;
  inp("kRelDate").value = new Date(Date.now() + 21 * 86400_000).toISOString().slice(0, 10);
  renderLangs();
  window.addEventListener("settings-saved", async () => { settings = await api.getSettings(); inp("gNiche").value = settings.grow.niche; renderLangs(); });
  document.querySelector<HTMLButtonElement>('.tab[data-tab="grow"]')!.addEventListener("click", async () => {
    settings = await api.getSettings();
    if (document.activeElement !== inp("gNiche")) inp("gNiche").value = settings.grow.niche;
    $("gMk").textContent = `(${settings.grow.markets.join(", ")})`;
    const a = document.querySelector<HTMLButtonElement>("#gSubs button.active"); if (a) showSub(a.dataset.sub!);
  });
  await loadBrands();
}
