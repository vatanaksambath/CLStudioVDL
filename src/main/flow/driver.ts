// FlowDriver: makes clips in Google Flow, in the user's own browser and with the user's own Google account.
// Clicks and typing reach the page like those of a person with a mouse and a keyboard: one clip after the other, with pauses.
// Flow has no official way for other apps to do this. What the app needs to know about the page is in the Flow map (config/flow-selectors.json).
import { randomBytes } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { type FlowBrowser, NeedsUser, type Tab, Unsure } from "./browser";
import type { Page } from "./cdp";
import { call, fill, type Look, type Option, type Point, type Slider, type Tile } from "./pageScript";
import type { FlowMap } from "./selectors";
import type { FlowStatus } from "../../shared/types";

const sleep = (ms: number, signal?: AbortSignal) => new Promise<void>((res, rej) => {
  if (signal?.aborted) return rej(new Error("cancelled"));
  const stop = () => { clearTimeout(t); rej(new Error("cancelled")); }, t = setTimeout(() => { signal?.removeEventListener("abort", stop); res(); }, ms);
  signal?.addEventListener("abort", stop, { once: true });
});

interface Shot { sent: boolean }
/** One after the other: who writes into the page has the turn. */
class Turn {
  private line: (() => void)[] = [];
  private held = false;
  private end = () => { const next = this.line.shift(); if (next) next(); else this.held = false; };
  async take(): Promise<() => void> { if (this.held) await new Promise<void>(r => this.line.push(r)); this.held = true; return this.end; }
  /** Only when nobody writes now. */
  takeIfFree(): (() => void) | null { if (this.held) return null; this.held = true; return this.end; }
}
export interface ClipOptions { imagePath?: string; aspect?: string; seconds?: number; signal: AbortSignal }

/**
 * Which box of the grid was which one before? Flow draws a box new when its clip is finished, and all of them when the page is loaded again.
 * Both lists are newest first; new clips come in at the front. Gives: name of the box now -> its name before.
 */
export function follow(before: Tile[], now: Tile[]): Map<string, string> {
  const out = new Map<string, string>(), had = new Set(before.map(t => t.id)), same = new Set(now.map(t => t.id).filter(id => had.has(id)));
  // the boxes that kept their name are fixed points; between two of them the order counts, from the oldest one
  const parts = (l: Tile[]) => { const p = new Map<string, Tile[]>([["", []]]); let at = ""; for (const t of l) if (same.has(t.id)) p.set(at = t.id, []); else p.get(at)!.push(t); return p; };
  const match = (a: Tile[], b: Tile[]) => { for (let n = 1; n <= Math.min(a.length, b.length); n++) out.set(b[b.length - n].id, a[a.length - n].id); };
  const was = parts(before);
  for (const [at, b] of parts(now)) {
    const a = was.get(at) ?? [], bad = (t: Tile) => t.state === "failed", good = (t: Tile) => !bad(t);
    if (a.length <= b.length) match(a, b); else { match(a.filter(good), b.filter(good)); match(a.filter(bad), b.filter(bad)); }          // failed clips can be gone after the page was loaded again
  }
  return out;
}

/** What the parts of the page are called in messages for the user. */
const PARTS: Record<string, string> = {
  trigger: "the settings of the prompt box", promptBox: "the prompt box", send: "the arrow button that starts a clip", newProject: "the button New project", pane: "the settings of the prompt box",
  video: "the choice Video", frames: "the choice Frames", add: "the + button for pictures", uploadItem: "Upload", startChip: "the place for the start picture", picker: "the list of pictures", commandVideo: "the command /video", commandFrames: "the command /animate",
};

export class FlowDriver {
  private turn = new Turn();                                       // only one clip at a time is written into the page
  private shots: Shot[] = [];                                      // clips that Flow makes now, the oldest first
  private owner = new Map<string, Shot | null>();                  // box of the grid -> whose clip it is; null = it was there before
  private grid: Tile[] = [];                                       // the clips of the project at the last look, newest first
  private load = "";                                               // changes when the page is loaded again
  private loadSeen = 0;
  private loadedAt = 0;
  private line: Page | null = null;
  private onFlow = 0;                                              // since when the window shows Flow
  private project = "";
  private lastSent = 0;
  private told = new Set<string>();                                // hints for the log that are needed only once
  private readonly url: string;
  private readonly origin: string;
  /** A message that the user has to see now. */
  onNotice: (m: string) => void = () => undefined;

  constructor(public map: FlowMap, flowUrl: string, readonly browser: FlowBrowser, private log: (m: string, lvl?: "info" | "warn" | "error") => void) {
    this.url = flowUrl || map.flowUrl; this.origin = new URL("/", this.url).href;
  }

