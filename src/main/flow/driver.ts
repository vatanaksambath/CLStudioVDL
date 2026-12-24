// FlowDriver: controls Google Flow inside an Electron window, using the user's own login.
// Clicks and typing are sent through the Chrome DevTools Protocol, so the page receives
// trusted input events, exactly like a real person using the mouse and keyboard.
import fs from "node:fs";
import path from "node:path";
import { BrowserWindow, type WebContents } from "electron";
import { call, INSTALL_SCRIPT, type Rect } from "./pageScript";
import type { ElementSpec, FlowSelectors } from "./selectors";
import type { FlowStatus } from "../../shared/types";

const sleep = (ms: number, signal?: AbortSignal) => new Promise<void>((res, rej) => {
  const t = setTimeout(res, ms);
  signal?.addEventListener("abort", () => { clearTimeout(t); rej(new Error("cancelled")); }, { once: true });
});

export class FlowDriver {
  private win: BrowserWindow | null = null;
  private claimed = new Set<string>();     // video URLs already given to a job
  private submitLock: Promise<void> = Promise.resolve();
  private seq = 0;                          // submission order, to match results FIFO
  private waiting: number[] = [];
  private shape: string | null = null;      // video shape last chosen in Flow
  private shapeWarned = new Set<string>();

  constructor(public sel: FlowSelectors, private flowUrl: string, private log: (m: string, lvl?: "info" | "warn" | "error") => void) {}

  get wc(): WebContents {
    if (!this.win || this.win.isDestroyed()) throw new Error("Flow window is not open. Click 'Open Flow' first.");
    return this.win.webContents;
  }

  open(): void {
    if (this.win && !this.win.isDestroyed()) { this.win.show(); this.win.focus(); return; }
    this.win = new BrowserWindow({
      width: 1280, height: 860, title: "Google Flow (your account)",
      webPreferences: { partition: "persist:flow", contextIsolation: true, sandbox: true, backgroundThrottling: false },
    });
    // a normal Chrome user agent, so Google shows the standard sign-in page
    const ua = this.win.webContents.getUserAgent().replace(/\sElectron\/\S+/, "").replace(/\s(?:clstudiovdl|flow-auto-studio)\/\S+/i, "");
    this.win.webContents.setUserAgent(ua);
    this.win.webContents.setWindowOpenHandler(({ url }) => {
      // sign-in popups open inside the same window
      void this.win?.loadURL(url);
      return { action: "deny" };
    });
    void this.win.loadURL(this.flowUrl || this.sel.flowUrl);
    this.win.on("closed", () => { this.win = null; });
  }

  isOpen(): boolean { return !!this.win && !this.win.isDestroyed(); }

  private async js<T>(code: string): Promise<T> { return this.wc.executeJavaScript(code, true) as Promise<T>; }

  private async cdp<T = unknown>(method: string, params?: object): Promise<T> {
    const d = this.wc.debugger;
    if (!d.isAttached()) d.attach("1.3");
    return d.sendCommand(method, params) as Promise<T>;
  }

  async status(): Promise<FlowStatus> {
    const base = { selectorsVersion: this.sel.version };
    if (!this.isOpen()) return { ...base, open: false, url: "", loggedIn: null, promptReady: false };
    const url = this.wc.getURL();
    try {
      await this.js(INSTALL_SCRIPT);
      const loggedOut = await this.js<boolean>(call("present", this.sel.loggedOutMarker));
      const promptReady = await this.js<boolean>(call("find", this.sel.promptInput));
      return { ...base, open: true, url, loggedIn: promptReady ? true : loggedOut ? false : null, promptReady };
    } catch {
      return { ...base, open: true, url, loggedIn: null, promptReady: false };
    }
  }

  private async rect(spec: ElementSpec): Promise<Rect | null> {
    return this.js<Rect | null>(call("rect", spec, this.sel.promptInput));
  }

  private async clickAt(r: Rect): Promise<void> {
    const base = { x: r.x, y: r.y, button: "left", clickCount: 1 };
    await this.cdp("Input.dispatchMouseEvent", { type: "mouseMoved", x: r.x, y: r.y });
    await sleep(60 + Math.random() * 120);
    await this.cdp("Input.dispatchMouseEvent", { ...base, type: "mousePressed" });
    await sleep(40 + Math.random() * 80);
    await this.cdp("Input.dispatchMouseEvent", { ...base, type: "mouseReleased" });
  }

