// Home dashboard, first-run setup guide and the target-country (market) picker.
import type { Api } from "../preload/preload";
import type { Settings } from "../shared/types";
import { CPM_LABEL, MARKETS, MARKET_PRESETS, acrossMarkets, clock, mainZone, market, marketLanguages, marketsOf } from "../shared/markets";
import { LANGUAGES } from "../shared/grow";
import { $, AUDIO_EXT, ask, attempt, dropFiles, emptyState, errMsg, esc, icon, openTab, toast } from "./ui";
import { flowSays } from "./flowText";
import { openMusic } from "./music";

const api = (window as unknown as { api: Api }).api;
const langName = (c: string) => LANGUAGES.find(l => l.code === c)?.name ?? c;
const tierHtml = (code: string) => { const m = market(code); return m ? `<span class="tier ${m.cpm}" title="Rough ad-rate tier">${CPM_LABEL[m.cpm]} CPM</span>` : ""; };

// ------------------------------------------------------------ market picker
export interface Picker { get(): string[]; set(codes: string[]): void }
/** Toggle chips for every market (+ preset buttons). The first picked is the main market. */
export function marketPicker(chips: HTMLElement, presets: HTMLElement | null, onChange: (codes: string[]) => void): Picker {
  let sel: string[] = [];
  const draw = () => {
    chips.innerHTML = MARKETS.map(m => {
      const i = sel.indexOf(m.code);
      return `<button type="button" class="mchip ${i >= 0 ? "on" : ""}" data-mk="${m.code}" title="${esc(m.name)}: ${CPM_LABEL[m.cpm]} ad rates · ${m.city} time"><span class="cc">${m.code}</span>${esc(m.name)}${i === 0 ? ' <span class="main">MAIN</span>' : ""}</button>`;
    }).join("");
  };
  chips.addEventListener("click", e => {
    const b = (e.target as HTMLElement).closest<HTMLButtonElement>("[data-mk]");
    if (!b) return;
    const c = b.dataset.mk!;
    if (sel.includes(c)) { if (sel.length === 1) { toast("Keep at least one country.", "warn"); return; } sel = sel.filter(x => x !== c); }
    else if (sel.length >= 12) { toast("Up to 12 countries.", "warn"); return; }
    else sel = [...sel, c];
    draw(); onChange(sel);
  });
  chips.addEventListener("contextmenu", e => {   // right-click = make main
    const b = (e.target as HTMLElement).closest<HTMLButtonElement>("[data-mk]");
    if (!b || !sel.includes(b.dataset.mk!)) return;
    e.preventDefault(); sel = [b.dataset.mk!, ...sel.filter(x => x !== b.dataset.mk)]; draw(); onChange(sel);
  });
  if (presets) {
    presets.innerHTML = MARKET_PRESETS.map(p => `<button type="button" data-preset="${p.id}">${esc(p.label)}</button>`).join("");
    presets.addEventListener("click", e => {
      const b = (e.target as HTMLElement).closest<HTMLButtonElement>("[data-preset]");
      const p = MARKET_PRESETS.find(x => x.id === b?.dataset.preset);
      if (p) { sel = [...p.codes]; draw(); onChange(sel); }
    });
  }
  return { get: () => [...sel], set: codes => { sel = codes.filter(c => market(c)); draw(); } };
}

/** "Main market: United States (New York time) · languages: German, French" */
export function marketSummary(codes: string[]): string {
  const ms = marketsOf(codes);
  if (!ms.length) return "";
  const langs = marketLanguages(codes);
  return `Main market: <b>${esc(ms[0].name)}</b> (posting times in ${esc(ms[0].city)} time) · ${ms.length} countr${ms.length > 1 ? "ies" : "y"}${langs.length ? ` · translations: ${langs.map(langName).join(", ")}` : ""}`;
}
export async function bestTimesHtml(codes: string[]): Promise<string> {
  const best = await api.grow.bestTimes(codes, 2).catch(() => []);
  return best.map(b => `<div><b>${esc(b.time)}</b><span>${esc(b.label)}</span></div>`).join("");
}

