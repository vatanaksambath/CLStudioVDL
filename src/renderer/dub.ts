// Dubbing page: a video gets new voices in another language. The first page lists the projects; the studio has the characters, the player, the settings and all lines.
// Every change goes to the main process and comes back as a new project (`take`), so the page never shows something that is not saved.
import type { Api } from "../preload/preload";
import {
  DUB_LANGUAGES, dubLangName, dubLanguage, EFFECTS, ENGINES, LOOKS, lookMatrix, NEEDS_OMNI, plan, PRESETS, preset, ROLES, SOUND_MODES, spoken, voiceService, DEFAULT_LOOK,
  type DubCharacter, type DubListenOptions, type DubListItem, type DubLook, type DubProgress, type DubSettings, type DubState, type DubView, type ListenWith, type LogoCorner, type ModelInfo, type Planned, type SpeechModelId, type SubText, type VoiceEngine, type VoiceInfo,
} from "../shared/dub";
import { clock, drawBar, hear, initPlayer, now, pause, play, playing, seek, show, showSample } from "./dubPlayer";
import { openEdit } from "./editor";
import { cmd, lang, MAC, many, T, t, tSaid, words } from "./i18n";
import { playUrl } from "./player";
import { fail as failText } from "./studio";
import { $, ask, askAbout, dropFiles, emptyState, errMsg, esc, fileUrl, icon, menu, microphone, modal, openTab, redraw, taken, toast, VIDEO_EXT, VIDEO_IMAGE_EXT, AUDIO_EXT, type MenuItem } from "./ui";

const api = (window as unknown as { api: Api }).api, tab = $("tab-dub");
type Line = DubView["lines"][number];
type Side = "subs" | "sound" | "look" | "logo" | "export";
let st: DubState, cur: DubView | null = null, times = new Map<string, Planned>(), voices: { lang: string; list: Record<VoiceEngine, VoiceInfo[]> } | null = null;
let sel = "", find = "", only = "all", person = "", side: Side = "subs", load: { id: SpeechModelId; share: number } | null = null;
const marked = new Set<string>(), busy = new Map<string, DubProgress>(), jobs = new Set<string>();          // jobs: projects in which a click of this page is worked on, maybe in several steps
const h = (en: string, v?: Record<string, string | number>) => esc(t(en, v)), title = () => t("Dubbing"), sure = askAbout(() => cur?.id);
const option = (value: string, text: string, now: string, more = "") => `<option value="${esc(value)}" ${value === now ? "selected" : ""} ${more}>${esc(text)}</option>`;
/** A language: its name in the user's language, and in lists also its own name. */
const word = (code: string) => t(dubLangName(code)), langName = (code: string) => { const own = dubLanguage(code)?.own; return !own || own === word(code) ? word(code) : `${own} (${/\(([^)]+)\)$/.exec(word(code))?.[1] ?? word(code)})`; };          // "Português (Brazil)", not "Português (Portuguese (Brazil))"
/** Names the app gives ("Woman 1") are shown in the user's language; names the user writes stay. */
const called = (name: string) => { const m = /^(.+) (\d+)$/.exec(name); return m ? `${t(m[1])} ${m[2]}` : t(name); };
const fail = (what: string, e: unknown) => failText(what, new Error(tSaid(errMsg(e))));
/** Runs a task; the button shows that it is busy. An error becomes a message. */
async function act<X>(what: string, fn: () => Promise<X>, b?: HTMLButtonElement | null): Promise<X | undefined> {
  if (b) { b.disabled = true; b.classList.add("busy"); }
  try { return await fn(); } catch (e) { fail(what, e); return undefined; } finally { if (b) { b.disabled = false; b.classList.remove("busy"); } }
}
const parseClock = (x: string) => (/^\s*[\d:.,]+\s*$/.test(x) ? x.split(":").reduce((a, y) => a * 60 + Number(y.replace(",", ".")), 0) : NaN);
const sec = (x: number) => x.toFixed(1);
/** Day and time. The window has no Khmer names of the months, so there it is written in numbers (24/12, 07:38). */
const when = (at: number) => new Date(at).toLocaleString(lang() === "km" ? "en-GB" : [], { day: "numeric", month: lang() === "km" ? "numeric" : "short", hour: "2-digit", minute: "2-digit" });

// ------------------------------------------------------------ which project
/** The app has saved a change: show it. Older news is left out. */
function take(p: DubView) { if (cur?.id !== p.id || p.updatedAt < cur.updatedAt) return; cur = p; times = new Map(plan(p).map(x => [x.id, x])); draw(); }
const save = (fn: (id: string) => Promise<DubView>, b?: HTMLButtonElement | null) => act(title(), async () => { if (cur) take(await fn(cur.id)); }, b);
const patch = (x: Parameters<Api["dub"]["patch"]>[1]) => save(id => api.dub.patch(id, x));
const running = () => (cur ? busy.get(cur.id) : undefined);
/** Slow work, one at a time for each project. It may have several steps: the page stays busy until the last one is done. */
async function job<T>(fn: (id: string) => Promise<T>): Promise<T | undefined> {
  if (!cur) return undefined;
  if (running()) { toast(t("Wait until the work is done, or press Stop."), "warn"); return undefined; }
  const id = cur.id;
  jobs.add(id); busy.set(id, { id, stage: T("The app is working…"), share: 0 }); draw();
  try { return await act(title(), () => fn(id)); }
  finally { st = await api.dub.state().catch(() => st); jobs.delete(id); busy.delete(id); if (cur) draw(); else if (tab.classList.contains("active")) void drawStart(); }
}

async function openProject(id: string) {
  const p = await act(title(), () => api.dub.get(id)); if (!p) return;
  marked.clear(); find = ""; only = "all"; person = ""; sel = p.lines[0]?.id ?? ""; side = "subs"; rows.clear(); $("dList").replaceChildren(); hear(false);
  cur = p; times = new Map(plan(p).map(x => [x.id, x])); await getVoices(); draw();
}
async function closeProject() { cur = null; show(null); await drawStart(); draw(); }
async function getVoices() { if (cur && voices?.lang !== cur.target) voices = { lang: cur.target, list: await api.dub.voices(cur.target) }; }
async function reload() { st = await api.dub.state(); voices = null; await getVoices(); if (cur) { const p = await api.dub.get(cur.id).catch(() => null); if (p) take(p); } else await drawStart(); }

/** A new video: first the question whose it is. */
async function newProject(file?: string) {
  const video = file ?? (await api.grow.pickVideos())[0]; if (!video) return;
  const w = modal(`<div class="mhead"><h3>${icon("shield")} ${h("Whose video is this?")}</h3></div><p class="mbody">${h("Dub only videos that you may use. Pages with other people's videos can lose their monetization.")}</p>
    <video class="dpeek" src="${esc(playUrl(video))}" muted preload="metadata"></video>
    <label class="drad"><input type="radio" name="dRight" value="own" /><span><b>${h("It is my own video")}</b><small>${h("I made it, or it was made for me.")}</small></span></label>
    <label class="drad"><input type="radio" name="dRight" value="permission" /><span><b>${h("I have permission from its owner")}</b><small>${h("A license, a contract or a written yes.")}</small></span></label>
    <label id="dNoteBox" hidden>${h("Who gave the permission? (name, link, date)")}<input id="dRightNote" maxlength="300" /></label>
    <div class="mfoot"><button id="dNo">${h("Cancel")}</button><button id="dYes" class="primary" disabled>${h("Start")}</button></div>`, "sm");
  const q = <T extends HTMLElement>(x: string) => w.el.querySelector<T>(x)!, kind = () => w.el.querySelector<HTMLInputElement>("[name=dRight]:checked")?.value as "own" | "permission" | undefined;
  w.el.addEventListener("change", () => { q<HTMLButtonElement>("#dYes").disabled = !kind(); q("#dNoteBox").hidden = kind() !== "permission"; });
  q("#dNo").onclick = w.close;
  q("#dYes").onclick = async () => {
    const p = await act(title(), () => api.dub.create(video, { kind: kind()!, note: q<HTMLInputElement>("#dRightNote").value }), q<HTMLButtonElement>("#dYes"));
    if (p) { w.close(); await openProject(p.id); }
  };
}

