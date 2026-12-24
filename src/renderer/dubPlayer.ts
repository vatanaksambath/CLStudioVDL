// Player of the Dubbing page: the video with its new voices, old sound, subtitles, colours and logo, the way the finished video will be.
// The video is the clock. The sounds follow it and go through one mixer, so they are as loud against each other as in the export.
import type { Api } from "../preload/preload";
import { DUCK, lookMatrix, oldGain, plan, QUIET, vignetteLight, vignetteOf, type DubView, type Planned } from "../shared/dub";
import { playUrl } from "./player";
import { $, esc, fileUrl, icon, redraw } from "./ui";
import { t } from "./i18n";

const api = (window as unknown as { api: Api }).api;
interface Sound { key: string; file: string; at: number; seconds: number }
interface Slot { el: HTMLAudioElement; line: string; key: string }
interface Hooks { time(at: number, playing: boolean): void; state(): void; pick(line: string): void; error(e: unknown): void }

let v: DubView | null = null, times: Planned[] = [], hook: Hooks;
const sounds = new Map<string, Sound>(), bad = new Set<string>();           // finished voices by line; voices that cannot be made ready
let turn = 0, wants = false, until = Infinity, old = false, onlyOld = false, painted = -1, subKey = "", sample = 0;
const video = $<HTMLVideoElement>("dVideo"), music = new Audio(), slots: Slot[] = Array.from({ length: 6 }, () => ({ el: new Audio(), line: "", key: "" }));
export const clock = (x: number, digits = 1): string => { const p = 10 ** digits, s = Math.round(Math.max(0, x) * p) / p; return `${Math.floor(s / 60)}:${(s % 60).toFixed(digits).padStart(digits ? 3 + digits : 2, "0")}`; };

// ------------------------------------------------------------ mixer
type Way = "video" | "music" | "voice" | "all";
let ctx: AudioContext | null = null, ways: Record<Way, GainNode>, set: Partial<Record<Way, number>> = {}, loud = Number(localStorage.getItem("dubVolume") ?? 1);
function mixer(): AudioContext {
  if (ctx) return ctx;
  const c = (ctx = new AudioContext()), limit = c.createDynamicsCompressor(), g = () => { const x = c.createGain(); x.gain.value = 0; return x; };
  limit.threshold.value = -4; limit.knee.value = 0; limit.ratio.value = 20; limit.attack.value = 0.003; limit.release.value = 0.1;
  ways = { video: g(), music: g(), voice: g(), all: g() }; set = {};
  c.createMediaElementSource(video).connect(ways.video); c.createMediaElementSource(music).connect(ways.music);
  for (const s of slots) c.createMediaElementSource(s.el).connect(ways.voice);
  for (const w of ["video", "music", "voice"] as const) ways[w].connect(ways.all);
  ways.all.connect(limit).connect(c.destination);
  return c;
}
const level = (w: Way, x: number) => { if (ctx && set[w] !== x) { set[w] = x; ways[w].gain.setTargetAtTime(x, ctx.currentTime, 0.05); } };
/** How loud everything is at this moment: the same rules as in the finished video. */
function mix(at: number) {
  const s = v!.sound, was = old || onlyOld, clean = s.mode === "music" && !!v!.music, mode = s.mode === "music" && !clean ? "duck" : s.mode;       // the voices are not taken out yet: the old sound becomes quiet instead
  const talk = times.some(x => !x.guess && at > x.at - 0.1 && at < x.at + x.seconds) || (mode === "duck" && v!.lines.some(l => at > l.start - 0.1 && at < l.end));
  const base = 10 ** (oldGain(s.mode, v!.split) / 20) * s.original * (mode === "quiet" ? QUIET : mode === "off" ? 0 : talk ? DUCK[mode] : 1), l = v!.look, T = v!.media.duration;
  const fade = Math.max(0, Math.min(1, l.fadeIn ? at / l.fadeIn : 1, l.fadeOut ? (T - at) / l.fadeOut : 1));
  video.muted = !was && (clean || mode === "off");
  level("video", was ? 1 : clean ? 0 : base); level("music", was || !clean ? 0 : base); level("voice", was ? 0 : s.voice);
  level("all", loud * (was ? 0.8 : 1.22 * fade));
  return { voices: !was, music: !was && clean };
}