// ------------------------------------------------------------ settings: target countries
let settingsPicker: Picker | null = null;
export const settingsMarkets = () => settingsPicker?.get() ?? [];
async function settingsMarketsChanged(codes: string[]) {
  $("sMkInfo").innerHTML = marketSummary(codes);
  $("sTz").textContent = marketsOf(codes)[0]?.city ?? "main market";
  const langs = marketLanguages(codes).slice(0, 6);
  if (langs.length && document.activeElement !== $("sLangs")) ($("sLangs") as HTMLInputElement).value = langs.join(", ");
  $("sBest").innerHTML = `<span class="muted small">Best times for these countries together:</span>${await bestTimesHtml(codes)}`;
}
export function showSettingsMarkets(codes: string[]) { settingsPicker?.set(codes); void settingsMarketsChanged(codes); }
function initSettingsMarkets() {
  settingsPicker = marketPicker($("sMarkets"), $("sMkPresets"), c => void settingsMarketsChanged(c));
  $("sUseBest").onclick = async () => {
    const best = await api.grow.bestTimes(settingsMarkets(), 2);
    ($("sTimes") as HTMLInputElement).value = best.map(b => b.time).join(", ");
    toast(`Posting times set to ${best.map(b => b.time).join(" and ")} (${marketsOf(settingsMarkets())[0]?.city} time). Press Save settings.`, "info");
  };
}

// ------------------------------------------------------------ home
let settings: Settings | null = null;
async function newProject(audio?: string) {
  const p = await attempt("New music video", () => api.music.create("New song"));
  if (!p) return;
  if (audio) { const ok = await attempt("Song file", () => api.music.importAudio(p.id, audio)); if (ok) toast("Song loaded. Now write or paste the song idea in step 1, then time the lyrics.", "ok"); }
  await openMusic(p.id);
  const st = document.getElementById("st1") as HTMLDetailsElement | null;
  if (st) st.open = true;
  if (!audio) (document.getElementById("mIdea") as HTMLTextAreaElement | null)?.focus();
}

interface Check { done: boolean; title: string; text: string; go: () => void; optional?: boolean }
async function setupChecks(s: Settings): Promise<Check[]> {
  const brands = await api.grow.brands().catch(() => []);
  const flowOk = localStorage.getItem("flowOk") === "1";
  const conn = () => openTab("settings", ".conns");
  return [
    { done: localStorage.getItem("mkSet") === "1", title: "Choose your countries", text: "High-paying markets: US, UK, Germany, Nordics…", go: () => openTab("settings", "#mkFs") },
    { done: s.ai.hasGeminiKey, title: "Add a Gemini key", text: "Texts, pictures and lyric timing run by themselves. Without it you copy and paste with a free AI chat.", go: conn, optional: true },
    { done: flowOk, title: "Sign in to Google Flow", text: "Animates scenes with your Google AI plan", go: () => openTab("flow") },
    { done: s.ai.hasClaudeKey, title: "Add a Claude key", text: "Claude edits videos for you in the Video Editor", go: conn, optional: true },
    { done: s.grow.hasYoutubeKey, title: "Add a YouTube key", text: "Trends and your channel numbers", go: conn, optional: true },
    { done: !!(s.facebook.pageId && s.facebook.hasToken), title: "Connect your Facebook Page", text: "Posts only after you approve each video", go: () => openTab("settings", "#fbPage"), optional: true },
    { done: brands.length > 0, title: "Make a brand kit", text: "Logo, watermark, colors, character", go: () => { openTab("grow"); document.querySelector<HTMLButtonElement>('#gSubs [data-sub="brand"]')?.click(); }, optional: true },
  ];
}