// ------------------------------------------------------------ first page
const need = (ok: boolean, name: string, text: string, button = "") => `<div class="check ${ok ? "done" : ""}"><span class="cdot">${ok ? icon("check") : ""}</span><div class="ct"><b>${esc(name)}</b><span>${esc(text)}</span></div>${button}</div>`;
async function drawStart() {
  const items = await api.dub.list(), keys = `<button data-d="keys">${h("Open Settings")}</button>`, km = st.hasAzure || st.hasGemini;
  if (cur) return;
  redraw($("dStart"), `<div class="phead"><div><h1>${h("Dubbing")}</h1><p class="muted">${h("Your video in another language: the app listens, translates, speaks with new voices and mixes the sound.")}</p></div></div>
    <div class="dhome"><div id="dDrop" class="hdrop" role="button" tabindex="0" data-d="new">${icon("upload")}<b>${h("Drop a video here")}</b><span>${h("Or click to choose one. MP4, MOV, MKV or WebM.")}</span></div>
      <div class="card dneed"><div class="chead"><h3>${icon("list")}${h("What you need")}</h3></div>
        ${need(true, t("Listening"), t("Works on this PC, free. The first time it downloads 285 MB."))}
        ${need(true, t("Translating"), st.hasAi ? t("Ready: your AI key is saved.") : t("Works without a key: you copy and paste between the app and a free AI chat. With a Gemini key (free plan) it runs by itself."))}
        ${need(km, t("Khmer voices"), km ? t("Ready: your key is saved.") : t("Needs an Azure Speech key (free plan: 0.5 million letters a month) or a Gemini key."), km ? "" : keys)}
        ${need(true, t("Voices for {n} other languages", { n: DUB_LANGUAGES.filter(l => l.free).length }), t("Free, on this PC: English, Vietnamese, Indonesian, Japanese, Korean, Hindi, Spanish and more."))}</div></div>
    <h3 class="dh">${h("Your videos")}</h3>
    ${items.length ? `<div class="card dproj">${items.map(projectRow).join("")}</div>` : emptyState("languages", t("No videos yet"), h("Choose a video. It can be horizontal or vertical, and as long as you like."))}`);
}
function projectRow(p: DubListItem): string {
  const run = busy.get(p.id), what = [clock(p.duration, 0), p.lines ? many(p.lines, "1 line", "{n} lines") : t("no lines yet"), p.voices ? many(p.voices, "1 voice", "{n} voices") : ""].filter(Boolean).join(" · ");
  return `<div class="rec" data-d="open" data-id="${esc(p.id)}" data-k="${esc(p.id)}" role="button" tabindex="0"><span class="rico">${icon("languages")}</span><div class="rt"><b>${esc(p.name)}</b><span>${esc(langName(p.target))} · ${esc(what)}</span></div>
    ${run ? `<span class="st running">${esc(stage(run.stage))} ${Math.round(run.share * 100)} %</span>` : p.exported ? `<span class="st done">${h("exported")}</span>` : ""}<button class="icon ghost" data-d="remove" data-id="${esc(p.id)}" title="${h("Delete")}">${icon("trash")}</button></div>`;
}

// ------------------------------------------------------------ the studio
let queued = 0;
const soon = () => { queued ||= requestAnimationFrame(() => { queued = 0; draw(); }); };
function draw() {
  $("dStart").hidden = !!cur; $("dWork").hidden = !cur; tab.classList.toggle("wide", !!cur);
  if (!cur) return;
  $("dWork").classList.toggle("busy", !!running());
  drawHead(); drawPeople(); drawSide(); drawTools(); drawLines(); show(cur); note();
}
/** Text of a stage that comes from the main process, in the language of the window. */
const stage = (s: string) => { const m = /^(Getting|Unpacking) "(.+?)"(?: \((\d+) MB, only once\))?$/.exec(s); return m ? (m[3] ? t("Getting “{name}” ({mb} MB, only once)", { name: t(m[2]), mb: m[3] }) : t("Unpacking “{name}”", { name: t(m[2]) })) : t(s); };
const has = (l: Line) => !!spoken(cur!, l);
function counts() {
  const l = cur!.lines, text = l.filter(x => x.text.trim() || has(x));
  return { lines: l.length, text: text.length, said: text.filter(has).length, made: l.filter(x => x.state === "ok" && (has(x) || x.voice)).length, old: l.filter(x => x.state === "old").length, want: l.filter(x => has(x) || x.voice).length };
}
function drawHead() {
  const p = cur!, c = counts(), run = running(), done = [c.lines > 0, c.text > 0 && c.said === c.text, c.want > 0 && c.made === c.want, !!p.lastExport], next = done.indexOf(false);
  const step = (n: number, d: string, name: string, sub: string) => `<button class="dstep ${done[n] ? "done" : ""} ${n === next ? "next" : ""}" data-d="${d}"><span class="n">${done[n] ? icon("check") : n + 1}</span><span><b>${esc(name)}</b><small>${esc(sub)}</small></span></button>`;
  const other = p.source && !dubLanguage(p.source) ? option(p.source, word(p.source), p.source) : "", bar = run ?? (load ? { stage: "Getting the free voices (129 MB, only once)", share: load.share, note: "" } : null);
  redraw($("dHead"), `<div class="dbarline"><button class="icon ghost" data-d="back" title="${h("All videos")}">${icon("chevron-left")}</button><input id="dName" data-k="name" value="${esc(p.name)}" title="${h("Name")}" maxlength="100" />
      <select id="dSource" title="${h("Language in the video")}">${option("", t("Language?"), p.source)}${DUB_LANGUAGES.map(l => option(l.code, langName(l.code), p.source)).join("")}${other}</select>${icon("arrow-right")}
      <select id="dTarget" title="${h("Language of the new voices")}">${DUB_LANGUAGES.map(l => option(l.code, langName(l.code), p.target)).join("")}</select>
      <button class="icon ghost" data-d="undo" title="${h("Undo")} ${words("(Ctrl+Z)")}" ${p.canUndo ? "" : "disabled"}>${icon("undo")}</button><button class="icon ghost" data-d="redo" title="${h("Redo")} ${words("(Ctrl+Y)")}" ${p.canRedo ? "" : "disabled"}>${icon("redo")}</button></div>
    ${bar ? `<div class="dprog"><div class="prog"><div style="width:${Math.round(bar.share * 100)}%"></div><span>${esc(stage(bar.stage))}${bar.note ? `: ${esc(bar.note.replace(" of ", " / "))}` : ""} · ${Math.round(bar.share * 100)} %</span></div><button data-d="stop">${icon("stop")} ${h("Stop")}</button></div>`
      : `<div class="dsteps">${step(0, "listen", t("Listen"), c.lines ? many(c.lines, "1 line", "{n} lines") : t("Write down what is said"))}${step(1, "translate", t("Translate all"), c.text ? t("{a} of {b} done", { a: c.said, b: c.text }) : langName(p.target))}
        ${step(2, "voices", t("Make all voices"), c.want ? t("{a} of {b} done", { a: c.made, b: c.want }) + (c.old ? ` · ${t("{n} old", { n: c.old })}` : "") : t("New voices for every line"))}${step(3, "export", t("Export video"), p.lastExport ? t("Saved: {name}", { name: clock(p.lastExport.seconds, 0) + ", " + p.lastExport.mb + " MB" }) : t("Save the finished MP4"))}</div>`}`);
}
/** What stands on the player instead of the picture, or above it. */
function note() {
  const p = cur!, box = $("dNote"), prepare = !p.missing && p.sound.mode === "music" && p.media.hasAudio && !p.music && p.lines.length > 0;
  box.hidden = !p.missing; box.innerHTML = p.missing ? `${icon("warn")}<b>${h("The video file is not there any more")}</b><span>${esc(p.video)}</span><button class="primary" data-d="relink">${h("Find the video")}</button>` : "";
  $("dPrep").hidden = !prepare; if (prepare) $("dPrep").innerHTML = `${icon("info")}<span>${h("Here the old voices are only quieter. The finished video has the music without them.")}</span><button data-d="prepare">${h("Hear it now")}</button>`;
}

