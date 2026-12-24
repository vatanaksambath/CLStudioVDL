// "Change clip": watch a finished clip, see its checklist, trim it, move the picture, change texts, captions and voice.
// Every change is saved at once; what is visible in the video needs "Make again". At the end: the export window (checklist of all clips, then the ZIP).
import type { Api } from "../preload/preload";
import type { CheckItem } from "../shared/grow";
import { LAYOUTS, postText, presetSpec, type ClipLayout, type ClipPatch, type ClipPreset, type ClipSource, type StudioClip, type StudioJob, type TimedText } from "../shared/studio";
import { copyText, errMsg, esc, fileUrl, icon, mmss, modal, redraw, taken, toast } from "./ui";
import { act, fail, showSub, toEditor, toReview } from "./studio";

const api = (window as unknown as { api: Api }).api;
type Page = "check" | "cut" | "texts" | "voice";
const PAGES: [Page, string, string][] = [["check", "list", "Checklist"], ["cut", "crop", "Cut and picture"], ["texts", "captions", "Texts and captions"], ["voice", "mic", "Voice"]];
interface Win { job: StudioJob; clip: StudioClip; src: ClipSource | null; srcError: string; page: Page; file: number; safe: boolean; el: HTMLElement; close: () => void; stopVoice: ((keep: boolean) => void) | null }
let win: Win | null = null, chain: Promise<unknown> = Promise.resolve(), waiting = 0;
const q = <T extends HTMLElement = HTMLElement>(sel: string) => win!.el.querySelector<T>(sel)!;
const clipsOf = (j: StudioJob) => j.items.flatMap(i => i.clips);
const jobRuns = (j: StudioJob) => j.status === "processing" || j.status === "queued";
const locked = () => jobRuns(win!.job) || win!.clip.status === "rendering";

/** Seconds <-> "1:23.4". */
const clock = (t: number) => { const s = Math.round(t * 10) / 10; return `${Math.floor(s / 60)}:${(s % 60).toFixed(1).padStart(4, "0")}`; };
const parseClock = (x: string) => (/^\s*[\d:.,]+\s*$/.test(x) ? x.split(":").reduce((a, v) => a * 60 + Number(v.replace(",", ".")), 0) : NaN);

/** The parts of the screen that an app covers with its buttons and texts. */
export function safeZones(id: ClipPreset): string {
  const s = presetSpec(id).safe, y = (n: number) => `${((n / 1920) * 100).toFixed(2)}%`, x = (n: number) => `${((n / 1080) * 100).toFixed(2)}%`, side = `top:${y(s.top)};bottom:${y(s.bottom)}`;
  return `<i style="inset:0 0 auto 0;height:${y(s.top)}"></i><i style="inset:auto 0 0 0;height:${y(s.bottom)}"></i><i style="left:0;width:${x(s.left)};${side}"></i><i style="right:0;width:${x(s.right)};${side}"></i>`;
}
const LEVEL: Record<CheckItem["level"], string> = { ok: "ok", info: "info", warn: "warn", fail: "fail" };

// ------------------------------------------------------------ open, next, close
export async function openClip(jobId: string, clipId: string, page: Page = "check") {
  const job = await act("Open the clip", () => api.studio.job(jobId)), clip = job && clipsOf(job).find(c => c.clip_id === clipId);
  if (!job || !clip) return;
  win?.close();
  const m = modal(`<div class="mhead"><h3 id="cwTitle"></h3><span class="row" style="margin:0"><button class="icon ghost" data-c="prev" title="Clip before">${icon("chevron-left")}</button><span id="cwNo" class="small muted"></span><button class="icon ghost" data-c="next" title="Next clip">${icon("chevron-right")}</button><button class="icon ghost" data-c="close" title="Close">${icon("x")}</button></span></div>
    <div class="clipw"><div id="cwPhone"></div><div class="cwr"><div class="subtabs" id="cwTabs">${PAGES.map(([id, ic, name]) => `<button data-page="${id}">${icon(ic)}${name}</button>`).join("")}</div><div id="cwBar"></div><div id="cwBody"></div></div></div>`, "wide", () => { win?.stopVoice?.(false); win = null; });
  win = { job, clip, src: null, srcError: "", page, file: 0, safe: false, el: m.el, close: m.close, stopVoice: null };
  m.el.addEventListener("click", e => { const b = (e.target as HTMLElement).closest<HTMLButtonElement>("button"); if (b && !b.disabled) void click(b); });
  m.el.addEventListener("change", e => edited(e.target as HTMLInputElement));
  m.el.addEventListener("input", moving);
  all();
  loadSource();
}
function loadSource() {
  const w = win!, id = w.clip.clip_id;
  w.src = null; w.srcError = "";
  api.studio.clipSource(id).then(s => { if (win === w && w.clip.clip_id === id) { w.src = s; if (w.page !== "check" && w.page !== "texts") body(); } }, e => { if (win === w) { w.srcError = errMsg(e); if (w.page === "cut") body(); } });
}
async function step(d: number) {
  const w = win!, list = clipsOf(w.job), n = list[(list.findIndex(c => c.clip_id === w.clip.clip_id) + d + list.length) % list.length];
  w.stopVoice?.(false);
  await chain;
  if (win !== w) return;
  w.clip = clipsOf(w.job).find(c => c.clip_id === n.clip_id)!;
  all(); loadSource();
}
function all() { phone(); bar(); body(); }

