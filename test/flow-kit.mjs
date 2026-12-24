// A practice copy of Google Flow for the tests: the page about Flow, a practice sign-in, projects, the prompt box in its three layouts, the settings,
// pictures, clips that need time, files that need the sign-in. The names of the parts are those of the real page (December 2026), the look is not.
// It counts only real mouse and key events, like a person makes them. No real account and no Google page is ever used.
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const fixtures = path.resolve("test/fixtures");

/** Four short clips that differ, so that a wrong file is noticed. */
export function practiceClips() {
  const dir = path.join(fixtures, "flow-clips", "2");          // far over the 10 KB under which the app takes a file for broken: each kind of processor makes them a little different
  fs.mkdirSync(dir, { recursive: true });
  return ["red", "green", "blue", "orange", "purple", "gray"].map(c => {
    const f = path.join(dir, `${c}.mp4`);
    if (!fs.existsSync(f)) execFileSync(require("ffmpeg-static"), ["-v", "error", "-y", "-f", "lavfi", "-i", `testsrc=s=360x640:d=1.5:r=24,drawbox=c=${c}:t=fill:h=200`, "-pix_fmt", "yuv420p", "-crf", "2", f]);
    return f;
  });
}

/** The waiting times for the tests. */
export const QUICK = { ready: 25_000, upload: 25_000, clip: 45_000, poll: 300, reload: 5000, shown: 1500, between: 1 };
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");
const read = req => new Promise(res => { const b = []; req.on("data", c => b.push(c)); req.on("end", () => res(Buffer.concat(b))); });
const listen = s => new Promise(r => s.listen(0, "127.0.0.1", () => r(s.address().port)));

/**
 * layout    "classic" | "panel" (Flow's agent is open beside the page) | "command" (the prompt box where "/" opens a list)
 * user      "auto": the person signs in at once; "wait": only when the test calls signIn()
 * refuse    so many sign-ins are refused first ("This browser or app may not be secure")
 * covers    cookie bar, tour and offer lie on top of the home page
 * terms     Flow asks the person to agree first: agree()
 * model     "lite" (4, 6, 8 seconds) | "omni" (a slider: 3 to 10 seconds, with `plan` to 15) | "quality" (too expensive for this account)
 * chip      a used start picture stays in the prompt box "until" the page is loaded again, "always" or "no"
 * seconds   how long a clip takes
 */