  // ---------------------------------------------------------------- the window
  private at(url: string): "flow" | "out" | "sign_in" | "refused" | "else" {
    const p = this.map.pages, has = (l: string[]) => l.some(x => url.includes(x));
    if (has(p.refused)) return "refused";
    if (has(p.signIn)) return "sign_in";
    if (!url.startsWith(this.origin) && !p.flow.some(u => url.startsWith(u))) return "else";
    return has(p.signedOut) ? "out" : "flow";
  }
  private inProject(url: string): boolean { return this.at(url) === "flow" && this.map.pages.project.some(x => url.includes(x)); }
  /** The address of the project itself, also when one of its clips or another part of it is open. */
  private root(url: string): string {
    const here = url.split(/[?#]/)[0], cut = this.map.pages.project.find(x => here.includes(x));
    if (!cut) return here;
    const at = here.indexOf(cut) + cut.length;
    return here.slice(0, at) + here.slice(at).split("/")[0];
  }

  private async tab(): Promise<Tab | null> {
    const tabs = await this.browser.tabs(), at = (k: string) => tabs.find(t => this.at(t.url) === k);
    return tabs.find(t => t.id === this.line?.id && this.at(t.url) === "flow") ?? tabs.find(t => this.inProject(t.url)) ?? at("flow") ?? at("refused") ?? at("sign_in") ?? at("out") ?? null;
  }

  /** Opens Flow in the user's browser, or brings it to the front. The user signs in there, on Google's own page. */
  async open(): Promise<void> {
    if (this.browser.plain) return this.browser.startPlain(this.url);
    if (!(await this.browser.running())) return void await this.browser.start(this.url);
    const tab = await this.tab();
    if (tab && this.at(tab.url) !== "refused") await this.browser.show(tab); else await this.browser.newTab(this.url);
  }

  /** "I'm signed in": the plain window is closed, and the same browser opens again with the line to the app. */
  async signedIn(): Promise<void> { await this.browser.endPlain(); await this.browser.start(this.url); }

  async status(): Promise<FlowStatus> {
    const base = { selectorsVersion: this.map.version, browser: this.browser.name(), url: "", loggedIn: null, promptReady: false, open: false };
    if (this.browser.plain) return { ...base, open: true, step: "sign_in_plain" };
    if (!(await this.browser.running())) return { ...base, step: base.browser ? "closed" : "no_browser" };
    const tab = await this.tab(), at = tab ? this.at(tab.url) : "else", here = { ...base, open: true, url: tab?.url ?? "" };
    if (at !== "flow") { this.onFlow = 0; this.letGo(); }
    if (at === "refused") {          // Google said "Couldn't sign you in": the same browser again, without any line to the app
      this.log("Google did not accept the sign-in in this window. A new window opens: sign in there.", "warn");
      await this.browser.startPlain(this.url);
      return { ...here, loggedIn: false, step: "sign_in_plain" };
    }
    if (at !== "flow") return { ...here, loggedIn: at === "else" ? null : false, step: "sign_in" };
    // for a moment the address is Flow's also for somebody who is not signed in: only its own parts, or some time without another page, prove the sign-in
    this.onFlow ||= Date.now();
    if (!this.line?.open && Date.now() - this.onFlow < 1500) return { ...here, step: "loading" };
    const s = await this.look().catch(() => null), inside = !!s && (s.has.inside > 0 || Date.now() - this.onFlow > 12_000);
    return { ...here, url: s?.url ?? here.url, loggedIn: inside || null, promptReady: inside && this.inProject(s.url) && s.has.promptBox > 0, step: inside ? "ready" : "loading" };
  }

  // ---------------------------------------------------------------- reading the page
  private letGo(): void { this.line?.close(); this.line = null; }

  private async page(): Promise<Page> {
    if (this.line?.open) return this.line;
    if (this.browser.plain) throw new NeedsUser("Finish the sign-in first: sign in to Google in the browser window, then click “I'm signed in” in the app (Flow account).", "sign_in");
    if (!(await this.browser.running())) throw new NeedsUser("The Flow window is closed. Open it: Flow account → Open Google Flow.", "sign_in");
    const tab = await this.tab();
    if (!tab || this.at(tab.url) !== "flow") throw new NeedsUser("Sign in to Google Flow first: Flow account → Open Google Flow.", "sign_in");
    return (this.line = await this.browser.connect(tab));
  }
  private async ask<T>(fn: Parameters<typeof call>[0], ...args: unknown[]): Promise<T> { return (await this.page()).run<T>(call(fn, ...args)); }

  private async look(): Promise<Look> {
    const s = await this.ask<Look>("look", this.map.find, this.map.grid);
    if (this.at(s.url) !== "flow") {          // Google wants a new sign-in: no line to the app during that
      this.letGo();
      if (/^(about|[a-z]+-error):/.test(s.url)) throw new NeedsUser("The Flow page did not load. Look at the browser window: maybe it asks you something, or there is no internet. Then press Start again.", "page");
      throw new NeedsUser("Sign in to Google Flow in the browser window first (Flow account → Open Google Flow), then press Start again.", "sign_in");
    }
    return s;
  }
  private option(name: string, vars: Record<string, string> = {}): Promise<Option | null> { return this.ask<Option | null>("option", fill(this.map.find[name], vars)); }

  private changed(name: string): NeedsUser {
    return new NeedsUser(`The app does not find ${PARTS[name] ?? `“${name}”`} on the Flow page. Google may have changed the page. Click “Inspect Flow” on the page Flow account and send the two files to support; until then you can make the clip in Flow by hand.`, "page");
  }

  /** Waits until something is on the page. */
  private async until(names: string | string[], ms: number, signal?: AbortSignal): Promise<Look | null> {
    const list = [names].flat(), end = Date.now() + ms;
    for (;;) {
      const s = await this.look();
      if (list.some(n => s.has[n])) return s;
      if (Date.now() > end) return null;
      await sleep(250, signal);
    }
  }

  // ---------------------------------------------------------------- mouse and keyboard
  private async click(name: string, vars: Record<string, string> = {}): Promise<void> {
    const rules = fill(this.map.find[name], vars);
    let p: Point | null = null;
    for (let n = 0; n < 24; n++) {
      p = await this.ask<Point | null>("point", rules);
      if (p && !p.cover) break;
      if (p && n % 4 === 3) await this.clearWay(await this.look());          // a tip or the cookie bar lies on top of it
      await sleep(250);
    }
    if (!p) throw this.changed(name);
    if (p.cover) throw new NeedsUser(`Something in the Flow window lies on top of ${PARTS[name] ?? `“${name}”`} (${p.cover}). Close it in the browser, then press Start again.`, "page");
    const page = await this.page(), at = { x: p.x, y: p.y }, press = { ...at, button: "left", clickCount: 1 };
    await page.send("Input.dispatchMouseEvent", { type: "mouseMoved", ...at });
    await sleep(60 + Math.random() * 120);
    await page.send("Input.dispatchMouseEvent", { type: "mousePressed", ...press });
    await sleep(40 + Math.random() * 80);
    await page.send("Input.dispatchMouseEvent", { type: "mouseReleased", ...press });
  }

  /** `command` = what the key does in a text field. A Mac needs it: there ⌘A works through the menu of the app and not through the key alone. */
  private async key(key: string, code: string, keyCode: number, o: { modifiers?: number; command?: string; text?: string } = {}): Promise<void> {
    const page = await this.page(), k = { key, code, windowsVirtualKeyCode: keyCode, modifiers: o.modifiers ?? 0 };
    await page.send("Input.dispatchKeyEvent", { type: o.text ? "keyDown" : "rawKeyDown", ...k, ...(o.text ? { text: o.text } : {}), ...(o.command ? { commands: [o.command] } : {}) });
    await page.send("Input.dispatchKeyEvent", { type: "keyUp", ...k });
  }
  private escape(): Promise<void> { return this.key("Escape", "Escape", 27); }

  private plain(s: string): string { return s.replace(/[\s\u200b\ufeff]+/g, " ").trim(); }
  private async written(): Promise<string> { return this.plain(await this.ask<string>("value", this.map.find.promptBox)); }

  private async emptyBox(): Promise<void> {
    await this.click("promptBox");
    await this.ask("focus", this.map.find.promptBox);
    if (!(await this.written())) return;          // in an empty box the Delete key would take away the picture or the command
    await this.key("a", "KeyA", 65, { modifiers: process.platform === "darwin" ? 4 : 2, command: "selectAll" });
    await this.key("Backspace", "Backspace", 8);
  }

  private async typePrompt(text: string): Promise<void> {
    await this.emptyBox();
    await (await this.page()).send("Input.insertText", { text });
    await sleep(300);
    const got = await this.written(), want = this.plain(text);
    if (got.slice(0, 40) !== want.slice(0, 40) || got.length > want.length + 20) throw new Error("The prompt was not typed correctly into Flow.");          // much longer = the old prompt is still there
  }

  // ---------------------------------------------------------------- getting the page ready
  /** Closes what covers the page and asks for no decision: tips, news, an offer, the cookie bar (with "No thanks"). */
  private async clearWay(s: Look): Promise<boolean> {
    const names = ["cookieNo", "cookieOk", "tourSkip", "promoClose", "newsClose"].filter(n => s.has[n]);
    let p: Point | null = null;
    for (const n of names) { p = await this.ask<Point | null>("point", this.map.find[n]); if (p && !p.cover) break; }          // several can be open: first the one on top
    if (!p) return false;
    if (p.cover) { await this.escape(); await sleep(700); return true; }
    const page = await this.page(), press = { x: p.x, y: p.y, button: "left", clickCount: 1 };
    await page.send("Input.dispatchMouseEvent", { type: "mousePressed", ...press }); await page.send("Input.dispatchMouseEvent", { type: "mouseReleased", ...press });
    await sleep(700);
    return true;
  }

  /** Flow's terms, rights to an uploaded picture, "Is it you?": only the user can answer. */
  private async question(signal: AbortSignal): Promise<void> {
    const m = "Google Flow asks you something in its window (for example its terms). Read it and answer it there. The app waits and then goes on.";
    this.log(m, "warn"); this.onNotice(m);
    const tab = await this.tab(); if (tab) await this.browser.show(tab);
    for (const end = Date.now() + 300_000; Date.now() < end;) { await sleep(1000, signal); if (!(await this.look()).has.question) return; }
    throw new NeedsUser("Google Flow still waits for your answer in its window. Answer it, then press Start again.", "decision");
  }

  /** Waits until the window shows Flow to somebody who is signed in. Google can send this user through its own pages for a moment, too. */
  private async arrive(signal: AbortSignal): Promise<void> {
    for (let n = 0, calm = 0, out = 0; n < 80 && !this.browser.plain; n++) {
      const tab = await this.tab(), at = tab ? this.at(tab.url) : "none";
      if (at === "flow") {          // at the start the address is Flow's for a moment, whoever it is
        if (++calm > 3 || this.line?.open) { const s = await this.look().catch(() => null); if (s && (s.has.inside || calm > 30)) return; }
      } else {
        calm = 0; this.letGo();
        if (at === "refused" || (at === "out" && ++out > 15)) break;          // the page about Flow (/about) is where somebody ends who is not signed in
        if (!tab && n === 10) await this.browser.newTab(this.url).catch(() => undefined);
      }
      await sleep(400, signal);
    }
    await this.page();          // says what is missing
  }

  /** Opens Flow and brings the page to the point where a prompt can be written: a project is open, nothing lies on top, Flow's own agent is off. */
  private async prepare(frames: boolean, signal: AbortSignal): Promise<void> {
    if (!(await this.browser.running()) && !this.browser.plain) { this.log("Opening Google Flow…"); await this.browser.start(this.url); }
    await this.arrive(signal);
    await this.awake();
    let missing = "promptBox";
    for (const end = Date.now() + this.map.times.ready; Date.now() < end;) {
      const s = await this.look(), on = (k: string) => s.has[k] > 0;
      if (on("question")) { await this.question(signal); continue; }
      if (await this.clearWay(s)) continue;
      if (!this.inProject(s.url)) {
        missing = "newProject";
        if (this.shots.length && this.project) { await this.go(this.project); continue; }          // Flow still makes clips in the project of before
        if (on("newProject")) {
          this.log("Opening a new Flow project…"); await this.click("newProject");
          for (let n = 0; n < 60 && !this.inProject((await this.look()).url); n++) await sleep(500, signal);
        } else if (on("projectsTab")) { await this.click("projectsTab"); await sleep(1000, signal); } else await sleep(700, signal);
        continue;
      }
      missing = "trigger";
      if (s.url.split(/[?#]/)[0] !== this.root(s.url)) { await this.go(this.root(s.url)); continue; }          // one clip is open: its prompt box would change this clip
      if (s.tiles.length >= this.map.grid.full && !this.shots.length) { this.log("This Flow project is full of clips. The app opens a new one."); await this.go(this.url); continue; }
      if (on("chipWithPicture")) { await this.oldPicture(signal); continue; }
      if (on("agentPanel") && on("agentPanelClose") && !on("trigger")) { await this.click("agentPanelClose"); await sleep(1200, signal); continue; }
      if (on("agentOn")) { this.log("Switching off the agent in Flow, so that your prompts are used word for word."); await this.click("agentOn"); await sleep(1500, signal); continue; }
      if (on("commandBox")) { if (await this.command(s, frames, signal)) return this.use(s.url); continue; }
      if (on("trigger") && on("promptBox")) return this.use(s.url);
      await sleep(700, signal);
    }
    throw this.changed(missing);
  }

  /** The page must be drawn: in a small-made window or a tab behind another one a click never arrives. A window that is only behind other windows is fine. */
  private async awake(): Promise<void> {
    const page = await this.page();
    await page.send("Emulation.setFocusEmulationEnabled", { enabled: false });
    if (await page.run<boolean>("document.hidden")) {
      const w = await page.send<{ windowId: number; bounds: { windowState?: string } }>("Browser.getWindowForTarget").catch(() => null);
      if (w?.bounds.windowState === "minimized") await page.send("Browser.setWindowBounds", { windowId: w.windowId, bounds: { windowState: "normal" } });
      await page.send("Page.bringToFront");
      await sleep(400);
    }
    await page.send("Emulation.setFocusEmulationEnabled", { enabled: true });          // the page works on while the user is in another window
  }

  private use(url: string): void {
    const project = this.root(url);
    if (project !== this.project) { this.project = project; this.grid = []; this.owner = new Map(); this.load = ""; this.loadSeen = 0; }
  }

  private reloaded = "";
  /** A start picture of an earlier clip is still in the prompt box. The page is loaded again; if that does not help, the app opens a new project. */
  private async oldPicture(signal: AbortSignal): Promise<void> {
    const here = (await this.look()).url;
    if (this.reloaded !== here) { this.reloaded = here; await this.go(null); return; }
    this.reloaded = "";
    for (let n = 0; this.shots.length && n < 600; n++) { if (n % 60 === 59) await this.go(null); await sleep(1000, signal); }          // first the clips that Flow makes now
    await this.go(this.url);
  }

  /** The newest prompt box of Flow: "/" opens a small list; its choice "video" or "animate" shows the settings. */
  private async command(s: Look, frames: boolean, signal: AbortSignal): Promise<boolean> {
    const chip = frames ? "chipFrames" : "chipVideo", item = frames ? "commandFrames" : "commandVideo";
    if (s.has[chip] && s.has.trigger) return true;
    if (s.has.chipRemove) { await this.click("chipRemove"); await sleep(600, signal); return false; }
    await this.emptyBox();
    await this.key("/", "Slash", 191, { text: "/" });
    if (!(await this.until(item, 6000, signal))) { await this.escape(); throw this.changed(item); }
    await this.click(item);
    await this.until(chip, 5000, signal);
    return false;
  }

  /** Loads the page again (null) or another one. Clips that Flow makes go on; the app finds them again in the grid. */
  private async go(url: string | null): Promise<void> { await (await this.page()).go(url); this.loadedAt = Date.now(); }

  /** Video, start picture or not, shape, one clip at a time, length. Returns what Flow says about the model and the price. */
  private async settings(o: ClipOptions, signal: AbortSignal): Promise<string> {
    await this.click("trigger");
    if (!(await this.until("pane", 8000, signal))) { await this.click("trigger"); if (!(await this.until("pane", 8000, signal))) throw this.changed("pane"); }
    const choose = async (name: string, vars: Record<string, string> = {}): Promise<boolean> => {
      for (let n = 0; n < 6; n++) {
        const x = await this.option(name, vars);
        if (x?.on) return true;
        if (!x) { if (n >= 2) return false; await sleep(300, signal); continue; }
        await this.click(name, vars); await sleep(500, signal);
      }
      return false;
    };
    const chip = (await this.look()).has[o.imagePath ? "chipFrames" : "chipVideo"] > 0;          // chosen with the command already
    if (!chip && !(await choose("video"))) throw this.changed("video");
    if (o.imagePath && !chip && !(await choose("frames"))) throw this.changed("frames");
    const model = (await this.option("model"))?.words ?? "";
    if (o.aspect && !(await choose(o.aspect === "16:9" ? "wide" : "tall"))) this.hint(`The app could not choose the shape ${o.aspect} in Flow. Choose it once in Flow's settings.`);
    if (!(await choose("one"))) this.hint("The app could not set Flow to one clip for each prompt. Choose x1 once in Flow's settings, or every prompt costs more credits.");
    if (o.seconds) await this.length(o.seconds, model, choose);
    const cost = (await this.option("cost"))?.words ?? "";
    let s = await this.look();
    for (let n = 0; n < 3 && s.has.pane; n++) { await this.escape(); await sleep(450, signal); s = await this.look(); }
    if (s.has.noCredits) throw this.noCredits();
    return [model, cost].filter(Boolean).join(", ");
  }
  /** The length that was asked for, or the next longer one of this model. Too short clips are never made: they would cost credits for nothing. */
  private async length(seconds: number, model: string, choose: (name: string, vars: Record<string, string>) => Promise<boolean>): Promise<void> {
    const name = model ? `The model “${model}”` : "The model that is chosen in Flow";
    const tooLong = (max: number) => new NeedsUser(`${name} makes clips of up to ${max} seconds with your account, but the app is set to ${seconds} seconds. Choose another model in Flow (Omni 1.2 Flash makes up to 10 seconds, with a Google AI plan up to 15), or set a shorter clip length in Settings.`, "page");
    const slider = () => this.ask<Slider | null>("slider", this.map.find.lengthSlider), s = await slider();
    if (s) {
      const start = s.min === 0 ? this.map.clip.sliderStart : 0, want = Math.max(s.min, seconds - start);
      if (want > s.max) throw tooLong(s.max + start);
      await this.ask("focus", this.map.find.lengthSlider);
      for (let n = 0; n < Math.abs(want - s.value); n++) { if (want > s.value) await this.key("ArrowUp", "ArrowUp", 38); else await this.key("ArrowDown", "ArrowDown", 40); }
      await sleep(300);
      if ((await slider())?.value !== want) this.hint(`The app could not set the clip length to ${seconds} seconds. Set it once in Flow's settings.`);
      return;
    }
    const offered = (await this.ask<string[]>("list", this.map.find.lengths)).map(w => parseInt(w, 10)).sort((a, b) => a - b);
    if (!offered.length) return;          // this model has only one length
    const next = offered.find(n => n >= seconds);
    if (!next) throw tooLong(offered[offered.length - 1]);
    if (!(await choose("length", { seconds: String(next) }))) this.hint(`The app could not set the clip length to ${next} seconds. Set it once in Flow's settings.`);
  }
  private hint(m: string): void { if (!this.told.has(m)) { this.told.add(m); this.log(m, "warn"); } }
  private noCredits(): NeedsUser { return new NeedsUser("Your Google account has not enough credits for the model that is chosen in Flow. Choose a cheaper model in Flow (for example Veo Lite), or wait for new credits.", "credits"); }

  /** Puts the start picture into the prompt box: upload, then choose it in Flow's list. */
  private async attach(file: string, signal: AbortSignal): Promise<void> {
    if (!fs.existsSync(file)) throw new Error(`Picture not found: ${file}`);
    // Flow finds an uploaded picture by its name, so it gets one that exists only once
    const name = `clstudio-${randomBytes(5).toString("hex")}`, dir = fs.mkdtempSync(path.join(os.tmpdir(), "clstudio-flow-")), copy = path.join(dir, name + (path.extname(file).toLowerCase() || ".png"));
    fs.copyFileSync(file, copy);
    const page = await this.page();
    try {
      const s = await this.look(), way = s.has.commandBox || !s.has.add ? "addInBox" : "add";
      await this.click(way);
      if (!(await this.until("uploadItem", 8000, signal))) throw this.changed("uploadItem");
      await page.send("Page.setInterceptFileChooserDialog", { enabled: true });
      try {
        const asked = page.next("Page.fileChooserOpened", 15_000);
        await this.click("uploadItem");
        const c = await asked;
        if (!c?.backendNodeId) throw this.changed("uploadItem");
        await page.send("DOM.setFileInputFiles", { files: [copy], backendNodeId: c.backendNodeId });
      } finally { await page.send("Page.setInterceptFileChooserDialog", { enabled: false }).catch(() => undefined); }
      let typed = 0;
      for (const end = Date.now() + this.map.times.upload; Date.now() < end;) {
        await sleep(700, signal);
        const l = await this.look();
        if (l.has.question) { await this.question(signal); continue; }
        if (l.has.chipWithPicture) { if (l.has.picker) await this.escape(); return; }
        if (l.has.pickerOk) { await this.click("pickerOk"); await sleep(1200, signal); continue; }
        if (l.has.picker) {
          if (await this.option("pickerItem", { name })) { await this.click("pickerItem", { name }); await sleep(1200, signal); continue; }
          if (l.has.pickerSearch && Date.now() - typed > 6000) {          // a new picture is not always in the list at once: search again
            await this.click("pickerSearch");
            await this.key("a", "KeyA", 65, { modifiers: process.platform === "darwin" ? 4 : 2, command: "selectAll" });
            await page.send("Input.insertText", { text: name }); typed = Date.now();
          }
          continue;
        }
        if (l.has.startChip) { await this.click("startChip"); await sleep(900, signal); }
      }
      throw new Error("Flow did not take the start picture. Try again, or put it into Flow by hand.");
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  }

  // ---------------------------------------------------------------- the clips
  /** Looks at the grid and remembers whose clip is in which box. */
  private async clips(): Promise<Tile[]> {
    const s = await this.look();
    if (this.project && this.shots.length && s.url.split(/[?#]/)[0] !== this.project) return this.grid;          // the user looks at one clip or at another project
    const now = s.tiles.filter(t => t.kind !== "image");
    if (s.load !== this.load) {          // loaded again: wait until the grid is complete
      this.loadSeen ||= Date.now();
      if (now.length < this.grid.filter(t => t.state !== "failed").length && Date.now() - this.loadSeen < 30_000) return this.grid;
      this.load = s.load; this.loadSeen = 0;
    }
    const was = follow(this.grid, now), owner = new Map<string, Shot | null>();
    for (const t of now) { const o = this.owner.get(t.id) ?? this.owner.get(was.get(t.id) ?? ""); if (o !== undefined && (o === null || this.shots.includes(o))) owner.set(t.id, o); else if (this.owner.has(t.id) || was.has(t.id)) owner.set(t.id, null); }
    for (const t of [...now].reverse()) if (!owner.has(t.id)) {          // a new box belongs to the clip that was sent first and has none yet
      const taken = new Set(owner.values());
      owner.set(t.id, this.shots.find(x => x.sent && !taken.has(x)) ?? null);
    }
    this.owner = owner; this.grid = now;
    return now;
  }
  private mine(shot: Shot): Tile | undefined { return this.grid.find(t => this.owner.get(t.id) === shot); }

  private refusal(says: string): Error {
    const w = this.map.words, is = (re: string) => new RegExp(re, "i").test(says), quote = says ? ` Flow says: “${says}”` : "";
    if (is(w.slow)) return new NeedsUser(`Google asks for a break (“unusual activity”). Wait 30 to 60 minutes, then press Start again, with longer pauses between the clips.${quote}`, "slow_down");
    if (is(w.refused)) return new Error(`Flow refused this prompt. Change the words and try again.${quote}`);
    if (is(w.credits)) return new NeedsUser(`Your Google account has no credits left for this model. Choose a cheaper model in Flow or wait for new credits.${quote}`, "credits");
    return new Error(`Flow could not make this clip.${quote}`);
  }

  /** Clicks the arrow and waits until the new clip shows up in the grid. */
  private async send(shot: Shot, prompt: string, signal: AbortSignal): Promise<void> {
    let s = await this.look();
    if (s.has.picker) { await this.escape(); await sleep(400, signal); }
    for (const end = Date.now() + 60_000; !(s = await this.look()).has.send; await sleep(500, signal)) {          // a picture can still be on its way
      if (s.has.noCredits) throw this.noCredits();
      if (Date.now() > end) throw this.changed("send");
    }
    const rest = this.lastSent + this.map.times.between * (0.8 + Math.random() * 0.6) - Date.now();          // many prompts at once look like a machine, and Google asks for a break
    if (rest > 0) { this.log(`Waiting ${Math.ceil(rest / 1000)} seconds before the next clip, so that Google does not ask for a break.`); await sleep(rest, signal); }
    await this.clips();
    await this.click("send");
    shot.sent = true; this.lastSent = Date.now();
    const text = this.plain(prompt).slice(0, 40), sentAt = Date.now();
    let again = false;
    while (Date.now() - sentAt < 45_000) {
      await sleep(800, signal);
      await this.clips();
      if (this.mine(shot)) return;
      s = await this.look();
      if (s.url.split(/[?#]/)[0] !== this.project) { await this.go(this.project); continue; }          // the user opened something else in this window
      const waits = (await this.written()).startsWith(text) && s.has.send > 0;          // the prompt is still there: Flow did not take the click
      if (waits && !again && Date.now() - sentAt > 12_000) { again = true; await this.click("send"); }
      if (waits && Date.now() - sentAt > 30_000) { shot.sent = false; throw s.notice ? this.refusal(s.notice) : new Error("Flow did not take the prompt. Look at the Flow window: maybe it asks something."); }
    }
    if (s.notice) { shot.sent = false; throw this.refusal(s.notice); }
  }

  /** After the click on the arrow the clip may exist and be paid, whatever happens to the window: tell the user, and never send it again without the user. */
  private unsure(e: unknown): Error {
    const m = (e as Error).message, pause = !!(e as { pause?: boolean }).pause || !this.line?.open;
    return new Unsure(`${m} The prompt was already sent, so the clip may be ready in Flow: look there first and download it by hand. Retry makes it again and costs the credits again.`, pause);
  }

  /** Makes one clip and gives its address. Several can wait at the same time; only the writing is one after the other. */
  async generate(prompt: string, o: ClipOptions): Promise<string> {
    const { signal } = o, shot: Shot = { sent: false }, done = await this.turn.take();
    prompt = prompt.replace(/\s*\n\s*/g, " ").trim();          // a new line would be the Enter key for Flow and send half of the prompt
    try {
      if (signal.aborted) throw new Error("cancelled");
      await this.prepare(!!o.imagePath, signal);
      const info = await this.settings(o, signal);
      if (o.imagePath) await this.attach(o.imagePath, signal);
      await this.typePrompt(prompt);
      await sleep(400 + Math.random() * 600, signal);
      this.shots.push(shot);
      await this.send(shot, prompt, signal);
      this.log(`Sent to Flow${info ? ` (${info})` : ""}: ${prompt.slice(0, 70)}…`);
    } catch (e) { this.shots = this.shots.filter(x => x !== shot); throw shot.sent && !signal.aborted ? this.unsure(e) : e; }
    finally { done(); }
    try { return await this.wait(shot, signal); }
    finally { this.shots = this.shots.filter(x => x !== shot); }
  }

  private async wait(shot: Shot, signal: AbortSignal): Promise<string> {
    const start = Date.now(), { clip, poll, reload, shown } = this.map.times;
    let ready = 0, missed = 0;          // `ready`: since when the clip is finished, but its address is not on the page yet
    // the time that a laptop sleeps does not count
    for (let spent = 0, last = start; spent < clip; spent += Math.min(Date.now() - last, 30_000), last = Date.now()) {
      await sleep(poll, signal);
      try { await this.clips(); missed = 0; }
      catch (e) { if (++missed > 5 || !this.line?.open || (e as { pause?: boolean }).pause) throw this.unsure(e); continue; }
      const t = this.mine(shot);
      if (t?.state === "failed") throw this.refusal(t.says);
      if (t?.state === "done") { const url = this.address(t); if (url) return url; ready ||= Date.now(); } else ready = 0;
      // Flow does not always show by itself that a clip is ready: load the page again now and then, but never while a prompt is written
      const since = Date.now() - Math.max(start, this.loadedAt), late = since > reload || (ready > 0 && Date.now() - Math.max(ready, this.loadedAt) > shown);
      const free = late ? this.turn.takeIfFree() : null;
      if (free) try { await this.go((await this.look()).url.split(/[?#]/)[0] === this.project ? null : this.project); } catch (e) { throw this.unsure(e); } finally { free(); }
    }
    throw this.unsure(new Error(`Flow showed no finished clip in ${Math.round(clip / 60_000)} minutes.`));
  }

  private address(t: Tile): string | null {
    const base = [t.picture, t.video].map(u => new RegExp(this.map.clip.address).exec(u)?.[1]).find(Boolean);
    return base ? base + this.map.clip.original : /^https?:/.test(t.video) ? t.video : null;
  }

  /** Loads a finished clip with the sign-in of the browser. */
  async download(url: string, dest: string): Promise<string> {
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    const part = `${dest}.part`;
    try {
      for (let n = 0; ; n++) {
        const r = await (await this.page()).load(url, part);
        if (r.status < 400 && /^(video\/|application\/octet-stream)/i.test(r.type) && r.bytes > 10_000) { fs.renameSync(part, dest); return dest; }
        if (n >= 13) throw new Error(`The file could not be loaded (${r.status >= 400 ? r.status : `${r.type || "no answer"}, ${r.bytes} bytes`}).`);
        await sleep(n < 3 ? 2000 : 5000);          // the original file is there a moment after the clip
      }
    } catch (e) { throw this.unsure(e); }
    finally { fs.rmSync(part, { force: true }); }
  }

  /** Opens Flow and a project, so that the first clip starts at once. */
  async waitReady(signal: AbortSignal = new AbortController().signal): Promise<void> { await this.prepare(false, signal); }

  /** Saves a description of the page and a picture of it, so that support can correct the Flow map for everybody. */
  async inspect(outDir: string): Promise<{ json: string; png: string }> {
    await this.awake();
    const page = await this.page(), dump = await this.ask<object>("dump"), shot = await page.send<{ data: string }>("Page.captureScreenshot", { format: "png" });
    fs.mkdirSync(outDir, { recursive: true });
    const base = path.join(outDir, `flow-inspect-${new Date().toISOString().replace(/[:.]/g, "-")}`), json = `${base}.json`, png = `${base}.png`;
    fs.writeFileSync(json, JSON.stringify({ app: "clstudiovdl", map: this.map.version, browser: this.browser.name(), system: process.platform, ...dump }, null, 1));
    fs.writeFileSync(png, Buffer.from(shot.data, "base64"));
    return { json, png };
  }

  /** The app is closed: its Flow window closes too, the user's normal Chrome stays open. */
  async close(): Promise<void> { if (this.browser.plain) await this.browser.endPlain(); else if (await this.browser.running()) await this.browser.close(); }
}
