// The line to one tab of the user's browser (Chrome DevTools Protocol, inside this computer).
import fs from "node:fs";

interface Reply { id?: number; result?: unknown; error?: { code: number; message: string }; method?: string; params?: Record<string, unknown> }
const sleep = (ms: number) => new Promise<void>(r => setTimeout(r, ms));

function dial(url: string): Promise<WebSocket> {
  return new Promise((res, rej) => {
    const ws = new WebSocket(url), t = setTimeout(() => { ws.close(); rej(new Error("The browser does not answer.")); }, 20_000);
    ws.addEventListener("open", () => { clearTimeout(t); res(ws); }, { once: true });
    ws.addEventListener("error", () => { clearTimeout(t); rej(new Error("The browser does not answer.")); }, { once: true });
  });
}

/** One command to the browser itself. */
export async function talk(url: string, method: string): Promise<void> {
  const ws = await dial(url);
  await new Promise<void>(res => { ws.addEventListener("message", () => res(), { once: true }); ws.addEventListener("close", () => res(), { once: true }); ws.send(JSON.stringify({ id: 1, method })); });
  ws.close();
}

export class Page {
  private n = 0;
  private calls = new Map<number, { res: (v: unknown) => void; rej: (e: Error) => void; t: NodeJS.Timeout }>();
  private waits = new Set<{ method: string; res: (p: Record<string, unknown>) => void }>();
  private world = 0;
  /** true while the app itself loads the page again: then a question "Leave this page?" is answered with yes. */
  private leaving = false;
  open = true;

  private constructor(readonly id: string, private ws: WebSocket) {
    ws.addEventListener("message", e => this.got(JSON.parse(String(e.data)) as Reply));
    ws.addEventListener("close", () => this.end());
    ws.addEventListener("error", () => this.end());
  }

  static async open(id: string, url: string): Promise<Page> {
    const p = new Page(id, await dial(url));
    await p.send("Page.enable");
    return p;
  }

  private end(): void {
    if (!this.open) return;
    this.open = false;
    for (const c of this.calls.values()) { clearTimeout(c.t); c.rej(new Error("The Flow window was closed.")); }
    this.calls.clear();
  }
  close(): void { this.end(); try { this.ws.close(); } catch { /* closed */ } }

  private got(m: Reply): void {
    if (m.id) {
      const c = this.calls.get(m.id);
      if (!c) return;
      this.calls.delete(m.id); clearTimeout(c.t);
      if (m.error) c.rej(new Error(m.error.message)); else c.res(m.result);
      return;
    }
    if (m.method === "Page.javascriptDialogOpening" && this.leaving && m.params?.type === "beforeunload") void this.send("Page.handleJavaScriptDialog", { accept: true }).catch(() => undefined);
    for (const w of [...this.waits]) if (w.method === m.method) { this.waits.delete(w); w.res(m.params ?? {}); }
  }

  send<T = unknown>(method: string, params: object = {}, ms = 30_000): Promise<T> {
    if (!this.open) return Promise.reject(new Error("The Flow window was closed."));
    const id = ++this.n;
    return new Promise<T>((res, rej) => {
      this.calls.set(id, { res: res as (v: unknown) => void, rej, t: setTimeout(() => { this.calls.delete(id); rej(new Error(`The browser did not answer (${method}).`)); }, ms) });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }

  /** The next message of this kind, or null when none comes in time. Ask before the click that causes it. */
  next(method: string, ms: number): Promise<Record<string, unknown> | null> {
    return new Promise(res => {
      const w = { method, res: (p: Record<string, unknown>) => { clearTimeout(t); res(p); } }, t = setTimeout(() => { this.waits.delete(w); res(null); }, ms);
      this.waits.add(w);
    });
  }

  /** Runs code of the app next to the page, in a room of its own: names of the app and of the page cannot meet. */
  async run<T>(code: string): Promise<T> {
    for (let n = 0; ; n++) {
      try {
        if (!this.world) {
          const { frameTree } = await this.send<{ frameTree: { frame: { id: string } } }>("Page.getFrameTree");
          this.world = (await this.send<{ executionContextId: number }>("Page.createIsolatedWorld", { frameId: frameTree.frame.id, worldName: "clstudio" })).executionContextId;
        }
        const r = await this.send<{ result: { value: T }; exceptionDetails?: { text: string; exception?: { description?: string } } }>("Runtime.evaluate", { expression: code, contextId: this.world, returnByValue: true, awaitPromise: true });
        if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description?.split("\n")[0] ?? r.exceptionDetails.text);
        return r.result.value;
      } catch (e) {
        if (n >= 8 || !/context|navigat|frame/i.test((e as Error).message)) throw e;          // the page was just loaded again: a new room is needed
        this.world = 0; await sleep(250);
      }
    }
  }

  async go(url: string | null): Promise<void> {
    this.leaving = true; this.world = 0;
    try {
      const loaded = this.next("Page.domContentEventFired", 45_000);
      if (url) await this.send("Page.navigate", { url }); else await this.send("Page.reload");
      await loaded;
    } finally { this.leaving = false; this.world = 0; }
  }

  /** Loads a file with the sign-in of the browser, like the page itself does. */
  async load(url: string, dest: string): Promise<{ status: number; type: string; bytes: number }> {
    const { frameTree } = await this.send<{ frameTree: { frame: { id: string } } }>("Page.getFrameTree");
    const { resource: r } = await this.send<{ resource: { success: boolean; httpStatusCode?: number; stream?: string; netErrorName?: string; headers?: Record<string, string> } }>(
      "Network.loadNetworkResource", { frameId: frameTree.frame.id, url, options: { disableCache: true, includeCredentials: true } }, 180_000);
    const type = Object.entries(r.headers ?? {}).find(([k]) => k.toLowerCase() === "content-type")?.[1] ?? "";
    if (!r.stream) return { status: r.httpStatusCode ?? 0, type: type || (r.netErrorName ?? ""), bytes: 0 };
    let bytes = 0;
    const f = await fs.promises.open(dest, "w");
    try {
      for (;;) {
        const c = await this.send<{ data: string; eof: boolean; base64Encoded?: boolean }>("IO.read", { handle: r.stream, size: 1 << 20 }, 120_000);
        const b = Buffer.from(c.data, c.base64Encoded ? "base64" : "utf8");
        bytes += b.length; await f.write(b);
        if (c.eof) break;
      }
    } finally { await f.close(); await this.send("IO.close", { handle: r.stream }).catch(() => undefined); }
    return { status: r.httpStatusCode ?? 0, type, bytes };
  }
}
