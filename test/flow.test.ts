// Google Flow without a browser: which browser is taken, whose clip is whose, and which map is accepted. The rest is in test/flow-live.mjs (real browser).
import { test } from "node:test";
import assert from "node:assert/strict";
import { findBrowser } from "../src/main/flow/browser.ts";
import { follow } from "../src/main/flow/driver.ts";
import { BUNDLED, validMap } from "../src/main/flow/selectors.ts";
import type { Tile } from "../src/main/flow/pageScript.ts";

const pc = (platform: string, files: string[], env: Record<string, string> = {}) => findBrowser({ platform, env, home: "/Users/zara", exists: f => files.includes(f) });

test("the browser for Flow: Chrome first, then Edge, Brave, Chromium", () => {
  const chrome = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", edge = "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge";
  assert.deepEqual(pc("darwin", [edge, chrome]), { name: "Google Chrome", file: chrome });
  assert.equal(pc("darwin", [edge])!.name, "Microsoft Edge");
  assert.equal(pc("darwin", [`/Users/zara${chrome}`])!.file, `/Users/zara${chrome}`);
  assert.equal(pc("darwin", ["/Applications/Safari.app/Contents/MacOS/Safari"]), null);
  const env = { ProgramFiles: "C:\\Program Files", "ProgramFiles(x86)": "C:\\Program Files (x86)", LOCALAPPDATA: "C:\\Users\\Zara\\AppData\\Local" };
  const own = "C:\\Users\\Zara\\AppData\\Local\\Google\\Chrome\\Application\\chrome.exe", msedge = "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe";
  assert.equal(pc("win32", [msedge, own], env)!.file, own); assert.equal(pc("win32", [msedge], env)!.name, "Microsoft Edge");
  assert.equal(pc("linux", ["/usr/bin/google-chrome-stable"], { PATH: "/usr/bin" })!.name, "Google Chrome");
});

test("whose clip is whose, also after Flow has drawn the list again", () => {
  const t = (id: string, state: Tile["state"] = "done"): Tile => ({ id, state, kind: "video", title: "", video: "", picture: "", says: "" });
  assert.equal(follow([t("b"), t("a")], [t("c", "working"), t("b"), t("a")]).size, 0);          // the names are still the same
  // everything has a new name after loading again: the oldest is the oldest
  const f = follow([t("b", "working"), t("a")], [t("3", "working"), t("2"), t("1")]);
  assert.deepEqual([f.get("1"), f.get("2"), f.get("3")], ["a", "b", undefined]);
  // a failed clip can be gone
  const g = follow([t("c"), t("b", "failed"), t("a")], [t("2"), t("1")]);
  assert.deepEqual([g.get("1"), g.get("2")], ["a", "c"]);
});

test("a map from the internet may only lead to Google's own pages and must be complete", () => {
  const copy = () => structuredClone(BUNDLED) as typeof BUNDLED;
  assert.ok(validMap(copy()));
  assert.ok(!validMap({ ...copy(), flowUrl: "https://flow.google.com.example.com/" })); assert.ok(!validMap({ ...copy(), format: 1 }));
  const a = copy(); a.pages.flow = ["https://example.com/"]; assert.ok(!validMap(a));
  const b = copy(); delete (b.find as Record<string, unknown>).send; assert.ok(!validMap(b));
  const c = copy(); c.words.slow = "("; assert.ok(!validMap(c));
  assert.ok(!validMap(null));
});
