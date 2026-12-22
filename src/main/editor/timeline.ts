// Timeline maths and edit operations. All operations change the project in place and validate their input,
// so the UI and the Claude assistant share exactly the same rules.
import { NO_ADJUST, TRANSITIONS, FILTERS, type AudioClip, type Clip, type EditProject, type MediaItem, type TextItem, type TransitionType } from "../../shared/editor";

// works in Node (main process) and in the browser (preview player)
export const uid = (p = "") => p + Array.from(globalThis.crypto.getRandomValues(new Uint8Array(4)), b => b.toString(16).padStart(2, "0")).join("");
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const r3 = (x: number) => Math.round(x * 1000) / 1000;
export const IMAGE_DEFAULT = 4;

export class EditError extends Error {}

export function media(p: EditProject, id: string): MediaItem {
  const m = p.media.find(x => x.id === id);
  if (!m) throw new EditError(`No media with id ${id}`);
  return m;
}
export function clip(p: EditProject, id: string): Clip {
  const c = p.clips.find(x => x.id === id);
  if (!c) throw new EditError(`No clip with id ${id}`);
  return c;
}

/** Length of a clip on the timeline (before transitions overlap it). */
export function clipLen(c: Clip): number { return Math.max(0.04, (c.out - c.in) / c.speed); }

export interface Placed { clip: Clip; index: number; start: number; end: number; len: number; transIn: number; transOut: number }

/** Clip positions on the timeline. A transition overlaps the end of one clip with the start of the next. */
export function layout(p: EditProject): Placed[] {
  const out: Placed[] = [];
  let t = 0, prevT = 0;
  p.clips.forEach((c, i) => {
    const len = clipLen(c);
    const next = p.clips[i + 1];
    const T = next && c.transition ? transitionLen(c, next) : 0;
    out.push({ clip: c, index: i, start: r3(t), end: r3(t + len), len, transIn: prevT, transOut: T });
    t += len - T; prevT = T;
  });
  return out;
}

export function transitionLen(a: Clip, b: Clip): number {
  if (!a.transition) return 0;
  return r3(clamp(a.transition.duration, 0.1, Math.min(clipLen(a), clipLen(b)) / 2 - 0.02));
}

export function duration(p: EditProject): number {
  const l = layout(p);
  const v = l.length ? l[l.length - 1].end : 0;
  const a = Math.max(0, ...p.audio.map(x => x.start + (x.out - x.in)));
  const t = Math.max(0, ...p.texts.map(x => x.end));
  return r3(Math.max(v, l.length ? 0 : Math.max(a, t)));
}

/** Which clip is under timeline time t, and the source time there. */
export function at(p: EditProject, t: number): { placed: Placed; source: number } | null {
  const l = layout(p);
  const pl = l.find((x, i) => t >= x.start && (t < x.end - x.transOut || i === l.length - 1) && t <= x.end) ?? null;
  if (!pl) return null;
  const local = (t - pl.start) * pl.clip.speed;
  return { placed: pl, source: pl.clip.reverse ? pl.clip.out - local : pl.clip.in + local };
}

export function newClip(m: MediaItem, o: Partial<Clip> = {}): Clip {
  const out = m.kind === "image" ? IMAGE_DEFAULT : m.duration;
  return {
    id: uid("c"), mediaId: m.id, in: 0, out, speed: 1, volume: 1, muted: false, reverse: false,
    fit: "fit-blur", zoom: m.kind === "image" ? "in" : "none", rotate: 0, flipH: false, filter: "none",
    adjust: { ...NO_ADJUST }, fadeIn: 0, fadeOut: 0, ...o,
  };
}

// ------------------------------------------------------------ clips
export function addClip(p: EditProject, mediaId: string, index?: number, o: Partial<Clip> = {}): Clip {
  const m = media(p, mediaId);
  if (m.kind === "audio") throw new EditError("Audio goes on the audio track: use add_audio.");
  const c = newClip(m, o);
  validateClip(c, m);
  p.clips.splice(index === undefined ? p.clips.length : clamp(Math.round(index), 0, p.clips.length), 0, c);
  return c;
}

export function updateClip(p: EditProject, id: string, patch: Partial<Clip>): Clip {
  const c = clip(p, id);
  const { id: _i, mediaId: _m, ...rest } = patch as Clip;
  void _i; void _m;
  const next: Clip = { ...structuredClone(c), ...structuredClone(rest) };   // validate a copy: a rejected edit changes nothing
  if (patch.adjust) next.adjust = { ...NO_ADJUST, ...c.adjust, ...patch.adjust };
  validateClip(next, media(p, c.mediaId));
  return Object.assign(c, next);
}