// ------------------------------------------------------------ characters
/** Can this voice speak now, or does its service still need a key? */
const ready = (v: VoiceInfo | null | undefined) => !!v && (v.engine === "azure" ? st.hasAzure : v.engine === "gemini" ? st.hasGemini : true);
const engineOf = (v: VoiceInfo | null | undefined) => (v ? ENGINES.find(e => e.id === v.engine)!.name : "");
const nice = (v: VoiceInfo) => (v.engine === "local" ? t(v.name) : v.name.replace(/\s*\(.*\)$/, ""));
const slide = (name: string, field: string, value: number, min: number, max: number, by: number, show: string) => `<label class="dslide"><span>${esc(name)}<output>${esc(show)}</output></span><input type="range" data-k="${field}" data-s="${field}" min="${min}" max="${max}" step="${by}" value="${value}" /></label>`;
const signed = (x: number) => (x > 0 ? `+${x}` : String(x)), percent = (x: number) => `${Math.round(x * 100)} %`;
/** How a slider's value is written next to it. */
const SHOW: Record<string, (x: number) => string> = { pitch: signed, speed: x => `${x.toFixed(2)}×`, volume: percent, original: percent, voice: percent, size: x => `${x} %`, y: x => `${x} %`, lsize: x => `${x} %`, opacity: percent, brightness: x => signed(Math.round(x * 100)), warm: x => signed(Math.round(x * 100)), contrast: percent, saturation: percent, vignette: percent, fadeIn: x => `${x} s`, fadeOut: x => `${x} s` };
function drawPeople() {
  const p = cur!, free = !!dubLanguage(p.target)?.free, none = p.characters.some(c => !ready(p.used[c.id])) || (!p.characters.length && !st.hasAzure && !st.hasGemini && !free);
  redraw($("dPeople"), `<div class="dhd"><b>${h("Characters")}</b><button class="icon ghost" data-d="who" title="${h("Find out who speaks")}">${icon("users")}</button><button class="icon ghost" data-d="addperson" title="${h("Add character")}">${icon("plus")}</button></div>
    ${none ? `<div class="hint">${icon("key")}<span>${free ? h("Choose a service for the voices below.") : h("There is no voice for {lang} yet. Add a key once: Azure Speech has a free plan.", { lang: word(p.target) })} <button class="link" data-d="keys">${h("Open Settings")}</button></span></div>` : ""}
    ${p.characters.map(personCard).join("") || `<p class="muted small">${h("The app makes the characters when it listens. You can also add them yourself.")}</p>`}
    <label class="dsmall">${h("Voices from")}<select id="dEngine">${option("auto", t("Automatic"), st.settings.engine)}${ENGINES.map(e => option(e.id, t(e.name), st.settings.engine, (e.id === "azure" && !st.hasAzure) || (e.id === "gemini" && !st.hasGemini) || (e.id === "local" && !free) ? "disabled" : "")).join("")}</select></label>`);
}
function personCard(c: DubCharacter): string {
  const p = cur!, v = p.used[c.id], n = p.lines.filter(l => l.speaker === c.id).length, open = person === c.id, list = voices?.list;
  const group = (e: VoiceEngine) => {          // women and men in their own groups: short texts that fit into the narrow list
    const off = (e === "azure" && !st.hasAzure) || (e === "gemini" && !st.hasGemini);
    return (["female", "male", "unknown"] as const).map(g => {
      const l = (list?.[e] ?? []).filter(x => x.gender === g); if (!l.length) return "";
      return `<optgroup label="${h(ENGINES.find(x => x.id === e)!.name)}${g === "unknown" ? "" : ` · ${h(g === "male" ? "Man" : "Woman")}`}${off ? ` (${h("needs a key")})` : ""}">${l.map(x => option(`${e}|${x.id}`, `${nice(x)}${x.hint ? `, ${t(x.hint)}` : ""}`, c.voice ? `${c.voice.engine}|${c.voice.id}` : "", off ? "disabled" : "")).join("")}</optgroup>`;
    }).join("");
  };
  return `<div class="dper ${open ? "open" : ""}" data-k="p-${c.id}" data-person="${c.id}" style="--c:${c.color}"><div class="dper1" data-d="person" data-id="${c.id}"><i class="ddot"></i><div><b>${esc(called(c.name))}</b><small>${v ? `${esc(nice(v))}${ready(v) ? "" : ` (${h("needs a key")})`}` : h("no voice")} · ${esc(many(n, "1 line", "{n} lines"))}</small></div><button class="icon ghost" data-d="try" data-id="${c.id}" title="${h("Hear this voice")}" ${v ? "" : "disabled"}>${icon("play")}</button></div>
    ${open ? `<div class="dper2"><div class="dtwo"><input data-k="cname" data-c="name" value="${esc(called(c.name))}" maxlength="40" title="${h("Name")}" /><input type="color" data-c="color" value="${c.color}" title="${h("Colour")}" /></div>
      <label><span>${h("Voice")}${v ? ` <span class="muted">· ${h(engineOf(v))}</span>` : ""}</span><select data-c="voice">${option("", t("Automatic"), c.voice ? "x" : "")}${group("azure")}${group("gemini")}${group("local")}</select></label>
      <div class="dtwo"><label>${h("Kind")}<select data-c="gender">${option("female", t("Woman"), c.gender)}${option("male", t("Man"), c.gender)}${option("unknown", t("Not known"), c.gender)}</select></label>
      <label>${h("Style")}<select data-c="preset">${PRESETS.map(x => option(x.id, t(x.name), c.preset)).join("")}</select></label></div>
      ${slide(t("Pitch"), "pitch", c.pitch, -8, 8, 0.5, SHOW.pitch(c.pitch))}${slide(t("Speed"), "speed", c.speed, 0.7, 1.4, 0.05, SHOW.speed(c.speed))}${slide(t("Loudness"), "volume", c.volume, 0, 2, 0.05, SHOW.volume(c.volume))}
      <label>${h("Effect")}<select data-c="effect">${EFFECTS.map(x => option(x.id, t(x.name), c.effect)).join("")}</select></label>
      <button class="ghost" data-d="delperson" data-id="${c.id}">${icon("trash")} ${h("Delete character")}</button></div>` : ""}</div>`;
}

// ------------------------------------------------------------ settings on the right side
function drawSide() {
  const names: [Side, string, string][] = [["subs", t("Subtitles"), "captions"], ["sound", t("Sound"), "volume"], ["look", t("Effects"), "palette"], ["logo", t("Logo"), "image"], ["export", t("Export"), "film"]];
  redraw($("dTabs"), names.map(([id, name, ic]) => `<button class="etab ${side === id ? "active" : ""}" data-d="side" data-id="${id}" title="${esc(name)}">${icon(ic)}<span>${esc(name)}</span></button>`).join(""));
  redraw($("dPane"), { subs: subsPane, sound: soundPane, look: lookPane, logo: logoPane, export: exportPane }[side]());
  if (side === "look") samples();
}
const chosen = () => { try { return { size: "original", subsFiles: true, ...(JSON.parse(localStorage.getItem("dubExport") ?? "{}") as { size?: string; subsFiles?: boolean }) }; } catch { return { size: "original", subsFiles: true }; } };
function subsPane(): string {
  const s = cur!.subs;
  return `<label class="chk"><input type="checkbox" data-sub="on" ${s.on ? "checked" : ""} /> <b>${h("Subtitles in the picture")}</b></label>
    ${s.on ? `<select data-sub="text" title="${h("Text")}">${option("translation", t("Translation"), s.text)}${option("original", t("Original text"), s.text)}${option("both", t("Both languages"), s.text)}</select>
      ${slide(t("Size"), "size", s.size, 2.5, 14, 0.25, SHOW.size(s.size))}${slide(t("Place (from the top)"), "y", s.y, 8, 98, 1, SHOW.y(s.y))}
      <div class="row dtight"><label class="inline">${h("Colour")}<input type="color" data-sub="color" value="${s.color}" /></label><label class="chk"><input type="checkbox" data-sub="box" ${s.box ? "checked" : ""} /> ${h("Dark box")}</label></div>` : `<p class="muted small">${h("The finished video has no text in the picture. You can still save an SRT file.")}</p>`}`;
}
function exportPane(): string {
  const p = cur!, x = chosen(), e = p.lastExport, short = Math.min(p.media.width, p.media.height);
  return `<label>${h("Size of the video")}<select data-x="size">${option("original", `${t("Like the video")} (${short}p)`, x.size)}${short > 1080 ? option("1080", "1080p", x.size) : ""}${short > 720 ? option("720", "720p", x.size) : ""}</select></label>
    <label class="chk"><input type="checkbox" data-x="subsFiles" ${x.subsFiles ? "checked" : ""} /> ${h("Also save SRT and VTT files")}</label>
    <button class="primary" data-d="export">${icon("film")} ${h("Export video")}</button>
    ${e ? `<div class="dout"><b title="${esc(e.file)}">${icon("ok")} ${esc(e.file.split(/[\\/]/).pop()!)}</b><small>${esc(`${clock(e.seconds, 0)} · ${e.mb} MB · ${when(e.at)}`)}</small>
      <div class="row wrap dtight"><button data-d="watch">${icon("play")} ${h("Watch")}</button><button data-d="folder">${icon("folder")} ${h("Show file")}</button></div>
      <button data-d="review">${icon("send")} ${h("Send to Review & Post")}</button><button data-d="editor">${icon("scissors")} ${h("Open in Video Editor")}</button></div>` : ""}
    ${p.lines.some(l => l.voice?.from === "ai") ? `<p class="muted small">${h("Write in your post that the voices are made with AI. Facebook, YouTube and TikTok want this. For videos in Review & Post the app writes it for you.")}</p>` : ""}`;
}
function soundPane(): string {
  const p = cur!, s = p.sound;
  if (!p.media.hasAudio) return `<p class="muted">${h("This video has no sound of its own.")}</p>${slide(t("New voices"), "voice", s.voice, 0, 2, 0.05, SHOW.voice(s.voice))}`;
  return `<div class="ehead">${h("Old sound of the video")}</div>${SOUND_MODES.map(m => `<label class="drad"><input type="radio" name="dMode" data-mode2="${m.id}" ${s.mode === m.id ? "checked" : ""} /><span><b>${h(m.name)}</b><small>${h(m.hint)}</small></span></label>`).join("")}
    ${s.mode === "off" ? "" : slide(t("Old sound"), "original", s.original, 0, 1.5, 0.05, SHOW.original(s.original))}${slide(t("New voices"), "voice", s.voice, 0, 2, 0.05, SHOW.voice(s.voice))}`;
}
function lookPane(): string {
  const l = cur!.look, on = JSON.stringify(l) !== JSON.stringify(DEFAULT_LOOK);
  return `<div class="dlooks">${LOOKS.map(x => `<button class="${l.id === x.id ? "on" : ""}" data-d="look" data-id="${x.id}"><canvas width="96" height="54" style="filter:${x.id === "none" ? "none" : `url(#look-${x.id})`}"></canvas><span>${h(x.name)}</span></button>`).join("")}</div>
    ${slide(t("Brightness"), "brightness", l.brightness, -1, 1, 0.05, SHOW.brightness(l.brightness))}${slide(t("Contrast"), "contrast", l.contrast, 0.5, 1.6, 0.05, SHOW.contrast(l.contrast))}${slide(t("Colours"), "saturation", l.saturation, 0, 2, 0.05, SHOW.saturation(l.saturation))}
    ${slide(t("Cool / warm"), "warm", l.warm, -1, 1, 0.05, SHOW.warm(l.warm))}${slide(t("Dark corners"), "vignette", l.vignette, 0, 1, 0.05, SHOW.vignette(l.vignette))}${slide(t("Fade in"), "fadeIn", l.fadeIn, 0, 5, 0.5, SHOW.fadeIn(l.fadeIn))}${slide(t("Fade out"), "fadeOut", l.fadeOut, 0, 5, 0.5, SHOW.fadeOut(l.fadeOut))}
    <button data-d="nolook" ${on ? "" : "disabled"}>${icon("undo")} ${h("Back to the original colours")}</button>`;
}
/** Small pictures of the video in every look. */
function samples() {
  const v = $<HTMLVideoElement>("dVideo"); if (v.readyState < 2) return;
  for (const c of $("dPane").querySelectorAll("canvas")) { const g = c.getContext("2d")!, k = Math.max(c.width / v.videoWidth, c.height / v.videoHeight), w = v.videoWidth * k, H = v.videoHeight * k; g.drawImage(v, (c.width - w) / 2, (c.height - H) / 2, w, H); }
}
function logoPane(): string {
  const l = cur!.logo, corners: [LogoCorner, string][] = [["tl", t("Top left")], ["tr", t("Top right")], ["bl", t("Bottom left")], ["br", t("Bottom right")]];
  if (!l) return `<div class="hdrop" id="dLogoDrop" role="button" tabindex="0" data-d="logo">${icon("image")}<b>${h("Choose your logo")}</b><span>${h("A PNG without background looks best.")}</span></div>`;
  return `<img class="dlogoimg" src="${esc(fileUrl(l.file))}" /><div class="dcorners">${corners.map(([id, name]) => `<button class="${l.corner === id ? "on" : ""}" data-d="corner" data-id="${id}" title="${esc(name)}"><i class="${id}"></i></button>`).join("")}</div>
    ${slide(t("Size"), "lsize", l.size, 3, 50, 1, SHOW.lsize(l.size))}${slide(t("Strength"), "opacity", l.opacity, 0.1, 1, 0.05, SHOW.opacity(l.opacity))}
    <div class="row dtight"><button data-d="logo">${icon("image")} ${h("Other picture")}</button><button class="ghost" data-d="nologo">${icon("trash")} ${h("Remove")}</button></div>`;
}