// ------------------------------------------------------------ saving
/** Saves a change. Changes go one after the other, in the order the user made them; the page is drawn again when all are saved. */
function patch(p: ClipPatch): Promise<unknown> {
  const w = win!, id = w.clip.clip_id, { layout: _later, ...now } = p;
  w.clip = { ...w.clip, ...now };                      // the next change starts from this one, also when the answer is not back yet
  waiting++;
  return (chain = chain.then(async () => {
    let c: StudioClip | undefined;
    try { c = await api.studio.patchClip(id, p); }
    catch (e) { fail("Change clip", e); c = clipsOf(await api.studio.job(w.job.job_id).catch(() => w.job)).find(x => x.clip_id === id); }
    if (!--waiting && c && win === w && w.clip.clip_id === id) take(c, undefined, true);
  }));
}
/** New data of the clip: only what changed is drawn again, so the player and the cursor stay where they are. */
function take(c: StudioClip, j?: StudioJob, always = false) {
  const w = win!, was = w.clip, lock = locked(), files = (x: StudioClip) => x.outputs.map(o => o.file).join();
  const same = !always && JSON.stringify(was) === JSON.stringify(c);
  if (j) w.job = j;
  w.clip = c;
  if (same && locked() === lock) return;
  if (c.status === "rendering" && was.status === "rendering") { progress(); return; }
  if (files(was) !== files(c) || was.status !== c.status) phone();
  bar();
  if (!w.stopVoice) body();
}
/** News about the job (called by the Repurpose page). */
export function clipJobChanged(j: StudioJob) {
  if (!win || win.job.job_id !== j.job_id) return;
  const c = clipsOf(j).find(x => x.clip_id === win!.clip.clip_id);
  if (waiting) win.job = j; else if (c) take(c, j);
}
async function again() {
  const w = win!, id = w.clip.clip_id;
  await chain;                                         // what was typed last is saved first
  const c = await act("Make the clip again", () => api.studio.renderClip(id));
  if (!c) return;
  if (win === w && w.clip.clip_id === id) { take(c); loadSource(); } else toast(`"${(c.hook_title || "The clip").slice(0, 50)}" is ready.`, "ok");
}

// ------------------------------------------------------------ left: the finished clip
function phone() {
  const { clip: c, file, safe, job } = win!, o = c.outputs[Math.min(file, c.outputs.length - 1)], busy = c.status === "rendering", list = clipsOf(job);
  q("#cwNo").textContent = `Clip ${list.findIndex(x => x.clip_id === c.clip_id) + 1} of ${list.length}`;
  q("#cwPhone").innerHTML = `<div class="phone big">${o && !busy ? `<video id="cwVideo" controls src="${fileUrl(o.file)}" ${c.thumbnail_file && !file ? `poster="${fileUrl(c.thumbnail_file)}"` : ""}></video><div class="safes" ${safe ? "" : "hidden"}>${safeZones(o.preset)}</div>`
    : `${c.thumbnail_file ? `<div class="pi blurry" style="background-image:url('${fileUrl(c.thumbnail_file).replace(/'/g, "%27")}')"></div>` : ""}<div class="cwwait">${busy ? `<b>Making the clip</b><div class="prog mini"><div id="cwProg"></div><span id="cwPct"></span></div>` : `<b>${c.status === "failed" ? "Not made yet" : "Waiting"}</b>`}</div>`}</div>
    ${o && !busy ? `<label class="chk"><input type="checkbox" id="cwSafe" ${safe ? "checked" : ""}> Show what the apps cover</label>${c.outputs.length > 1 ? `<div class="chips">${c.outputs.map((x, i) => `<button class="chip ${i === file ? "on" : ""}" data-file="${i}">${esc(presetSpec(x.preset).id === "all_9_16" ? "All apps" : presetSpec(x.preset).name)}</button>`).join("")}</div>` : ""}
      <div class="small muted">${mmss(c.duration_sec)} · 1080×1920 · ${o.size_mb} MB</div>` : ""}`;
  progress();
}
function progress() { const p = win!.clip.progress_pct, el = win!.el.querySelector<HTMLElement>("#cwProg"); if (el) { el.style.width = `${p}%`; q("#cwPct").textContent = `${p} %`; } }
/** One line above the pages: what is going on, and what to do next. */
function bar() {
  const { clip: c, job } = win!;
  q("#cwTitle").innerHTML = `${icon("phone")} ${esc((c.hook_title || "Clip").slice(0, 70))}`;
  const say = (cls: string, ic: string, text: string, b = "") => `<div class="cwbar ${cls}">${icon(ic)}<span>${text}</span>${b}</div>`;
  q("#cwBar").innerHTML = c.status === "rendering" ? say("", "clock", "Making the clip. You can change it again when it is done.", `<button data-c="stop">${icon("stop")} Stop</button>`)
    : jobRuns(job) ? say("", "clock", "The job is still working. You can change this clip when all its clips are done.")
    : c.status === "failed" ? say("bad", "warn", esc(c.error ?? "This clip could not be made."), `<button class="primary" data-c="again">${icon("refresh")} Make again</button>`)
    : c.needs_render ? say("todo", "warn", "Your changes are saved, but the video still shows the old version.", `<button class="primary" data-c="again">${icon("refresh")} Make again</button>`) : "";
}

