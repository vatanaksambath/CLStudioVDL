// Settings stored in the user's app-data folder. API keys are encrypted with the OS keychain
// (Electron safeStorage) and never sent to the renderer.
import fs from "node:fs";
import path from "node:path";
import { app, safeStorage } from "electron";
import type { Settings } from "../shared/types";

type Stored = Omit<Settings, "ai"> & {
  ai: Omit<Settings["ai"], "hasGeminiKey" | "hasClaudeKey">;
  secrets: { gemini?: string; claude?: string };  // base64 of encrypted bytes
};

const file = () => path.join(app.getPath("userData"), "settings.json");

function defaults(): Stored {
  return {
    outputDir: path.join(app.getPath("documents"), "FlowAutoStudio"),
    flowUrl: process.env.FAS_FLOW_URL || "https://labs.google/fx/tools/flow",
    selectorsUrl: process.env.FAS_SELECTORS_URL || "",
    queue: { concurrency: 1, maxAttempts: 2, delayMinMs: 4000, delayMaxMs: 9000 },
    clipSeconds: 8,
    ai: { provider: "gemini", geminiModel: "gemini-flash-latest", claudeModel: "claude-opus-5-5" },
    licenseKey: "",
    secrets: {},
  };
}

let cache: Stored | null = null;

function read(): Stored {
  if (cache) return cache;
  const d = defaults();
  try {
    const j = JSON.parse(fs.readFileSync(file(), "utf8")) as Partial<Stored>;
    cache = { ...d, ...j, queue: { ...d.queue, ...j.queue }, ai: { ...d.ai, ...j.ai }, secrets: { ...j.secrets } };
  } catch { cache = d; }
  if (process.env.FAS_FLOW_URL) cache.flowUrl = process.env.FAS_FLOW_URL;
  return cache;
}

function write(s: Stored): void {
  cache = s;
  fs.mkdirSync(path.dirname(file()), { recursive: true });
  fs.writeFileSync(file(), JSON.stringify(s, null, 2));
}

const enc = (v: string) => safeStorage.isEncryptionAvailable()
  ? safeStorage.encryptString(v).toString("base64") : "plain:" + Buffer.from(v).toString("base64");
const dec = (v?: string) => {
  if (!v) return undefined;
  if (v.startsWith("plain:")) return Buffer.from(v.slice(6), "base64").toString();
  try { return safeStorage.decryptString(Buffer.from(v, "base64")); } catch { return undefined; }
};

export function getSettings(): Settings {
  const s = read();
  const { secrets, ...rest } = s;
  return { ...rest, ai: { ...s.ai, hasGeminiKey: !!secrets.gemini, hasClaudeKey: !!secrets.claude } };
}

export function updateSettings(patch: Partial<Settings>): Settings {
  const s = read();
  const next: Stored = {
    ...s, ...patch,
    queue: { ...s.queue, ...patch.queue },
    ai: { ...s.ai, ...(patch.ai ? { provider: patch.ai.provider, geminiModel: patch.ai.geminiModel, claudeModel: patch.ai.claudeModel } : {}) },
    secrets: s.secrets,
  };
  next.queue.concurrency = Math.min(4, Math.max(1, Math.round(next.queue.concurrency)));
  next.queue.maxAttempts = Math.min(5, Math.max(1, Math.round(next.queue.maxAttempts)));
  write(next);
  return getSettings();
}

export function setApiKey(which: "gemini" | "claude", value: string): Settings {
  const s = read();
  const secrets = { ...s.secrets, [which]: value.trim() ? enc(value.trim()) : undefined };
  write({ ...s, secrets });
  return getSettings();
}

export function getApiKeys(): { geminiKey?: string; claudeKey?: string } {
  const s = read();
  return { geminiKey: dec(s.secrets.gemini) || process.env.GEMINI_API_KEY, claudeKey: dec(s.secrets.claude) || process.env.ANTHROPIC_API_KEY };
}