// ------------------------------------------------------------ lines
const FILTERS: [string, string, (l: Line) => boolean][] = [
  ["all", T("All lines"), () => true], ["untranslated", T("Not translated"), l => !!l.text.trim() && !has(l)], ["novoice", T("Without a voice"), l => l.state !== "ok"], ["long", T("Too long"), l => times.get(l.id)?.fit === "long"], ["error", T("With a problem"), l => !!l.error],
];
const shown = () => {
  const f = FILTERS.find(x => x[0] === only)?.[2] ?? ((l: Line) => `who:${l.speaker}` === only), q = find.toLowerCase();
  return cur!.lines.filter(l => f(l) && (!q || `${l.text}\n${l.translation}`.toLowerCase().includes(q)));
};
function drawTools() {
  const p = cur!, list = shown(), n = marked.size, all = list.length > 0 && list.every(l => marked.has(l.id));
  redraw($("dTools"), `<label class="chk" title="${h("Select all")}"><input type="checkbox" id="dAll" ${all ? "checked" : ""} ${list.length ? "" : "disabled"} /></label>
    ${n ? `<b>${esc(many(n, "1 line selected", "{n} lines selected"))}</b><select id="dGive">${option("", t("Give to…"), "")}${p.characters.map(c => option(c.id, called(c.name), "")).join("")}</select>
      <button data-d="mtranslate">${icon("languages")} ${h("Translate")}</button><button data-d="mvoices">${icon("audio")} ${h("Make voices")}</button><button data-d="mshort">${icon("scissors")} ${h("Shorten")}</button><button data-d="mjoin" ${n > 1 ? "" : "disabled"}>${icon("link")} ${h("Join")}</button><button data-d="mdelete">${icon("trash")} ${h("Delete")}</button><button class="icon ghost" data-d="mnone" title="${h("Select nothing")}">${icon("x")}</button>`
      : `<span class="dsearch">${icon("search")}<input id="dFind" type="search" placeholder="${h("Search")}" value="${esc(find)}" /></span>
      <select id="dOnly">${FILTERS.map(([id, name, f]) => { const x = p.lines.filter(f).length; return id === "all" || x || only === id ? option(id, `${t(name)} (${x})`, only) : ""; }).join("")}${p.characters.length > 1 ? `<optgroup label="${h("Characters")}">${p.characters.map(c => option(`who:${c.id}`, `${called(c.name)} (${p.lines.filter(l => l.speaker === c.id).length})`, only)).join("")}</optgroup>` : ""}</select>
      <span class="grow"></span>${p.lines.some(l => times.get(l.id)?.fit === "long") ? `<button data-d="short">${icon("scissors")} ${h("Shorten long lines")}</button>` : ""}<button data-d="add">${icon("plus")} ${h("Add line")}</button><button data-d="import">${icon("upload")} ${h("Import SRT")}</button><button data-d="srt" ${p.lines.length ? "" : "disabled"}>${icon("download")} ${h("Save SRT")}</button>`}`);
}
/** Does the new voice fit into its time? "2.5s / 2.8s ✓" = the voice / the time there is. */
function fit(l: Line): string {
  const x = times.get(l.id)!, c = cur!.characters.find(y => y.id === l.speaker), len = (x.seconds * x.tempo) / (c?.speed ?? 1), both = `${x.guess ? "≈ " : ""}${sec(len)}s / ${sec(x.fit === "ok" ? x.slot : x.room)}s`;
  const box = (cls: string, text: string, why: string) => `<span class="fit ${cls}" title="${esc(why)}">${text}</span>`;
  if (x.fit === "none") return box("", "–", t("There is nothing to say yet."));
  if (x.guess) return x.fit === "long" ? box("warn", both, t("The voice will probably be too long. Make the text shorter.")) : box("", both, t("There is no voice yet. This is about how long it will be."));
  if (l.state === "old") return box("old", `${both} ${icon("refresh")}`, t("The text or the voice was changed. Make this voice again."));
  if (x.fit === "long") return `<button class="fit bad" data-d="shortone" title="${h("The voice is too long, even when it speaks faster. Click to make the text shorter.")}">${both} ${icon("warn")}</button>`;
  return x.fit === "faster" ? box("ok", `${both} ✓ <i>${(x.tempo / (c?.speed ?? 1)).toFixed(2)}×</i>`, t("The voice speaks a little faster, so it fits.")) : box("ok", `${both} ✓`, x.fit === "pause" ? t("The voice fits. It also uses the pause after this line.") : t("The voice fits."));
}
function rowHtml(l: Line, i: number): string {
  const p = cur!, c = p.characters.find(x => x.id === l.speaker), same = p.source && p.source === p.target, made = l.state !== "none", own = made && l.voice!.from !== "ai";
  return `<input type="checkbox" data-mark ${marked.has(l.id) ? "checked" : ""} title="${h("Select this line")}" /><button class="dnum" data-d="go" title="${h("Show this place in the video")}">${i + 1}</button>
    <div class="dtime"><input class="mono" data-k="start" data-f="start" value="${clock(l.start, 2)}" title="${h("Start")}" /><input class="mono" data-k="end" data-f="end" value="${clock(l.end, 2)}" title="${h("End")}" /></div>
    <div class="dwho"><select data-k="speaker" data-f="speaker" style="--c:${c?.color ?? "#888"}" title="${h("Who speaks")}">${p.characters.map(x => option(x.id, called(x.name), l.speaker)).join("")}</select><small>${sec(l.end - l.start)} s</small></div>
    <textarea data-k="text" data-f="text" rows="1" dir="auto" placeholder="${h("What is said in the video")}">${esc(l.text)}</textarea>
    <div class="dtr"><textarea data-k="translation" data-f="translation" rows="1" dir="auto" placeholder="${same ? h("The same as the original") : h("Translation")}">${esc(l.translation)}</textarea>${l.error ? `<small class="err">${esc(tSaid(l.error))}</small>` : ""}</div>
    <div class="dfit">${fit(l)}${own ? `<small>${icon("mic")} ${l.voice!.from === "recording" ? h("your recording") : h("your file")}</small>` : ""}</div>
    <div class="dbtn"><button class="icon ghost" data-d="hear" title="${made ? h("Hear this line") : h("Hear the original")}">${icon("play")}</button><button class="icon ghost" data-d="make" title="${made ? h("Make this voice again") : h("Make this voice")}">${icon(made ? "refresh" : "audio")}</button><button class="icon ghost" data-d="more" title="${h("More")}">${icon("more")}</button><button class="icon ghost" data-d="delete" title="${h("Delete")}">${icon("trash")}</button></div>`;
}
const rows = new Map<string, { el: HTMLElement; html: string }>();
/** Only rows with something new are drawn again, so lists with a thousand lines stay fast and a field keeps its cursor. */
function drawLines() {
  const box = $("dList"), list = shown(), num = new Map(cur!.lines.map((l, i) => [l.id, i])), keep = new Set(list.map(l => l.id)), empty = $("dEmpty");
  for (const [id, r] of rows) if (!keep.has(id)) { r.el.remove(); rows.delete(id); }
  let at: Element | null = box.firstElementChild;
  for (const l of list) {
    const html = rowHtml(l, num.get(l.id)!), r = rows.get(l.id) ?? { el: document.createElement("div"), html: "" };
    if (!r.html) { r.el.dataset.line = l.id; }
    if (r.html !== html) { redraw(r.el, html); r.html = html; rows.set(l.id, r); }
    r.el.className = `dline${sel === l.id ? " sel" : ""}${marked.has(l.id) ? " marked" : ""}${spokenNow === l.id ? " now" : ""}`;
    if (r.el === at) at = at.nextElementSibling; else box.insertBefore(r.el, at);
  }
  empty.hidden = list.length > 0;
  if (!list.length) redraw(empty, cur!.lines.length ? `<p class="muted">${h("No line fits to this search.")}</p><button data-d="showall">${h("Show all lines")}</button>`
    : running() ? `<h3>${h("The app is working…")}</h3><p class="muted">${h("The lines appear here when it is done. You can do something else meanwhile.")}</p>`
    : `<h3>${h("What is said in the video?")}</h3><p class="muted">${h("The app can write it down for you: every sentence with its time and who speaks.")}</p><div class="row wrap"><button class="primary lg" data-d="listen">${icon("ear")} ${h("Listen")}</button><button class="lg" data-d="import">${icon("upload")} ${h("Import SRT")}</button><button class="lg" data-d="add">${icon("plus")} ${h("Add line")}</button></div>`);
}
const lineOf = (x: Element | null) => cur?.lines.find(l => l.id === (x?.closest("[data-line]") as HTMLElement | null)?.dataset.line);
/** The line that is worked on. `move`: also show its place in the video. */
function select(id: string, move = false) {
  if (sel !== id) { rows.get(sel)?.el.classList.remove("sel"); sel = id; rows.get(sel)?.el.classList.add("sel"); }
  const l = cur?.lines.find(x => x.id === id);
  if (l && move && !playing()) seek(l.start + 0.02);
}
const inList = () => $("dList").contains(document.activeElement);
let spokenNow = "";
/** The line that is heard now, while the video plays. */
function follow(at: number, on: boolean) {
  const l = cur?.lines.find(x => { const y = times.get(x.id); return at >= x.start && at < Math.max(x.end, y && !y.guess ? y.at + y.seconds : 0); }), id = l?.id ?? "";
  if (id === spokenNow) return;
  rows.get(spokenNow)?.el.classList.remove("now"); spokenNow = id; const r = rows.get(id); r?.el.classList.add("now");
  if (on && r && !inList()) r.el.scrollIntoView({ block: "nearest" });
}
function hearLine(l: Line) {
  const x = times.get(l.id)!, mine = l.state !== "none";
  select(l.id);
  if (playing()) return pause();
  void play({ from: l.start, to: mine ? Math.max(l.end, x.at + x.seconds + 0.1) : l.end, original: !mine });
}