// ------------------------------------------------------------ right: the four pages
function body() {
  const w = win!, el = q("#cwBody");
  w.el.querySelectorAll<HTMLButtonElement>("#cwTabs button").forEach(b => b.classList.toggle("active", b.dataset.page === w.page));
  el.toggleAttribute("inert", locked());
  if (w.page === "check") redraw(el, checkPage()); else if (w.page === "texts") redraw(el, textsPage()); else if (w.page === "voice") redraw(el, voicePage()); else cutPage();
}
function checkPage(): string {
  const c = win!.clip, go: Record<string, string> = { credit: "texts", captions: "texts", length: "cut", safe: "", value: "voice" };
  return `<div class="cklist">${c.checks.map(k => `<div class="ck ${k.level}">${icon(LEVEL[k.level])}<div><b>${esc(k.label)}</b> ${esc(k.detail)}</div>${k.id === "rights" && k.level === "fail" ? `<button data-c="rights">Check rights</button>` : k.id === "safe" && c.outputs.length ? `<button class="ghost" data-c="zones">Show</button>` : k.level !== "ok" && go[k.id] ? `<button class="ghost" data-page="${go[k.id]}">Change</button>` : ""}</div>`).join("") || `<p class="muted">The checklist appears when the clip is made.</p>`}</div>
    <fieldset><legend>Honest labels for the post</legend><div class="row wrap" style="margin:0">
      ${([["ai_voice", "AI voice"], ["ai_edited", "Pictures made or changed with AI"], ["paid_partnership", "Paid partnership"]] as const).map(([k, l]) => `<label class="chk"><input type="checkbox" data-d="${k}" ${c.disclosure[k] ? "checked" : ""}> ${l}</label>`).join("")}</div></fieldset>
    <label class="chk seen"><input type="checkbox" id="cwSeen" ${c.reviewed ? "checked" : ""} ${c.outputs.length ? "" : "disabled"}> I watched it, and it is good</label>
    <div class="row wrap"><button class="primary" data-c="review" ${c.outputs.length ? "" : "disabled"}>${icon("send")} Send to Review &amp; Post</button><button data-c="editor" ${c.outputs.length ? "" : "disabled"}>${icon("film")} Open in the Video Editor</button><button data-c="copypost">${icon("copy")} Copy the post text</button><button class="ghost" data-c="show" ${c.outputs.length ? "" : "disabled"}>${icon("folder")} Show the file</button></div>`;
}
function textsPage(): string {
  const c = win!.clip, field = (k: string, label: string, max: number, cls = "") => `<label class="${cls}">${label}<input data-k="${k}" data-p="${k}" maxlength="${max}" value="${esc(c[k as "hook_title"])}"></label>`;
  return `<div class="grid2">${field("hook_title", "Hook (big text on the video)", 120)}${field("attribution", "Credit line (who made the video)", 200)}</div>
    <label>Post text<textarea data-k="caption_draft" data-p="caption_draft" rows="3" maxlength="2200">${esc(c.caption_draft)}</textarea></label>
    <div class="row" style="align-items:flex-end;margin:10px 0"><label class="grow">Hashtags<input data-k="hashtags" data-p="hashtags" value="${esc(c.hashtags.join(" "))}"></label><button data-c="copypost" title="Post text, credit, AI note and hashtags">${icon("copy")} Copy the post text</button></div>
    <h4>Captions on the video</h4>
    <div class="caps">${c.captions.map((x, i) => `<div class="cap"><button class="icon ghost" data-c="capgo" data-i="${i}" title="Play from here">${icon("play")}</button><input class="t mono" data-k="c${i}s" data-cap value="${clock(x.start)}" title="Start"><input class="t mono" data-k="c${i}e" data-cap value="${clock(x.end)}" title="End"><input class="tx" data-k="c${i}t" data-cap value="${esc(x.text)}"><button class="icon ghost" data-c="capdel" data-i="${i}" title="Delete">${icon("trash")}</button></div>`).join("") || `<p class="muted small">No captions yet. Stop the video where the text should appear, then press "Add a caption".</p>`}</div>
    <button data-c="capadd">${icon("plus")} Add a caption at ${clock(at())}</button>`;
}
/** Where the player is now. */
const at = () => win!.el.querySelector<HTMLVideoElement>("#cwVideo")?.currentTime ?? 0;
/** The caption rows as typed. Times that were not touched keep their exact value. */
function rows(): TimedText[] {
  return win!.clip.captions.map((x, i) => {
    const get = (k: string) => q<HTMLInputElement>(`[data-k="c${i}${k}"]`), time = (k: string, old: number) => { const el = get(k), t = el.value === el.defaultValue ? old : parseClock(el.value); return Number.isFinite(t) ? t : old; };
    return { start: time("s", x.start), end: time("e", x.end), text: get("t").value };
  });
}