function validateClip(c: Clip, m: MediaItem) {
  const max = m.kind === "image" ? 3600 : m.duration;
  c.in = r3(clamp(c.in, 0, Math.max(0, max - 0.05)));
  c.out = r3(clamp(c.out, c.in + 0.05, max));
  c.speed = clamp(Number(c.speed) || 1, 0.25, 4);
  c.volume = clamp(Number(c.volume), 0, 2);
  c.fadeIn = clamp(c.fadeIn, 0, clipLen(c) / 2);
  c.fadeOut = clamp(c.fadeOut, 0, clipLen(c) / 2);
  if (![0, 90, 180, 270].includes(c.rotate)) c.rotate = 0;
  if (!FILTERS.includes(c.filter)) c.filter = "none";
  c.adjust.brightness = clamp(c.adjust.brightness, -0.5, 0.5);
  c.adjust.contrast = clamp(c.adjust.contrast, 0.5, 2);
  c.adjust.saturation = clamp(c.adjust.saturation, 0, 3);
  c.adjust.temperature = clamp(c.adjust.temperature, -1, 1);
  if (c.transition) {
    if (!TRANSITIONS.includes(c.transition.type)) throw new EditError(`Unknown transition ${c.transition.type}. Use one of: ${TRANSITIONS.join(", ")}`);
    c.transition.duration = clamp(c.transition.duration, 0.1, 3);
  }
}

/** Splits the clip under timeline time t into two clips. Returns the new right-hand clip. */
export function splitAt(p: EditProject, t: number): Clip {
  const hit = at(p, t);
  if (!hit) throw new EditError(`Nothing on the timeline at ${t.toFixed(2)} s`);
  const c = hit.placed.clip, s = hit.source;
  if (Math.abs(s - c.in) < 0.05 || Math.abs(c.out - s) < 0.05) throw new EditError("Too close to the clip edge to split.");
  const right: Clip = { ...structuredClone(c), id: uid("c") };
  if (c.reverse) { right.out = r3(s); c.in = r3(s); } else { c.out = r3(s); right.in = r3(s); }
  right.fadeIn = 0; c.fadeOut = 0;
  right.transition = c.transition; c.transition = undefined;
  p.clips.splice(hit.placed.index + 1, 0, right);
  return right;
}

export function trimClip(p: EditProject, id: string, inS?: number, outS?: number): Clip {
  return updateClip(p, id, { ...(inS !== undefined ? { in: inS } : {}), ...(outS !== undefined ? { out: outS } : {}) });
}

export function deleteClips(p: EditProject, ids: string[]): number {
  const before = p.clips.length;
  p.clips = p.clips.filter(c => !ids.includes(c.id));
  return before - p.clips.length;
}

export function moveClip(p: EditProject, id: string, toIndex: number): void {
  const i = p.clips.findIndex(c => c.id === id);
  if (i < 0) throw new EditError(`No clip with id ${id}`);
  const [c] = p.clips.splice(i, 1);
  p.clips.splice(clamp(Math.round(toIndex), 0, p.clips.length), 0, c);
}

export function duplicateClip(p: EditProject, id: string): Clip {
  const i = p.clips.findIndex(c => c.id === id);
  if (i < 0) throw new EditError(`No clip with id ${id}`);
  const c = { ...structuredClone(p.clips[i]), id: uid("c") };
  p.clips.splice(i + 1, 0, c);
  return c;
}

export function setTransition(p: EditProject, id: string, type: TransitionType | "none", dur = 0.5): void {
  const c = clip(p, id);
  c.transition = type === "none" ? undefined : { type, duration: dur };
  validateClip(c, media(p, c.mediaId));
}

/** Cuts time ranges out of the timeline (e.g. silences). Text items are moved/trimmed to stay in place. */
export function removeRanges(p: EditProject, ranges: { start: number; end: number }[]): number {
  const rs = ranges.filter(r => r.end - r.start > 0.04).sort((a, b) => b.start - a.start);   // from the end, so times stay valid
  let removed = 0;
  for (const r of rs) {
    const total = duration(p);
    const s = clamp(r.start, 0, total), e = clamp(r.end, 0, total);
    if (e - s < 0.04) continue;
    // transitions make overlap maths messy: drop the ones touching this range
    for (const pl of layout(p)) if (pl.end > s && pl.start < e) pl.clip.transition = undefined;
    try { if (e < duration(p) - 0.05) splitAt(p, e); } catch { /* at an edge */ }
    try { if (s > 0.05) splitAt(p, s); } catch { /* at an edge */ }
    const inside = layout(p).filter(pl => pl.start >= s - 0.03 && pl.end <= e + 0.03).map(pl => pl.clip.id);
    deleteClips(p, inside);
    const cut = e - s;
    p.texts = p.texts.flatMap(tx => {
      if (tx.end <= s) return [tx];
      if (tx.start >= e) return [{ ...tx, start: r3(tx.start - cut), end: r3(tx.end - cut) }];
      const ns = tx.start < s ? tx.start : s, ne = tx.end > e ? tx.end - cut : s;
      return ne - ns > 0.2 ? [{ ...tx, start: r3(ns), end: r3(ne) }] : [];
    });
    removed += cut;
  }
  return r3(removed);
}