// ------------------------------------------------------------ voices
/** A finished voice is still right as long as this stays the same. */
function keyOf(line: string): string {
  const l = v?.lines.find(x => x.id === line), c = v?.characters.find(x => x.id === l?.speaker), x = times.find(y => y.id === line);
  return l?.voice && x ? [l.voice.file, x.at, x.tempo, c?.pitch, c?.speed, c?.volume, c?.effect].join("|") : "";
}
const lacks = (a: number, b: number) => times.filter(x => !x.guess && x.at < b && x.at + x.seconds > a && !sounds.has(x.id) && !bad.has(keyOf(x.id)));
let asking: Promise<void> | null = null;
function getSounds(list: Planned[]): Promise<void> {
  return (asking ??= (async () => {
    const id = v!.id, keys = new Map(list.map(x => [x.id, keyOf(x.id)]));
    try { for (const s of await api.dub.sounds(id, [...keys.keys()])) if (v?.id === id && keyOf(s.id) === keys.get(s.id)) sounds.set(s.id, { key: keys.get(s.id)!, file: s.file, at: s.at, seconds: s.seconds }); }
    catch (e) { hook.error(e); }
    finally { if (v?.id === id) for (const [line, k] of keys) if (!sounds.has(line) && keyOf(line) === k) bad.add(k); asking = null; }
  })());
}
const free = (s: Slot) => { s.el.pause(); s.line = s.key = ""; };
const follow = (el: HTMLMediaElement, on: boolean, place: number, off: number) => {
  if (!on) { if (!el.paused) el.pause(); return; }
  if (el.paused) { el.currentTime = place; void el.play().catch(() => undefined); } else if (Math.abs(el.currentTime - place) > off) el.currentTime = place;
};
function sync(at: number) {
  const on = wants && !video.paused && !video.seeking, use = mix(at);
  follow(music, on && use.music && at < (music.duration || 0) - 0.05, at, 0.1);
  const near = times.filter(x => sounds.has(x.id) && x.at + x.seconds + 3 > at && x.at < at + 12).slice(0, slots.length).map(x => x.id);
  for (const line of near) {
    if (slots.some(s => s.line === line)) continue;
    const s = slots.find(x => !x.line || !near.includes(x.line)); if (!s) break;
    const x = sounds.get(line)!; free(s); s.line = line; s.key = x.key; s.el.src = fileUrl(x.file);
  }
  for (const s of slots) {
    const x = sounds.get(s.line), len = s.el.duration || x?.seconds || 0;
    follow(s.el, on && use.voices && !!x && at >= x.at && at < x.at + len - 0.03, x ? at - x.at : 0, 0.14);
  }
}

// ------------------------------------------------------------ play
export const playing = () => wants;
export const now = () => video.currentTime;
export function seek(at: number) { if (v && !v.missing) { video.currentTime = Math.max(0, Math.min(v.media.duration - 0.04, at)); painted = -1; } }
export function pause() { turn++; wants = false; until = Infinity; onlyOld = false; video.pause(); music.pause(); for (const s of slots) s.el.pause(); wait(false); hook?.state(); }
const wait = (on: boolean) => { $("dWait").hidden = !on; };
/** Voices that will be needed soon are made ready (pitch, speed, effect). */
async function ready(a: number, b: number, me: number) {
  while (!old && !onlyOld && me === turn) { const l = lacks(a, b); if (!l.length) break; wait(true); await getSounds(l.slice(0, 8)); }
  if (me === turn) wait(false);
}
/** `to`: stop there. `original`: this time with the sound of the video as it was. */
export async function play(o: { from?: number; to?: number; original?: boolean } = {}) {
  if (!v || v.missing) return;
  pause();
  const me = turn, c = mixer();
  void c.resume();
  onlyOld = !!o.original; until = o.to ?? Infinity; wants = true;
  if (o.from !== undefined) seek(o.from); else if (now() > v.media.duration - 0.1) seek(0);
  hook.state();
  await ready(now(), now() + 5, me);
  if (me === turn) await video.play().catch(() => undefined);
}
function tick() {
  requestAnimationFrame(tick);
  if (!v) return;
  if (!$("tab-dub").classList.contains("active")) { if (wants) pause(); return; }
  const at = now();
  if (wants && (video.ended || at >= until)) pause();
  if (wants && !video.paused && !old && !onlyOld) {
    const l = lacks(at, at + 15);
    if (l.some(x => x.at < at + 0.3)) { const me = turn; video.pause(); void ready(at, at + 3, me).then(() => { if (me === turn) void video.play().catch(() => undefined); }); }
    else if (l.length && !asking) void getSounds(l.slice(0, 6));
  }
  sync(at);
  if (at !== painted || sample) paint(at);
}

