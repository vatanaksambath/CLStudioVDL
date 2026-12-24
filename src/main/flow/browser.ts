// The user's own browser for Google Flow.
// Google lets nobody sign in inside the window of another app ("Couldn't sign you in. This browser or app may not be secure"), so Flow opens in the real
// Chrome of this computer (or Edge, Brave, Chromium), in a profile folder of its own: the user signs in on Google's normal page, once, and the app never
// sees the password. The app talks to this browser only inside this computer (127.0.0.1), and to no page before the user is signed in.
import { execFile, execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { Page, talk } from "./cdp";

export interface Browser { name: string; file: string }
export interface Tab { id: string; url: string; title: string; ws: string }

interface Machine { platform: string; env: Record<string, string | undefined>; home: string; exists: (f: string) => boolean }
const HERE = (): Machine => ({ platform: process.platform, env: process.env, home: os.homedir(), exists: f => fs.existsSync(f) });

/** Chrome first, because it is Google's own; every Windows PC has at least Edge. Safari and Firefox cannot be used by the app. */
export function findBrowser(m: Machine = HERE()): Browser | null {
  if (m.env.FAS_BROWSER !== undefined) return m.env.FAS_BROWSER ? { name: "Test browser", file: m.env.FAS_BROWSER } : null;          // tests only; empty = "none is installed"
  const all: Browser[] = [], add = (name: string, ...files: string[]) => files.forEach(file => all.push({ name, file }));
  if (m.platform === "darwin") {
    for (const name of ["Google Chrome", "Microsoft Edge", "Brave Browser", "Chromium"]) add(name, ...["/Applications", `${m.home}/Applications`].map(d => `${d}/${name}.app/Contents/MacOS/${name}`));
  } else if (m.platform === "win32") {
    const roots = [m.env.ProgramFiles, m.env.ProgramW6432, m.env["ProgramFiles(x86)"], m.env.LOCALAPPDATA].filter((r): r is string => !!r);
    for (const [name, file] of [["Google Chrome", "Google\\Chrome\\Application\\chrome.exe"], ["Microsoft Edge", "Microsoft\\Edge\\Application\\msedge.exe"], ["Brave", "BraveSoftware\\Brave-Browser\\Application\\brave.exe"], ["Chromium", "Chromium\\Application\\chrome.exe"]])
      add(name, ...roots.map(r => path.win32.join(r, file)));
  } else {
    const dirs = [...(m.env.PATH ?? "").split(":"), "/usr/bin", "/usr/local/bin", "/opt/google/chrome"].filter(Boolean);
    for (const [name, files] of [["Google Chrome", ["google-chrome-stable", "google-chrome", "chrome"]], ["Microsoft Edge", ["microsoft-edge-stable", "microsoft-edge"]], ["Brave", ["brave-browser"]], ["Chromium", ["chromium", "chromium-browser"]]] as const)
      add(name, ...dirs.flatMap(d => files.map(f => `${d}/${f}`)));
  }
  return all.find(b => m.exists(b.file)) ?? null;
}

const sleep = (ms: number) => new Promise<void>(r => setTimeout(r, ms));
const freePort = () => new Promise<number>((res, rej) => {
  const s = net.createServer(); s.once("error", rej);
  s.listen(0, "127.0.0.1", () => { const p = (s.address() as net.AddressInfo).port; s.close(() => res(p)); });
});
const alive = (pid: number) => { try { process.kill(pid, 0); return true; } catch (e) { return (e as NodeJS.ErrnoException).code === "EPERM"; } };

/** What the user has to do before Flow can work. The message is written for the user. */
export class NeedsUser extends Error {
  /** The queue stops and keeps the clip: trying the next one at once would only fail in the same way. */
  readonly pause = true;
  constructor(message: string, readonly what: "browser" | "sign_in" | "decision" | "credits" | "slow_down" | "page") { super(message); this.name = "NeedsUser"; }
}

/** The prompt went to Flow, and the app does not know how it ended. Never made again without the user: that could cost the credits twice. */
export class Unsure extends Error {
  readonly final = true;
  constructor(message: string, readonly pause = false) { super(message); this.name = "Unsure"; }
}

export const NO_BROWSER = "Flow opens in Google Chrome, but there is no Chrome on this computer. Install it from google.com/chrome (free), then click Open Google Flow again.";

export class FlowBrowser {
  private port = 0;
  private pid = 0;                              // of a browser that this app started
  private page: Page | null = null;
  private starting: Promise<void> | null = null;
  private lookedBack = false;                   // for a browser that is still open from the last time
  /** The browser runs without any connection to the app, only for the sign-in. */
  plain = false;

  constructor(private dir: string, private log: (m: string, lvl?: "info" | "warn" | "error") => void, private find: () => Browser | null = findBrowser, private patience = 60_000) {}

  name(): string | null { return this.find()?.name ?? null; }

  private file() { return path.join(this.dir, "clstudio.json"); }
  private async version(port: number, ms = 2000): Promise<string | null> {
    if (!port) return null;
    try { const r = await fetch(`http://127.0.0.1:${port}/json/version`, { signal: AbortSignal.timeout(ms) }); return r.ok ? (await r.json() as { webSocketDebuggerUrl?: string }).webSocketDebuggerUrl ?? null : null; }
    catch { return null; }
  }

  /** Is the Flow browser open and connected? One that is still open from the last time (the app was closed the hard way) is used again. */
  async running(): Promise<boolean> {
    if (this.plain) return false;
    if (await this.version(this.port, 20_000)) return true;          // a closed one refuses at once; a busy computer can need long for the answer
    this.port = 0; this.drop();
    if (this.lookedBack) return false;
    this.lookedBack = true;
    try {
      const last = JSON.parse(fs.readFileSync(this.file(), "utf8")) as { port: number; browser: string };
      if (await this.version(last.port) === last.browser) { this.port = last.port; return true; }          // the address holds a secret number: it is really this browser and not another program
    } catch { /* first time */ }
    return false;
  }

  /** The process that holds the profile folder now. Chrome writes it into a link (Mac, Linux); on Windows it is the one the app started. */
  private holder(): number {
    if (process.platform !== "win32") {
      try {
        const pid = Number(/-(\d+)$/.exec(fs.readlinkSync(path.join(this.dir, "SingletonLock")))?.[1] ?? 0);
        // after a power cut the link is old and the number can belong to any other program: only a process that was started with this folder counts
        if (pid && alive(pid) && execFileSync("ps", ["-ww", "-o", "command=", "-p", String(pid)], { encoding: "utf8" }).includes(this.dir)) return pid;
        for (const f of ["SingletonLock", "SingletonSocket", "SingletonCookie"]) fs.rmSync(path.join(this.dir, f), { force: true });          // nobody: an old lock would only make Chrome ask
      } catch { /* no link, or the process has just ended */ }
    }
    return this.pid && alive(this.pid) ? this.pid : 0;
  }

  /** Is the browser still on its way? On a Mac also when it waits for the user's "Open". */
  private there(): boolean {
    if (process.platform === "win32") return this.holder() > 0;
    try { return execFileSync("ps", ["-ww", "-A", "-o", "command="], { encoding: "utf8" }).includes(`--user-data-dir=${this.dir}`); } catch { return false; }
  }

  private launch(b: Browser, args: string[]): void {
    const own = (process.env.FAS_BROWSER_ARGS ?? "").split(" ").filter(Boolean);          // tests only
    const all = [`--user-data-dir=${this.dir}`, "--no-first-run", "--no-default-browser-check", "--hide-crash-restore-bubble", ...own, ...args];
    this.pid = 0;
    // a Mac opens programs through "open": then the window comes to the front, and the browser does not count as a part of this app
    const bundle = process.platform === "darwin" ? /^(.*?\.app)\/Contents\/MacOS\//.exec(b.file)?.[1] : undefined;
    if (bundle) { execFile("/usr/bin/open", ["-n", "-a", bundle, "--args", ...all], e => { if (e) this.log(`${b.name} did not open: ${e.message}`, "error"); }); return; }
    const child = spawn(b.file, all, { stdio: "ignore", detached: process.platform !== "win32" });
    child.on("error", e => this.log(`${b.name} did not open: ${e.message}`, "error"));
    child.unref(); this.pid = child.pid ?? 0;
  }

  /** Opens the browser with the connection, or does nothing when it is open. */
  async start(url: string): Promise<void> {
    if (await this.running()) return;
    this.starting ??= this.startNow(url).finally(() => { this.starting = null; });
    return this.starting;
  }
  private async startNow(url: string): Promise<void> {
    const b = this.find();
    if (!b) throw new NeedsUser(NO_BROWSER, "browser");
    await this.endHolder();
    fs.mkdirSync(this.dir, { recursive: true });
    const port = await freePort();
    // the last three: Flow goes on working while its window is behind other windows
    this.launch(b, [`--remote-debugging-port=${port}`, "--window-size=1360,900", "--disable-backgrounding-occluded-windows", "--disable-renderer-backgrounding", "--disable-background-timer-throttling", url]);
    const began = Date.now(), spent = () => Date.now() - began;
    while (spent() < this.patience || (spent() < 3 * this.patience && this.there())) {          // the very first start of a new Chrome can take more than a minute on a slow Mac
      const browser = await this.version(port);
      if (browser) { this.port = port; this.plain = false; fs.writeFileSync(this.file(), JSON.stringify({ port, browser }), { mode: 0o600 }); return; }
      await sleep(spent() < this.patience ? 150 : 1000);
    }
    if (!this.holder()) throw new Error(`${b.name} did not start. ${process.platform === "darwin" ? `If your Mac asks whether you want to open ${b.name}, click Open. Then` : `Open ${b.name} once yourself to see what it says. Then`} click Open Google Flow again.`);
    throw new Error(`${b.name} opened, but the app cannot reach it. Close the ${b.name} window of Flow and try again. If it stays like this, a company rule or a security program on this computer blocks it.`);
  }

  /** The same browser and profile without any connection: for the rare case that Google still refuses the sign-in. */
  async startPlain(url: string): Promise<void> {
    const b = this.find();
    if (!b) throw new NeedsUser(NO_BROWSER, "browser");
    if (this.plain) { this.launch(b, [url]); return; }          // it is open: Chrome gives the address to the open window and brings it to the front. Closed: it opens again
    this.plain = true;
    try {
      await this.close(); await this.endHolder();
      fs.mkdirSync(this.dir, { recursive: true });
      this.launch(b, ["--window-size=1360,900", url]);
    } catch (e) { this.plain = false; throw e; }
  }
  /** The user is done with the sign-in in the plain browser. */
  async endPlain(): Promise<void> { if (this.plain) { await this.endHolder(); this.plain = false; } }

  /** Asks a browser that holds the profile to end, the way closing the program does (the sign-in is saved). */
  private async endHolder(): Promise<void> {
    const pid = this.holder();
    if (!pid) return;
    if (process.platform === "win32") await new Promise<void>(r => execFile("taskkill", ["/PID", String(pid)], () => r()));          // without /F: Windows asks its windows to close
    else try { process.kill(pid, "SIGTERM"); } catch { /* it ended */ }
    for (let n = 0; n < 100 && alive(pid); n++) await sleep(100);
    // it hangs: on a Mac the user could not close it with its button either. It is only the window of Flow, never the user's normal browser
    if (process.platform !== "win32" && alive(pid)) { try { process.kill(pid, "SIGKILL"); } catch { /* it ended */ } for (let n = 0; n < 30 && alive(pid); n++) await sleep(100); }
    if (alive(pid)) throw new Error("The browser window of Flow is still open. Close it, then try again.");
  }

  async tabs(): Promise<Tab[]> {
    if (!this.port) return [];
    try {
      const r = await fetch(`http://127.0.0.1:${this.port}/json/list`, { signal: AbortSignal.timeout(15_000) });
      return (await r.json() as { id: string; type: string; url: string; title: string; webSocketDebuggerUrl: string }[]).filter(t => t.type === "page").map(t => ({ id: t.id, url: t.url, title: t.title, ws: t.webSocketDebuggerUrl }));
    } catch { return []; }
  }

  async newTab(url: string): Promise<void> { await fetch(`http://127.0.0.1:${this.port}/json/new?${encodeURIComponent(url)}`, { method: "PUT", signal: AbortSignal.timeout(20_000) }).catch(() => { throw new Error("The browser of Flow does not answer. Close its window, then click Open Google Flow again."); }); }

  /** Brings a tab to the front without connecting to it. */
  async show(tab: Tab): Promise<void> { await fetch(`http://127.0.0.1:${this.port}/json/activate/${tab.id}`, { signal: AbortSignal.timeout(3000) }).catch(() => undefined); }

  async connect(tab: Tab): Promise<Page> {
    if (this.page?.open && this.page.id === tab.id) return this.page;
    this.drop();
    return (this.page = await Page.open(tab.id, tab.ws));
  }
  private drop(): void { this.page?.close(); this.page = null; }

  /** Closes the browser like the user would. Only this one, never the user's normal Chrome. */
  async close(): Promise<void> {
    this.drop();
    const ws = await this.version(this.port);
    if (ws) {
      const pid = this.holder();
      await talk(ws, "Browser.close").catch(() => undefined);
      for (let n = 0; n < 50 && (pid ? alive(pid) : await this.version(this.port)); n++) await sleep(100);
    }
    this.port = 0;
  }
}