// ------------------------------------------------------------ slow work
const models = (use: string) => st.models.filter(m => m.use === use);
const lacksMb = (w: ListenWith, voices: boolean) => st.models.filter(m => !m.ready && (m.id === w || m.id === "speakers" || m.id === "music" || (voices && m.id === "voices"))).reduce((a, m) => a + m.mb, 0);
const RULES = T("You may use the free voices in videos that earn money too. Their license (OpenRAIL-M) has rules: write in the post that the voices are made with AI, and never use them to cheat people or to copy a real person.");
const noVoices = () => !st.models.find(m => m.id === "voices")?.ready;
/** The free voices are downloaded once, and only after the user has read what they are and how they may be used. */
const askVoices = () => sure(t("Get the free voices?"), `${t("10 voices for {n} languages: {mb} MB, only once. They work without internet.", { n: DUB_LANGUAGES.filter(l => l.free).length, mb: st.models.find(m => m.id === "voices")?.mb ?? 129 })}\n\n${t(RULES)}`, { ok: t("Get them"), cancel: t("Cancel") });
/** Do these lines (none given = all) need the free voices, and are they not here yet? Then the user is asked first. */
const mayVoice = async (ids?: string[]) => !noVoices() || !cur!.lines.some(l => (!ids || ids.includes(l.id)) && has(l) && cur!.used[l.speaker]?.engine === "local") || askVoices();
/** `then`: also translate and make the voices, without another click. */
async function listen(o: DubListenOptions, then: boolean) {
  await job(async id => {
    let x = await api.dub.listen(id, o);
    if (x.needs) {
      const m = st.models.find(y => y.id === x.needs)!;
      if (!(await ask(t("This video is in {lang}", { lang: word(x.language) }), t("For this language the app needs another model: {mb} MB, only once. Get it and listen again?", { mb: m.mb }), { ok: t("Get it"), cancel: t("Cancel") }))) return;
      x = await api.dub.listen(id, { ...o, with: x.needs, language: x.language });
    }
    st = await api.dub.state();
    const n = new Set((await api.dub.get(id)).lines.map(l => l.speaker)).size;
    toast(`${many(x.lines, "1 line", "{n} lines")} · ${langName(x.language) || t("Language not known")} · ${many(n, "1 person", "{n} people")}${x.notes.length ? `\n${tSaid(x.notes.join(" "))}` : ""}`, x.notes.length ? "warn" : "ok", { title: t("The app has listened") });
    if (cur?.id === id && !sel) sel = cur.lines[0]?.id ?? "";
    if (then) { await api.dub.translate(id); const v = await api.dub.makeVoices(id); voicesDone(v); }
  });
}
/** "It is done": only when the user looks at something else, because the page itself shows it. */
const tell = (text: string) => { if (!tab.classList.contains("active") || !cur || document.hidden) toast(text, "ok", { title: title(), action: { label: t("Open"), run: () => openTab("dub") } }); };
function voicesDone(r: { made: number; failed: number }) {
  if (r.failed) toast(t("Voices ready: {a}. Did not work: {b}. The lines say why.", { a: r.made, b: r.failed }), "warn", { title: title() });
  else if (r.made) tell(many(r.made, "1 voice is ready. Listen to the video, then export it.", "{n} voices are ready. Listen to the video, then export it."));
}
const missingLeft = (r: { done: number; missing: number }) => { if (r.missing) toast(t("{n} lines have no translation. Press “Translate all” again, or write them yourself.", { n: r.missing }), "warn", { title: title() }); };
function listenWindow() {
  if (!cur) return;
  if (running()) return void toast(t("Wait until the work is done, or press Stop."), "warn");
  const p = cur, known = NEEDS_OMNI.includes(p.source), mode: ListenWith = known ? "omni" : st.settings.listen;
  const names: Record<ListenWith, [string, string]> = { tiny: [t("Fast"), t("Quick, but makes more mistakes.")], base: [t("Balanced"), t("Good for most videos.")], turbo: [t("Best"), t("Fewest mistakes, but slow. Needs a PC with 8 GB memory.")], omni: [t("Khmer, Lao, Burmese and small languages"), t("Writes no full stops and commas.")], gemini: ["Google Gemini", t("Over the internet with your own key. Also good for Khmer.")] };
  const size = (m?: ModelInfo) => (!m ? "" : m.ready ? t("ready") : `${m.mb} MB`), here = models("listen");
  const w = modal(`<div class="mhead"><h3>${icon("ear")} ${h("Listen to the video")}</h3><button class="icon ghost" id="dX">${icon("x")}</button></div><p class="mbody">${h("The app writes down what is said, when, and who speaks. This happens on your PC, free.")}</p>
    <div class="dmodels">${(["tiny", "base", "turbo", "omni", "gemini"] as ListenWith[]).map(id => { const m = here.find(x => x.id === id), off = id === "gemini" && !st.hasGemini; return `<label class="drad"><input type="radio" name="dWith" value="${id}" ${id === mode && !off ? "checked" : ""} ${off ? "disabled" : ""} /><span><b>${esc(names[id][0])}</b><small>${esc(off ? t("Needs a Gemini key (Settings → Connections).") : names[id][1])}</small></span><small class="${m?.ready ? "okc" : ""}">${esc(size(m))}</small></label>`; }).join("")}</div>
    <div class="dtwo"><label>${h("Language in the video")}<select id="dLang">${option("", t("Find out"), p.source && known ? "x" : "")}${DUB_LANGUAGES.map(l => option(l.code, langName(l.code), known ? p.source : "")).join("")}</select></label><label>${h("How many people speak?")}<select id="dCount">${option("0", t("Find out"), "0")}${[1, 2, 3, 4, 5, 6, 7, 8].map(n => option(String(n), String(n), "0")).join("")}</select></label></div>
    <label class="chk"><input type="checkbox" id="dThen" checked /> ${h("Then translate it and make the voices too")}${st.hasAi ? "" : ` <span class="muted small">(${h("with a free AI chat")})</span>`}</label>
    ${p.lines.length ? `<div class="hint">${icon("info")}<span>${esc(many(p.lines.length, "The line that is there now is replaced. Undo brings it back.", "The {n} lines that are there now are replaced. Undo brings them back."))}</span></div>` : ""}
    <p class="muted small" id="dMb"></p>
    ${st.models.some(m => m.ready) ? `<details><summary>${h("Downloaded models")}</summary>${st.models.filter(m => m.ready).map(m => `<div class="row dtight"><span class="grow">${h(m.name)} <span class="muted">· ${m.mb} MB</span></span><button class="ghost" data-del="${m.id}">${icon("trash")} ${h("Delete")}</button></div>`).join("")}</details>` : ""}
    <div class="mfoot"><button id="dNo">${h("Cancel")}</button><button id="dGo" class="primary">${icon("ear")} ${h("Start")}</button></div>`);
  const q = <T extends HTMLElement>(x: string) => w.el.querySelector<T>(x)!, pick = () => (w.el.querySelector<HTMLInputElement>("[name=dWith]:checked")?.value ?? "base") as ListenWith;
  const mb = () => {
    const free = q<HTMLInputElement>("#dThen").checked && noVoices() && voiceService(st.settings.engine, { azure: st.hasAzure, gemini: st.hasGemini }, p.target) === "local", n = lacksMb(pick(), free);
    q("#dMb").textContent = [n ? t("The first time it downloads {n} MB. After that it works without internet.", { n }) : "", free ? t(RULES) : ""].filter(Boolean).join(" ");
  };
  mb(); q("#dNo").onclick = q("#dX").onclick = w.close;
  w.el.addEventListener("change", e => { if ((e.target as HTMLElement).id === "dLang" && NEEDS_OMNI.includes((e.target as HTMLSelectElement).value) && pick() !== "gemini") q<HTMLInputElement>("[value=omni]").checked = true; mb(); });
  w.el.addEventListener("click", async e => { const id = (e.target as HTMLElement).closest<HTMLElement>("[data-del]")?.dataset.del as SpeechModelId | undefined; if (!id) return; const l = await act(title(), () => api.dub.removeModel(id)); if (l) { st.models = l; w.close(); listenWindow(); } });
  q("#dGo").onclick = () => {
    const o = { with: pick(), language: q<HTMLSelectElement>("#dLang").value, speakers: Number(q<HTMLSelectElement>("#dCount").value) }, then = q<HTMLInputElement>("#dThen").checked;
    w.close(); void setDub({ listen: o.with }); void listen(o, then);
  };
}
async function setDub(x: Partial<DubSettings>) { const s = await api.getSettings(); await api.setSettings({ dub: { ...s.dub, ...x } }); st = await api.dub.state(); }
async function translateAll() {
  const c = counts(); let again = false;
  if (c.text && c.said === c.text) { if (!(await sure(t("Translate all lines again?"), t("Your own changes in the translations get lost. Undo brings them back."), { ok: t("Translate again"), cancel: t("Cancel") }))) return; again = true; }
  const r = await job(id => api.dub.translate(id, undefined, again));
  if (r) { missingLeft(r); if (r.done && !r.missing) tell(many(r.done, "1 line is translated.", "{n} lines are translated.")); }
}
async function allVoices() {
  const c = counts(); let again = false, only2: string[] | undefined;
  if (c.want && c.made === c.want) {
    if (!(await sure(t("Make all voices again?"), t("All voices are ready. Your own recordings stay."), { ok: t("Make again"), cancel: t("Cancel") }))) return;
    again = true; only2 = cur!.lines.filter(l => l.voice?.from === "ai").map(l => l.id);
  }
  if (!(await mayVoice(only2))) return;
  const r = await job(id => api.dub.makeVoices(id, only2, again)); if (r) voicesDone(r);
}
async function makeOne(l: Line) {
  if (l.voice && l.voice.from !== "ai" && !(await sure(t("Replace your own recording?"), t("The new voice takes its place. Undo brings it back."), { ok: t("Replace"), cancel: t("Cancel") }))) return;
  if (!has(l)) return void toast(t("Write the translation first."), "warn");
  if (!(await mayVoice([l.id]))) return;
  const r = await job(id => api.dub.makeVoices(id, [l.id], true)); if (r?.made && cur) { const x = cur.lines.find(y => y.id === l.id); if (x) hearLine(x); }
}
async function shorten(lines?: string[]) { const r = await job(id => api.dub.shorten(id, lines)); if (r) toast(r.done ? many(r.done, "1 text is shorter now.", "{n} texts are shorter now.") : t("The texts cannot be made shorter. Change them yourself."), r.done ? "ok" : "warn", { title: title() }); }
async function exportVideo() {
  if (running()) return void toast(t("Wait until the work is done, or press Stop."), "warn");
  const c = counts(), x = chosen(), left = c.text - c.made;
  if (c.made && (left > 0 || c.old) && !(await sure(t("Some lines have no new voice"), t("{n} lines are without a new voice. In the video these places have only the old sound. Export anyway?", { n: Math.max(left, c.old) }), { ok: t("Export anyway"), cancel: t("Cancel") }))) return;
  pause();
  const e = await job(id => api.dub.exportVideo(id, { size: x.size === "1080" ? 1080 : x.size === "720" ? 720 : "original", subsFiles: x.subsFiles }));
  if (e) { side = "export"; draw(); toast(e.file.split(/[\\/]/).pop()!, "ok", { title: t("The video is ready"), action: { label: t("Show file"), run: () => void api.showItem(e.file) }, ms: 12000 }); }
}
async function whoWindow() {
  if (!cur?.lines.length) return void toast(t("There are no lines yet."), "warn");
  const w = modal(`<h3>${icon("users")} ${h("Find out who speaks")}</h3><p class="mbody">${h("The app listens to the voices again and gives every line to the right person. Texts and translations stay. The characters are made new.")}</p>
    <label>${h("How many people speak?")}<select id="dCount">${option("0", t("Find out"), "0")}${[1, 2, 3, 4, 5, 6, 7, 8].map(n => option(String(n), String(n), "0")).join("")}</select></label><div class="mfoot"><button id="dNo">${h("Cancel")}</button><button id="dGo" class="primary">${h("Start")}</button></div>`, "sm");
  w.el.querySelector<HTMLButtonElement>("#dNo")!.onclick = w.close;
  w.el.querySelector<HTMLButtonElement>("#dGo")!.onclick = async () => {
    const n = Number(w.el.querySelector<HTMLSelectElement>("#dCount")!.value); w.close();
    const r = await job(id => api.dub.speakers(id, n)); if (r) { st = await api.dub.state(); toast(many(r, "1 person speaks.", "{n} people speak."), "ok", { title: title() }); }
  };
}
let demo: HTMLAudioElement | null = null;
async function tryVoice(id: string, b: HTMLButtonElement) {
  const v = cur?.used[id]; if (!cur || !v) return;
  demo?.pause(); pause();
  if (v.engine === "local" && noVoices()) {
    if (load || !(await askVoices())) return;
    load = { id: "voices", share: 0 }; draw();
    const l = await act(title(), () => api.dub.getModel("voices")); load = null; if (l) st.models = l; draw(); if (!l) return;
  }
  const f = await act(title(), () => api.dub.tryVoice(cur!.id, id), b);
  if (f) { demo = new Audio(fileUrl(f, true)); demo.volume = Math.min(1, Number(localStorage.getItem("dubVolume") ?? 1)); void demo.play().catch(() => undefined); }
}