// ------------------------------------------------------------ text
export function addText(p: EditProject, t: Partial<TextItem> & { text: string; start: number; end: number }): TextItem {
  const item: TextItem = {
    id: uid("t"), x: 0.5, y: 0.8, size: 5.5, font: "Montserrat ExtraBold", color: "#FFFFFF", outline: "#000000", outlineWidth: 3,
    box: false, boxColor: "#000000", bold: false, italic: false, anim: "pop", kind: "text", ...t,
  };
  validateText(item);
  p.texts.push(item);
  p.texts.sort((a, b) => a.start - b.start);
  return item;
}
export function updateText(p: EditProject, id: string, patch: Partial<TextItem>): TextItem {
  const t = p.texts.find(x => x.id === id);
  if (!t) throw new EditError(`No text with id ${id}`);
  Object.assign(t, { ...patch, id: t.id });
  validateText(t);
  return t;
}
export function deleteTexts(p: EditProject, ids: string[]): number {
  const n = p.texts.length; p.texts = p.texts.filter(t => !ids.includes(t.id)); return n - p.texts.length;
}
function validateText(t: TextItem) {
  t.start = r3(Math.max(0, t.start)); t.end = r3(Math.max(t.start + 0.2, t.end));
  t.x = clamp(t.x, 0, 1); t.y = clamp(t.y, 0, 1); t.size = clamp(t.size, 1.5, 25); t.outlineWidth = clamp(t.outlineWidth, 0, 12);
  if (!["Montserrat ExtraBold", "Montserrat Bold", "Anton"].includes(t.font)) t.font = "Montserrat ExtraBold";
  for (const k of ["color", "outline", "boxColor"] as const) if (!/^#[0-9a-f]{6}$/i.test(t[k])) t[k] = k === "color" ? "#FFFFFF" : "#000000";
}

// ------------------------------------------------------------ audio
export function addAudio(p: EditProject, mediaId: string, start = 0, o: Partial<AudioClip> = {}): AudioClip {
  const m = media(p, mediaId);
  if (!m.duration) throw new EditError("This media has no sound.");
  const a: AudioClip = { id: uid("a"), mediaId, start, in: 0, out: m.duration, volume: 1, fadeIn: 0, fadeOut: 2, duck: false, role: "music", ...o };
  validateAudio(a, m);
  p.audio.push(a);
  return a;
}
export function updateAudio(p: EditProject, id: string, patch: Partial<AudioClip>): AudioClip {
  const a = p.audio.find(x => x.id === id);
  if (!a) throw new EditError(`No audio with id ${id}`);
  Object.assign(a, { ...patch, id: a.id, mediaId: a.mediaId });
  validateAudio(a, media(p, a.mediaId));
  return a;
}
export function deleteAudio(p: EditProject, ids: string[]): number {
  const n = p.audio.length; p.audio = p.audio.filter(a => !ids.includes(a.id)); return n - p.audio.length;
}
function validateAudio(a: AudioClip, m: MediaItem) {
  a.start = r3(Math.max(0, a.start)); a.in = r3(clamp(a.in, 0, m.duration - 0.05)); a.out = r3(clamp(a.out, a.in + 0.05, m.duration));
  a.volume = clamp(a.volume, 0, 2); a.fadeIn = clamp(a.fadeIn, 0, 10); a.fadeOut = clamp(a.fadeOut, 0, 10);
}

/** Makes the music fit the video: trims the last music clip to end with the video (with a fade). */
export function fitMusicToVideo(p: EditProject): void {
  const d = duration(p);
  for (const a of p.audio.filter(x => x.role === "music")) {
    if (a.start + (a.out - a.in) > d) { a.out = r3(a.in + Math.max(0.1, d - a.start)); a.fadeOut = Math.max(a.fadeOut, 2); }
  }
}

/** Short text description of the timeline for the assistant and logs. */
export function summary(p: EditProject): object {
  const l = layout(p);
  return {
    canvas: p.canvas, duration: duration(p),
    media: p.media.map(m => ({ id: m.id, name: m.name, kind: m.kind, duration: r3(m.duration), size: m.width ? `${m.width}x${m.height}` : undefined, hasAudio: m.hasAudio })),
    clips: l.map(pl => {
      const c = pl.clip;
      return { id: c.id, index: pl.index, media: c.mediaId, timeline: [pl.start, pl.end], source: [c.in, c.out], speed: c.speed,
        ...(c.muted ? { muted: true } : c.volume !== 1 ? { volume: c.volume } : {}), ...(c.reverse ? { reverse: true } : {}),
        fit: c.fit, ...(c.zoom !== "none" ? { zoom: c.zoom } : {}), ...(c.filter !== "none" ? { filter: c.filter } : {}),
        ...(c.transition ? { transition: c.transition } : {}), ...(c.fadeIn || c.fadeOut ? { fade: [c.fadeIn, c.fadeOut] } : {}) };
    }),
    texts: p.texts.map(t => ({ id: t.id, text: t.text, time: [t.start, t.end], pos: [t.x, t.y], size: t.size, anim: t.anim, kind: t.kind })),
    audio: p.audio.map(a => ({ id: a.id, media: a.mediaId, start: a.start, source: [a.in, a.out], volume: a.volume, role: a.role, duck: a.duck })),
    master: p.master,
  };
}