// ------------------------------------------------------------ picture
function paint(at: number) {
  painted = at;
  if (sample && performance.now() > sample) sample = 0;
  const T = v!.media.duration, l = v!.look;
  $("dTime").textContent = `${clock(at)} / ${clock(T, 0)}`;
  $("dHere").style.left = `${(at / T) * 100}%`;
  $("dFade").style.opacity = String(1 - Math.max(0, Math.min(1, l.fadeIn ? at / l.fadeIn : 1, l.fadeOut ? (T - at) / l.fadeOut : 1)));
  subtitle(at); hook.time(at, wants);
}
function subtitle(at: number) {
  const s = v!.subs, all = v!.captions, c = !s.on ? undefined : all.find(x => at >= x.start && at < x.end) ?? (sample ? all.find(x => x.end > at) ?? all[all.length - 1] : undefined);
  const key = c ? JSON.stringify([c, s]) : ""; if (key === subKey) return; subKey = key;
  const box = $("dSub"), rows = (r: string[], cls: string) => r.map(x => `<div class="${cls}"><span dir="auto">${esc(x)}</span></div>`).join("");
  box.className = `dsub${s.box ? " box" : ""}`; box.style.cssText = `--s:${s.size * (c?.scale ?? 1)};--s2:${s.size * 0.68};--e:${s.size};bottom:${100 - s.y}%;color:${s.color}`;
  box.innerHTML = c ? rows(c.rows, "") + rows(c.smallRows ?? [], "small") : "";
}
/** Shows a subtitle for a moment although nobody speaks here: while its size or place is changed. */
export function showSample() { sample = performance.now() + 2500; painted = -1; }