// ------------------------------------------------------------ files and own voice
async function importSubs(file?: string | null) {
  const f = file ?? (await api.dub.pickSubs()); if (!f || !cur) return;
  const id = cur.id, x = await act(title(), () => api.dub.peekSubs(id, f)); if (!x || cur?.id !== id) return;
  const isTarget = x.as === "translation", n = cur.lines.length;
  const w = modal(`<h3>${icon("upload")} ${h("Import subtitles")}</h3><p class="mbody">${esc(many(x.lines, "1 line", "{n} lines"))}${x.language ? ` · ${esc(langName(x.language))}` : ""}<br>“${esc(x.first.slice(0, 120))}”</p>
    ${x.late ? `<div class="hint">${icon("warn")}<span>${h("{n} lines come after the end of the video and are left out. Does the file belong to this video?", { n: x.late })}</span></div>` : ""}
    <label class="drad"><input type="radio" name="dAs" value="original" ${isTarget ? "" : "checked"} /><span><b>${h("What is said in the video")}</b><small>${n ? h("Replaces the lines that are there now.") : h("Then translate it into {lang}.", { lang: word(cur.target) })}</small></span></label>
    <label class="drad"><input type="radio" name="dAs" value="translation" ${isTarget ? "checked" : ""} /><span><b>${h("The finished translation")}</b><small>${n ? h("Goes to the lines that are there, by their times.") : h("The new voices say these texts.")}</small></span></label>
    <div class="mfoot"><button id="dNo">${h("Cancel")}</button><button id="dGo" class="primary">${h("Import")}</button></div>`, "sm");
  w.el.querySelector<HTMLButtonElement>("#dNo")!.onclick = w.close;
  w.el.querySelector<HTMLButtonElement>("#dGo")!.onclick = () => { const as = w.el.querySelector<HTMLInputElement>("[name=dAs]:checked")!.value as "original" | "translation"; w.close(); if (cur?.id === id) void save(i => api.dub.importSubs(i, f, as)); };
}
function saveSubs(b: HTMLElement) {
  const p = cur!, item = (what: "original" | "translation", format: "srt" | "vtt"): MenuItem => ({ label: `${what === "original" ? t("Original text") : t("Translation")} (${word(what === "original" ? p.source : p.target) || "?"}), .${format}`, icon: "captions", run: () => void act(title(), async () => { const f = await api.dub.exportSubs(p.id, what, format); toast(f.split(/[\\/]/).pop()!, "ok", { title: t("Saved"), action: { label: t("Show file"), run: () => void api.showItem(f) } }); }) });
  menu(b, [item("translation", "srt"), item("translation", "vtt"), item("original", "srt"), item("original", "vtt")]);
}
/** The user speaks a line with the microphone, while the video runs without sound. */
async function recordLine(l: Line) {
  const p = cur!, room = Math.max(1, times.get(l.id)?.room ?? l.end - l.start), text = spoken(p, l) || l.text;
  pause(); demo?.pause();
  const stream = await microphone();
  if (!stream) { toast(t(MAC ? "Connect a microphone. Also allow it for CLStudioVDL: System Settings → Privacy & Security → Microphone." : "Connect a microphone. In Windows also allow it: Settings → Privacy & security → Microphone."), "warn", { title: t("No microphone") }); return; }
  const parts: Blob[] = [], rec = new MediaRecorder(stream, { audioBitsPerSecond: 160_000 }), sound = new AudioContext(), meter = sound.createAnalyser(), wave = new Uint8Array(meter.fftSize);
  sound.createMediaStreamSource(stream).connect(meter);
  let raf = 0, began = 0, wait: ReturnType<typeof setTimeout> | undefined, keep = false;
  const w = modal(`<h3>${icon("mic")} ${h("Speak this line")}</h3><video class="dpeek" src="${esc(playUrl(p.video))}#t=${l.start}" muted preload="auto"></video><p class="dsay" dir="auto">${esc(text)}</p>
    <div class="recbox"><b id="dCountdown">3</b><div class="lvl"><i></i></div><button class="danger" id="dRecStop">${icon("stop")} ${h("Stop")}</button></div><p class="muted small">${h("There are {n} seconds for this line. Esc = do not save.", { n: sec(room) })}</p>`, "sm",
    () => { cancelAnimationFrame(raf); clearTimeout(wait); if (rec.state !== "inactive") rec.stop(); stream.getTracks().forEach(x => x.stop()); void sound.close(); });
  const video = w.el.querySelector("video")!, count = w.el.querySelector<HTMLElement>("#dCountdown")!, lvl = w.el.querySelector<HTMLElement>(".lvl i")!;
  const stop = () => { keep = !!began; w.close(); };
  const step = () => {
    meter.getByteTimeDomainData(wave); lvl.style.width = `${Math.min(100, Math.max(...wave.map(x => Math.abs(x - 128))) * 1.3)}%`;
    if (began) { const s = (performance.now() - began) / 1000; count.textContent = `${sec(s)} / ${sec(room)}`; count.classList.toggle("err", s > room); if (s > room * 1.5 + 1) return stop(); }
    raf = requestAnimationFrame(step);
  };
  const tick = (n: number) => { if (n) { count.textContent = String(n); wait = setTimeout(() => tick(n - 1), 800); return; } video.currentTime = l.start; void video.play().catch(() => undefined); rec.start(200); began = performance.now(); };
  rec.ondataavailable = e => { if (e.data.size) parts.push(e.data); };
  rec.onstop = () => { if (keep) void act(title(), async () => { const v = await api.dub.record(p.id, l.id, new Uint8Array(await new Blob(parts).arrayBuffer()), "webm"); take(v); const x = cur?.lines.find(y => y.id === l.id); if (x) hearLine(x); }); };
  w.el.querySelector<HTMLButtonElement>("#dRecStop")!.onclick = stop;
  step(); tick(3);
}
function moreMenu(l: Line, b: HTMLElement) {
  const at = now(), inside = at > l.start + 0.2 && at < l.end - 0.2, i = cur!.lines.indexOf(l), next = cur!.lines[i + 1];
  menu(b, [
    { label: t("Record my own voice"), icon: "mic", run: () => void recordLine(l) },
    { label: t("Use a sound file"), icon: "audio", run: async () => { const f = await api.pickAudio(); if (f) void save(id => api.dub.voiceFile(id, l.id, f)); } },
    l.state !== "none" ? { label: t("Remove the voice"), icon: "x", run: () => void save(id => api.dub.dropVoices(id, [l.id])) } : null, null,
    { label: t("Translate this line again"), icon: "languages", off: !l.text.trim(), run: () => void job(id => api.dub.translate(id, [l.id], true)).then(r => r && missingLeft(r)) },
    { label: t("Make the text shorter"), icon: "scissors", off: !has(l), run: () => void shorten([l.id]) }, null,
    { label: inside ? t("Cut in two here ({at})", { at: clock(at) }) : t("Cut in two"), icon: "scissors", off: l.end - l.start < 0.6, run: () => void save(id => api.dub.split(id, l.id, inside ? at : undefined)) },
    { label: t("Join with the next line"), icon: "link", off: !next, run: () => void save(id => api.dub.join(id, [l.id, next!.id])) },
    { label: t("Start here ({at})", { at: clock(at) }), icon: "chevron-right", off: at >= l.end - 0.2, run: () => void save(id => api.dub.line(id, l.id, { start: at })) },
    { label: t("End here ({at})", { at: clock(at) }), icon: "chevron-left", off: at <= l.start + 0.2, run: () => void save(id => api.dub.line(id, l.id, { end: at })) },
  ]);
}
async function removeLines(ids: string[]) {
  if (!ids.length) return;
  const i = cur!.lines.findIndex(l => l.id === sel); await save(id => api.dub.removeLines(id, ids)); for (const x of ids) marked.delete(x);
  if (cur && !cur.lines.some(l => l.id === sel)) sel = cur.lines[Math.min(Math.max(0, i), cur.lines.length - 1)]?.id ?? "";
  draw(); const id = cur?.id;
  toast(many(ids.length, "1 line deleted.", "{n} lines deleted."), "info", { action: { label: t("Undo"), run: () => { if (cur?.id === id) void save(x => api.dub.undo(x)); } } });
}