  async click(spec: ElementSpec, what: string): Promise<void> {
    const r = await this.rect(spec);
    if (!r) throw new Error(`Could not find "${what}" on the Flow page. Use "Inspect Flow" and send the file to support.`);
    await this.clickAt(r);
  }

  /** `command` = what the key does in a text field. A Mac needs it: there ⌘A works through the menu of the app and not through the key alone. */
  private async key(key: string, code: string, keyCode: number, modifiers = 0, command = ""): Promise<void> {
    await this.cdp("Input.dispatchKeyEvent", { type: "rawKeyDown", key, code, windowsVirtualKeyCode: keyCode, modifiers, ...(command ? { commands: [command] } : {}) });
    await this.cdp("Input.dispatchKeyEvent", { type: "keyUp", key, code, windowsVirtualKeyCode: keyCode, modifiers });
  }

  async typePrompt(text: string): Promise<void> {
    await this.js(INSTALL_SCRIPT);
    const pr = await this.rect(this.sel.promptInput);
    if (!pr) throw new Error("Could not find the prompt box in Flow. Is a project open?");
    await this.clickAt(pr);
    await this.js(call("focusPrompt", this.sel.promptInput));
    const mod = process.platform === "darwin" ? 4 : 2; // Cmd / Ctrl
    await this.key("a", "KeyA", 65, mod, "selectAll");
    await this.key("Backspace", "Backspace", 8);
    await this.cdp("Input.insertText", { text });
    await sleep(300);
    const plain = (s: string) => s.replace(/\s+/g, " ").trim(), val = plain(await this.js<string>(call("promptValue", this.sel.promptInput))), want = plain(text);
    if (val.slice(0, 40) !== want.slice(0, 40) || val.length > want.length + 20)          // much longer = the old prompt is still there
      throw new Error("The prompt was not typed correctly into Flow.");
  }

  /** Frames to Video: put the first-frame picture into Flow's upload field. */
  async attachImage(imagePath: string): Promise<void> {
    if (!fs.existsSync(imagePath)) throw new Error(`Picture not found: ${imagePath}`);
    const { root } = await this.cdp<{ root: { nodeId: number } }>("DOM.getDocument", { depth: -1, pierce: true });
    for (const css of this.sel.frameUploadInput.css ?? []) {
      const { nodeId } = await this.cdp<{ nodeId: number }>("DOM.querySelector", { nodeId: root.nodeId, selector: css });
      if (nodeId) {
        await this.cdp("DOM.setFileInputFiles", { nodeId, files: [path.resolve(imagePath)] });
        await sleep(2500); // upload + thumbnail
        return;
      }
    }
    throw new Error("Could not find Flow's picture upload. Open 'Frames to Video' in Flow first, or use Inspect Flow.");
  }

  async videos(): Promise<string[]> { return this.js<string[]>(call("videos", this.sel.video)); }

  /**
   * Submit one prompt and wait for its video.
   * Submissions are serialised; with several running at once, results are matched in
   * submission order (first new video -> oldest waiting job).
   */
  /**
   * Best effort: choose Landscape 16:9 or Portrait 9:16 in Flow's settings before a generation.
   * Uses the remote Flow map (aspectButton / aspectLandscape / aspectPortrait); returns false if it could not.
   */
  async setAspect(aspect: string): Promise<boolean> {
    if (this.shape === aspect) return true;
    const opt = aspect === "16:9" ? this.sel.aspectLandscape : aspect === "9:16" ? this.sel.aspectPortrait : undefined;
    if (!opt || !this.sel.aspectButton) return false;
    try {
      await this.js(INSTALL_SCRIPT);
      const btn = await this.rect(this.sel.aspectButton);
      if (!btn) return false;
      await this.clickAt(btn);
      await sleep(700);
      const r = await this.rect(opt);
      if (!r) { await this.key("Escape", "Escape", 27); return false; }
      await this.clickAt(r);
      await sleep(500);
      this.shape = aspect;
      return true;
    } catch { return false; }
  }

