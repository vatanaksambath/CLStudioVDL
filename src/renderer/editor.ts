// Video Editor tab: media bin, preview player, timeline (video / text / audio tracks), inspector, Claude chat.
// Every change is sent to the main process as an operation (same ones Claude uses), so undo/redo always works.
import type { Api, EditView } from "../preload/preload";
import type { AudioClip, Clip, EditProject, MediaItem, TextItem } from "../shared/editor";
import { TRANSITIONS, FILTERS, NO_ADJUST } from "../shared/editor";
import type { EditOp } from "../main/editor/ops";
import { at, clipLen, duration, layout } from "../main/editor/timeline";
import { cmd, words } from "./i18n";
import { AUDIO_EXT, VIDEO_EXT, VIDEO_IMAGE_EXT, askAbout, dropFiles, ears, errMsg, openTab, showError, showShortcuts, toast } from "./ui";
import { onCopy, playUrl, watchPlayer } from "./player";

const api = (window as unknown as { api: Api }).api;
const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const esc = (s: string) => s.replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!));
const fileUrl = (p?: string) => (p ? "file:///" + encodeURI(p.replace(/\\/g, "/").replace(/^\//, "")).replace(/#/g, "%23") : "");
const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));
const tc = (t: number) => `${Math.floor(t / 60)}:${(t % 60).toFixed(1).padStart(4, "0")}`;

let cur: EditView | null = null;
let thumbs: Record<string, string> = {};
let sel: { kind: "clip" | "text" | "audio"; id: string } | null = null;
let t = 0, playing = false, pps = 20, busy = false;
let playStart = 0, playFrom = 0;
const V = () => $<HTMLVideoElement>("eVideo"), I = () => $<HTMLImageElement>("eImg");
const audios = new Map<string, HTMLAudioElement>();

async function run<T>(label: string, fn: () => Promise<T>): Promise<T | undefined> {
  try { return await fn(); } catch (e) { showError(label, e); return undefined; }
}
const dur = () => (cur ? duration(cur) : 0);
const ask = askAbout(() => cur?.id);

// ------------------------------------------------------------ projects
const label = (name: string, seconds: number) => `${name} · ${tc(seconds)}`;
async function refreshList(select?: string) {
  const list = await api.editor.list();
  const s = $<HTMLSelectElement>("eProject");
  s.innerHTML = list.length ? list.map(p => `<option value="${esc(p.id)}">${esc(label(p.name, p.duration))}</option>`).join("") : `<option value="">(no edits yet)</option>`;
  const id = select ?? cur?.id ?? list[0]?.id;
  if (id) { s.value = id; await load(id); } else { cur = null; show(); }
}
async function load(id: string) {
  cur = await api.editor.get(id);
  thumbs = await api.editor.thumbs(id);
  sel = null; t = clamp(t, 0, dur()); stop();
  show(); morePreviews();
}
/** When this window cannot show one kind of file, the small copies for the other clips are made in the background too. */
function morePreviews() { if (cur?.media.length) void api.preview.more(cur.media.map(m => m.path)).catch(() => undefined); }
onCopy(morePreviews);
async function op(...ops: EditOp[]) {
  if (!cur) return;
  const r = await run("Edit", () => api.editor.apply(cur!.id, ops));
  if (r && r.project.id === cur?.id) cur = { ...r.project, canUndo: true, canRedo: false };
  show();                                                                    // also after an error: the fields show what is saved
}

// ------------------------------------------------------------ rendering the UI
function updateListLabel() {
  if (!cur) return;
  const o = [...$<HTMLSelectElement>("eProject").options].find(x => x.value === cur!.id);
  if (o) o.textContent = label(cur.name, dur());
  $("eProject").title = `${cur.name} · ${cur.clips.length} clip${cur.clips.length === 1 ? "" : "s"} · ${tc(dur())}`;
}
function show() {
  const p = cur;
  updateListLabel();
  $("eEmpty").style.display = p && p.clips.length ? "none" : "flex";
  $<HTMLButtonElement>("eUndo").disabled = !p?.canUndo;
  $<HTMLButtonElement>("eRedo").disabled = !p?.canRedo;
  for (const id of ["eImport", "eExport", "eAddText", "eSil", "eCaps", "eFitMusic", "eTransAll", "eSend", "eDel"]) $<HTMLButtonElement>(id).disabled = !p;
  if (!p) { $("eMedia").innerHTML = ""; $("eTrackV").innerHTML = $("eTrackT").innerHTML = $("eTrackA").innerHTML = ""; return; }
  const [w, h] = p.canvas.aspect === "16:9" ? [16, 9] : p.canvas.aspect === "1:1" ? [1, 1] : p.canvas.aspect === "4:5" ? [4, 5] : [9, 16];
  $("eFrame").style.aspectRatio = `${w} / ${h}`;
  showMedia(); showTimeline(); showInspector(); showProject(); showChatHistory(); paint();
}

function showMedia() {
  const p = cur!;
  $("eMedia").innerHTML = p.media.map(m => `
    <div class="emed" draggable="true" data-m="${m.id}" title="${esc(m.name)}${m.duration ? ` · ${tc(m.duration)}` : ""}">
      ${thumbs[m.id] ? `<img src="${fileUrl(thumbs[m.id])}" />` : `<div class="ph">${m.kind}</div>`}
      <span class="kd">${m.kind === "video" ? "🎞" : m.kind === "image" ? "🖼" : "♪"} ${m.duration ? tc(m.duration) : ""}</span>
      <button class="add" data-add="${m.id}" title="Add to timeline">＋</button>
      <div class="nm">${esc(m.name)}</div>
    </div>`).join("") || `<p class="muted small">No media yet.</p>`;
}

function showTimeline() {
  const p = cur!;
  const total = Math.max(dur(), 10);
  const inner = $("eTlInner");
  const width = Math.max($("eTlScroll").clientWidth - 40, total * pps + 200);
  inner.style.width = `${width + 30}px`;
  // ruler
  const step = pps > 80 ? 1 : pps > 30 ? 2 : pps > 12 ? 5 : pps > 5 ? 10 : 30;
  let r = "";
  for (let s = 0; s <= total + step; s += step) r += `<span style="left:${s * pps}px">${tc(s).replace(/\.0$/, "")}</span>`;
  $("eRuler").innerHTML = r;
  // video track
  const lab = (x: string) => `<span class="tlabel">${x}</span>`;
  $("eTrackV").innerHTML = lab("🎞") + layout(p).map(pl => {
    const c = pl.clip, m = p.media.find(x => x.id === c.mediaId);
    const bg = thumbs[c.mediaId] ? `background-image:url('${fileUrl(thumbs[c.mediaId])}')` : "";
    const badges = [c.speed !== 1 ? `${c.speed}×` : "", c.muted ? "🔇" : "", c.reverse ? "⟲" : "", c.filter !== "none" ? c.filter : ""].filter(Boolean).join(" ");
    return `<div class="eclip ${m?.kind === "image" ? "img" : ""} ${sel?.kind === "clip" && sel.id === c.id ? "sel" : ""}" draggable="true" data-clip="${c.id}"
      style="left:${pl.start * pps}px;width:${Math.max(6, pl.len * pps)}px;${bg}" title="${esc(m?.name ?? "")} · ${tc(pl.len)}">
      <div class="lb" title="${esc(m?.name ?? "?")}">${esc(m?.name ?? "?")} ${badges}</div><div class="h l" data-trim="in"></div><div class="h r" data-trim="out"></div>
      ${c.transition ? `<div class="tr">✨${c.transition.type}</div>` : ""}</div>`;
  }).join("");
  $("eTrackT").innerHTML = lab("T") + p.texts.map(x => `<div class="eclip text ${sel?.kind === "text" && sel.id === x.id ? "sel" : ""}" data-text="${x.id}"
      style="left:${x.start * pps}px;width:${Math.max(6, (x.end - x.start) * pps)}px" title="${esc(x.text)}"><div class="lb">${x.kind === "caption" ? "💬" : "T"} ${esc(x.text)}</div>
      <div class="h l" data-tt="start"></div><div class="h r" data-tt="end"></div></div>`).join("");
  $("eTrackA").innerHTML = lab("♪") + p.audio.map(a => {
    const m = p.media.find(x => x.id === a.mediaId);
    return `<div class="eclip aud ${sel?.kind === "audio" && sel.id === a.id ? "sel" : ""}" data-aud="${a.id}"
      style="left:${a.start * pps}px;width:${Math.max(6, (a.out - a.in) * pps)}px;${thumbs[a.mediaId] ? `background-image:url('${fileUrl(thumbs[a.mediaId])}')` : ""}">
      <div class="lb" title="${esc(m?.name ?? "")}">${a.role === "voice" ? "🎙" : a.role === "sfx" ? "💥" : "🎵"} ${esc(m?.name ?? "")} ${a.duck ? "· duck" : ""}</div></div>`;
  }).join("");
  placePlayhead();
}

function placePlayhead() {
  $("ePlayhead").style.left = `${30 + t * pps}px`;
  $("eTime").textContent = `${tc(t)} / ${tc(dur())}`;
}

// ------------------------------------------------------------ inspector
const num = (id: string, label: string, v: number, min: number, max: number, step = 0.1) =>
  `<label>${label}<input id="${id}" type="number" value="${+v.toFixed(3)}" min="${min}" max="${max}" step="${step}" /></label>`;
const range = (id: string, label: string, v: number, min: number, max: number, step = 0.05) =>
  `<label>${label} <span class="muted" id="${id}V">${+v.toFixed(2)}</span><input id="${id}" type="range" value="${v}" min="${min}" max="${max}" step="${step}" /></label>`;
const selBox = (id: string, label: string, v: string, opts: string[] | [string, string][]) =>
  `<label>${label}<select id="${id}">${opts.map(o => { const [k, n] = Array.isArray(o) ? o : [o, o]; return `<option value="${k}" ${k === v ? "selected" : ""}>${n}</option>`; }).join("")}</select></label>`;
const chk = (id: string, label: string, v: boolean) => `<label class="chk"><input id="${id}" type="checkbox" ${v ? "checked" : ""} /> ${label}</label>`;
const gv = (id: string) => ($<HTMLInputElement>(id)).value;
const gn = (id: string) => Number(gv(id));
const gc = (id: string) => ($<HTMLInputElement>(id)).checked;

function showInspector() {
  const box = $("eInsp"), p = cur!;
  if (!sel) { box.innerHTML = `<p class="muted small">Select a clip, text or sound on the timeline.<br/><br/>${words("Shortcuts: Space play · S split · Del delete · Ctrl+Z undo · Ctrl+D duplicate")} · ←/→ frame · Shift+←/→ 1 s</p>`; return; }
  if (sel.kind === "clip") {
    const c = p.clips.find(x => x.id === sel!.id); if (!c) { sel = null; return showInspector(); }
    const m = p.media.find(x => x.id === c.mediaId)!;
    const isV = m.kind === "video";
    box.innerHTML = `<h3>${isV ? "🎞" : "🖼"} ${esc(m.name)}</h3>
      <div class="two">${num("iIn", isV ? "Start in source (s)" : "—", c.in, 0, m.duration || 3600)}${num("iOut", isV ? "End in source (s)" : "Show for (s)", c.out, 0.05, m.duration || 3600)}</div>
      ${isV ? range("iSpeed", "Speed", c.speed, 0.25, 4, 0.05) : ""}
      ${isV ? `<div class="two">${range("iVol", "Volume", c.volume, 0, 2)}<div>${chk("iMute", "Mute", c.muted)}${chk("iRev", "Reverse", c.reverse)}</div></div>` : ""}
      <div class="two">${selBox("iFit", "Framing", c.fit, [["fill", "Fill (crop)"], ["fit-blur", "Fit + blur"], ["fit-black", "Fit + bars"]])}
        ${selBox("iZoom", "Motion", c.zoom, [["none", "None"], ["in", "Zoom in"], ["out", "Zoom out"], ["pan-left", "Pan left"], ["pan-right", "Pan right"]])}</div>
      <div class="two">${selBox("iRot", "Rotate", String(c.rotate), [["0", "0°"], ["90", "90°"], ["180", "180°"], ["270", "270°"]])}<div>${chk("iFlip", "Mirror", c.flipH)}</div></div>
      ${selBox("iFilter", "Filter", c.filter, FILTERS)}
      ${range("iBri", "Brightness", c.adjust.brightness, -0.5, 0.5, 0.02)}${range("iCon", "Contrast", c.adjust.contrast, 0.5, 2, 0.02)}
      ${range("iSat", "Saturation", c.adjust.saturation, 0, 3, 0.05)}${range("iTemp", "Warmth", c.adjust.temperature, -1, 1, 0.05)}
      <div class="two">${chk("iVig", "Vignette", c.adjust.vignette)}${chk("iSharp", "Sharpen", c.adjust.sharpen)}</div>
      <div class="two">${num("iFi", "Fade in (s)", c.fadeIn, 0, 5)}${num("iFo", "Fade out (s)", c.fadeOut, 0, 5)}</div>
      <div class="two">${selBox("iTr", "Transition to next", c.transition?.type ?? "none", ["none", ...TRANSITIONS])}${num("iTrD", "Length (s)", c.transition?.duration ?? 0.5, 0.1, 3)}</div>
      <button id="iReset">Reset look</button>`;
    const send = () => op({ type: "update_clip", clipId: c.id, patch: {
      in: gn("iIn"), out: gn("iOut"), ...(isV ? { speed: gn("iSpeed"), volume: gn("iVol"), muted: gc("iMute"), reverse: gc("iRev") } : {}),
      fit: gv("iFit") as Clip["fit"], zoom: gv("iZoom") as Clip["zoom"], rotate: Number(gv("iRot")) as Clip["rotate"], flipH: gc("iFlip"), filter: gv("iFilter") as Clip["filter"],
      adjust: { brightness: gn("iBri"), contrast: gn("iCon"), saturation: gn("iSat"), temperature: gn("iTemp"), vignette: gc("iVig"), sharpen: gc("iSharp") },
      fadeIn: gn("iFi"), fadeOut: gn("iFo"),
      transition: gv("iTr") === "none" ? undefined : { type: gv("iTr") as never, duration: gn("iTrD") },
    } });
    wire(box, send);
    $("iReset").onclick = () => op({ type: "update_clip", clipId: c.id, patch: { filter: "none", adjust: { ...NO_ADJUST } } });
  } else if (sel.kind === "text") {
    const x = p.texts.find(y => y.id === sel!.id); if (!x) { sel = null; return showInspector(); }
    box.innerHTML = `<h3>${x.kind === "caption" ? "💬 Caption" : "T Text"}</h3>
      <label>Text<textarea id="iTxt" rows="3">${esc(x.text)}</textarea></label>
      <div class="two">${num("iS", "Start (s)", x.start, 0, 99999)}${num("iE", "End (s)", x.end, 0, 99999)}</div>
      <div class="two">${range("iX", "Left ↔ right", x.x, 0, 1, 0.01)}${range("iY", "Top ↕ bottom", x.y, 0, 1, 0.01)}</div>
      <div class="two">${range("iSize", "Size", x.size, 1.5, 20, 0.5)}${selBox("iFont", "Font", x.font, ["Montserrat ExtraBold", "Montserrat Bold", "Anton"])}</div>
      <div class="two"><label>Colour<input id="iCol" type="color" value="${x.color}" /></label><label>Outline<input id="iOl" type="color" value="${x.outline}" /></label></div>
      <div class="two">${range("iOw", "Outline width", x.outlineWidth, 0, 12, 1)}<div>${chk("iBox", "Box behind", x.box)}<input id="iBoxC" type="color" value="${x.boxColor}" /></div></div>
      <div class="two">${selBox("iAnim", "Animation", x.anim, [["none", "None"], ["fade", "Fade"], ["pop", "Pop"], ["slide-up", "Slide up"], ["typewriter", "Typewriter"]])}
        ${selBox("iKind", "Kind", x.kind, [["text", "Text"], ["title", "Title"], ["caption", "Caption"]])}</div>
      <div class="two">${chk("iItal", "Italic", x.italic)}<button id="iUpper">ABC uppercase</button></div>`;
    const send = () => op({ type: "update_text", textId: x.id, patch: { text: gv("iTxt"), start: gn("iS"), end: gn("iE"), x: gn("iX"), y: gn("iY"), size: gn("iSize"),
      font: gv("iFont") as TextItem["font"], color: gv("iCol"), outline: gv("iOl"), outlineWidth: gn("iOw"), box: gc("iBox"), boxColor: gv("iBoxC"),
      anim: gv("iAnim") as TextItem["anim"], kind: gv("iKind") as TextItem["kind"], italic: gc("iItal") } });
    wire(box, send);
    $("iUpper").onclick = () => op({ type: "update_text", textId: x.id, patch: { text: x.text.toUpperCase() } });
  } else {
    const a = p.audio.find(y => y.id === sel!.id); if (!a) { sel = null; return showInspector(); }
    const m = p.media.find(y => y.id === a.mediaId)!;
    box.innerHTML = `<h3>♪ ${esc(m.name)}</h3>
      <div class="two">${num("iAS", "Starts at (s)", a.start, 0, 99999)}${selBox("iRole", "Type", a.role, [["music", "Music"], ["voice", "Voice-over"], ["sfx", "Sound effect"]])}</div>
      <div class="two">${num("iAI", "From (source s)", a.in, 0, m.duration)}${num("iAO", "To (source s)", a.out, 0, m.duration)}</div>
      ${range("iAV", "Volume", a.volume, 0, 2)}
      <div class="two">${num("iAFi", "Fade in (s)", a.fadeIn, 0, 10)}${num("iAFo", "Fade out (s)", a.fadeOut, 0, 10)}</div>
      ${chk("iDuck", "Lower this while the clips have sound (ducking)", a.duck)}`;
    wire(box, () => op({ type: "update_audio", audioId: a.id, patch: { start: gn("iAS"), role: gv("iRole") as AudioClip["role"], in: gn("iAI"), out: gn("iAO"),
      volume: gn("iAV"), fadeIn: gn("iAFi"), fadeOut: gn("iAFo"), duck: gc("iDuck") } }));
  }
}
/** Sliders show their value while moving and send one change when released; other inputs send on change. */
function wire(box: HTMLElement, send: () => void) {
  box.querySelectorAll<HTMLInputElement>("input[type=range]").forEach(r => r.addEventListener("input", () => { const s = document.getElementById(r.id + "V"); if (s) s.textContent = String(+Number(r.value).toFixed(2)); paint(); }));
  box.querySelectorAll<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>("input,select,textarea").forEach(el => el.addEventListener("change", send));
}

function showProject() {
  const p = cur!;
  ($<HTMLSelectElement>("pAspect")).value = p.canvas.aspect; ($<HTMLSelectElement>("pHeight")).value = String(p.canvas.height);
  ($<HTMLSelectElement>("pFps")).value = String(p.canvas.fps); ($<HTMLInputElement>("pBg")).value = p.canvas.background;
  ($<HTMLInputElement>("pVol")).value = String(p.master.volume); ($<HTMLInputElement>("pClipA")).value = String(p.master.clipAudio);
  ($<HTMLInputElement>("pNorm")).checked = p.master.normalize; ($<HTMLInputElement>("pName")).value = p.name;
  $("eExported").innerHTML = p.lastExport ? `Last export: <a href="#" id="eShowExp">${esc(p.lastExport.split(/[\\/]/).pop()!)}</a>
    <div class="row"><button id="eToReview">📮 Send to Review &amp; Post</button></div>` : "";
  if (p.lastExport) {
    $("eShowExp").onclick = e => { e.preventDefault(); void api.showItem(p.lastExport!); };
    $("eToReview").onclick = () => run("Review", async () => {
      const cap = await askCaption();
      if (cap === null) return;
      await api.editor.queuePost(p.id, p.name, cap);
      toast("Added to Review & Post. It is posted only after you approve it there.", "ok", { action: { label: "Open Review & Post", run: () => openTab("review") } });
    });
  }
}
async function askCaption(): Promise<string | null> {
  // small inline dialog (Electron has no prompt())
  return new Promise(res => {
    const d = document.createElement("dialog");
    d.innerHTML = `<form method="dialog" style="display:flex;flex-direction:column;gap:8px;min-width:420px"><b>Caption for the post</b>
      <textarea rows="5" id="dlgCap" placeholder="Caption with #hashtags"></textarea>
      <div class="row"><button value="ok" class="primary">Add to Review</button><button value="cancel">Cancel</button></div></form>`;
    document.body.appendChild(d);
    d.addEventListener("close", () => { const v = d.returnValue === "ok" ? (d.querySelector("textarea") as HTMLTextAreaElement).value : null; d.remove(); res(v); });
    d.showModal();
  });
}
for (const id of ["pAspect", "pHeight", "pFps", "pBg"]) $(id).addEventListener("change", () => op({ type: "canvas", patch: { aspect: gv("pAspect") as EditProject["canvas"]["aspect"], height: gn("pHeight"), fps: gn("pFps"), background: gv("pBg") } }));
for (const id of ["pVol", "pClipA", "pNorm"]) $(id).addEventListener("change", () => op({ type: "master", patch: { volume: gn("pVol"), clipAudio: gn("pClipA"), normalize: gc("pNorm") } }));
$("pName").addEventListener("change", async () => { if (cur) { cur = await api.editor.rename(cur.id, gv("pName")); await refreshList(cur.id); } });

// ------------------------------------------------------------ preview player
const FILTER_CSS: Record<string, string> = {
  none: "", warm: "sepia(.18) saturate(1.1)", cool: "hue-rotate(10deg) saturate(.95) brightness(1.02)", cinematic: "contrast(1.08) saturate(.9)",
  vivid: "saturate(1.35) contrast(1.06)", bw: "grayscale(1) contrast(1.1)", vintage: "sepia(.35) saturate(.85) contrast(.95)", fade: "contrast(.85) brightness(1.04) saturate(.8)",
};
function liveClip(c: Clip): Clip {
  // while a slider in the inspector moves, preview its value before it is saved
  if (sel?.kind !== "clip" || sel.id !== c.id || !document.getElementById("iBri")) return c;
  return { ...c, filter: gv("iFilter") as Clip["filter"], adjust: { ...c.adjust, brightness: gn("iBri"), contrast: gn("iCon"), saturation: gn("iSat"), temperature: gn("iTemp") } };
}
function paint() {
  if (!cur) return;
  placePlayhead();
  const hit = cur.clips.length ? at(cur, Math.min(t, dur() - 0.001)) : null;
  const v = V(), im = I(), frame = $("eFrame");
  if (!hit) { v.style.display = im.style.display = "none"; v.pause(); }
  else {
    const c = liveClip(hit.placed.clip), m = cur.media.find(x => x.id === c.mediaId)!;
    frame.classList.toggle("fill", c.fit === "fill");
    frame.style.background = c.fit === "fit-black" ? cur.canvas.background : "#000";
    const a = c.adjust;
    const css = [FILTER_CSS[c.filter], a.brightness ? `brightness(${1 + a.brightness})` : "", a.contrast !== 1 ? `contrast(${a.contrast})` : "",
      a.saturation !== 1 ? `saturate(${a.saturation})` : "", a.temperature > 0 ? `sepia(${a.temperature * 0.3})` : a.temperature < 0 ? `hue-rotate(${a.temperature * -12}deg)` : ""].filter(Boolean).join(" ");
    const local = t - hit.placed.start, len = hit.placed.len;
    const z = c.zoom === "in" ? 1 + 0.12 * local / len : c.zoom === "out" ? 1.12 - 0.12 * local / len : c.zoom === "none" ? 1 : 1.12;
    const px = c.zoom === "pan-left" ? 5 - 10 * local / len : c.zoom === "pan-right" ? -5 + 10 * local / len : 0;
    const fade = Math.min(1, c.fadeIn ? local / c.fadeIn : 1, c.fadeOut ? (len - local) / c.fadeOut : 1);
    const tf = `rotate(${c.rotate}deg) scale(${(c.flipH ? -1 : 1) * z}, ${z}) translateX(${px}%)`;
    const el = m.kind === "image" ? im : v;
    (m.kind === "image" ? v : im).style.display = "none";
    el.style.display = "block"; el.style.filter = css; el.style.transform = tf; el.style.opacity = String(clamp(fade, 0, 1));
    if (m.kind === "image") {
      if (im.dataset.src !== m.path) { im.src = fileUrl(m.path); im.dataset.src = m.path; }
      v.pause();
    } else {
      if (v.dataset.src !== m.path) { v.src = playUrl(m.path); v.dataset.src = m.path; }
      const want = hit.source;
      v.muted = c.muted || cur.master.clipAudio === 0;
      v.volume = clamp(c.volume * cur.master.clipAudio * cur.master.volume, 0, 1);
      if (playing && !c.reverse) {
        if (Math.abs(v.playbackRate - c.speed) > 0.01) v.playbackRate = c.speed;
        if (Math.abs(v.currentTime - want) > 0.3) v.currentTime = want;
        if (v.paused) void v.play().catch(() => undefined);
      } else {
        if (!v.paused) v.pause();
        if (Math.abs(v.currentTime - want) > 0.04) v.currentTime = want;
      }
    }
  }
  paintTexts(); syncAudio();
}
function paintTexts() {
  const p = cur!, box = $("eTexts");
  const H = p.canvas.height;
  box.innerHTML = p.texts.filter(x => t >= x.start && t < x.end).map(x => {
    const ol = (x.outlineWidth / H) * 100;
    const pop = x.anim === "pop" ? Math.min(1, 0.7 + (t - x.start) / 0.16 * 0.36) : 1;
    const op = x.anim === "fade" || x.anim === "pop" ? Math.min(1, (t - x.start) / 0.25, (x.end - t) / 0.25) : 1;
    const dy = x.anim === "slide-up" ? Math.max(0, 5 * (1 - (t - x.start) / 0.26)) : 0;
    const shown = x.anim === "typewriter" ? x.text.slice(0, Math.ceil(x.text.length * Math.min(1, (t - x.start) / Math.min(1.6, (x.end - x.start) * 0.6)))) : x.text;
    return `<div class="etx ${sel?.kind === "text" && sel.id === x.id ? "sel" : ""}" data-text="${x.id}" style="left:${x.x * 100}%;top:${x.y * 100 + dy}%;font-family:'${x.font}';font-size:${x.size}cqh;
      color:${x.color};${x.box ? `background:${x.boxColor}c0;padding:.15em .35em;border-radius:.15em;` : `-webkit-text-stroke:${ol * 2}cqh ${x.outline};paint-order:stroke fill;`}
      font-style:${x.italic ? "italic" : "normal"};opacity:${op};transform:translate(-50%,-50%) scale(${pop})">${esc(shown)}</div>`;
  }).join("");
}
function syncAudio() {
  const p = cur!;
  const live = new Set(p.audio.map(a => a.id));
  for (const [id, el] of audios) if (!live.has(id)) { el.pause(); audios.delete(id); }
  for (const a of p.audio) {
    const m = p.media.find(x => x.id === a.mediaId); if (!m) continue;
    let el = audios.get(a.id);
    if (!el) { el = watchPlayer(new Audio(playUrl(m.path))); audios.set(a.id, el); }
    const local = t - a.start, len = a.out - a.in;
    const on = playing && local >= 0 && local < len;
    const fade = Math.min(1, a.fadeIn ? local / a.fadeIn : 1, a.fadeOut ? (len - local) / a.fadeOut : 1);
    el.volume = clamp(a.volume * p.master.volume * clamp(fade, 0, 1) * (a.duck && !V().muted && V().style.display !== "none" ? 0.35 : 1), 0, 1);
    if (on) { if (Math.abs(el.currentTime - (a.in + local)) > 0.3) el.currentTime = a.in + local; if (el.paused) void el.play().catch(() => undefined); }
    else if (!el.paused) el.pause();
  }
}
function tick() {
  if (!playing) return;
  t = playFrom + (performance.now() - playStart) / 1000;
  if (t >= dur()) { t = dur(); stop(); paint(); return; }
  paint();
  const ph = 30 + t * pps, sc = $("eTlScroll");
  if (ph > sc.scrollLeft + sc.clientWidth - 40) sc.scrollLeft = ph - 80;
  requestAnimationFrame(tick);
}
function play() { if (!cur || !cur.clips.length) return; if (t >= dur() - 0.05) t = 0; playing = true; playFrom = t; playStart = performance.now(); $("ePlay").textContent = "⏸"; requestAnimationFrame(tick); }
function stop() { playing = false; $("ePlay").textContent = "▶"; V().pause(); for (const a of audios.values()) a.pause(); }
function seek(x: number) { t = clamp(x, 0, dur()); if (playing) { playFrom = t; playStart = performance.now(); } paint(); }

// ------------------------------------------------------------ timeline interaction
function timeAtX(clientX: number) { const r = $("eTlInner").getBoundingClientRect(); return clamp((clientX - r.left - 30) / pps, 0, dur()); }
$("eRuler").addEventListener("mousedown", e => {
  seek(timeAtX(e.clientX));
  const mv = (ev: MouseEvent) => seek(timeAtX(ev.clientX));
  const up = () => { window.removeEventListener("mousemove", mv); window.removeEventListener("mouseup", up); };
  window.addEventListener("mousemove", mv); window.addEventListener("mouseup", up);
});
$("eTlInner").addEventListener("click", e => {
  const el = e.target as HTMLElement;
  const c = el.closest<HTMLElement>("[data-clip]"), x = el.closest<HTMLElement>("[data-text]"), a = el.closest<HTMLElement>("[data-aud]");
  if (c) sel = { kind: "clip", id: c.dataset.clip! }; else if (x) sel = { kind: "text", id: x.dataset.text! }; else if (a) sel = { kind: "audio", id: a.dataset.aud! };
  else if (el.closest(".etrack")) { seek(timeAtX(e.clientX)); sel = null; }
  if (c || x || a) { if (!el.closest(".h")) seek(timeAtX(e.clientX)); showInspectorTab(); }
  showTimeline(); showInspector(); paint();
});
function showInspectorTab() { document.querySelectorAll(".etab").forEach(b => b.classList.toggle("active", (b as HTMLElement).dataset.p === "insp")); document.querySelectorAll(".epane").forEach(p => p.classList.toggle("active", p.id === "ep-insp")); }

// drag edges to trim clips / texts, drag texts and sounds to move them
$("eTlInner").addEventListener("mousedown", e => {
  if (!cur) return;
  const el = e.target as HTMLElement;
  const handle = el.closest<HTMLElement>(".h");
  const block = el.closest<HTMLElement>(".eclip");
  if (!block) return;
  const x0 = e.clientX;
  const dt = (ev: MouseEvent) => (ev.clientX - x0) / pps;
  let apply: ((d: number) => void) | null = null, commit: ((d: number) => EditOp | null) | null = null;
  if (handle && block.dataset.clip) {
    e.preventDefault();
    const c = cur.clips.find(x => x.id === block.dataset.clip)!; const w0 = block.offsetWidth, l0 = block.offsetLeft;
    const side = handle.dataset.trim;
    apply = d => { if (side === "out") block.style.width = `${Math.max(6, w0 + d * pps)}px`; else { block.style.left = `${l0 + d * pps}px`; block.style.width = `${Math.max(6, w0 - d * pps)}px`; } };
    commit = d => side === "out" ? { type: "trim", clipId: c.id, out: c.out + d * c.speed } : { type: "trim", clipId: c.id, in: c.in + d * c.speed };
  } else if (block.dataset.text) {
    e.preventDefault();
    const x = cur.texts.find(y => y.id === block.dataset.text)!; const w0 = block.offsetWidth, l0 = block.offsetLeft;
    const side = handle?.dataset.tt;
    apply = d => { if (side === "end") block.style.width = `${Math.max(6, w0 + d * pps)}px`; else if (side === "start") { block.style.left = `${l0 + d * pps}px`; block.style.width = `${Math.max(6, w0 - d * pps)}px`; } else block.style.left = `${l0 + d * pps}px`; };
    commit = d => ({ type: "update_text", textId: x.id, patch: side === "end" ? { end: x.end + d } : side === "start" ? { start: x.start + d } : { start: Math.max(0, x.start + d), end: Math.max(0, x.start + d) + (x.end - x.start) } });
  } else if (block.dataset.aud) {
    e.preventDefault();
    const a = cur.audio.find(y => y.id === block.dataset.aud)!; const l0 = block.offsetLeft;
    apply = d => { block.style.left = `${Math.max(0, l0 + d * pps)}px`; };
    commit = d => ({ type: "update_audio", audioId: a.id, patch: { start: Math.max(0, a.start + d) } });
  }
  if (!apply || !commit) return;
  let moved = false;
  const mv = (ev: MouseEvent) => { if (Math.abs(ev.clientX - x0) > 3) moved = true; if (moved) apply!(dt(ev)); };
  const up = (ev: MouseEvent) => {
    window.removeEventListener("mousemove", mv); window.removeEventListener("mouseup", up);
    if (moved) { const o = commit!(dt(ev)); if (o) void op(o); }
  };
  window.addEventListener("mousemove", mv); window.addEventListener("mouseup", up);
});

// drag clips to reorder; drag media from the bin onto the timeline
let dragClip: string | null = null, dragMedia: string | null = null;
$("eTrackV").addEventListener("dragstart", e => { const c = (e.target as HTMLElement).closest<HTMLElement>("[data-clip]"); if (c && !(e.target as HTMLElement).closest(".h")) { dragClip = c.dataset.clip!; e.dataTransfer!.effectAllowed = "move"; } });
$("eMedia").addEventListener("dragstart", e => { const m = (e.target as HTMLElement).closest<HTMLElement>("[data-m]"); if (m) { dragMedia = m.dataset.m!; e.dataTransfer!.effectAllowed = "copy"; } });
function dropIndex(clientX: number) {
  const tt = timeAtX(clientX);
  const l = layout(cur!);
  const i = l.findIndex(pl => tt < pl.start + pl.len / 2);
  return i < 0 ? l.length : i;
}
for (const track of ["eTrackV", "eTrackA"]) {
  $(track).addEventListener("dragover", e => {
    if (!dragClip && !dragMedia) return;
    e.preventDefault();
    document.querySelectorAll(".drop-before").forEach(x => x.classList.remove("drop-before"));
    if (track === "eTrackV") document.querySelectorAll("#eTrackV .eclip")[dropIndex(e.clientX)]?.classList.add("drop-before");
  });
  $(track).addEventListener("drop", e => {
    e.preventDefault();
    document.querySelectorAll(".drop-before").forEach(x => x.classList.remove("drop-before"));
    if (!cur) return;
    if (dragClip && track === "eTrackV") {
      const from = cur.clips.findIndex(c => c.id === dragClip);
      let to = dropIndex(e.clientX); if (to > from) to--;
      if (to !== from) void op({ type: "move_clip", clipId: dragClip, index: to });
    } else if (dragMedia) {
      const m = cur.media.find(x => x.id === dragMedia)!;
      if (m.kind === "audio") void op({ type: "add_audio", mediaId: m.id, start: timeAtX(e.clientX) });
      else void op({ type: "add_clip", mediaId: m.id, index: dropIndex(e.clientX) });
    }
    dragClip = dragMedia = null;
  });
}
document.addEventListener("dragend", () => { dragClip = dragMedia = null; });
$("eMedia").addEventListener("click", e => {
  const b = (e.target as HTMLElement).closest<HTMLElement>("[data-add]");
  if (!b || !cur) return;
  const m = cur.media.find(x => x.id === b.dataset.add)!;
  void (m.kind === "audio" ? op({ type: "add_audio", mediaId: m.id, start: 0 }, { type: "fit_music" }) : op({ type: "add_clip", mediaId: m.id }));
});
// drag a text on the preview to place it
$("eTexts").addEventListener("mousedown", e => {
  const el = (e.target as HTMLElement).closest<HTMLElement>("[data-text]");
  if (!el || !cur) return;
  e.preventDefault();
  const r = $("eFrame").getBoundingClientRect(), id = el.dataset.text!;
  sel = { kind: "text", id };
  let x = 0, y = 0, moved = false;
  const mv = (ev: MouseEvent) => { moved = true; x = clamp((ev.clientX - r.left) / r.width, 0, 1); y = clamp((ev.clientY - r.top) / r.height, 0, 1); el.style.left = `${x * 100}%`; el.style.top = `${y * 100}%`; };
  const up = () => { window.removeEventListener("mousemove", mv); window.removeEventListener("mouseup", up); if (moved) void op({ type: "update_text", textId: id, patch: { x, y } }); else { showInspectorTab(); showTimeline(); showInspector(); } };
  window.addEventListener("mousemove", mv); window.addEventListener("mouseup", up);
});

// ------------------------------------------------------------ buttons and keys
function splitHere() { if (cur?.clips.length) void op({ type: "split", time: t }); }
function deleteSel() {
  if (!sel || !cur) return;
  const s = sel; sel = null;
  void op(s.kind === "clip" ? { type: "delete_clips", clipIds: [s.id] } : s.kind === "text" ? { type: "delete_texts", textIds: [s.id] } : { type: "delete_audio", audioIds: [s.id] });
}
async function undo() { if (cur) { const p = await run("Undo", () => api.editor.undo(cur!.id)); if (p) { cur = { ...p, canRedo: true, canUndo: (cur as EditView).canUndo }; show(); } } }
async function redo() { if (cur) { const p = await run("Redo", () => api.editor.redo(cur!.id)); if (p) { cur = { ...p, canUndo: true }; show(); } } }
$("ePlay").onclick = () => (playing ? stop() : play());
$("eBack").onclick = () => seek(t - 1); $("eFwd").onclick = () => seek(t + 1);
$("eSplit").onclick = splitHere; $("eRemove").onclick = deleteSel;
$("eDup").onclick = () => sel?.kind === "clip" && op({ type: "duplicate_clip", clipId: sel.id });
$("eUndo").onclick = undo; $("eRedo").onclick = redo;
$("eZoom").addEventListener("input", () => { pps = gn("eZoom"); showTimeline(); });
$("eProject").addEventListener("change", () => gv("eProject") && load(gv("eProject")));
$("eNew").onclick = () => run("New edit", async () => { const p = await api.editor.create("New edit", gv("eNewAspect") as EditProject["canvas"]["aspect"]); await refreshList(p.id); });
$("eDel").onclick = async () => { if (cur && (await ask(`Delete the edit "${cur.name}"?`, "Your original media files are not deleted.", { ok: "Delete", danger: true }))) await run("Delete", async () => { await api.editor.remove(cur!.id); cur = null; await refreshList(); }); };
$("eKeys").onclick = () => showShortcuts();
$("eImport").onclick = () => importFiles();
// drop videos, pictures or songs from the computer onto the media bin or the player
for (const el of [document.querySelector<HTMLElement>(".ebin")!, document.querySelector<HTMLElement>(".estage")!])
  dropFiles(el, [...VIDEO_EXT, ...VIDEO_IMAGE_EXT, ...AUDIO_EXT], f => void importFiles(f), "videos, pictures or songs");
const importFiles = (given?: string[]) => run("Import", async () => {
  if (!cur) { const p = await api.editor.create("New edit", gv("eNewAspect") as EditProject["canvas"]["aspect"]); await refreshList(p.id); }
  const { id } = cur!, files = given ?? await api.pickMedia();
  if (!files.length) return;
  status("Importing…");
  const { problems, ...p } = await api.editor.importMedia(id, files).finally(() => status(""));
  if (cur?.id === id) { cur = p; thumbs = await api.editor.thumbs(id); fitZoom(); show(); morePreviews(); }        // or another edit was opened in the meantime
  if (problems.length) toast(problems.slice(0, 3).join(" ") + (problems.length > 3 ? ` And ${problems.length - 3} more.` : ""), "warn", { title: problems.length === 1 ? "One file was not added" : `${problems.length} files were not added`, ms: 12000 });
});
$("eAddText").onclick = () => cur && op({ type: "add_text", text: { text: "YOUR TEXT", start: t, end: Math.min(t + 3, Math.max(dur(), t + 3)), y: 0.2, size: 7, kind: "title", anim: "pop" } }).then(() => { const x = cur!.texts.reduce((a, b) => (Math.abs(b.start - t) < Math.abs(a.start - t) ? b : a)); sel = { kind: "text", id: x.id }; showInspectorTab(); show(); });
$("eSil").onclick = () => cur && run("Silences", async () => {
  const { id } = cur!;
  status("Finding silences…");
  const s = await api.editor.silences(id).finally(() => status(""));
  if (cur?.id !== id) return;                                                // another edit was opened in the meantime
  if (!s.length) { toast("No silences found.", "info"); return; }
  const total = s.reduce((a, r) => a + r.end - r.start, 0);
  if (await ask(`Cut out ${s.length} quiet parts?`, `Together they are ${total.toFixed(1)} seconds.`, { ok: "Cut them" })) await op({ type: "remove_ranges", ranges: s });
});
$("eCaps").onclick = () => cur && run("Captions", async () => {
  if (cur!.texts.some(x => x.kind === "caption") && !(await ask("Replace the existing captions?", "", { ok: "Replace" }))) return;
  const id = cur!.id; if (!(await ears())) return;
  let r = await api.editor.captions(id, gv("eCapStyle"));
  if (r.needs) { if (!(await ears(r.needs))) return; r = await api.editor.captions(id, gv("eCapStyle")); }          // this language needs another model
  if (r.project.id === cur?.id) { cur = { ...r.project, canUndo: true }; show(); }
  if (r.moved) toast("You changed the clips while the captions were being made. Please check the times of the captions, or make them again.", "warn", { ms: 12000 });
});
$("eFitMusic").onclick = () => op({ type: "fit_music" });
$("eTransAll").onclick = () => op({ type: "set_transition", clipId: "all", transition: "fade", duration: 0.5 });
$("eExport").onclick = () => cur && run("Export", async () => {
  stop();
  const r = await api.editor.exportVideo(cur!.id, { quality: gv("eQuality") as "draft", height: gv("eRes") ? Number(gv("eRes")) * (cur!.canvas.aspect === "16:9" ? 1 : cur!.canvas.aspect === "9:16" ? 16 / 9 : 1) : undefined });
  status(`✔ Exported ${tc(r.seconds)}`);
  cur = await api.editor.get(cur!.id); show();
  void api.showItem(r.file);
});
function status(s: string) { $("eStatus").innerHTML = s; }
function fitZoom() { if (!cur) return; const w = $("eTlScroll").clientWidth - 60; pps = clamp(w / Math.max(5, dur()), 2, 200); ($<HTMLInputElement>("eZoom")).value = String(pps); }

document.addEventListener("keydown", e => {
  if (!$("tab-edit").classList.contains("active") || !cur) return;
  const tag = (e.target as HTMLElement).tagName;
  if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") { if (e.key === "Enter" && cmd(e) && (e.target as HTMLElement).id === "eAsk") { e.preventDefault(); void send(); } return; }
  const fr = 1 / cur.canvas.fps;
  if (e.key === " ") { e.preventDefault(); playing ? stop() : play(); }
  else if (e.key === "s" || e.key === "S") { if (!cmd(e)) splitHere(); }
  else if (e.key === "Delete" || e.key === "Backspace") deleteSel();
  else if (cmd(e) && (e.key === "z" || e.key === "Z")) { e.preventDefault(); e.shiftKey ? void redo() : void undo(); }
  else if (cmd(e) && (e.key === "y" || e.key === "Y")) { e.preventDefault(); void redo(); }
  else if (cmd(e) && (e.key === "d" || e.key === "D")) { e.preventDefault(); if (sel?.kind === "clip") void op({ type: "duplicate_clip", clipId: sel.id }); }
  else if (e.key === "ArrowLeft") seek(t - (e.shiftKey ? 1 : fr));
  else if (e.key === "ArrowRight") seek(t + (e.shiftKey ? 1 : fr));
  else if (e.key === "Home") seek(0); else if (e.key === "End") seek(dur());
});

// side tabs
document.querySelectorAll<HTMLButtonElement>(".etab").forEach(b => b.addEventListener("click", () => {
  document.querySelectorAll(".etab").forEach(x => x.classList.toggle("active", x === b));
  document.querySelectorAll(".epane").forEach(p => p.classList.toggle("active", p.id === `ep-${b.dataset.p}`));
}));

// ------------------------------------------------------------ Claude chat
let chatFor = "";
async function showChatHistory() {
  if (!cur || chatFor === cur.id) return;
  chatFor = cur.id;
  const h = await api.ai.history(cur.id).catch(() => []);
  $("eChat").innerHTML = h.length ? "" : `<div class="msg assistant">Hi! I can edit this video for you. Tell me what you want, for example:\n• "Cut the silences and add captions"\n• "Make a 30-second Reel with the best moment first"\n• "Add a title and calm music, and fade out at the end"</div>`;
  for (const m of h) addMsg(m.role, m.text);
}
const TOOL_LABEL: Record<string, string> = {
  get_timeline: "Reading the timeline", look_at_frames: "Looking at frames", look_at_media: "Looking at a media file", add_clip: "Adding a clip",
  split_clips: "Splitting", trim_clip: "Trimming a clip", delete_clips: "Deleting clips", move_clip: "Moving a clip", duplicate_clip: "Duplicating a clip",
  update_clips: "Changing clips", set_transition: "Setting transitions", remove_time_ranges: "Cutting parts out", find_silences: "Finding quiet parts",
  find_scene_changes: "Finding scene changes", add_text: "Adding text", update_text: "Changing text", delete_texts: "Deleting text",
  auto_captions: "Making captions", add_audio: "Adding sound", update_audio: "Changing sound", delete_audio: "Removing sound",
  fit_music_to_video: "Fitting the music", set_canvas: "Changing the video size", set_master_sound: "Changing the sound mix", export_video: "Exporting the video",
};
function toolLabel(raw: string) {
  const name = raw.split(/[\s({]/)[0];
  const detail = raw.slice(name.length).trim();
  return TOOL_LABEL[name] ? `${TOOL_LABEL[name]}${detail && detail !== "{}" ? ` · ${detail.slice(0, 60)}` : ""}` : raw;
}
function addMsg(kind: string, text: string) {
  const d = document.createElement("div"); d.className = `msg ${kind}`; d.textContent = text;
  $("eChat").appendChild(d); $("eChat").scrollTop = $("eChat").scrollHeight;
  return d;
}
async function send() {
  const text = gv("eAsk").trim();
  if (!text || !cur || busy) return;
  busy = true; ($<HTMLTextAreaElement>("eAsk")).value = "";
  addMsg("user", text);
  const wait = addMsg("thinking", "Claude is working…");
  $<HTMLButtonElement>("eSend").disabled = true;
  try { await api.ai.send(cur.id, text); }
  catch { /* the error is shown as a chat message */ }
  finally {
    wait.remove(); busy = false; $<HTMLButtonElement>("eSend").disabled = false;
    cur = { ...(await api.editor.get(cur.id)), canUndo: true }; thumbs = await api.editor.thumbs(cur.id); show();
  }
}
api.ai.onEvent(e => {
  if (!cur || e.id !== cur.id) return;
  if (e.kind === "text") addMsg("assistant", e.text);
  else if (e.kind === "tool") addMsg("tool", `🛠 ${toolLabel(e.text)}`);
  else if (e.kind === "error") addMsg("error", e.text);
});
$("eSend").onclick = () => void send();
$("eStop").onclick = () => cur && api.editor.cancel(cur.id);
$("eNewChat").onclick = async () => { if (cur) { await api.ai.reset(cur.id); chatFor = ""; await showChatHistory(); } };
document.querySelector(".esugg")!.addEventListener("click", e => {
  const b = (e.target as HTMLElement).closest<HTMLButtonElement>("[data-say]");
  if (b) { ($<HTMLTextAreaElement>("eAsk")).value = b.dataset.say!; void send(); }
});

// ------------------------------------------------------------ live updates from the main process
api.editor.onProject(p => {
  if (!cur || p.id !== cur.id) return;
  cur = p;
  show();
});
api.editor.onProgress(p => {
  if (!cur || p.id !== cur.id) return;
  if (p.stage === "idle") { if ($("eStatus").querySelector(".eprog")) status(""); return; }   // keep "✔ Exported" messages
  const pct = p.total ? Math.round((p.done / p.total) * 100) : 0;
  status(`${esc(p.stage)} <span class="eprog"><i style="width:${pct}%"></i></span> ${pct}%`);
});

/** Opens an edit (used by the Music Video tab's "Open in Video Editor"). */
export async function openEdit(id: string) {
  document.querySelector<HTMLButtonElement>('.tab[data-tab="edit"]')!.click();
  await refreshList(id);
  fitZoom(); show();
}

export async function initEditor() {
  await refreshList();
  fitZoom(); if (cur) show();
  window.addEventListener("resize", () => cur && showTimeline());
}

// silence unused-import warnings for types used only in templates
void clipLen; void ({} as MediaItem);