export async function renderHome() {
  settings = await api.getSettings();
  const s = settings, h = new Date().getHours();
  $("hHello").textContent = h < 12 ? "Good morning" : h < 18 ? "Good afternoon" : "Good evening";
  // setup checklist
  const checks = await setupChecks(s);
  const done = checks.filter(c => c.done).length;
  $("hSetupN").textContent = `${done} of ${checks.length} done`;
  $("hSetupBar").style.width = `${Math.round((done / checks.length) * 100)}%`;
  $("hSetup").innerHTML = checks.map((c, i) => `<div class="check ${c.done ? "done" : ""}"><span class="cdot">${c.done ? icon("check") : ""}</span>
    <div class="ct"><b>${esc(c.title)}${c.optional ? ' <span class="muted small">(optional)</span>' : ""}</b><span>${esc(c.text)}</span></div>${c.done ? "" : `<button data-check="${i}">Set up</button>`}</div>`).join("");
  $("hSetup").onclick = e => { const b = (e.target as HTMLElement).closest<HTMLButtonElement>("[data-check]"); if (b) checks[+b.dataset.check!].go(); };
  // recent projects
  const list = (await api.music.list().catch(() => [])).sort((a, b) => b.createdAt - a.createdAt).slice(0, 5);
  $("hRecent").innerHTML = list.length ? list.map(p => `<div class="rec" data-open="${esc(p.id)}"><span class="rico">${icon(p.hasVideo ? "film" : p.hasAudio ? "audio" : "music")}</span>
      <div class="rt"><b>${esc(p.title)}</b><span>${new Date(p.createdAt).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" })}</span></div>
      <span class="st ${p.hasVideo ? "done" : p.hasAudio ? "running" : ""}">${p.hasVideo ? "Video ready" : p.hasAudio ? "Song loaded" : "Writing"}</span></div>`).join("")
    : emptyState("music", "No music videos yet", "Start with a song idea. The app writes the song for Suno, then makes the video.", `<button class="primary" data-new>${icon("plus")} New music video</button>`);
  // coming up (calendar)
  const now = Date.now();
  const cal = (await api.grow.calendar().catch(() => [])).filter(c => Date.parse(c.when) > now - 3600_000 && c.status !== "skipped").sort((a, b) => a.when.localeCompare(b.when)).slice(0, 5);
  const tz = mainZone(s.grow.markets);
  $("hUpcoming").innerHTML = cal.length ? cal.map(c => `<div class="up"><div><b>${new Date(c.when).toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short" })}</b><div class="when">${esc(clock(c.when, tz))} ${esc(marketsOf(s.grow.markets)[0]?.city ?? "")}</div></div>
      <div>${esc(c.title)}<div class="muted small">${esc(c.platform)}</div></div><span class="st ${esc(c.status)}">${esc(c.status)}</span></div>`).join("")
    : emptyState("calendar", "Nothing planned", "Plan a week of videos at the best times for your countries.", `<button data-go="grow" data-sub="cal">${icon("calendar")} Plan the week</button>`);
  // markets
  const ms = marketsOf(s.grow.markets);
  $("hMarkets").innerHTML = `<div class="chips" style="margin-bottom:10px">${ms.map((m, i) => `<span class="chip"><b style="margin:0 4px 0 0;color:var(--text)">${m.code}</b>${esc(m.name)} ${tierHtml(m.code)}${i === 0 ? ' <span class="main warn">MAIN</span>' : ""}</span>`).join("")}</div>
    <div class="small muted">${marketSummary(s.grow.markets)}</div>
    <div class="besttimes"><span class="muted small">Your posting times: ${s.grow.postTimes.map(t => `<b>${esc(t)}</b>`).join(", ")} (${esc(ms[0]?.city ?? "")}) =</span>${s.grow.postTimes.map(t => {
      const [hh, mm] = t.split(":").map(Number);
      return `<div><b>${esc(t)}</b><span>${esc(acrossMarkets(zonedLabelTime(hh, mm, tz), s.grow.markets))}</span></div>`;
    }).join("")}</div>`;
}
// an instant at hh:mm today in tz (for labels only)
function zonedLabelTime(h: number, m: number, tz: string): Date {
  const now = new Date(), f = new Intl.DateTimeFormat("en-US", { timeZone: tz, hour: "numeric", minute: "numeric", hourCycle: "h23" }).formatToParts(now);
  const ch = +f.find(x => x.type === "hour")!.value, cm = +f.find(x => x.type === "minute")!.value;
  return new Date(now.getTime() + ((h - ch) * 60 + (m - cm)) * 60_000);
}

