// 🎵 Music Video tab + 📮 Review & Post tab.
import type { Api } from "../preload/preload";
import { openEdit } from "./editor";
import type { Aspect, LyricLine, MusicProject, MusicRenderSettings, PostItem, Scene, SceneMedia } from "../shared/music";
import type { SafetyReport } from "../shared/grow";
import { projectFormats } from "../shared/music";
import { AUDIO_EXT, IMAGE_EXT, ask as askAny, askAbout, copyText, dropFiles, emptyState, errMsg, flash, icon, modal, redraw, showError, toast } from "./ui";

const api = (window as unknown as { api: Api }).api;
const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const esc = (s: string) => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!));
const inp = (id: string) => $<HTMLInputElement>(id);
const fileUrl = (p?: string, bust = true) => (p ? "file:///" + encodeURI(p.replace(/\\/g, "/").replace(/^\//, "")).replace(/#/g, "%23") + (bust ? `?v=${Date.now() % 1e7}` : "") : "");
const mmss = (t: number) => `${Math.floor(t / 60)}:${(t % 60).toFixed(1).padStart(4, "0")}`;
const parseT = (s: string) => { const m = /^(?:(\d+):)?(\d+(?:\.\d+)?)$/.exec(s.trim()); return m ? Number(m[1] ?? 0) * 60 + Number(m[2]) : NaN; };

let cur: MusicProject | null = null;
let settingsCache: Awaited<ReturnType<Api["getSettings"]>> | null = null;
let busy = false;
let lyr: LyricLine[] = [];
let view: 0 | 1 = 0;                 // which video shape the scene cards show
const ask = askAbout(() => cur?.id);
const media = (s: Scene, v: 0 | 1): SceneMedia => (v === 0 ? s : s.alt ?? { imageStatus: "todo", clipStatus: "todo" });

async function run<T>(label: string, fn: () => Promise<T>): Promise<T | undefined> {
  try { return await fn(); }
  catch (e) { showError(label, e); return undefined; }
}

// ------------------------------------------------------------ projects
async function refreshList(select?: string) {
  const list = await api.music.list();
  const sel = $<HTMLSelectElement>("mProject");
  sel.innerHTML = list.map(p => `<option value="${esc(p.id)}">${p.hasVideo ? "✅" : p.hasAudio ? "🎧" : "✍️"} ${esc(p.title)} · ${new Date(p.createdAt).toLocaleDateString()}</option>`).join("") || `<option value="">(no projects yet)</option>`;
  const id = select ?? cur?.id ?? list[0]?.id;
  if (id) { sel.value = id; await load(id); } else { cur = null; show(); }
}

/** open a project in the Music Video tab (used by Grow) */
export async function openMusic(id: string) {
  document.querySelector<HTMLButtonElement>('.tab[data-tab="music"]')!.click();
  await refreshList(id);
}
export const currentMusicId = () => cur?.id;

async function load(id: string) { cur = await api.music.get(id); lyr = cur.lyrics ? [...cur.lyrics] : []; show(); }

$("mProject").onchange = () => load(inp("mProject").value);
$("mNew").onclick = async () => {
  // Electron has no prompt(): create the project, then the user types the idea in step ①
  const p = await api.music.create("New song");
  inp("mIdea").value = ""; inp("mGenre").value = ""; inp("mMood").value = ""; inp("mVocal").value = "";
  await refreshList(p.id);
  ($<HTMLDetailsElement>("st1")).open = true;
  inp("mIdea").value = ""; inp("mIdea").focus();
};
$("mFolder").onclick = () => cur && api.openPath(cur.dir);
$("mDelete").onclick = async () => {
  if (!cur || !(await ask(`Delete "${cur.song?.title ?? cur.idea}"?`, "The project and all its files (pictures, clips, videos) are deleted from this computer.", { ok: "Delete", danger: true }))) return;
  await api.music.remove(cur.id); cur = null; await refreshList();
};
$("mStop").onclick = () => cur && api.music.cancel(cur.id);

api.music.onProgress(p => {
  if (!cur || p.id !== cur.id) return;
  busy = p.stage !== "idle";
  $<HTMLButtonElement>("mStop").disabled = !busy;
  $("mStage").textContent = busy ? `${p.stage}${p.total > 1 ? ` ${Math.round(p.done)}/${Math.round(p.total)}` : "…"}` : "";
  $("mBar").style.width = busy ? `${Math.max(3, Math.min(100, (100 * p.done) / Math.max(1, p.total)))}%` : "0";
  document.querySelectorAll<HTMLButtonElement>("#mBody button.primary, #mWrite, #mImgAll, #mAnimAll, #rDraft, #rFinal").forEach(b => (b.disabled = busy));
});
api.music.onProject(p => {
  if (!cur || p.id !== cur.id) return;
  const audioChanged = p.audio !== cur.audio || p.analysis?.bpm !== cur.analysis?.bpm;
  cur = p;
  if (p.lyrics && !tapping) lyr = [...p.lyrics];
  showScenes(); showSteps(); showOutputs();
  if (audioChanged) showAudio();
  if (!tapping) showLyrics();
});

function show() {
  $("mEmpty").hidden = !!cur; $("mBody").hidden = !cur; $("mStepper").hidden = !cur;
  if (!cur) {
    $("mEmpty").innerHTML = emptyState("music", "Make your first music video", "Write a song idea, make the song on Suno, drop the MP3 here and the app makes the pictures, animation, beat cuts and lyrics.",
      `<button class="primary lg" data-new>${icon("plus")} New music video</button>`);
    return;
  }
  showSong(); showAudio(); showLyrics(); showScenes(); showRender(); showOutputs(); showSteps();
}

// ------------------------------------------------------------ step bar (wizard)
function stepDone(p: MusicProject): boolean[] {
  return [!!p.song, !!p.audio, !!p.lyrics?.length && p.lyrics.some(l => l.start > 0), p.scenes.length > 0 && p.scenes.every(s => s.clipStatus === "done"), !!p.outputs.full];
}
function drawStepper() {
  if (!cur) return;
  const done = stepDone(cur), open = [1, 2, 3, 4, 5].find(i => ($<HTMLDetailsElement>(`st${i}`)).open);
  const next = done.findIndex(d => !d) + 1 || 5;
  document.querySelectorAll<HTMLElement>("#mStepper li").forEach(li => {
    const i = Number(li.dataset.st);
    li.classList.toggle("done", done[i - 1]); li.classList.toggle("cur", i === (open ?? next));
    li.querySelector(".n")!.innerHTML = done[i - 1] ? icon("check") : String(i);
  });
}
function goStep(i: number) {
  for (let k = 1; k <= 5; k++) ($<HTMLDetailsElement>(`st${k}`)).open = k === i;
  drawStepper();
  $(`st${i}`).scrollIntoView({ behavior: "smooth", block: "start" });
}
$("mStepper").addEventListener("click", e => { const li = (e.target as HTMLElement).closest<HTMLElement>("li[data-st]"); if (li) goStep(Number(li.dataset.st)); });
document.querySelectorAll<HTMLElement>("[data-next]").forEach(b => b.addEventListener("click", () => goStep(Number(b.dataset.next))));
for (let k = 1; k <= 5; k++) $(`st${k}`).addEventListener("toggle", drawStepper);

function showSteps() {
  if (!cur) return;
  const p = cur;
  $("st1s").textContent = p.song ? `✅ ${p.song.title}` : "";
  $("st2s").textContent = p.analysis ? `✅ ${mmss(p.analysis.duration)} · ${p.analysis.bpm} BPM` : "";
  $("st3s").textContent = p.lyrics?.length ? `✅ ${p.lyrics.length} lines` : "";
  const f = projectFormats(p);
  const count = (v: 0 | 1) => `${p.scenes.filter(s => media(s, v).imageStatus === "done").length} pictures · ${p.scenes.filter(s => media(s, v).clipStatus === "done").length} clips`;
  $("st4s").textContent = p.scenes.length ? `${p.scenes.length} scenes · ${f.length > 1 ? `${f[0]}: ${count(0)} · ${f[1]}: ${count(1)}` : count(0)} · ${p.shots.length} cuts` : "";
  $("st5s").textContent = p.outputs.full ? `✅ rendered${p.outputs.alt ? " (2 videos)" : ""}` : "";
  drawStepper();
}

// ------------------------------------------------------------ ① song
const DEFAULT_DNA = "young Southeast Asian woman, long loose dark hair, white ribbed crop tank top, frayed denim shorts, brown leather tool belt, work gloves, boots";
function showSong() {
  const p = cur!, s = p.song;
  inp("mIdea").value = p.idea;
  if (!inp("mDna").value) inp("mDna").value = s?.character.dna ?? DEFAULT_DNA;
  $("mSong").hidden = !s;
  if (!s) return;
  inp("mTitle").value = s.title; inp("mStyle").value = s.sunoStyle; inp("mExclude").value = s.sunoExclude;
  inp("mLyrics").value = s.lyrics; inp("mCaption").value = s.caption; inp("mTags").value = s.hashtags.join(" ");
  inp("mYtTitle").value = s.youtubeTitle; inp("mVisual").value = s.visualConcept;
  if (s.character.dna) inp("mDna").value = s.character.dna;
  updateLyricStats();
}
async function updateLyricStats() {
  const st = await api.music.lyricStats(inp("mLyrics").value);
  const ok = st.choruses >= 2 && st.estMinutes >= 2.3;
  $("mLyrStat").innerHTML = `${st.words} words · ${st.sections} parts · ${st.choruses} choruses · about <b>${st.estMinutes} min</b> ${ok ? "✅ full length" : "⚠️ too short for a full song"}`;
  $("mStyleN").textContent = `${inp("mStyle").value.length}/1000 characters`;
}
inp("mLyrics").addEventListener("input", updateLyricStats);
inp("mStyle").addEventListener("input", updateLyricStats);
api.music.sunoSteps().then(steps => ($("mSteps").innerHTML = steps.map(s => `<li>${esc(s)}</li>`).join("")));

$("mWrite").onclick = () => cur && run("Write song", async () => {
  if (!inp("mIdea").value.trim()) { toast("Write the song idea first (what the song is about).", "warn"); inp("mIdea").focus(); return; }
  await api.music.writeSong(cur!.id, { idea: inp("mIdea").value, genre: inp("mGenre").value, mood: inp("mMood").value, vocal: inp("mVocal").value,
    targetMinutes: Number(inp("mMin").value) || 3.5, characterDna: inp("mDna").value || undefined });
  await refreshList(cur!.id);
});
async function saveSong() {
  if (!cur?.song) return;
  await api.music.patch(cur!.id, { idea: inp("mIdea").value, song: { ...cur!.song!,
    title: inp("mTitle").value, sunoStyle: inp("mStyle").value, sunoExclude: inp("mExclude").value, lyrics: inp("mLyrics").value,
    caption: inp("mCaption").value, hashtags: inp("mTags").value.split(/\s+/).filter(Boolean), youtubeTitle: inp("mYtTitle").value,
    visualConcept: inp("mVisual").value, character: { ...cur!.song!.character, dna: inp("mDna").value } } });
  await refreshList(cur!.id);
}
$("mSaveSong").onclick = () => run("Save", async () => { await saveSong(); flash($("mSaveSong")); });
$("mSuno").onclick = () => api.openUrl("https://suno.com/create");
$("tab-music").addEventListener("click", e => {
  const b = (e.target as HTMLElement).closest<HTMLButtonElement>("button[data-copy]");
  if (b) void copyText(inp(b.dataset.copy!).value, b);
});
$("mCopyCap").onclick = () => copyText(`${inp("mCaption").value}\n\n${inp("mTags").value}`, $("mCopyCap"));

// ------------------------------------------------------------ ② audio
function showAudio() {
  const p = cur!;
  $("mAudioBox").hidden = !p.audio;
  if (!p.audio || !p.analysis) return;
  const a = $<HTMLAudioElement>("mAudio");
  const url = fileUrl(p.audio, false);
  if (a.dataset.src !== url) { a.src = url; a.dataset.src = url; }
  const short = p.analysis.duration < 100;
  $("mAudioInfo").innerHTML = `${mmss(p.analysis.duration)} · <b>${p.analysis.bpm} BPM</b> · ${p.analysis.beats.length} beats ${short ? '<span class="err">⚠️ short: use Suno Extend + Get Whole Song for the full song</span>' : "✅"}`;
  drawWave();
}
function drawWave() {
  const p = cur, c = $<HTMLCanvasElement>("mWave");
  if (!p?.analysis) return;
  const w = (c.width = c.clientWidth || 900), h = c.height, g = c.getContext("2d")!;
  const a = p.analysis, x = (t: number) => (t / a.duration) * w;
  g.clearRect(0, 0, w, h);
  for (const l of lyr) { g.fillStyle = l.section === "chorus" ? "rgba(255,200,60,.22)" : "rgba(90,169,255,.12)"; g.fillRect(x(l.start), 0, Math.max(1, x(l.end) - x(l.start)), h); }
  a.beats.forEach((b, i) => { const e = a.energy[i] ?? 0; g.fillStyle = "#3ccf8e"; g.fillRect(x(b), h - 6 - e * (h - 14), 1.5, e * (h - 14) + 2); });
  g.fillStyle = "#ffc83c"; for (const d of a.downbeats) g.fillRect(x(d), h - 4, 2, 4);
  for (const s of p.shots) { g.fillStyle = "rgba(255,255,255,.35)"; g.fillRect(x(s.start), 0, 1, 10); }
  const t = $<HTMLAudioElement>("mAudio").currentTime;
  g.fillStyle = "#ff6b6b"; g.fillRect(x(t), 0, 2, h);
}
$<HTMLCanvasElement>("mWave").onclick = e => {
  if (!cur?.analysis) return;
  const c = e.currentTarget as HTMLCanvasElement;
  $<HTMLAudioElement>("mAudio").currentTime = (e.offsetX / c.clientWidth) * cur.analysis.duration;
};
const importAudio = (file: string) => cur && run("Song file", async () => { await api.music.importAudio(cur!.id, file); await refreshList(cur!.id); ($<HTMLDetailsElement>("st3")).open = true; });
$("mPickAudio").onclick = async () => { const f = await api.pickAudio(); if (f) await importAudio(f); };
dropFiles($("mDrop"), AUDIO_EXT, p => void importAudio(p[0]), "a song file");
$("mHalf").onclick = () => cur && run("Tempo", () => api.music.retempo(cur!.id, 0.5));
$("mDouble").onclick = () => cur && run("Tempo", () => api.music.retempo(cur!.id, 2));

// ------------------------------------------------------------ ③ lyrics
let tapping = false, tapIdx = 0;
function showLyrics() {
  $("mLyrBody").innerHTML = lyr.map((l, i) => `
    <tr data-i="${i}" class="${tapping && i === tapIdx ? "cur" : ""}">
      <td><input class="t" data-k="start" value="${mmss(l.start)}" /></td>
      <td><input class="t" data-k="end" value="${mmss(l.end)}" /></td>
      <td><span class="sec ${l.section}">${l.section}</span></td>
      <td><input class="tx" data-k="text" value="${esc(l.text)}" /></td>
      <td><button data-play="${i}" title="Play from here">▶</button></td>
    </tr>`).join("") || `<tr><td colspan="5" class="muted">No timing yet.</td></tr>`;
  drawWave();
}
$("mLyrBody").addEventListener("change", e => {
  const t = e.target as HTMLInputElement, tr = t.closest("tr");
  if (!tr || !t.dataset.k) return;
  const l = lyr[Number(tr.dataset.i)];
  if (t.dataset.k === "text") l.text = t.value;
  else { const v = parseT(t.value); if (Number.isFinite(v)) (l as unknown as Record<string, number>)[t.dataset.k] = v; t.value = mmss((l as unknown as Record<string, number>)[t.dataset.k]); }
  drawWave();
});
$("mLyrBody").addEventListener("click", e => {
  const b = (e.target as HTMLElement).closest<HTMLButtonElement>("button[data-play]");
  if (!b) return;
  const a = $<HTMLAudioElement>("mAudio"); a.currentTime = lyr[Number(b.dataset.play)].start; void a.play();
});
$("mAlignAi").onclick = () => cur && run("Auto-time", async () => {
  if (cur!.song && inp("mLyrics").value !== cur!.song.lyrics) await saveSong();
  await api.music.syncLyrics(cur!.id, "ai", inp("mLyrics").value || undefined);
});
$("mAlignSpread").onclick = () => cur && run("Timing", () => api.music.syncLyrics(cur!.id, "spread", inp("mLyrics").value || undefined));
$("mLrcIn").onclick = async () => { const f = await api.pickLrc(); if (f && cur) await run("Import", () => api.music.importLrc(cur!.id, f)); };
$("mLrcOut").onclick = () => cur && run("Export", () => api.music.exportLrc(cur!.id));
$("mSaveLyr").onclick = () => cur && run("Save", async () => { await api.music.setLyrics(cur!.id, lyr); flash($("mSaveLyr")); });

$("mTap").onclick = () => {
  if (!cur?.audio || !lyr.length) return void toast("Load the song and time the lyrics once (Spread evenly) before tap-syncing.", "warn");
  tapping = true; tapIdx = 0; $("mTapHelp").hidden = false;
  const a = $<HTMLAudioElement>("mAudio");
  a.currentTime = Math.max(0, lyr[0].start - 3); void a.play();
  showLyrics();
};
document.addEventListener("keydown", e => {
  if (!tapping) return;
  const a = $<HTMLAudioElement>("mAudio");
  if (e.code === "Space") {
    e.preventDefault();
    const t = Math.round(a.currentTime * 100) / 100;
    const len = Math.max(1, lyr[tapIdx].end - lyr[tapIdx].start);
    lyr[tapIdx].start = t;
    lyr[tapIdx].end = t + len;
    if (tapIdx > 0) lyr[tapIdx - 1].end = Math.max(lyr[tapIdx - 1].start + 0.3, t - 0.05);
    tapIdx++;
    if (tapIdx >= lyr.length) stopTap(); else showLyrics();
  } else if (e.code === "Backspace") { e.preventDefault(); tapIdx = Math.max(0, tapIdx - 1); a.currentTime = Math.max(0, lyr[tapIdx].start - 2); showLyrics(); }
  else if (e.code === "Escape") stopTap();
});
function stopTap() {
  // no line may run into the next one
  lyr.forEach((l, i) => { const n = lyr[i + 1]; if (n && l.end > n.start - 0.05) l.end = Math.max(l.start + 0.3, n.start - 0.05); });
  tapping = false; $("mTapHelp").hidden = true; $<HTMLAudioElement>("mAudio").pause(); showLyrics();
  if (cur) void run("Save", () => api.music.setLyrics(cur!.id, lyr));
}
$<HTMLAudioElement>("mAudio").addEventListener("timeupdate", () => {
  const t = $<HTMLAudioElement>("mAudio").currentTime;
  document.querySelectorAll("#mLyrBody tr").forEach((tr, i) => tr.classList.toggle("playing", !!lyr[i] && t >= lyr[i].start && t < lyr[i].end));
  drawWave();
});

// ------------------------------------------------------------ ④ scenes
function showScenes() {
  const p = cur!;
  $("mRefs").innerHTML = p.characterRefs.map(f => `<img src="${fileUrl(f, false)}" title="Click to remove" data-ref="${esc(f)}" />`).join("") || `<span class="muted small">none (the picture prompt describes her)</span>`;
  const f = projectFormats(p);
  if (view >= f.length) view = 0;
  ($<HTMLSelectElement>("mFormats")).value = f.join(","); ($<HTMLSelectElement>("rFormats")).value = f.join(",");
  $("mViewBox").hidden = f.length < 2;
  $("mToEditor1").hidden = f.length < 2;
  $("mToEditor").textContent = f.length > 1 ? `✂ Open ${f[0]} in Video Editor` : "✂ Open in Video Editor";
  if (f[1]) $("mToEditor1").textContent = `✂ Open ${f[1]} in Video Editor`;
  $("mView0").textContent = `${f[0] === "16:9" ? "🖥" : "📱"} ${f[0]}`; $("mView0").classList.toggle("on", view === 0);
  if (f[1]) { $("mView1").textContent = `${f[1] === "16:9" ? "🖥" : "📱"} ${f[1]}`; $("mView1").classList.toggle("on", view === 1); }
  const aspect: Aspect = f[view];
  const shape = aspect === "16:9" ? "wide" : aspect === "1:1" ? "square" : "";
  const st = (s: Scene["imageStatus"], err?: string) => s === "working" ? "⏳" : s === "failed" ? `❌ <span class="err">${esc(err ?? "")}</span>` : s === "done" ? "✅" : "";
  const maxSing = (settingsCache?.music.clipSeconds ?? 5) + 0.05, fromWords = () => !!settingsCache && settingsCache.music.videoProvider === "flow" && !settingsCache.ai.hasGeminiKey;          // no key for pictures: Flow makes the clips from the words
  const prev = new Map<string, string>();
  document.querySelectorAll<HTMLTextAreaElement>("#mScenes textarea").forEach(t => prev.set(`${t.dataset.s}:${t.dataset.f}`, t.value));
  $("mScenes").innerHTML = p.scenes.map(s => { const m = media(s, view); return `
    <div class="scene ${shape}" data-s="${s.id}">
      <div><b>Scene ${s.id + 1}</b> <span class="sec ${s.section}">${s.section}</span> <span class="muted small">${mmss(s.start)}–${mmss(s.end)}</span>
        ${s.sing ? `<span class="sing" title="She sings this part to camera; lip-synced to the song">🎤 sings ${m.lipsyncStatus === "done" ? "✅" : m.lipsyncStatus === "working" ? "⏳" : m.lipsyncStatus === "failed" ? "❌" : ""}</span>` : ""}
        ${s.imageOf !== undefined ? `<span class="muted small">(same picture as scene ${s.imageOf + 1})</span>` : ""}</div>
      ${m.lipsyncStatus === "failed" ? `<div class="small err">Lip-sync: ${esc(m.lipsyncError ?? "")}</div>` : ""}
      <div class="small muted">${esc(s.lyric || "(instrumental)")}</div>
      <div class="media">
        ${m.image ? `<img src="${fileUrl(m.image)}" />` : `<div class="ph">picture ${st(m.imageStatus, m.imageError) || "not made"}${view === 1 && s.image ? "<br/><span class='small'>(until made: the main picture, cropped)</span>" : ""}</div>`}
        ${m.lipsync ? `<video src="${fileUrl(m.lipsync)}" loop playsinline title="lip-synced (hover to play with sound)"></video>`
          : m.clip ? `<video src="${fileUrl(m.clip)}" muted loop playsinline></video>` : `<div class="ph">clip ${st(m.clipStatus, m.clipError) || "not made"}</div>`}
      </div>
      <div class="small">${m.image ? `Picture ${st(m.imageStatus, m.imageError)}` : ""} ${m.clip ? `Clip ${st(m.clipStatus, m.clipError)}` : ""}</div>
      <label>Picture prompt<textarea rows="3" data-s="${s.id}" data-f="imagePrompt">${esc(prev.get(`${s.id}:imagePrompt`) ?? s.imagePrompt)}</textarea></label>
      <label>Motion prompt<textarea rows="2" data-s="${s.id}" data-f="motionPrompt">${esc(prev.get(`${s.id}:motionPrompt`) ?? s.motionPrompt)}</textarea></label>
      <div class="btns">
        <button data-act="img" ${s.imageOf !== undefined ? "disabled title='Uses the picture of an earlier scene'" : ""}>🖼 ${m.image ? "Redo" : "Make"} picture</button>
        <button data-act="anim" ${m.image || fromWords() ? "" : "disabled"}>🎞 ${m.clip ? "Redo" : "Animate"}</button>
        <button data-act="ownImg">Use my picture</button>
        <button data-act="ownClip">Use my clip</button>
        <label class="chk small" title="${s.end - s.start > maxSing ? "Too long for one clip: turn on Lip-sync in Settings and re-plan to split it" : "Close-up where she sings this part"}">
          <input type="checkbox" data-sing="${s.id}" ${s.sing ? "checked" : ""} ${s.end - s.start > maxSing && !s.sing ? "disabled" : ""} /> 🎤 sings</label>
        ${s.sing && m.clip ? `<button data-act="lip">🎤 ${m.lipsync ? "Redo" : ""} lip-sync</button>` : ""}
      </div>
    </div>`; }).join("");
  if (p.scenes.length) api.music.estimate(p.id).then(t => ($("mCost").textContent = t));
}
async function saveScenePrompts() {
  if (!cur) return;
  const edits = new Map<number, Scene>();
  document.querySelectorAll<HTMLTextAreaElement>("#mScenes textarea").forEach(t => {
    const id = Number(t.dataset.s), sc = edits.get(id) ?? { ...cur!.scenes[id] };
    (sc as unknown as Record<string, string>)[t.dataset.f!] = t.value; edits.set(id, sc);
  });
  const changed = [...edits.values()].filter(s => s.imagePrompt !== cur!.scenes[s.id].imagePrompt || s.motionPrompt !== cur!.scenes[s.id].motionPrompt);
  if (changed.length) cur = await api.music.patch(cur.id, { scenes: changed });
}
$("mScenes").addEventListener("click", async e => {
  const b = (e.target as HTMLElement).closest<HTMLButtonElement>("button[data-act]");
  if (!b || !cur) return;
  const id = Number(b.closest<HTMLElement>(".scene")!.dataset.s);
  await saveScenePrompts();
  const v = view;
  if (b.dataset.act === "img") await run("Picture", () => api.music.images(cur!.id, [id], true, v));
  if (b.dataset.act === "anim") await run("Animate", () => api.music.animate(cur!.id, [id], true, v));
  if (b.dataset.act === "ownImg") { const f = await api.pickImage(); if (f) await run("Picture", () => api.music.sceneMedia(cur!.id, id, "image", f, v)); }
  if (b.dataset.act === "ownClip") { const f = await api.pickVideo(); if (f) await run("Clip", () => api.music.sceneMedia(cur!.id, id, "clip", f, v)); }
  if (b.dataset.act === "lip") await run("Lip-sync", () => api.music.lipSync(cur!.id, [id], v));
});
$("mScenes").addEventListener("change", async e => {
  const c = (e.target as HTMLElement).closest<HTMLInputElement>("input[data-sing]");
  if (!c || !cur) return;
  const sc = cur.scenes[Number(c.dataset.sing)];
  cur = await api.music.patch(cur.id, { scenes: [{ ...sc, sing: c.checked }] });
});
$("mScenes").addEventListener("mouseover", e => { const v = (e.target as HTMLElement).closest("video"); if (v) v.play().catch(() => undefined); });
$("mScenes").addEventListener("mouseout", e => { const v = (e.target as HTMLElement).closest("video"); if (v) v.pause(); });
$("mRefs").addEventListener("click", async e => {
  const img = (e.target as HTMLElement).closest<HTMLImageElement>("img[data-ref]");
  if (img && cur && (await ask("Remove this reference picture?", "", { ok: "Remove", danger: true }))) void api.music.removeRef(cur.id, img.dataset.ref!);
});
$("mAddRef").onclick = async () => { const f = await api.pickImages(); if (f.length && cur) await run("Reference", () => api.music.addRefs(cur!.id, f)); };
dropFiles($("mRefs").parentElement!, IMAGE_EXT, f => { if (cur) void run("Reference", () => api.music.addRefs(cur!.id, f.slice(0, 3))); }, "character pictures");
$("mPlanAi").onclick = () => cur && run("Plan scenes", async () => {
  if (cur!.scenes.some(s => s.image) && !(await ask("Re-plan the scenes?", "Pictures stay only for scenes whose prompt does not change.", { ok: "Re-plan" }))) return;
  await api.music.plan(cur!.id, true);
});
$("mLipAll").onclick = () => cur && run("Lip-sync", async () => {
  const vs = projectFormats(cur!).map((_, i) => i as 0 | 1);
  const n = vs.reduce((a: number, v) => a + cur!.scenes.filter(s => s.sing && media(s, v).clip && media(s, v).lipsyncStatus !== "done").length, 0);
  if (!n) { toast("No singing clips waiting. Animate the singing scenes first, or tick 🎤 sings on close-up scenes (turn on Lip-sync in Settings and re-plan).", "warn"); return; }
  if (!(await ask(`Lip-sync ${n} singing clip(s)?`, "Each one is a paid lip-sync job (fal.ai, or Kling for Kling clips).", { ok: "Lip-sync" }))) return;
  await api.music.lipSync(cur!.id);
});
$("mVocals").onclick = async () => { const f = await api.pickAudio(); if (f && cur) await run("Vocals", () => api.music.importVocals(cur!.id, f)); };
for (const id of ["mFormats", "rFormats"]) $(id).addEventListener("change", () => cur && run("Videos", async () => {
  const f = ($<HTMLSelectElement>(id)).value.split(",") as Aspect[];
  const old = projectFormats(cur!);
  if (f[0] !== old[0] && cur!.scenes.some(s => s.image) && !(await ask(`Make ${f[0]} the main video?`, `Pictures and clips made for ${old[0]} will ${f.includes(old[0]) ? "be kept for the second video" : "no longer be used"}.`))) { showScenes(); return; }
  cur = await api.music.patch(cur!.id, { formats: f });
  view = 0; show();
}));
$("mView0").onclick = () => { view = 0; showScenes(); };
$("mView1").onclick = () => { view = 1; showScenes(); };
$("mPlanQuick").onclick = () => cur && run("Plan scenes", () => api.music.plan(cur!.id, false));
$("mImgAll").onclick = () => cur && run("Pictures", async () => { await saveScenePrompts(); await api.music.images(cur!.id); });
$("mAnimAll").onclick = () => cur && run("Animate", async () => {
  const est = await api.music.estimate(cur!.id);
  if (!(await ask("Animate all scenes that have no clip yet?", est, { ok: "Animate" }))) return;
  await saveScenePrompts(); await api.music.animate(cur!.id);
});

// ------------------------------------------------------------ ⑤ edit + export
function showRender() {
  const r = cur!.render;
  inp("rHeight").value = String(r.height >= 1900 || (r.aspect === "16:9" && r.height >= 1080) ? 1920 : 1280);
  inp("rFps").value = String(r.fps); inp("rGrade").value = r.grade; inp("rFade").value = String(r.fadeOutSec);
  inp("rStyle").value = r.lyricStyle; inp("rPos").value = r.lyricPosition; inp("rSize").value = String(r.lyricSize);
  inp("rColor").value = r.lyricColor; inp("rHi").value = r.highlightColor; inp("rUpper").checked = r.uppercase; inp("rTitle").checked = r.showTitle;
  inp("rHandle").value = r.handle; inp("rCutV").value = String(r.beatsPerCutVerse); inp("rCutC").value = String(r.beatsPerCutChorus);
  inp("rPunch").checked = r.punchOnDownbeat; inp("rHook").checked = r.hookClip;
}
function readRender(): MusicRenderSettings {
  const aspect = cur!.render.aspect, q = Number(inp("rHeight").value);
  return { ...cur!.render, aspect, height: aspect === "9:16" ? q : Math.round((q * 9) / 16), fps: Number(inp("rFps").value),
    grade: inp("rGrade").value as MusicRenderSettings["grade"], fadeOutSec: Number(inp("rFade").value),
    lyricStyle: inp("rStyle").value as MusicRenderSettings["lyricStyle"], lyricPosition: inp("rPos").value as MusicRenderSettings["lyricPosition"],
    lyricSize: Number(inp("rSize").value), lyricColor: inp("rColor").value, highlightColor: inp("rHi").value, uppercase: inp("rUpper").checked,
    showTitle: inp("rTitle").checked, handle: inp("rHandle").value.trim(), beatsPerCutVerse: Number(inp("rCutV").value),
    beatsPerCutChorus: Number(inp("rCutC").value), punchOnDownbeat: inp("rPunch").checked, hookClip: inp("rHook").checked };
}
async function saveRender(): Promise<void> {
  const r = readRender(), old = cur!.render;
  const cutsChanged = r.beatsPerCutVerse !== old.beatsPerCutVerse || r.beatsPerCutChorus !== old.beatsPerCutChorus || r.punchOnDownbeat !== old.punchOnDownbeat;
  cur = await api.music.patch(cur!.id, { render: r });
  if (cutsChanged && cur.scenes.length) cur = await api.music.plan(cur.id, false).catch(() => cur!);
}
$("rSave").onclick = () => cur && run("Save", async () => { await saveRender(); flash($("rSave")); });
$("rDraft").onclick = () => cur && run("Preview", async () => { await saveRender(); await api.music.render(cur!.id, "draft"); });
$("rFinal").onclick = () => cur && run("Render", async () => {
  await saveRender();
  const missing = projectFormats(cur!).reduce((a: number, _, v) => a + cur!.scenes.filter(s => !media(s, v as 0 | 1).clip && !(v === 1 && s.clip)).length, 0);
  if (missing && !(await ask("Render anyway?", `${missing} scene(s) have no animated clip: they will use a slow zoom on the picture.`, { ok: "Render" }))) return;
  await api.music.render(cur!.id, "final");
});
function showOutputs() {
  const o = cur!.outputs;
  const f = projectFormats(cur!);
  const where = (a: Aspect) => (a === "16:9" ? "YouTube" : a === "9:16" ? "TikTok, Reels, Shorts" : "square");
  $("mOut").innerHTML = [o.full && [`Full song ${f[0]} (${where(f[0])})`, o.full, "full"], o.alt && f[1] && [`Full song ${f[1]} (${where(f[1])})`, o.alt, "alt"],
    o.hook && ["Chorus clip (Reels)", o.hook, "hook"]].filter(Boolean).map(x => {
    const [label, f, kind] = x as string[];
    return `<div><div class="row"><b>${label}</b></div><video src="${fileUrl(f)}" controls></video>
      <div class="row"><button data-show="${esc(f)}">📂 Show file</button><button class="primary" data-review="${kind}">📮 Send to Review</button></div></div>`;
  }).join("");
}
$("mOut").addEventListener("click", async e => {
  const b = (e.target as HTMLElement).closest<HTMLButtonElement>("button");
  if (!b || !cur) return;
  if (b.dataset.show) void api.showItem(b.dataset.show);
  if (b.dataset.review) await run("Review", async () => { await api.music.queuePost(cur!.id, b.dataset.review as "full" | "hook" | "alt"); flash(b, "In Review"); });
});

// ------------------------------------------------------------ 📮 review & post
let times: { label: string; iso: string }[] = [];
let reports: Record<string, SafetyReport> = {};
const ICON = { ok: "✅", warn: "⚠", fail: "⛔", info: "ℹ" } as const;
function safetyHtml(r?: SafetyReport) {
  if (!r) return `<div class="safety"><button data-act="check" class="copy">🛡 Check before posting</button></div>`;
  return `<div class="safety"><div class="row"><b>🛡 Monetization check</b><span class="muted small">${new Date(r.checkedAt).toLocaleTimeString()}</span><button data-act="check" class="copy">↻ Check again</button></div>
    ${r.items.map(i => `<div class="ci ${i.level}">${ICON[i.level]} <b>${esc(i.label)}:</b> ${esc(i.detail)}</div>`).join("")}</div>`;
}
function toLocalInput(iso?: string) { if (!iso) return ""; const d = new Date(iso); return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16); }
function renderPosts(items: PostItem[]) {
  $("rbadge").textContent = items.filter(i => i.status === "pending").length ? String(items.filter(i => i.status === "pending").length) : "";
  // only what is different is drawn again: a text that is typed right now, the cursor and the videos stay as they are when another video arrives
  redraw($("rvList"), items.map(i => `
    <div class="post" data-k="${i.id}" data-id="${i.id}">
      <video src="${fileUrl(i.video, false)}" controls preload="metadata"></video>
      <div>
        <div class="row wrap"><span class="st ${i.status}">${i.status}</span><b>${esc(i.title)}</b><span class="muted small">${i.kind === "hook" ? "Reel (chorus clip)" : i.kind === "edit" ? (i.from === "short" ? "Short (Grow)" : i.from === "repurpose" ? "Repurpose clip" : i.from === "dub" ? "Dubbing" : "Video Editor") : "Full song"}${i.aspect ? ` ${i.aspect}` : ""} · ${new Date(i.createdAt).toLocaleString()}</span></div>
        ${i.error ? `<div class="err">${esc(i.error)}</div>` : ""}
        ${i.byHand ? `<div class="small">You posted it yourself.</div>` : ""}
        ${i.postId ? `<div class="small">Facebook id ${esc(i.postId)}${i.scheduledAt ? ` · scheduled ${new Date(i.scheduledAt).toLocaleString()}` : ""}</div>` : ""}
        <label>Caption<textarea rows="6" data-f="caption" ${i.status === "pending" || i.status === "failed" ? "" : "disabled"}>${esc(i.caption)}</textarea></label>
        <label>Title (long videos)<input data-f="title" value="${esc(i.title)}" ${i.status === "pending" || i.status === "failed" ? "" : "disabled"} /></label>
        ${i.status === "pending" || i.status === "failed" ? `
        <div class="row wrap">
          <label>Post time (empty = now) <input type="datetime-local" data-f="scheduledAt" value="${toLocalInput(i.scheduledAt)}" /></label>
          <label>Good times to post (your time = there) <select data-times><option value="">choose…</option>${times.map(t => `<option value="${t.iso}">${esc(t.label)}</option>`).join("")}</select></label>
        </div>
        <div class="row"><button class="primary" data-act="approve">✅ Approve &amp; post</button><button data-act="hand">${icon("upload")} Post it yourself</button><button data-act="reject">Reject</button><button data-act="remove">🗑</button></div>` :
        `<div class="row"><button data-act="remove">🗑 Remove from list</button></div>`}
        ${i.status === "pending" || i.status === "failed" ? safetyHtml(reports[i.id]) : ""}
      </div>
    </div>`).join("") || emptyState("send", "Nothing to review yet", "Render a music video or export an edit and send it here. Each video waits for your OK and gets a monetization check first.", `<button data-go="music">${icon("music")} Go to Music Video</button>`));
}
const PAGES = [["Facebook", "https://www.facebook.com/reels/create"], ["YouTube", "https://studio.youtube.com/"], ["TikTok", "https://www.tiktok.com/upload"], ["Instagram", "https://www.instagram.com/"]] as const;
/** Without a connection to Facebook, and for all other platforms: the user uploads the video on the website, the app gives the file and the texts. */
async function postByHand(id: string) {
  const i = (await api.posts.list()).find(x => x.id === id); if (!i) return;
  const r = await api.posts.safety(id).catch(() => null), bad = r?.items.filter(x => x.level === "fail" || x.level === "warn") ?? [];
  const w = modal(`<div class="mhead"><h3>${icon("upload")} Post it yourself</h3><button class="ghost icon" data-h="close" title="Close">${icon("x")}</button></div>
    <p class="mbody">No key and no connection is needed. “${esc(i.title)}”</p>
    ${bad.map(x => `<div class="hint warn">${icon("warn")}<span><b>${esc(x.label)}:</b> ${esc(x.detail)}</span></div>`).join("")}
    <ol class="fsteps">
      <li><b>Open the website and choose "Upload"</b><div class="row wrap">${PAGES.map(([n, url]) => `<button data-url="${url}">${icon("link")} ${n}</button>`).join("")}</div></li>
      <li><b>Give it the video</b><div class="row wrap"><button data-h="file">${icon("folder")} Show the video file</button></div><small>Drag the file into the upload window.</small></li>
      <li><b>Paste the text</b><div class="row wrap"><button data-h="caption">${icon("copy")} Copy caption + hashtags</button><button data-h="title">${icon("copy")} Copy title</button></div></li>
    </ol><div class="mfoot"><button data-h="close">Close</button><button class="primary" data-h="done">${icon("check")} I posted it</button></div>`, "free");
  w.el.addEventListener("click", async e => {
    const b = (e.target as HTMLElement).closest<HTMLButtonElement>("button"), a = b?.dataset.h; if (!b) return;
    if (b.dataset.url) await api.openUrl(b.dataset.url);
    if (a === "file") await api.showItem(i.video);
    if (a === "caption") await copyText(i.caption, b);
    if (a === "title") await copyText(i.title, b);
    if (a === "done") { renderPosts(await api.posts.byHand(id)); toast("Marked as posted.", "ok"); }
    if (a === "done" || a === "close") w.close();
  });
}
async function savePostFields(card: HTMLElement) {
  const id = card.dataset.id!;
  const caption = card.querySelector<HTMLTextAreaElement>('[data-f="caption"]')?.value;
  const title = card.querySelector<HTMLInputElement>('[data-f="title"]')?.value;
  const when = card.querySelector<HTMLInputElement>('[data-f="scheduledAt"]')?.value;
  await api.posts.update(id, { caption, title, scheduledAt: when ? new Date(when).toISOString() : undefined });
}
$("rvList").addEventListener("change", async e => {
  const t = e.target as HTMLElement, card = t.closest<HTMLElement>(".post");
  if (!card) return;
  if (t.matches("select[data-times]")) {
    const v = (t as HTMLSelectElement).value;
    if (v) { card.querySelector<HTMLInputElement>('[data-f="scheduledAt"]')!.value = toLocalInput(v); (t as HTMLSelectElement).value = ""; }
  }
  await savePostFields(card);
});
$("rvList").addEventListener("click", async e => {
  const b = (e.target as HTMLElement).closest<HTMLButtonElement>("button[data-act]");
  const card = b?.closest<HTMLElement>(".post");
  if (!b || !card) return;
  const id = card.dataset.id!;
  if (b.dataset.act === "approve") {
    await savePostFields(card);
    const when = card.querySelector<HTMLInputElement>('[data-f="scheduledAt"]')!.value;
    if (!(await askAny(when ? "Schedule on Facebook?" : "Post on Facebook now?", when ? `This video will be published on your Facebook Page at ${new Date(when).toLocaleString()}.` : "This video will be posted on your Facebook Page now.", { ok: when ? "Schedule" : "Post now" }))) return;
    b.disabled = true;
    // the safety check runs first: a ⛔ blocks, ⚠ warnings need a second OK
    const r = await run("Facebook", () => api.posts.approve(id, false));
    if (r) {
      reports[id] = r.report;
      if (!r.posted) {
        const w = r.report.items.filter(i => i.level === "warn").map(i => `⚠ ${i.label}: ${i.detail}`).join("\n\n");
        if (await askAny("Before posting, please read", `${w}\n\nPost anyway?`, { ok: "Post anyway" })) { const r2 = await run("Facebook", () => api.posts.approve(id, true)); if (r2) reports[id] = r2.report; }
        renderPosts(await api.posts.list());
      }
    } else { reports = await api.posts.safetyAll(); renderPosts(await api.posts.list()); }
    b.disabled = false;
  }
  if (b.dataset.act === "check") { b.disabled = true; await savePostFields(card); const r = await run("Check", () => api.posts.safety(id)); if (r) reports[id] = r; renderPosts(await api.posts.list()); }
  if (b.dataset.act === "hand") { await savePostFields(card); await postByHand(id); }
  if (b.dataset.act === "reject") await api.posts.reject(id);
  if (b.dataset.act === "remove" && (await askAny("Remove from the list?", "The video file is kept.", { ok: "Remove" }))) await api.posts.remove(id);
});
api.posts.onChange(renderPosts);

// ------------------------------------------------------------ boot
async function toEditor(v: 0 | 1) {
  if (!cur) return;
  await run("Open in editor", async () => {
    if (!cur!.audio) { toast("Load the song first (step 2).", "warn"); return; }
    const e = await api.editor.fromMusic(cur!.id, v);
    await openEdit(e.id);
  });
}
$("mToEditor").onclick = () => toEditor(0);
$("mToEditor1").onclick = () => toEditor(1);
$("mToKit").onclick = () => { if (cur) window.dispatchEvent(new CustomEvent("grow-kit", { detail: cur.id })); };

export async function initMusic() {
  settingsCache = await api.getSettings().catch(() => null);
  window.addEventListener("settings-saved", async () => { settingsCache = await api.getSettings().catch(() => settingsCache); if (cur) showScenes(); });
  times = await api.posts.times().catch(() => []);
  reports = await api.posts.safetyAll().catch(() => ({}));
  renderPosts(await api.posts.list());
  await refreshList();
  window.addEventListener("resize", drawWave);
}