// ------------------------------------------------------------ cut and picture
let cut = { a: 0, b: 0, lo: 0, hi: 1 };
const MOVES: ClipLayout[] = ["track", "center", "fill", "split"];
/** Built once per clip; later changes only move things, so the source player keeps its place. */
function cutPage() {
  const { src: s, srcError, clip: c } = win!, el = q("#cwBody");
  if (!s) { el.innerHTML = srcError ? `<div class="hint">${icon("warn")}<span>${esc(srcError)}</span></div>` : `<p class="muted">Opening the source video…</p>`; return; }
  if (el.querySelector<HTMLElement>("#cwBox")?.dataset.clip !== c.clip_id) {
    el.innerHTML = `<div class="srcbox" id="cwBox" data-clip="${esc(c.clip_id)}"><video id="cwSrc" preload="auto" src="${fileUrl(s.file)}"></video><div id="cwWin" class="cropwin" title="Drag it to the left or right"></div><button class="vplay" data-c="srcplay" title="Play / stop">${icon("play")}</button></div>
      <div class="trim"><div class="tbar" title="Click to look at this moment"><div id="cwSel"></div><div id="cwHead"></div></div><input type="range" id="cwA" step="0.1" title="Start of the clip"><input type="range" id="cwB" step="0.1" title="End of the clip"></div>
      <div class="row wrap trow2"><label>Start <input id="cwAt" class="mono t"></label><button data-c="seta" title="Use the moment you see now">Start here</button><label>End <input id="cwBt" class="mono t"></label><button data-c="setb" title="Use the moment you see now">End here</button><button data-c="part">${icon("play")} Play this part</button><span id="cwLen" class="small muted"></span></div>
      <div class="row wrap"><label>Picture <select id="cwLay">${LAYOUTS.map(l => `<option value="${l.id}">${esc(l.name)}</option>`).join("")}</select></label><span class="small muted grow" id="cwWhy"></span></div>
      <div id="cwMove" class="row wrap"><span class="seg"><button data-f="auto">Automatic</button><button data-f="hand">Move by hand</button></span><input type="range" id="cwF" min="0" max="1" step="0.01" class="grow"></div>
      <div class="small muted">Source: ${s.width}×${s.height}, ${mmss(s.duration)}, ${Math.round(s.fps * 100) / 100} pictures per second, ${s.sound ? "with sound" : "without sound"}.</div>`;
    const v = q<HTMLVideoElement>("#cwSrc");
    v.addEventListener("loadedmetadata", () => { v.currentTime = win?.clip.start_sec ?? 0; });
    v.addEventListener("timeupdate", () => { if (!v.paused && v.dataset.until && v.currentTime >= Number(v.dataset.until)) { v.pause(); delete v.dataset.until; } head(); });
    for (const n of ["play", "pause"]) v.addEventListener(n, () => { const b = win?.el.querySelector<HTMLElement>('[data-c="srcplay"]'); if (b) b.innerHTML = icon(v.paused ? "play" : "pause"); });
    v.addEventListener("error", () => { const b = win?.el.querySelector("#cwBox"); if (b && !b.querySelector(".nosrc")) b.insertAdjacentHTML("beforeend", `<div class="nosrc">This window cannot play this kind of file. Trimming with the numbers works.</div>`); });
    q(".tbar").addEventListener("click", e => { const r = q(".tbar").getBoundingClientRect(); look(cut.lo + ((e.clientX - r.left) / r.width) * (cut.hi - cut.lo)); });
    dragPicture(q("#cwWin"));
  }
  const pad = Math.max(8, c.end_sec - c.start_sec);
  cut = { a: c.start_sec, b: c.end_sec, lo: Math.max(0, c.start_sec - pad), hi: Math.min(s.duration, c.end_sec + pad) };
  showCut(); showFocus(c.focus);
  const auto = c.layout_reason !== "Chosen by you.", lay = LAYOUTS.find(l => l.id === c.layout)!;
  q<HTMLSelectElement>("#cwLay").value = auto ? "auto" : c.layout;
  q("#cwWhy").textContent = !c.layout_reason ? "The app chooses when the clip is made." : auto ? `${lay.name}: ${c.layout_reason}` : lay.hint;
  q("#cwMove").hidden = !(MOVES.includes(c.layout) && s.crop < 0.97);
}
const look = (t: number) => { const v = win?.el.querySelector<HTMLVideoElement>("#cwSrc"); if (v) { v.pause(); v.currentTime = t; } };
function head() { const v = q<HTMLVideoElement>("#cwSrc"), p = (v.currentTime - cut.lo) / (cut.hi - cut.lo); q("#cwHead").style.left = `${Math.min(1, Math.max(0, p)) * 100}%`; }
function showCut() {
  const s = win!.src!, p = (t: number) => ((t - cut.lo) / (cut.hi - cut.lo)) * 100, len = cut.b - cut.a;
  for (const [id, t] of [["#cwA", cut.a], ["#cwB", cut.b]] as const) { const r = q<HTMLInputElement>(id); r.min = String(cut.lo); r.max = String(cut.hi); r.value = String(t); }
  for (const [id, t] of [["#cwAt", cut.a], ["#cwBt", cut.b]] as const) { const i = q<HTMLInputElement>(id); if (document.activeElement !== i) i.value = clock(t); }
  Object.assign(q("#cwSel").style, { left: `${p(cut.a)}%`, width: `${p(cut.b) - p(cut.a)}%` });
  q("#cwLen").textContent = `${len.toFixed(1)} s (3 to ${s.max_sec} s)`;
  head();
}
/** Moves one end. The other end follows when the clip would get too short or too long. */
function setEnd(which: "a" | "b", t: number) {
  const s = win!.src!, max = Math.min(s.max_sec, s.duration), r = (x: number) => Math.round(x * 10) / 10;
  if (which === "a") { cut.a = r(Math.min(Math.max(0, t), s.duration - 3)); cut.b = Math.min(s.duration, Math.max(cut.a + 3, Math.min(cut.b, cut.a + max))); }
  else { cut.b = Math.min(s.duration, r(Math.max(3, t))); cut.a = Math.max(0, Math.min(cut.b - 3, Math.max(cut.a, cut.b - max))); }
  cut.lo = Math.min(cut.lo, cut.a); cut.hi = Math.max(cut.hi, cut.b);
  look(which === "a" ? cut.a : cut.b - 0.05); showCut();
}
const saveCut = () => { const c = win!.clip; if (Math.abs(cut.a - c.start_sec) > 0.01 || Math.abs(cut.b - c.end_sec) > 0.01) void patch({ start_sec: cut.a, end_sec: cut.b }); };