// ------------------------------------------------------------ clicks
const picked = () => cur!.lines.filter(l => marked.has(l.id)).map(l => l.id);
const LINE: Record<string, (l: Line, b: HTMLButtonElement) => unknown> = {
  go: l => select(l.id, true), hear: hearLine, make: makeOne, more: moreMenu, delete: l => removeLines([l.id]), shortone: l => shorten([l.id]),
};
const ACTS: Record<string, (id: string, b: HTMLButtonElement) => unknown> = {
  new: () => newProject(), open: id => openProject(id), back: closeProject, keys: () => openTab("settings", ".conns"),
  remove: async id => { const p = await api.dub.get(id).catch(() => null); if (await ask(t("Delete “{name}”?", { name: p?.name ?? id }), t("Its lines, its voices and the finished videos in its folder are deleted. The original video stays."), { ok: t("Delete"), cancel: t("Cancel"), danger: true })) { await act(title(), () => api.dub.remove(id)); await drawStart(); } },
  relink: async () => { const f = (await api.grow.pickVideos())[0]; if (f) await save(id => api.dub.relink(id, f)); },
  undo: () => save(id => api.dub.undo(id)), redo: () => save(id => api.dub.redo(id)), stop: () => (load ? api.dub.stopModel() : cur && api.dub.cancel(cur.id)),
  listen: listenWindow, translate: translateAll, voices: allVoices, export: exportVideo, prepare: () => job(id => api.dub.prepareMusic(id)),
  who: whoWindow, person: id => { person = person === id ? "" : id; drawPeople(); }, try: tryVoice,
  addperson: (_id, b) => menu(b, [...ROLES.map(r => ({ label: t(r.name), icon: "users", run: () => void addPerson(r.name) })), null, { label: t("Another person"), icon: "plus", run: () => void addPerson("") }]),
  delperson: async id => { const p = cur!, c = p.characters.find(x => x.id === id), n = p.lines.filter(l => l.speaker === id).length, to = p.characters.find(x => x.id !== id); if (!c) return; if (n && to && !(await sure(t("Delete “{name}”?", { name: called(c.name) }), t("Its {n} lines go to “{to}”.", { n, to: called(to.name) }), { ok: t("Delete"), cancel: t("Cancel"), danger: true }))) return; await save(x => api.dub.removeCharacter(x, id, to?.id)); },
  side: id => { side = id as Side; drawSide(); }, look: id => patch({ look: { id: id as DubLook["id"] } }), nolook: () => patch({ look: { ...DEFAULT_LOOK } }),
  logo: async () => { const f = await api.pickImage(); if (f) await save(id => api.dub.logo(id, f)); }, nologo: () => patch({ logo: null }), corner: id => patch({ logo: { corner: id as LogoCorner } }),
  watch: () => cur?.lastExport && api.openPath(cur.lastExport.file), folder: () => cur?.lastExport && api.showItem(cur.lastExport.file),
  review: (_id, b) => act(title(), async () => { const r = await api.dub.toReview(cur!.id); toast(r.caption ? t("A post text is written too. Read it, then approve it there.") : t("Write a post text there, then approve it."), "ok", { title: t("The video waits in Review & Post"), action: { label: t("Open"), run: () => openTab("review") } }); }, b),
  editor: (_id, b) => act(title(), async () => { const id = await api.dub.toEditor(cur!.id); await openEdit(id); }, b),
  add: async () => { const r = await act(title(), () => api.dub.addLine(cur!.id, now())); if (r) { only = "all"; find = ""; sel = r.line; take(r.project); draw(); const x = rows.get(r.line)?.el; x?.scrollIntoView({ block: "center" }); x?.querySelector<HTMLTextAreaElement>("[data-f=translation]")?.focus(); } },
  import: () => importSubs(), srt: (_id, b) => saveSubs(b), short: () => shorten(), showall: () => { find = ""; only = "all"; draw(); },
  mnone: () => { marked.clear(); draw(); }, mdelete: () => removeLines(picked()), mshort: () => shorten(picked()), mjoin: async () => { const l = picked(); marked.clear(); sel = l[0]; await save(id => api.dub.join(id, l)); draw(); },
  mtranslate: async () => { const r = await job(id => api.dub.translate(id, picked(), true)); if (r) missingLeft(r); }, mvoices: async () => { if (!(await mayVoice(picked()))) return; const r = await job(id => api.dub.makeVoices(id, picked(), true)); if (r) voicesDone(r); },
};
async function addPerson(role: string) { const r = ROLES.find(x => x.name === role); await save(id => api.dub.addCharacter(id, { name: role || `Person ${cur!.characters.length + 1}`, gender: r?.gender, preset: r?.preset })); person = cur?.characters.at(-1)?.id ?? ""; drawPeople(); }