const css = (name: string) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();
/** The lines of the whole video as coloured blocks. */
function strip() {
  const c = $<HTMLCanvasElement>("dStrip").querySelector("canvas")!, w = c.clientWidth, h = c.clientHeight, k = devicePixelRatio || 1;
  if (!v || !w) return;
  c.width = Math.round(w * k); c.height = Math.round(h * k);
  const g = c.getContext("2d")!, T = v.media.duration, by = new Map(times.map(x => [x.id, x])), color = new Map(v.characters.map(x => [x.id, x.color])), red = css("--bad");
  g.scale(k, k);
  for (const l of v.lines) {
    const x = (l.start / T) * w, b = Math.max(2, ((l.end - l.start) / T) * w - 1);
    g.globalAlpha = l.state === "none" ? 0.32 : l.state === "old" ? 0.6 : 1; g.fillStyle = color.get(l.speaker) ?? "#888"; g.beginPath(); g.roundRect(x, 5, b, h - 10, 3); g.fill();
    if (by.get(l.id)?.fit === "long") { g.globalAlpha = 1; g.fillStyle = red; g.fillRect(x, h - 4, b, 3); }
  }
}
const PLAIN = "1,0,0,0,0,0,1,0,0,0,0,0,1,0,0,0,0,0,1,0";
/** Shows this project (again): after every change, and while a slider moves. */
export function show(next: DubView | null) {
  const other = next?.id !== v?.id || next?.video !== v?.video || next?.missing !== v?.missing;
  if (other) { if (v) pause(); sounds.clear(); bad.clear(); slots.forEach(free); }
  v = next; subKey = "?"; painted = -1;
  if (!v) { video.removeAttribute("src"); video.load(); music.removeAttribute("src"); music.dataset.of = ""; return; }
  times = plan(v);
  for (const [id, s] of sounds) if (s.key !== keyOf(id)) sounds.delete(id);
  for (const s of slots) if (s.line && sounds.get(s.line)?.key !== s.key) free(s);
  if (other) { if (v.missing) video.removeAttribute("src"); else video.src = playUrl(v.video); video.load(); }
  if (music.dataset.of !== (v.music ?? "")) { music.dataset.of = v.music ?? ""; if (v.music) music.src = fileUrl(v.music, true); else music.removeAttribute("src"); }
  const m = v.media, l = v.look, matrix = lookMatrix(l).join(), dark = vignetteOf(l), logo = $<HTMLImageElement>("dLogo");
  $("dFrame").style.setProperty("--ar", String(m.width / m.height || 16 / 9));
  document.querySelector("#dubLook feColorMatrix")!.setAttribute("values", matrix.replaceAll(",", " "));
  video.style.filter = matrix === PLAIN ? "" : "url(#dubLook)";
  $("dVig").style.background = dark ? `radial-gradient(circle farthest-corner at center, ${Array.from({ length: 11 }, (_, i) => `rgba(0,0,0,${(1 - vignetteLight(dark, i / 10)).toFixed(3)}) ${i * 10}%`).join(", ")})` : "none";
  logo.hidden = !v.logo;
  if (v.logo) { const u = fileUrl(v.logo.file); if (logo.getAttribute("src") !== u) logo.src = u; logo.style.cssText = `width:${v.logo.size}%;opacity:${v.logo.opacity};${v.logo.corner[0] === "t" ? "top" : "bottom"}:3.5cqmin;${v.logo.corner[1] === "l" ? "left" : "right"}:3.5cqmin`; }
  strip(); paint(now());
}
export function drawBar() {
  redraw($("dBar"), `<button class="icon ghost" data-p="start" title="${esc(t("To the start"))}">${icon("start")}</button><button class="icon primary" id="dPlay" data-p="play" title="${esc(t("Play / pause (Space)"))}">${icon(wants ? "pause" : "play")}</button>
    <span class="mono" id="dTime">${v ? `${clock(now())} / ${clock(v.media.duration, 0)}` : ""}</span><span class="grow"></span>
    <div class="seg"><button data-p="new" class="${old ? "" : "on"}">${esc(t("New voices"))}</button><button data-p="old" class="${old ? "on" : ""}">${esc(t("Original"))}</button></div>
    <span class="dvol" title="${esc(t("Loudness of this player"))}">${icon("volume")}<input type="range" id="dVol" min="0" max="1" step="0.05" value="${loud}" /></span>`);
}
/** `sound` = the original sound of the video, to compare. */
export function hear(original: boolean) { const on = wants, stop = until; if (old === original) return; pause(); old = original; hook.state(); if (on) void play({ to: stop }); }

export function initPlayer(h: Hooks) {
  hook = h; music.preload = "auto";
  const bar = $("dBar"), line = $("dStrip"), at = (e: PointerEvent) => { const r = line.getBoundingClientRect(); return Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)) * (v?.media.duration ?? 0); };
  bar.addEventListener("click", e => {
    const p = (e.target as HTMLElement).closest<HTMLElement>("[data-p]")?.dataset.p;
    if (p === "start") seek(0); else if (p === "play") { if (wants) pause(); else void play(); } else if (p) hear(p === "old");
  });
  bar.addEventListener("input", e => { if ((e.target as HTMLElement).id === "dVol") { loud = Number((e.target as HTMLInputElement).value); localStorage.setItem("dubVolume", String(loud)); } });
  line.addEventListener("pointerdown", e => { line.setPointerCapture(e.pointerId); const x = at(e), hit = v?.lines.find(l => x >= l.start && x < l.end); seek(x); if (hit) hook.pick(hit.id); });
  line.addEventListener("pointermove", e => { if (line.hasPointerCapture(e.pointerId)) seek(at(e)); });
  $("dFrame").addEventListener("click", e => { if (!(e.target as HTMLElement).closest("button")) { if (wants) pause(); else void play(); } });
  new ResizeObserver(strip).observe(line);
  requestAnimationFrame(tick);
}