/** The part of the picture that will be seen, as a frame over the source. */
function showFocus(f: number | null) {
  const s = win!.src!, c = win!.clip, w = c.layout === "split" ? Math.min(1, s.crop * 2) : s.crop, x = Math.min(1 - w / 2, Math.max(w / 2, f ?? 0.5)), box = q("#cwWin"), on = f !== null && MOVES.includes(c.layout) && s.crop < 0.97;
  box.hidden = !on;
  Object.assign(box.style, { left: `${((s.picture.x + (x - w / 2) * s.picture.w) / s.width) * 100}%`, width: `${((w * s.picture.w) / s.width) * 100}%`, top: `${(s.picture.y / s.height) * 100}%`, height: `${(s.picture.h / s.height) * 100}%` });
  const r = q<HTMLInputElement>("#cwF");
  r.value = String(f ?? 0.5); r.hidden = f === null;
  q('[data-f="auto"]').classList.toggle("on", f === null); q('[data-f="hand"]').classList.toggle("on", f !== null);
}
function dragPicture(box: HTMLElement) {
  let from: { x: number; f: number } | null = null, f = 0.5;
  box.addEventListener("pointerdown", e => { const w = win!.src!.crop * (win!.clip.layout === "split" ? 2 : 1); from = { x: e.clientX, f: Math.min(1 - w / 2, Math.max(w / 2, win!.clip.focus ?? 0.5)) }; f = from.f; box.setPointerCapture(e.pointerId); });
  box.addEventListener("pointermove", e => { if (!from) return; const s = win!.src!, r = q("#cwBox").getBoundingClientRect(); f = Math.min(1, Math.max(0, from.f + (e.clientX - from.x) / ((r.width * s.picture.w) / s.width))); showFocus(f); });
  box.addEventListener("pointerup", () => { if (from && Math.abs(f - from.f) > 0.002) void patch({ focus: Math.round(f * 1000) / 1000 }); from = null; });
}