  async generate(prompt: string, opts: { imagePath?: string; aspect?: string; signal: AbortSignal }): Promise<string> {
    const { signal } = opts;
    let release!: () => void;
    const prev = this.submitLock;
    this.submitLock = new Promise<void>(r => (release = r));
    await prev;
    let ticket: number;
    let errorsBefore: number;
    try {
      if (signal.aborted) throw new Error("cancelled");
      await this.waitReady(signal);
      for (const v of await this.videos()) this.claimed.add(v);   // everything on screen now is old
      errorsBefore = await this.js<number>(call("count", this.sel.errorMarker));
      if (opts.aspect && !(await this.setAspect(opts.aspect)) && !this.shapeWarned.has(opts.aspect)) {
        this.shapeWarned.add(opts.aspect);
        this.log(`Could not choose the ${opts.aspect} shape in Flow automatically. Set it in Flow's settings (${opts.aspect === "16:9" ? "Landscape" : "Portrait"}) so the clips have the right shape.`, "warn");
      }
      if (opts.imagePath) await this.attachImage(opts.imagePath);
      await this.typePrompt(prompt);
      await sleep(400 + Math.random() * 600, signal);
      await this.click(this.sel.submitButton, "Create / Generate button");
      ticket = ++this.seq;
      this.waiting.push(ticket);
      this.log(`Submitted to Flow: ${prompt.slice(0, 70)}…`);
      await sleep(1500, signal);
    } finally { release(); }

    const { generationMs, pollMs } = this.sel.timeouts;
    const deadline = Date.now() + generationMs;
    try {
      while (Date.now() < deadline) {
        await sleep(pollMs, signal);
        if (!this.isOpen()) throw new Error("Flow window was closed.");
        const fresh = (await this.videos()).filter(v => !this.claimed.has(v));
        if (fresh.length && this.waiting[0] === ticket) {
          this.claimed.add(fresh[0]);
          return fresh[0];
        }
        const errors = await this.js<number>(call("count", this.sel.errorMarker));
        if (errors > errorsBefore && this.waiting[0] === ticket)
          throw new Error("Flow reported that the generation failed (policy or server error).");
      }
      throw new Error(`No video after ${Math.round(generationMs / 60000)} minutes.`);
    } finally {
      this.waiting = this.waiting.filter(t => t !== ticket);
    }
  }

  async waitReady(signal?: AbortSignal): Promise<void> {
    const end = Date.now() + this.sel.timeouts.readyMs;
    let triedNewProject = false;
    while (Date.now() < end) {
      const st = await this.status();
      if (st.promptReady) return;
      if (st.loggedIn === false) throw new Error("Please sign in to Google in the Flow window first.");
      if (!triedNewProject) {
        await this.js(INSTALL_SCRIPT).catch(() => undefined);
        const has = await this.js<boolean>(call("find", this.sel.newProjectButton)).catch(() => false);
        if (has) { triedNewProject = true; this.log("Opening a new Flow project…"); await this.click(this.sel.newProjectButton, "New project"); }
      }
      await sleep(1500, signal);
    }
    throw new Error("Flow is not ready (no prompt box). Open a project in the Flow window.");
  }

  /** Download a video URL (http(s) via the Flow session cookies, blob: via the page). */
  async download(url: string, dest: string): Promise<string> {
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    if (url.startsWith("blob:") || url.startsWith("data:")) {
      const b64 = await this.js<string>(call("blobToBase64", url));
      fs.writeFileSync(dest, Buffer.from(b64, "base64"));
    } else {
      const r = await this.wc.session.fetch(url);
      if (!r.ok) throw new Error(`Download failed: HTTP ${r.status}`);
      fs.writeFileSync(dest, Buffer.from(await r.arrayBuffer()));
    }
    if (fs.statSync(dest).size < 10_000) throw new Error("Downloaded file is too small; the video may not be ready.");
    return dest;
  }

  /** Saves a JSON map of the page + a screenshot, so support can update the Flow map remotely. */
  async inspect(outDir: string): Promise<{ json: string; png: string }> {
    fs.mkdirSync(outDir, { recursive: true });
    const stamp = new Date().toISOString().replace(/[:.]/g, "-");
    await this.js(INSTALL_SCRIPT);
    const dump = await this.js<object>(call("dump"));
    const json = path.join(outDir, `flow-inspect-${stamp}.json`);
    fs.writeFileSync(json, JSON.stringify({ selectorsVersion: this.sel.version, app: "clstudiovdl", ...dump }, null, 1));
    const png = path.join(outDir, `flow-inspect-${stamp}.png`);
    fs.writeFileSync(png, (await this.wc.capturePage()).toPNG());
    return { json, png };
  }
}