// ------------------------------------------------------------ first-run setup
let flowTimer = 0;
const OSTEPS = ["Welcome", "Your countries", "AI keys", "Accounts", "Ready"];
export async function openOnboarding() {
  if (document.getElementById("onb")) return;
  const s = await api.getSettings();
  let step = 0, codes = [...s.grow.markets];
  const d = document.createElement("div");
  d.className = "modal-back"; d.id = "onb";
  d.innerHTML = `<div class="modal onb" role="dialog" aria-modal="true" aria-label="Setup guide">
    <div class="oside"><div class="brand"><span class="logo">${icon("clapper")}</span><div><b>CLStudio</b>VDL<small>Setup guide</small></div></div><div id="oSteps"></div></div>
    <div class="omain"><div class="opage" id="oPage"></div>
      <div class="ofoot"><button class="ghost" id="oSkip">Skip setup</button><div class="row" style="margin:0"><button id="oBack">Back</button><button class="primary" id="oNext">Next</button></div></div></div></div>`;
  document.body.append(d);
  const page = d.querySelector<HTMLElement>("#oPage")!;
  let picker: Picker | null = null;
  const keyRow = (id: string, label: string, help: string, test: "gemini" | "claude" | "youtube", saved: boolean) => `
    <div class="okey"><label>${label} ${saved ? '<span class="cst ok">✅ saved</span>' : ""}<input id="${id}" type="password" placeholder="${saved ? "saved: paste to replace" : "paste the key"}" autocomplete="off" /></label>
      <button data-otest="${test}" data-key="${id}">Test</button><span class="cst muted">${help}</span></div>`;
  const draw = async () => {
    d.querySelector("#oSteps")!.innerHTML = OSTEPS.map((t, i) => `<div class="ostep ${i === step ? "on" : i < step ? "done" : ""}"><span class="n">${i < step ? icon("check") : i + 1}</span>${t}</div>`).join("");
    (d.querySelector("#oBack") as HTMLButtonElement).hidden = step === 0 || step === OSTEPS.length - 1;
    (d.querySelector("#oSkip") as HTMLButtonElement).textContent = step === OSTEPS.length - 1 ? "Go to Home" : "Skip setup";
    (d.querySelector("#oNext") as HTMLButtonElement).innerHTML = step === 0 ? `Let's start ${icon("arrow-right")}` : step === OSTEPS.length - 1 ? `${icon("plus")} New music video` : `Next ${icon("arrow-right")}`;
    const cur = await api.getSettings();
    if (step === 0) page.innerHTML = `<div class="eyebrow">Welcome</div><h2>Make AI music videos that earn</h2>
      <p class="muted">This takes about 2 minutes. Everything can be changed later in Settings.</p>
      <div class="feat"><div>${icon("music")}<span><b>Song → video</b>Write the song for Suno, then pictures, animation, beat cuts and lyrics.</span></div>
        <div>${icon("monitor")}<span><b>Every screen</b>9:16 for TikTok / Reels / Shorts and 16:9 for YouTube from one song.</span></div>
        <div>${icon("globe")}<span><b>High-paying countries</b>Trends, tags, translations and times for the US, UK, Germany, Nordics…</span></div>
        <div>${icon("shield")}<span><b>Safe posting</b>Nothing posts without your OK, with a monetization check first.</span></div></div>`;
    if (step === 1) {
      page.innerHTML = `<h2>Who should watch your videos?</h2><p class="muted">Pick the countries you want views from. Countries with high ad rates (CPM) pay more per 1,000 views. The first one is your main market.</p>
        <div class="mpresets" id="oPre"></div><div class="mchips" id="oMk"></div><div class="small muted" id="oMkInfo"></div>
        <label>Your niche (for trends and ideas) <input id="oNiche" placeholder="e.g. jungle bamboo building, calm nature songs" value="${esc(cur.grow.niche)}" /></label>
        <div class="besttimes" id="oBest"></div>`;
      const changed = async (c: string[]) => { codes = c; page.querySelector("#oMkInfo")!.innerHTML = marketSummary(c); page.querySelector("#oBest")!.innerHTML = `<span class="muted small">Best posting times (set for you):</span>${await bestTimesHtml(c)}`; };
      picker = marketPicker(page.querySelector("#oMk")!, page.querySelector("#oPre"), c => void changed(c));
      picker.set(codes); await changed(codes);
    }
    if (step === 2) page.innerHTML = `<h2>Connect the AI (optional)</h2><p class="muted">You can skip this. Without a key the app gives you the request, and you copy and paste it with a free AI chat (Gemini, ChatGPT or Claude). With a key everything runs by itself.</p>
      ${keyRow("oGem", "Gemini API key", "Free plan for texts: aistudio.google.com → Get API key. Writes, translates, times lyrics and makes pictures.", "gemini", cur.ai.hasGeminiKey)}
      ${keyRow("oCla", "Claude API key", "platform.claude.com → API keys. Claude edits your videos and writes the best stories. Keys are encrypted on this computer.", "claude", cur.ai.hasClaudeKey)}`;
    if (step === 3) page.innerHTML = `<h2>Your accounts</h2><p class="muted">Clips are made with your own Google Flow account. Flow opens in your own browser: sign in there once, on Google's normal page.</p>
      <div class="okey"><label>Google Flow (Veo)<span class="muted small" id="oFlowSt">Not checked yet</span></label><button id="oFlow" class="primary">${icon("login")} Open Google Flow</button><button id="oFlowDone" class="primary" hidden>I'm signed in</button></div>
      ${keyRow("oYt", "YouTube Data API key (optional)", "For trends in your countries and your channel numbers. Free quota 10,000 a day.", "youtube", cur.grow.hasYoutubeKey)}
      <div class="hint">${icon("info")}<span>Facebook Page posting can be added later in Settings → Facebook Page. Every post waits for your approval.</span></div>`;
    if (step === 4) page.innerHTML = `<div class="empty" style="border:0;background:none"><div class="eico">${icon("party")}</div><h3>You're ready</h3>
      <p>Start a music video now. You can open this guide again with the ${icon("help")} button at the bottom of the menu.</p></div>`;
  };
  const saveStep = async () => {
    if (step === 1 && picker) {
      const cur = await api.getSettings();
      const best = await api.grow.bestTimes(codes, 2).catch(() => []);
      const langs = marketLanguages(codes).slice(0, 6);
      await api.setSettings({ grow: { ...cur.grow, markets: codes, region: codes[0], niche: (page.querySelector("#oNiche") as HTMLInputElement).value.trim(),
        postTimes: best.length ? best.map(b => b.time) : cur.grow.postTimes, languages: langs.length ? langs : cur.grow.languages } });
      localStorage.setItem("mkSet", "1");
    }
    for (const [id, which] of [["oGem", "gemini"], ["oCla", "claude"], ["oYt", "youtube"]] as const) {
      const el = page.querySelector<HTMLInputElement>(`#${id}`);
      if (!el?.value.trim()) continue;
      await api.setKey(which, el.value.trim()); el.value = "";
      // the guide goes on; a wrong key is noticed now, not in the middle of the work
      void api.testConnection(which).then(r => { if (!r.ok) toast(r.message, "error", { title: "Check your key" }); }, () => undefined);
    }
  };
  const close = () => { localStorage.setItem("onboarded", "1"); d.remove(); window.dispatchEvent(new Event("settings-saved")); void renderHome(); };
  d.querySelector<HTMLButtonElement>("#oSkip")!.onclick = close;
  d.querySelector<HTMLButtonElement>("#oBack")!.onclick = async () => { await saveStep(); step--; await draw(); };
  d.querySelector<HTMLButtonElement>("#oNext")!.onclick = async () => {
    if (step === OSTEPS.length - 1) { close(); await newProject(); return; }
    await saveStep(); step++; await draw();
  };
  page.addEventListener("click", async e => {
    const b = (e.target as HTMLElement).closest<HTMLButtonElement>("button");
    if (!b) return;
    if (b.id === "oFlow" || b.id === "oFlowDone") {
      b.disabled = true;
      await attempt("Google Flow", () => (b.id === "oFlow" ? api.flowOpen() : api.flowSignedIn()));
      b.disabled = false;
      const st = page.querySelector("#oFlowSt")!, done = page.querySelector<HTMLButtonElement>("#oFlowDone")!;
      const look = async () => {
        if (!document.body.contains(st)) { clearInterval(flowTimer); return; }
        const f = await api.flowStatus().catch(() => null);
        if (!f) return;
        done.hidden = f.step !== "sign_in_plain";
        if (f.loggedIn) { localStorage.setItem("flowOk", "1"); st.innerHTML = '<span class="cst ok">✅ Signed in</span>'; clearInterval(flowTimer); } else st.textContent = flowSays(f);
      };
      clearInterval(flowTimer); flowTimer = window.setInterval(() => void look(), 2000); void look();
    }
    if (b.dataset.otest) {
      const inp = page.querySelector<HTMLInputElement>(`#${b.dataset.key}`)!, st = b.parentElement!.querySelector<HTMLElement>(".cst:last-child")!;
      if (inp.value.trim()) { await api.setKey(b.dataset.otest as "gemini", inp.value.trim()); inp.value = ""; inp.placeholder = "saved: paste to replace"; }
      b.disabled = true; st.className = "cst"; st.textContent = "Checking…";
      try { const r = await api.testConnection(b.dataset.otest as "gemini"); st.className = `cst ${r.ok ? "ok" : "bad"}`; st.textContent = `${r.ok ? "✅" : "⚠"} ${r.message}`; }
      catch (err) { st.className = "cst bad"; st.textContent = "❌ " + errMsg(err); }
      finally { b.disabled = false; }
    }
  });
  await draw();
}