// ------------------------------------------------------------ voice
function voicePage(): string {
  const { clip: c, src: s } = win!, room = s?.voice_sec ?? 0, own = c.narration_file;
  return `<p class="muted small" style="margin-top:0">A voice that explains or reacts makes a licensed clip your own work. The sound of the video gets quieter while the voice speaks.</p>
    <fieldset><legend>${icon("mic")} Your own voice</legend><div id="cwRec">${own ? `<audio controls src="${fileUrl(own)}"></audio>` : ""}<div class="row wrap" style="margin:8px 0 0"><button data-c="rec" ${c.outputs.length ? "" : "disabled"}>${icon("mic")} ${own ? "Record again" : "Record"}</button><button data-c="voicefile">${icon("upload")} Choose a sound file</button>${own ? `<button class="ghost" data-c="novoice">${icon("trash")} Remove my voice</button>` : ""}
      <span class="small muted">${room ? `Up to ${Math.floor(room)} seconds. The video plays without sound while you speak.` : ""}</span></div></div></fieldset>
    <label style="margin-top:12px">${own ? "What you say (becomes the captions; empty = automatic)" : "Text for an AI voice"}<textarea data-k="narration_text" data-p="narration_text" rows="5" maxlength="4000" placeholder="${own ? "" : "Write what the voice should say. Empty = no AI voice."}">${esc(c.narration_text)}</textarea></label>
    <div class="small muted">${own ? "Your recording is used, not the AI voice." : `${room ? `There is time for about ${Math.floor(room)} seconds, that is ${Math.round(room * 2.4)} English words. ` : ""}The AI voice uses your Gemini key, and the clip gets the label "AI voice".`}</div>`;
}
/** Records the microphone while the clip plays without sound. */
async function record() {
  const w = win!, id = w.clip.clip_id, video = w.el.querySelector<HTMLVideoElement>("#cwVideo"), room = Math.max(2, w.src?.voice_sec ?? w.clip.duration_sec);
  const stream = await navigator.mediaDevices.getUserMedia({ audio: true }).catch(() => null);
  if (!stream) { toast("Connect a microphone. In Windows also allow it: Settings → Privacy & security → Microphone.", "warn", { title: "No microphone" }); return; }
  if (win !== w || w.stopVoice) { stream.getTracks().forEach(t => t.stop()); return; }
  const parts: Blob[] = [], rec = new MediaRecorder(stream, { audioBitsPerSecond: 128_000 }), sound = new AudioContext(), meter = sound.createAnalyser(), wave = new Uint8Array(meter.fftSize);
  sound.createMediaStreamSource(stream).connect(meter);
  let raf = 0, began = 0, wait: ReturnType<typeof setTimeout> | undefined, saved = false;
  const box = q("#cwRec");
  box.innerHTML = `<div class="recbox"><b id="cwCount">3</b><div class="lvl"><i></i></div><button class="danger" data-c="recstop">${icon("stop")} Stop</button></div>`;
  const count = box.querySelector<HTMLElement>("#cwCount")!, lvl = box.querySelector<HTMLElement>(".lvl i")!;
  const draw = () => {
    meter.getByteTimeDomainData(wave);
    lvl.style.width = `${Math.min(100, Math.max(...wave.map(x => Math.abs(x - 128))) * 1.3)}%`;
    if (began) { const t = (performance.now() - began) / 1000; count.textContent = `${clock(t)} / ${clock(room)}`; if (t >= room) return stop(true); }
    raf = requestAnimationFrame(draw);
  };
  const stop = (keep: boolean) => {
    if (w.stopVoice !== stop) return;
    w.stopVoice = null; saved = keep && !!began;
    cancelAnimationFrame(raf); clearTimeout(wait);
    if (video) { video.pause(); video.muted = false; }
    if (rec.state !== "inactive") rec.stop(); else finish();
  };
  const finish = () => {
    stream.getTracks().forEach(t => t.stop()); void sound.close();
    if (saved) void act("Your voice", async () => { const f = await api.studio.recording(id, new Uint8Array(await new Blob(parts).arrayBuffer()), "webm"); if (win === w && w.clip.clip_id === id) await patch({ narration_file: f }); });
    if (win === w && w.page === "voice") body();
  };
  rec.ondataavailable = e => { if (e.data.size) parts.push(e.data); };
  rec.onstop = finish;
  w.stopVoice = stop;
  draw();
  const tick = (n: number) => { if (n) { count.textContent = String(n); wait = setTimeout(() => tick(n - 1), 800); return; } if (video) { video.muted = true; video.currentTime = 0; void video.play().catch(() => undefined); } rec.start(250); began = performance.now(); };
  tick(3);
}

