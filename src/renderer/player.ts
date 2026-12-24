// Players (<video>, <audio>) and files that this window cannot show, for example HEVC videos of an iPhone on a PC without HEVC.
// One place for all pages: it sees when a player has a problem, asks the main process for a small copy, and puts that into the player.
import type { Api } from "../preload/preload";
import type { PlayerProblem } from "../shared/types";
import { words } from "./i18n";
import { errMsg, fileUrl } from "./ui";

const api = (window as unknown as { api: Api }).api;
const same = (file: string) => file.replace(/\\/g, "/");                     // C:\a.mp4 and C:/a.mp4 are one file
const copies = new Map<string, string>();                                    // file -> its small copy
const texts = new Map<string, { text: string; sound: boolean }>();           // file -> what its players say until the copy is ready
const asked = new WeakMap<HTMLMediaElement, string>();                       // missing sound: asked once for each file in a player
const ready: (() => void)[] = [];

/** Link for a player: the small copy if this window needs one, else the file itself. */
export const playUrl = (file?: string | null) => (file ? fileUrl(copies.get(same(file)) ?? file) : "");
/** `f` runs each time a player got a copy. */
export const onCopy = (f: () => void) => void ready.push(f);
/** For players that are not on the page (the music on the timeline). */
export function watchPlayer<T extends HTMLMediaElement>(el: T): T { el.addEventListener("error", () => void repair(el, "error")); return el; }

function fileOf(url: string): string {
  const u = new URL(url), p = decodeURIComponent(u.pathname);
  return u.host ? `//${u.host}${p}` : /^\/[A-Za-z]:/.test(p) ? p.slice(1) : p;
}

/** The note on (or under) a player. */
function note(el: HTMLMediaElement) {
  const next = el.nextElementSibling, old = next?.classList.contains("pvnote") ? next : null, say = el.src.startsWith("file:") ? texts.get(same(fileOf(el.src))) : undefined;
  if (!say) { old?.remove(); return; }
  const n = old ?? document.createElement("div");
  n.className = `pvnote${say.sound ? " sound" : ""}`; n.textContent = say.text;
  if (!old) el.after(n);
}
const notes = () => document.querySelectorAll<HTMLMediaElement>("video, audio").forEach(note);

api.preview.onProgress(p => {
  const k = same(p.file);
  if (p.copy) copies.set(k, p.copy);
  if (copies.has(k) || p.failed) texts.delete(k);
  else {
    const what = p.kind === "picture" ? `${words("This PC")} cannot show ${p.name ? `${p.name} videos` : "this kind of video"} here` : `The preview cannot play ${p.name ? `${p.name} sound` : "this kind of sound"}`;
    texts.set(k, { sound: p.kind === "sound", text: `${what}. Making a small copy for the preview: ${p.pct} %. Exports use your original file.` });
  }
  notes();
});

async function repair(el: HTMLMediaElement, problem: PlayerProblem) {
  const url = el.src;
  if (!url.startsWith("file:")) return;
  const file = fileOf(url), k = same(file);
  if ([...copies.values()].some(c => same(c) === k)) return;                 // it plays the copy already
  let copy = copies.get(k);
  if (!copy) {
    try { copy = (await api.preview.get(file, problem)) ?? undefined; texts.delete(k); }
    catch (e) { texts.set(k, { sound: false, text: errMsg(e) }); }
    if (copy) { copies.set(k, copy); for (const f of ready) f(); }
    notes();
  }
  if (!copy || el.src !== url) return;                                       // or the player shows another file by now
  const at = el.currentTime, on = !el.paused && !el.ended;
  el.addEventListener("loadedmetadata", () => { if (at) el.currentTime = at; if (on) void el.play().catch(() => undefined); }, { once: true });
  el.src = fileUrl(copy);
}

const player = (f: (el: HTMLMediaElement) => void) => (e: Event) => { if (e.target instanceof HTMLMediaElement) f(e.target); };
document.addEventListener("loadstart", player(note), true);
document.addEventListener("error", player(el => void repair(el, "error")), true);
// no error, but only the sound of the video plays
document.addEventListener("loadedmetadata", player(el => { if (el instanceof HTMLVideoElement && !el.videoWidth) void repair(el, "no-picture"); }), true);
// the picture plays, but after a second there was still no sound
document.addEventListener("timeupdate", player(el => {
  if (el.paused || el.muted || asked.get(el) === el.src || (el as { webkitAudioDecodedByteCount?: number }).webkitAudioDecodedByteCount !== 0) return;
  let sec = 0; for (let i = 0; i < el.played.length; i++) sec += el.played.end(i) - el.played.start(i);
  if (sec < 1) return;
  asked.set(el, el.src); void repair(el, "no-sound");
}), true);