/** A field was changed. */
async function changed(f: HTMLInputElement) {
  const p = cur, d = f.dataset; if (!p) return;
  if (d.mark !== undefined) { const l = lineOf(f); if (l) { if (f.checked) marked.add(l.id); else marked.delete(l.id); } return draw(); }
  if (f.id === "dAll") { for (const l of shown()) if (f.checked) marked.add(l.id); else marked.delete(l.id); return draw(); }
  if (d.f) {
    const l = lineOf(f); if (!l) return;
    let value: string | number = f.value; const r = rows.get(l.id); if (r) r.html = "?";
    if (d.f === "start" || d.f === "end") { value = parseClock(f.value); taken(f); if (!Number.isFinite(value)) { toast(t("Write a time like 0:12.5"), "warn"); return drawLines(); } }
    if (f.nodeName === "TEXTAREA") taken(f);
    return void (await save(id => api.dub.line(id, l.id, { [d.f!]: value })));
  }
  if (d.c) { const x = f.value, id = (f.closest("[data-person]") as HTMLElement).dataset.person!; return void (await save(q => api.dub.character(q, id, d.c === "voice" ? { voice: x ? { engine: x.split("|")[0] as VoiceEngine, id: x.slice(x.indexOf("|") + 1) } : null } : { [d.c!]: x }))); }
  if (d.s) return void (await setSlider(d.s, Number(f.value), f));
  if (d.sub) return void (await patch({ subs: { [d.sub]: f.type === "checkbox" ? f.checked : f.value } as { text?: SubText } }));
  if (d.x) { localStorage.setItem("dubExport", JSON.stringify({ ...chosen(), [d.x]: f.type === "checkbox" ? f.checked : f.value })); return drawSide(); }
  if (d.mode2) return void (await patch({ sound: { mode: d.mode2 as "music" } }));
  if (f.id === "dName") return void (await patch({ name: f.value }));
  if (f.id === "dSource") return void (await patch({ source: f.value }));
  if (f.id === "dOnly") { only = f.value; return draw(); }
  if (f.id === "dGive" && f.value) return void (await save(id => api.dub.speaker(id, picked(), f.value)));
  if (f.id === "dEngine") { await setDub({ engine: f.value as DubSettings["engine"] }); return void reload(); }
  if (f.id === "dTarget") {
    if (p.lines.some(l => l.translation.trim() || l.voice) && !(await sure(t("Dub into {lang}?", { lang: word(f.value) }), t("The translations and voices in {lang} are removed. Undo brings them back.", { lang: word(p.target) }), { ok: t("Change the language"), cancel: t("Cancel") }))) { f.value = p.target; return; }
    await patch({ target: f.value }); void setDub({ target: f.value }); await getVoices(); drawPeople();
  }
}
/** Sliders: shown at once while they move (`live`), saved when they are let go. */
const LOOK = ["brightness", "contrast", "saturation", "warm", "vignette", "fadeIn", "fadeOut"];
async function setSlider(k: string, x: number, f: HTMLElement, live = false) {
  const p = cur!, who = (f.closest("[data-person]") as HTMLElement | null)?.dataset.person, out = f.closest("label")?.querySelector("output"); if (out) out.textContent = SHOW[k](x);
  if (who) { if (!live) await save(id => api.dub.character(id, who, { [k]: x })); return; }
  if (LOOK.includes(k)) return void (live ? show({ ...p, look: { ...p.look, [k]: x } }) : await patch({ look: { [k]: x } }));
  if (k === "size" || k === "y") { showSample(); return void (live ? show({ ...p, subs: { ...p.subs, [k]: x } }) : await patch({ subs: { [k]: x } })); }
  if (k === "original" || k === "voice") return void (live ? show({ ...p, sound: { ...p.sound, [k]: x } }) : await patch({ sound: { [k]: x } }));
  if (p.logo) { const y = { [k === "lsize" ? "size" : "opacity"]: x }; if (live) show({ ...p, logo: { ...p.logo, ...y } }); else await patch({ logo: y }); }
}
/** Goes to the same field of the next line (Enter), the way subtitles are written. */
function nextField(f: HTMLElement, by: 1 | -1) {
  const l = lineOf(f), list = shown(), to = l && list[list.indexOf(l) + by], k = f.dataset.f; f.blur();
  if (to) { const x = rows.get(to.id)?.el.querySelector<HTMLElement>(`[data-f="${k}"]`); x?.focus(); x?.scrollIntoView({ block: "nearest" }); }
}

export async function initDub() {
  st = await api.dub.state();
  for (const r of st.running) busy.set(r.id, r);
  document.querySelector("#dubLooks")!.innerHTML = LOOKS.map(l => `<filter id="look-${l.id}" color-interpolation-filters="sRGB"><feColorMatrix type="matrix" values="${lookMatrix({ ...DEFAULT_LOOK, id: l.id }).join(" ")}"/></filter>`).join("");
  initPlayer({ time: follow, state: () => { drawBar(); }, pick: id => { select(id); rows.get(id)?.el.scrollIntoView({ block: "nearest" }); }, error: e => fail(title(), e) });
  tab.addEventListener("click", e => {
    const b = (e.target as HTMLElement).closest<HTMLButtonElement>("[data-d]"); if (!b || b.disabled) return;
    const l = lineOf(b), d = b.dataset.d!; if (l && LINE[d]) { select(l.id); void LINE[d](l, b); } else void ACTS[d]?.(b.dataset.id ?? "", b);
  });
  tab.addEventListener("change", e => void changed(e.target as HTMLInputElement));
  tab.addEventListener("input", e => { const f = e.target as HTMLInputElement; if (f.dataset.s) void setSlider(f.dataset.s, Number(f.value), f, true); else if (f.id === "dFind") { find = f.value.trim(); drawTools(); drawLines(); } });
  tab.addEventListener("focusin", e => { const l = lineOf(e.target as HTMLElement); if (l && (e.target as HTMLElement).dataset.f && l.id !== sel) select(l.id, true); });
  document.addEventListener("keydown", e => {
    if (!tab.classList.contains("active") || document.querySelector(".modal-back, .menu")) return;
    const f = e.target as HTMLInputElement, typing = /^(TEXTAREA|SELECT)$/.test(f.tagName) || (f.tagName === "INPUT" && !/^(checkbox|radio|range|color)$/.test(f.type));
    if ((e.key === "Enter" || e.key === " ") && /^(rec|hdrop)$/.test(f.classList?.[0] ?? "")) { e.preventDefault(); return f.click(); }
    if (typing) { if (e.key === "Enter" && !e.isComposing && f.dataset?.f) { e.preventDefault(); if (cmd(e)) { const l = lineOf(f); f.blur(); if (l) setTimeout(() => { const x = cur?.lines.find(y => y.id === l.id); if (x) void makeOne(x); }, 150); } else nextField(f, e.shiftKey ? -1 : 1); } else if (e.key === "Enter") f.blur(); return; }
    if (!cur) return;
    const i = shown().findIndex(l => l.id === sel), go = (n: number) => { const l = shown()[n]; if (l) { select(l.id, true); rows.get(l.id)?.el.scrollIntoView({ block: "nearest" }); } }, k = e.key.toLowerCase();
    const keys: Record<string, () => unknown> = { " ": () => (playing() ? pause() : play()), arrowleft: () => seek(now() - (e.shiftKey ? 5 : 1)), arrowright: () => seek(now() + (e.shiftKey ? 5 : 1)), arrowup: () => go(i - 1), arrowdown: () => go(i + 1), home: () => seek(0), end: () => seek(cur!.media.duration), delete: () => removeLines(marked.size ? picked() : []) };
    if (MAC) keys.backspace = keys.delete;          // the delete key of a Mac
    if (cmd(e) && k === "z") { e.preventDefault(); void (e.shiftKey ? cur.canRedo && ACTS.redo("", null!) : cur.canUndo && ACTS.undo("", null!)); }
    else if (cmd(e) && k === "y") { e.preventDefault(); if (cur.canRedo) void ACTS.redo("", null!); }
    else if (!e.ctrlKey && !e.metaKey && !e.altKey && keys[k] && !(f.tagName === "INPUT" && f.type === "range" && k.startsWith("arrow"))) { e.preventDefault(); void keys[k](); }
  });
  dropFiles(tab, [...VIDEO_EXT, "srt", "vtt", ...VIDEO_IMAGE_EXT, ...AUDIO_EXT], ([f]) => {
    const x = f.split(".").pop()!.toLowerCase();
    if (VIDEO_EXT.includes(x)) return void newProject(f);
    if (!cur) return void toast(t("Drop a video first."), "warn");
    if (/^(srt|vtt)$/.test(x)) void importSubs(f);
    else if (VIDEO_IMAGE_EXT.includes(x)) { side = "logo"; void save(id => api.dub.logo(id, f)); }
    else if (sel) void save(id => api.dub.voiceFile(id, sel, f));
  }, t("a video"));
  api.dub.onProject(p => { if (p.id === cur?.id && p.updatedAt >= cur.updatedAt) { cur = p; times = new Map(plan(p).map(x => [x.id, x])); soon(); } });
  api.dub.onProgress(p => { const was = busy.has(p.id); if (p.stage) busy.set(p.id, p); else if (jobs.has(p.id)) return; else busy.delete(p.id); if (p.id === cur?.id) { if (was === !!p.stage) drawHead(); else soon(); } else if (!cur && tab.classList.contains("active")) void drawStart(); });
  api.dub.onModel(p => { if (load && p.id === load.id) { load.share = p.what === "download" ? p.share : 1; if (cur) drawHead(); } });
  window.addEventListener("settings-saved", () => void reload());
  window.addEventListener("lang", () => { for (const r of rows.values()) r.html = "?"; drawBar(); if (cur) draw(); else void drawStart(); });
  $("dVideo").addEventListener("loadeddata", () => { if (cur && side === "look") samples(); });
  drawBar(); await drawStart();
}