// ------------------------------------------------------------ clicks and fields
async function click(b: HTMLButtonElement) {
  const w = win, d = b.dataset;
  if (!w) return;
  const c = w.clip;
  if (d.page) { w.stopVoice?.(false); w.page = d.page as Page; return body(); }
  if (d.file) { w.file = Number(d.file); return phone(); }
  if (d.f) return void patch({ focus: d.f === "auto" ? null : c.focus ?? 0.5 });
  switch (d.c) {
    case "close": return w.close();
    case "prev": return step(-1);
    case "next": return step(1);
    case "again": return again();
    case "stop": return void act("Stop", () => api.studio.cancelClip(c.clip_id), b);
    case "rights": w.close(); return showSub("rights");
    case "zones": w.safe = true; q(".safes").hidden = false; q<HTMLInputElement>("#cwSafe").checked = true; return;
    case "review": await chain; return toReview(w.job.job_id, c.clip_id, b);
    case "editor": await chain; if (await toEditor(c.clip_id, b)) w.close(); return;
    case "show": return void api.showItem(c.outputs[Math.min(w.file, c.outputs.length - 1)].file);
    case "copypost": await chain; return copyText(postText(w.clip), b);
    case "capgo": { const v = w.el.querySelector<HTMLVideoElement>("#cwVideo"); if (v) { v.currentTime = c.captions[Number(d.i)].start; void v.play().catch(() => undefined); } return; }
    case "capdel": return void patch({ captions: rows().filter((_, i) => i !== Number(d.i)) });
    case "capadd": {
      const t = Math.min(at(), Math.max(0, c.duration_sec - 1));
      await patch({ captions: [...rows(), { start: t, end: t + 2, text: "New caption" }] });
      const n = w.clip.captions.findIndex(x => x.text === "New caption"), el = win === w && n >= 0 ? w.el.querySelector<HTMLInputElement>(`[data-k="c${n}t"]`) : null;
      el?.focus(); el?.select(); return;
    }
    case "srcplay": { const v = q<HTMLVideoElement>("#cwSrc"); delete v.dataset.until; if (v.paused) void v.play().catch(() => undefined); else v.pause(); return; }
    case "part": { const v = q<HTMLVideoElement>("#cwSrc"); v.currentTime = cut.a; v.dataset.until = String(cut.b); void v.play().catch(() => undefined); return; }
    case "seta": setEnd("a", q<HTMLVideoElement>("#cwSrc").currentTime); return saveCut();
    case "setb": setEnd("b", q<HTMLVideoElement>("#cwSrc").currentTime); return saveCut();
    case "rec": return record();
    case "recstop": return w.stopVoice?.(true);
    case "voicefile": { const f = await api.pickAudio(); if (f && win === w) void patch({ narration_file: f }); return; }
    case "novoice": return void patch({ narration_file: null });
  }
}
function edited(t: HTMLInputElement) {
  const w = win, d = t.dataset;
  if (!w) return;
  if (d.p) { taken(t); return void patch({ [d.p]: d.p === "hashtags" ? t.value.split(/[\s,]+/).filter(Boolean) : t.value } as ClipPatch); }
  if (d.cap !== undefined) { const captions = rows(); taken(t); return void patch({ captions }); }
  if (d.d) return void patch({ disclosure: { ...w.clip.disclosure, [d.d]: t.checked } });
  switch (t.id) {
    case "cwSafe": w.safe = t.checked; q(".safes").hidden = !t.checked; return;
    case "cwSeen": return void patch({ reviewed: t.checked });
    case "cwLay": return void patch({ layout: t.value as ClipLayout | "auto" });
    case "cwF": return void patch({ focus: Number(t.value) });
    case "cwA": case "cwB": return saveCut();
    case "cwAt": case "cwBt": { const x = parseClock(t.value); if (Number.isFinite(x)) { setEnd(t.id === "cwAt" ? "a" : "b", x); saveCut(); } t.value = clock(t.id === "cwAt" ? cut.a : cut.b); }
  }
}
/** While a slider moves: show it, save when it is let go. */
function moving(e: Event) {
  const t = e.target as HTMLInputElement;
  if (t.id === "cwA" || t.id === "cwB") setEnd(t.id === "cwA" ? "a" : "b", Number(t.value));
  if (t.id === "cwF") showFocus(Number(t.value));
}