/** Mac: versions up to 1.3.2 put the keys into the keychain, and macOS asked for the password after every update. They move out once, and only after a yes. */
async function oldKeys() {
  const n = await api.keysInKeychain().catch(() => 0);
  if (!n) return;
  const move = await ask("No more keychain questions", `${n === 1 ? "Your saved key is" : `Your ${n} saved keys are`} still in the keychain of your Mac. The app can move ${n === 1 ? "it" : "them"} into its own encrypted file.\n\nmacOS asks for the password of your Mac now, one last time. Type it and click "Allow".`, { ok: "Move my keys", cancel: "I will paste them again" });
  const moved = await api.leaveKeychain(move);
  if (move && moved) toast(moved === 1 ? "Your key is moved. macOS will not ask again." : `Your ${moved} keys are moved. macOS will not ask again.`);
  else if (move) toast("The keys were not moved. The app asks again at the next start.", "warn");
  window.dispatchEvent(new Event("settings-saved"));
}

// ------------------------------------------------------------ boot
export async function initHome() {
  initSettingsMarkets();
  $("hNew").onclick = () => void newProject();
  $("hIdeas").onclick = () => { openTab("grow"); document.querySelector<HTMLButtonElement>('#gSubs [data-sub="ideas"]')?.click(); };
  const pickSong = async () => { const f = await api.pickAudio(); if (f) await newProject(f); };
  $("hDrop").onclick = () => void pickSong();
  $("hDrop").onkeydown = e => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); void pickSong(); } };
  dropFiles($("hDrop"), AUDIO_EXT, p => void newProject(p[0]), "a song file");
  // buttons anywhere with data-go="tab" [data-sub] [data-scroll]
  document.addEventListener("click", e => {
    const b = (e.target as HTMLElement).closest<HTMLElement>("[data-go]");
    if (b) {
      openTab(b.dataset.go!, b.dataset.scroll);
      if (b.dataset.sub) document.querySelector<HTMLButtonElement>(`#tab-${b.dataset.go} .subtabs [data-sub="${b.dataset.sub}"]`)?.click();
      return;
    }
    if ((e.target as HTMLElement).closest("[data-new]")) void newProject();
    const r = (e.target as HTMLElement).closest<HTMLElement>("#hRecent [data-open]");
    if (r) void openMusic(r.dataset.open!);
  });
  document.querySelector('.tab[data-tab="home"]')!.addEventListener("click", () => void renderHome());
  window.addEventListener("settings-saved", () => { if ($("tab-home").classList.contains("active")) void renderHome(); });
  $("setupBtn").onclick = () => void openOnboarding();
  // remember a successful Flow sign-in for the checklist
  setInterval(async () => { if (localStorage.getItem("flowOk") === "1") return; const f = await api.flowStatus().catch(() => null); if (f?.loggedIn) localStorage.setItem("flowOk", "1"); }, 8000);
  await renderHome();
  await oldKeys();
  if (!localStorage.getItem("onboarded")) void openOnboarding();
}