export async function practiceFlow(o = {}) {
  const k = { layout: "classic", user: "auto", refuse: 0, covers: true, terms: false, model: "lite", plan: false, chip: "until", seconds: 1.2, agent: true, ...o,
    made: [], hello: [], logins: 0, untrusted: 0, asked: [], projects: new Map(), signed: false, lost: 0 };
  const clips = practiceClips();
  const files = http.createServer((req, res) => {          // the other host that has the files (googlevideo.com)
    const n = Number(new URL(req.url, "http://x").searchParams.get("n"));
    if (req.headers.cookie?.includes("FLOWSID")) k.lost++;          // a login must not travel to the other host
    res.writeHead(200, { "content-type": "video/mp4" }); fs.createReadStream(clips[n % clips.length]).pipe(res);
  });
  const filesPort = await listen(files);

  const media = id => { for (const p of k.projects.values()) { const m = p.find(x => x.id === id); if (m) return m; } return null; };
  const view = m => {
    const age = (Date.now() - m.at) / 1000, need = m.slow ? 6 : k.seconds, state = m.kind === "image" ? "done" : age < need ? "working" : m.fail ? "failed" : "done";
    return { id: m.id, kind: m.kind, title: m.title, state, percent: Math.min(99, Math.round(age / need * 100)), says: state === "failed" ? m.fail : "", late: !!m.late };
  };

  const server = http.createServer(async (req, res) => {
    const u = new URL(req.url, "http://x"), p = u.pathname, signedIn = /FLOWSID=ok/.test(req.headers.cookie ?? "");
    const go = (to, h = {}) => { res.writeHead(302, { location: to, ...h }).end(); };
    const html = body => { res.writeHead(200, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" }); res.end(body); };
    const json = v => { res.writeHead(200, { "content-type": "application/json", "cache-control": "no-store" }); res.end(JSON.stringify(v)); };
    if (p === "/favicon.ico") return void res.writeHead(204).end();
    if (p === "/flow-map.json") return json({ ...JSON.parse(fs.readFileSync("config/flow-selectors.json", "utf8")), version: "2099-01-01.1", times: QUICK });          // the map of the app, without the long waits
    // ---- who is not signed in ends on the page about Flow
    if (p === "/about") return html(ABOUT);
    if (p === "/v3/signin/identifier") return html(SIGN_IN);
    if (p === "/v3/signin/rejected") return html(`<title>Couldn't sign you in</title><h1>Couldn't sign you in</h1><p>This browser or app may not be secure. (practice page)</p>`);
    if (p === "/api/person") return json({ now: k.user === "auto" || k.signed });
    if (p === "/api/hello") { k.hello.push(JSON.parse((await read(req)).toString())); return json({}); }
    if (p === "/v3/signin/done") {
      if (k.refuse > 0) { k.refuse--; k.signed = false; return go("/v3/signin/rejected"); }
      k.logins++;
      return go("/", { "set-cookie": "FLOWSID=ok; Path=/; HttpOnly; Max-Age=86400" });
    }
    if (!signedIn) return p.startsWith("/api") || p.startsWith("/asb") ? void res.writeHead(401).end() : go("/about");
    // ---- files
    const asb = /^\/asb\/([\w-]+)(=.*)?$/.exec(p);
    if (asb) {
      const m = media(asb[1]);
      if (!m) return void res.writeHead(404).end();
      if (asb[2] !== "=mm,22,15") { res.writeHead(200, { "content-type": "image/png" }); return void res.end(PNG); }
      if (!m.asked) { m.asked = 1; res.writeHead(200, { "content-type": "text/html" }); return void res.end("not ready yet"); }          // the original file is not always there at once
      return go(`http://localhost:${filesPort}/videoplayback?n=${m.n}`);
    }
    if (p.startsWith("/image/")) { res.writeHead(200, { "content-type": "image/png" }); return void res.end(PNG); }
    // ---- the page's own questions to the server
    if (p === "/api/state") return json({ layout: k.layout, covers: k.covers, terms: k.terms, model: k.model, plan: k.plan, chip: k.chip, agent: k.agent, items: (k.projects.get(u.searchParams.get("project")) ?? []).map(view).reverse() });
    if (p === "/api/agent") { k.agent = u.searchParams.get("on") === "true"; return json({}); }
    if (p === "/api/untrusted") { k.untrusted++; return json({}); }
    if (p === "/api/new") { const id = randomUUID(); k.projects.set(id, []); return json({ id }); }
    if (p === "/api/make") {
      const r = JSON.parse((await read(req)).toString()), list = k.projects.get(r.project), n = k.made.length;
      k.made.push({ ...r, at: Date.now() });
      if (/BUSY/.test(r.prompt)) return json({ error: "Too many requests. Please try again later." });
      const fail = /UNUSUAL/.test(r.prompt) ? "We noticed some unusual activity. You have not been charged." : /POLICY/.test(r.prompt) ? "This prompt might violate our policies. You have not been charged." : /FAIL/.test(r.prompt) ? "Something went wrong. You have not been charged." : "";
      for (let i = 0; i < r.count; i++) list.push({ id: randomUUID(), kind: "video", title: `Clip ${n + 1}`, at: Date.now(), fail, slow: /SLOW/.test(r.prompt), late: /LATE/.test(r.prompt), n });
      return json({});
    }
    if (p === "/api/upload") { await read(req); k.projects.get(u.searchParams.get("project")).push({ id: randomUUID(), kind: "image", title: u.searchParams.get("name"), at: Date.now() }); return json({}); }
    if (p === "/api/search") {
      const q = u.searchParams.get("q"); k.asked.push(q);
      // an upload shows up in the search only after a moment
      return json([...k.projects.values()].flat().filter(m => m.kind === "image" && m.title.includes(q) && Date.now() - m.at > 1500).map(m => ({ id: m.id, title: m.title })));
    }
    if (p === "/app.js") { res.writeHead(200, { "content-type": "text/javascript" }); return void res.end(`(${app.toString()})()`); }
    if (p === "/" || p.startsWith("/project/")) return html(PAGE);
    res.writeHead(404).end();
  });
  const port = await listen(server);
  return Object.assign(k, {
    url: `http://127.0.0.1:${port}/`, clips,
    signIn() { k.signed = true; }, agree() { k.terms = false; },
    prompts: () => k.made.map(m => m.prompt),
    close() { for (const s of [server, files]) { s.closeAllConnections(); s.close(); } },
  });
}

const ABOUT = `<!doctype html><title>Google Flow (practice)</title><flow-landing-page><h1>Google Flow (practice page)</h1>
<a href="https://accounts.google.com/ServiceLogin?practice">Sign in</a> <button id="b">Create with Google Flow</button></flow-landing-page>
<script>b.onclick = () => location = "/v3/signin/identifier"; setInterval(async () => { if ((await (await fetch("/api/person")).json()).now) location = "/v3/signin/identifier"; }, 300);</script>`;

const SIGN_IN = `<!doctype html><title>Sign in (practice)</title><h1>Sign in (practice page)</h1>
<script>fetch("/api/hello", { method: "POST", body: JSON.stringify({ webdriver: navigator.webdriver, agent: navigator.userAgent, url: location.pathname }) });
setInterval(async () => { if ((await (await fetch("/api/person")).json()).now) location = "/v3/signin/done"; }, 300);</script>`;

const PAGE = `<!doctype html><html lang="en"><meta charset="utf-8"><title>Flow (practice)</title><style>
body { margin: 0; font: 14px sans-serif; background: #111; color: #eee; height: 100vh; overflow: hidden }
[hidden] { display: none !important }
flow-home-page, flow-projects-page, flow-projects-grid, flow-grid, flow-prompt-box, flow-agent-panel, flow-creative-agent-prompt-box { display: block }
mat-icon { font: 11px monospace; opacity: .7; margin: 0 4px } button { padding: 8px; margin: 4px }
flow-grid { display: flex; flex-wrap: wrap; gap: 8px; padding: 12px; height: 46vh; overflow: auto } flow-grid-tile-container { display: block; width: 150px; height: 200px; background: #333; overflow: hidden }
flow-video-tile, flow-image-tile, flow-pending-tile, flow-error-tile { display: block; padding: 6px } flow-grid-tile-container img { width: 100%; height: 80px }
flow-prompt-box { position: fixed; bottom: 20px; left: 20px; right: 340px; background: #222; padding: 12px; border-radius: 12px } .ProseMirror { min-height: 40px; background: #000; padding: 8px; white-space: pre-wrap; outline: none }
.ProseMirror:empty::before { content: attr(data-placeholder); color: #777 }
flow-agent-panel { position: fixed; right: 0; top: 0; bottom: 0; width: 300px; background: #1c2430; padding: 8px }
.cdk-overlay-pane { position: fixed; left: 120px; bottom: 170px; background: #2a2a2a; padding: 12px; border: 1px solid #555; z-index: 20; max-width: 560px }
[aria-checked="true"], [aria-pressed="true"], [aria-selected="true"] { outline: 2px solid #6cf }
.glue-cookie-notification-bar { position: fixed; left: 0; right: 0; bottom: 0; background: #fff; color: #000; padding: 16px; z-index: 40 }
.walkthrough-click-shield, .g1-promo-dialog-backdrop { position: fixed; inset: 0; background: #0008; z-index: 30 } flow-home-walkthrough-card, flow-g1-promo-dialog, app-onboarding-dialog { position: fixed; display: block; left: 30%; top: 30%; background: #345; padding: 20px; z-index: 31 }
.chip-container img { width: 30px; height: 30px } .settings-content > * { margin: 6px 0 }
</style><body><header><b>Flow (practice page)</b> <a href="https://accounts.google.com/SignOutOptions?practice" aria-label="Google Account: Practice User (practice@example.com)">account</a></header><main id="root"></main><div id="over"></div><script src="/app.js"></script></body></html>`;

/** The page itself. It runs in the browser. */
function app() {
  const root = document.getElementById("root"), over = document.getElementById("over");
  const S = { tab: "explore", panel: true, command: "", mode: "image", sub: "ingredients", aspect: "16:9", count: 2, length: 8, index: 5, text: "", chip: null, tiles: [], frames: 0 };
  let K = null, cover = { cookie: false, tour: false, promo: false }, seen = "", kept = false;
  const icon = n => `<mat-icon class="notranslate">${n}</mat-icon>`, project = () => /^\/project\/([^/]+)$/.exec(location.pathname)?.[1];
  const api = async (p, body) => (await fetch(p, body === undefined ? {} : { method: "POST", body: typeof body === "string" ? body : JSON.stringify(body) })).json();
  const quality = () => K.model === "quality", omni = () => K.model === "omni", agentOn = () => K.layout === "panel" && K.agent;
  const names = { lite: "Veo 3.1 - Lite", omni: "Omni 1.2 Flash", quality: "Veo 3.1 - Quality" };

  function home() {
    root.innerHTML = `<flow-home-page><div role="tablist"><button role="tab" aria-selected="${S.tab === "explore"}" data-tab="explore">${icon("explore")}Explore</button><button role="tab" aria-selected="${S.tab === "projects"}" data-tab="projects">${icon("grid_view")}Projects</button></div>
      ${S.tab === "projects" ? `<flow-projects-page><flow-projects-grid><button data-do="new">${icon("add_2")}New project</button></flow-projects-grid></flow-projects-page>` : "<p>Ideas from others</p>"}</flow-home-page>`;
  }
  function chips() {
    const frames = K.layout === "command" ? S.command === "motion_blur" : S.mode === "video" && S.sub === "frames";
    if (!frames) return "";
    return (S.chip ? `<button class="chip-container"><img alt="${S.chip}" src="/image/x"></button>` : `<button class="empty-chip" data-do="start">Start</button>`) + `<button class="empty-chip" data-do="end">End</button>`;
  }
  function editor() {
    const free = !agentOn();
    root.innerHTML = `<div class="bar">${K.layout === "command" ? `<flow-agent-centric-nav-rail><button data-do="rail">${icon("add")}</button></flow-agent-centric-nav-rail>` : `<button data-do="add">${icon("add")}</button>`}</div><flow-grid></flow-grid>
      <flow-prompt-box class="${K.layout === "command" ? "is-agent-centric" : ""}"><div class="chips"></div><div class="ProseMirror" contenteditable="true" role="textbox" data-placeholder="What do you want to create?"></div>
      ${K.layout === "command" ? `<button data-do="add">${icon("add")}</button><span class="slot"></span>` : ""}
      ${K.layout === "panel" ? `<flow-agent-mode-switch hidden><button class="switch" data-do="agent"></button></flow-agent-mode-switch>` : ""}
      <button class="settings-trigger-button" data-do="settings"></button><span class="go"></span></flow-prompt-box>
      ${K.layout === "panel" ? `<flow-agent-panel hidden><button>${icon("forum")}</button><button data-do="panel">${icon("right_panel_close")}</button><flow-creative-agent-prompt-box><button>${icon("close")}</button><div class="ProseMirror" contenteditable="true"></div><button>${icon("add")}</button></flow-creative-agent-prompt-box></flow-agent-panel>` : ""}`;
    const box = root.querySelector("flow-prompt-box .ProseMirror");
    box.addEventListener("beforeinput", e => {
      if (!e.isTrusted) { e.preventDefault(); return void api("/api/untrusted"); }
      if (/\n/.test(e.data ?? "") || /insert(Paragraph|LineBreak)/.test(e.inputType)) {          // the text field of Flow takes a new line for the Enter key
        const first = (e.data ?? "").split("\n")[0]; e.preventDefault(); box.textContent += first; S.text = box.textContent; void send();
      }
    });
    box.addEventListener("input", () => { S.text = box.innerText.replace(/\n$/, ""); if (K.layout === "command" && /^\/$/.test(S.text.trim())) menu(); parts(); });
    void free; parts(); tiles();
  }
  /** The small parts of the prompt box that change. */
  function parts() {
    const q = s => root.querySelector(s), ready = !agentOn() && (K.layout !== "command" || S.command);
    if (!q("flow-prompt-box")) return;
    q(".chips").innerHTML = chips();
    const t = q(".settings-trigger-button"); t.hidden = !ready; t.innerHTML = `${S.mode === "video" || S.command ? names[K.model] : "Nano Banana 2.1"}${icon(S.aspect === "9:16" ? "crop_9_16" : "crop_16_9")}x${S.count}`;
    if (K.layout === "panel") {
      q("flow-agent-panel").hidden = !(K.agent && S.panel);
      const sw = q("flow-agent-mode-switch"); sw.hidden = K.agent && S.panel; sw.firstChild.setAttribute("aria-pressed", K.agent); sw.firstChild.innerHTML = icon(K.agent ? "spark" : "spark_off");
    }
    if (K.layout === "command") q(".slot").innerHTML = S.command ? `<flow-direct-command-chip>${icon(S.command)}<button class="direct-command-chip-remove" data-do="unchip">${icon("close")}</button></flow-direct-command-chip>` : "";
    const video = S.mode === "video" || S.command, needs = chips() && !S.chip;
    q(".go").innerHTML = video && quality() && ready ? `<button class="prompt-warning-button">${icon("info")}</button>` : `<button data-do="send" ${S.text.trim() && ready && !needs ? "" : "disabled"}>${icon("arrow_forward")}</button>`;
  }

  function tiles() {
    const g = root.querySelector("flow-grid");
    if (!g) return;
    for (const t of [...S.tiles].reverse()) {
      const state = t.kind === "image" ? "image" : t.state === "done" && t.late && !t.loaded ? "working" : t.state, old = g.querySelector(`[data-id="${t.id}"]`);
      if (old?.dataset.state === state) { const p = old.querySelector(".loading-percentage"); if (p) p.textContent = `${t.percent}%`; continue; }
      const el = document.createElement("flow-grid-tile-container");          // a finished clip gets a new box, like on the real page
      el.dataset.id = t.id; el.dataset.state = state; el.setAttribute("aria-label", t.title);
      el.innerHTML = state === "working" ? `<flow-pending-tile><div class="loading-percentage">${t.percent}%</div></flow-pending-tile>` : state === "failed" ? `<flow-error-tile>${icon("error")}<div>${t.says}</div></flow-error-tile>`
        : state === "image" ? `<flow-image-tile><img src="/image/${t.id}"></flow-image-tile>` : `<flow-video-tile data-do="clip"><img src="${t.loaded ? `/asb/${t.id}=w400` : `/image/${t.id}`}"></flow-video-tile>`;
      if (old) old.replaceWith(el); else g.prepend(el);
    }
  }
  async function refresh() {
    const before = K && [K.layout, K.agent, K.model].join();
    K = await api(`/api/state?project=${project() ?? ""}`);
    const known = new Map(S.tiles.map(t => [t.id, t]));
    S.tiles = K.items.map(i => ({ ...i, loaded: known.get(i.id)?.loaded ?? (!kept && i.state === "done") }));          // clips that were finished before the page was loaded have the address of the original file
    if (!kept) { kept = true; S.panel = true; cover = { cookie: K.covers && !localStorage.cookie, tour: false, promo: false }; if (K.covers) { setTimeout(() => { cover.tour = !localStorage.tour; covers(); }, 700); setTimeout(() => { cover.promo = true; covers(); }, 1300); } if (K.chip === "always" && localStorage.chip) S.chip = localStorage.chip; }
    const here = project() ? "editor" : /^\/project\/.+\/edit\//.test(location.pathname) ? "clip" : "home";
    if (here !== seen) { seen = here; if (here === "home") home(); else if (here === "editor") editor(); else root.innerHTML = `<flow-scene-builder><flow-edit-video-prompt-box><div class="ProseMirror" contenteditable="true"></div><button>${icon("arrow_forward")}</button></flow-edit-video-prompt-box></flow-scene-builder>`; }
    else { tiles(); if (before !== [K.layout, K.agent, K.model].join()) parts(); }
    covers();
  }
  function covers() {
    const want = `${K.terms ? `<app-onboarding-dialog>Flow's terms (practice)</app-onboarding-dialog>` : ""}${cover.cookie ? `<div class="glue-cookie-notification-bar">Cookies <button class="glue-cookie-notification-bar__accept" data-do="cookie">OK</button><button class="glue-cookie-notification-bar__reject" data-do="cookie">No thanks</button></div>` : ""}
      ${cover.tour && seen === "home" ? `<div class="walkthrough-click-shield"></div><flow-home-walkthrough-card>Welcome <div class="walkthrough-actions"><button class="flow-button-transparent" data-do="tour">Skip</button><button>Next</button></div></flow-home-walkthrough-card>` : ""}
      ${cover.promo && seen === "home" ? `<div class="g1-promo-dialog-backdrop"></div><flow-g1-promo-dialog>20 credits <button class="claim-button">Claim</button><button class="close-button" data-do="promo">${icon("close")}</button></flow-g1-promo-dialog>` : ""}`;
    let c = document.getElementById("covers"); if (!c) { c = document.createElement("div"); c.id = "covers"; document.body.append(c); }
    if (c.dataset.is !== want) { c.dataset.is = want; c.innerHTML = want; }
  }

  // ---- what opens over the page
  const pane = html => { over.innerHTML = `<div class="cdk-overlay-pane">${html}</div>`; };
  const radio = (group, value, on, label) => `<button role="radio" aria-checked="${on}" data-set="${group}" data-value="${value}">${label}</button>`;
  function settings() {
    const video = S.mode === "video" || S.command, max = K.plan ? 12 : 7;
    pane(`<flow-prompt-box-settings><div class="settings-content">
      ${S.command ? "" : `<div role="radiogroup">${radio("mode", "image", S.mode === "image", `${icon("image")}Image`)}${radio("mode", "video", S.mode === "video", `${icon("videocam")}Video`)}</div>`}
      ${S.command || !video ? "" : `<div role="radiogroup">${radio("sub", "frames", S.sub === "frames", `${icon("crop_free")}Frames`)}${radio("sub", "ingredients", S.sub === "ingredients", `${icon("chrome_extension")}Ingredients`)}</div>`}
      <div role="radiogroup">${radio("aspect", "16:9", S.aspect === "16:9", `${icon("crop_16_9")}16:9`)}${radio("aspect", "9:16", S.aspect === "9:16", `${icon("crop_9_16")}9:16`)}</div>
      <div role="radiogroup">${radio("res", "1k", true, "1k")}${radio("res", "4k", false, "4k")}</div>
      <button type="button">${video ? names[K.model] : "Nano Banana 2.1"}${icon("arrow_drop_down")}</button>
      ${!video ? "" : omni() ? `<flow-duration-slider><input type="range" min="0" max="${max}" step="1" value="${Math.min(max, S.index)}"><span class="duration-slider-value">${S.index + 3} seconds</span></flow-duration-slider>` : `<div role="radiogroup">${[4, 6, 8].map(n => radio("length", n, S.length === n, `${n}s`)).join("")}</div>`}
      <div role="radiogroup">${[1, 2, 3, 4].map(n => radio("count", n, S.count === n, `x${n}`)).join("")}</div>
      <flow-credit-cost-label class="settings-credit-cost"><span class="credit-cost-label"><span>Generating will use ${video ? 10 * S.count : 0} credits</span></span></flow-credit-cost-label></div></flow-prompt-box-settings>`);
    over.querySelector("input[type=range]")?.addEventListener("input", e => { if (!e.isTrusted) return void api("/api/untrusted"); S.index = Number(e.target.value); over.querySelector(".duration-slider-value").textContent = `${S.index + 3} seconds`; });
  }
  function menu() {
    pane(`<flow-direct-command-menu><div class="direct-command-options" role="listbox">${["image", "videocam", "motion_blur"].map(c => `<button class="direct-command-option" role="option" data-command="${c}">${icon(c)}</button>`).join("")}</div></flow-direct-command-menu>`);
  }
  const uploadItem = role => `<input id="file" type="file" hidden><button ${role} data-do="upload">${icon("upload")}Upload</button>`;
  function takeFile(close) {
    const f = over.querySelector("#file");
    f.addEventListener("change", () => { const x = f.files[0]; if (close) over.innerHTML = ""; void x.arrayBuffer().then(b => fetch(`/api/upload?project=${project()}&name=${encodeURIComponent(x.name)}`, { method: "POST", body: b })); });
  }
  function upload() {
    if (K.layout === "command") return void picker();
    pane(`<div role="menu">${uploadItem(`role="menuitem"`)}</div>`); takeFile(true);
  }
  async function picker(q = "") {
    if (!over.querySelector("flow-add-menu-popover-content input[type=text]")) {
      pane(`<flow-add-menu-popover-content><input type="text" placeholder="Search">${uploadItem(`class="sidebar-upload-btn"`)}<div class="list"></div></flow-add-menu-popover-content>`); takeFile(false);
      let t; over.querySelector("input").addEventListener("input", e => { clearTimeout(t); t = setTimeout(() => void picker(e.target.value), 200); });
    }
    const list = q ? await api(`/api/search?q=${encodeURIComponent(q)}`) : [{ id: "old", title: "clstudio-0000000000.png" }], el = over.querySelector(".list");
    if (el) el.innerHTML = list.map(i => `<button class="asset-item" role="option" data-asset="${i.title}">${icon("image")}<span class="asset-name">${i.title}</span></button>`).join("");
  }
  async function send() {
    const text = S.text.trim(); if (!text) return;
    if (/IGNORED/.test(text)) return;          // the click has no effect
    const box = root.querySelector("flow-prompt-box .ProseMirror");
    S.text = ""; box.textContent = ""; parts();
    const picture = chips() ? S.chip : null;
    if (picture && K.chip === "always") localStorage.chip = picture;
    if (K.chip === "no") S.chip = null;
    const r = await api("/api/make", { project: project(), prompt: text, aspect: S.aspect, count: S.count, seconds: omni() ? S.index + 3 : S.length, model: names[K.model], mode: S.command ? "video" : S.mode, picture });
    if (r.error) { const n = document.createElement("mat-snack-bar-container"); n.textContent = r.error; n.style.cssText = "position:fixed;left:0;top:40px;background:#a00;padding:10px"; document.body.append(n); }
    parts(); await refresh();
  }

  document.addEventListener("click", e => {
    const b = e.target.closest("button, [data-do]");
    if (!b || b.disabled) return;
    if (!e.isTrusted) { if (b.dataset.do !== undefined || b.dataset.set) void api("/api/untrusted"); return; }
    const d = b.dataset;
    if (d.tab) { S.tab = d.tab; home(); }
    if (d.set) { S[d.set] = d.set === "count" || d.set === "length" ? Number(d.value) : d.value; settings(); parts(); }
    if (d.command) { S.command = d.command; S.text = ""; root.querySelector("flow-prompt-box .ProseMirror").textContent = ""; over.innerHTML = ""; parts(); }
    if (d.asset) { const p = over.querySelector("flow-add-menu-popover-content"); S.pick = d.asset; p.insertAdjacentHTML("beforeend", `<button class="detail-add-to-prompt-btn" data-do="use">Add to prompt</button>`); }
    const act = {
      new: async () => { const { id } = await api("/api/new"); setTimeout(() => { history.pushState(null, "", `/project/${id}`); void refresh(); }, 400); },
      cookie: () => { cover.cookie = false; localStorage.cookie = 1; covers(); }, tour: () => { cover.tour = false; localStorage.tour = 1; covers(); }, promo: () => { cover.promo = false; covers(); },
      panel: () => setTimeout(() => { S.panel = false; parts(); }, 300), agent: () => { K.agent = !K.agent; void api(`/api/agent?on=${K.agent}`); setTimeout(parts, 300); },
      settings, add: upload, rail: () => { document.title = "wrong add button"; void api("/api/untrusted"); }, upload: () => over.querySelector("#file").click(), start: () => void picker(), end: () => void picker(),
      use: () => { S.chip = S.pick; over.innerHTML = ""; parts(); }, unchip: () => { S.command = ""; S.chip = null; parts(); }, send: () => void send(), clip: () => { history.pushState(null, "", `/project/${project()}/edit/${b.closest("[data-id]").dataset.id}`); void refresh(); },
    }[d.do];
    if (act) void act();
  });
  document.addEventListener("keydown", e => { if (e.key === "Escape" && e.isTrusted) over.innerHTML = ""; });
  addEventListener("popstate", () => void refresh());
  void refresh(); setInterval(() => void refresh(), 300);
}