// ------------------------------------------------------------ export
/** Checklist of all clips, then the ZIP. Red points must be solved; yellow ones are the user's decision. */
export async function exportDialog(jobId: string) {
  let job = await act("Export", () => api.studio.job(jobId));
  if (!job) return;
  const m = modal(`<div class="mhead"><h3>${icon("package")} Check and export</h3><button class="icon ghost" data-x="close" title="Close">${icon("x")}</button></div><div id="exBody"></div>`, "export"), el = m.el.querySelector<HTMLElement>("#exBody")!;
  const good = () => clipsOf(job!).filter(c => c.status === "ready" && c.outputs.length), again = async () => { job = (await act("Export", () => api.studio.job(jobId))) ?? job; draw(); };
  const draw = () => {
    const list = good(), bad = list.filter(c => c.checks.some(k => k.level === "fail")).length, left = clipsOf(job!).length - list.length;
    el.innerHTML = `<div class="exlist">${list.map(c => {
      const open = c.checks.filter(k => k.level === "fail" || k.level === "warn");
      return `<div class="ex"><span class="exth">${c.thumbnail_file ? `<img src="${fileUrl(c.thumbnail_file)}" alt="">` : icon("film")}</span><div class="grow"><b>${esc(c.hook_title || c.clip_id)}</b>${open.length ? open.map(k => `<div class="ck ${k.level}">${icon(LEVEL[k.level])}<div><b>${esc(k.label)}</b> ${esc(k.detail)}</div></div>`).join("") : `<div class="ck ok">${icon("ok")}<div>Everything is checked.</div></div>`}</div><button data-open="${esc(c.clip_id)}">Change clip</button></div>`;
    }).join("")}</div>
      ${left ? `<div class="hint">${icon("info")}<span>${left} clip${left === 1 ? " is" : "s are"} not finished and will not be in the ZIP.</span></div>` : ""}
      <div class="row wrap"><label class="chk"><input type="checkbox" id="exSeen" ${list.every(c => c.reviewed) ? "checked" : ""}> I watched all these clips</label><label class="chk"><input type="checkbox" id="exAi" ${list.every(c => c.disclosure.ai_edited) ? "checked" : ""}> The pictures were made or changed with AI</label></div>
      <div class="small muted">The ZIP has the videos, subtitles, a ready text for every post (caption, credit, hashtags) and a list for Excel (CSV) and for other programs (JSON).</div>
      <div id="exDone"></div>
      <div class="mfoot">${bad ? `<span class="err grow">${bad} clip${bad === 1 ? " has" : "s have"} a red point. Solve it first.</span>` : ""}<button data-x="close">Close</button><button class="primary" data-x="zip" ${bad || !list.length ? "disabled" : ""}>${icon("package")} Export ZIP</button></div>`;
  };
  draw();
  m.el.addEventListener("click", async e => {
    const b = (e.target as HTMLElement).closest<HTMLButtonElement>("button");
    if (!b || b.disabled) return;
    if (b.dataset.open) { m.close(); return openClip(jobId, b.dataset.open); }
    if (b.dataset.x === "close") return m.close();
    if (b.dataset.file) return void api.showItem(b.dataset.file);
    if (b.dataset.x !== "zip") return;
    const r = await act("Export", () => api.studio.zip(jobId), b);
    if (r && m.el.isConnected) m.el.querySelector("#exDone")!.innerHTML = `<div class="cwbar good">${icon("ok")}<span><b>${esc(r.file.split(/[\\/]/).pop()!)}</b> is ready: ${r.clips} clip${r.clips === 1 ? "" : "s"}, ${r.size_mb} MB.</span><button data-file="${esc(r.file)}">${icon("folder")} Show the file</button></div>`;
  });
  m.el.addEventListener("change", async e => {
    const t = e.target as HTMLInputElement, seen = t.id === "exSeen";
    t.disabled = true;
    await act("Change clips", async () => { for (const c of good()) await api.studio.patchClip(c.clip_id, seen ? { reviewed: t.checked } : { disclosure: { ...c.disclosure, ai_edited: t.checked } }); });
    await again();
  });
}
