// Settings stored in the user's app-data folder. API keys are encrypted (vault.ts) and never sent to the renderer.
import fs from "node:fs";
import path from "node:path";
import { app, safeStorage } from "electron";
import { Vault } from "./vault";
import type { SecretName, Settings } from "../shared/types";
import { DEFAULT_GEN, DEFAULT_RENDER, currentModels } from "../shared/music";
import { DEFAULT_GROW } from "../shared/grow";
import { market } from "../shared/markets";
import { DEFAULT_STUDIO, SOURCE_PLATFORMS, type StudioSettings } from "../shared/studio";
import { DEFAULT_DUB, dubLanguage, type DubSettings } from "../shared/dub";
import { BUNDLED, MAP_URL } from "./flow/selectors";

const FLOW_URL = BUNDLED.flowUrl;

type Stored = Omit<Settings, "ai" | "music" | "facebook" | "grow" | "studio" | "dub"> & {
  studio: StudioSettings;
  dub: DubSettings;
  grow: Omit<Settings["grow"], "hasYoutubeKey">;
  ai: Omit<Settings["ai"], "hasGeminiKey" | "hasClaudeKey">;
  music: Omit<Settings["music"], "hasKlingKeys" | "hasFalKey">;
  facebook: Omit<Settings["facebook"], "hasToken">;
  secrets: Partial<Record<SecretName, string>>;  // base64 of encrypted bytes
};

const file = () => path.join(app.getPath("userData"), "settings.json");

function defaults(): Stored {
  return {
    outputDir: path.join(app.getPath(process.platform === "darwin" ? "videos" : "documents"), "CLStudioVDL"),          // on a Mac "Movies": macOS asks no question for it, and iCloud does not upload it
    flowUrl: process.env.FAS_FLOW_URL || FLOW_URL,
    selectorsUrl: process.env.FAS_SELECTORS_URL ?? MAP_URL,
    queue: { concurrency: 1, maxAttempts: 2, delayMinMs: 4000, delayMaxMs: 9000 },
    clipSeconds: 8,
    ai: { provider: "gemini", geminiModel: "gemini-flash-latest", claudeModel: "claude-opus-5-5" },
    licenseKey: "",
    music: { ...DEFAULT_GEN },
    musicRender: { ...DEFAULT_RENDER },
    facebook: { pageId: "", graphVersion: "v24.0", discloseAi: true },
    grow: { ...DEFAULT_GROW },
    studio: { ...DEFAULT_STUDIO },
    dub: { ...DEFAULT_DUB },
    secrets: {},
  };
}

let cache: Stored | null = null;

function read(): Stored {
  if (cache) return cache;
  const d = defaults();
  try {
    const j = JSON.parse(fs.readFileSync(file(), "utf8")) as Partial<Stored>;
    cache = { ...d, ...j, queue: { ...d.queue, ...j.queue }, ai: { ...d.ai, ...j.ai },
      music: currentModels({ ...d.music, ...j.music }), musicRender: { ...d.musicRender, ...j.musicRender }, facebook: { ...d.facebook, ...j.facebook }, grow: { ...d.grow, ...j.grow },
      studio: { ...d.studio, ...j.studio }, dub: cleanDub({ ...d.dub, ...j.dub }),
      secrets: { ...j.secrets } };
  } catch { cache = d; }
  // Flow moved to flow.google.com, and the Flow map now comes from the app's own page on GitHub: old settings follow
  if (/^https:\/\/labs\.google\//.test(cache.flowUrl)) cache.flowUrl = FLOW_URL;
  if (process.env.FAS_FLOW_URL) cache.flowUrl = process.env.FAS_FLOW_URL;
  if (process.env.FAS_SELECTORS_URL !== undefined) cache.selectorsUrl = process.env.FAS_SELECTORS_URL; else cache.selectorsUrl ||= MAP_URL;
  return cache;
}

function write(s: Stored): void {
  cache = s;
  fs.mkdirSync(path.dirname(file()), { recursive: true });
  fs.writeFileSync(file(), JSON.stringify(s, null, 2));
}

let box: Vault | undefined;
/** FAS_MAC_KEYS=1 (tests): the way of a Mac on any computer. */
const vault = (): Vault => (box ??= new Vault({ dir: app.getPath("userData"), mac: process.platform === "darwin" || process.env.FAS_MAC_KEYS === "1", system: safeStorage }));

/** How many keys are still in the Mac's keychain (saved by version 1.3.2 or older). They are not read before the user says yes. */
export const keysInKeychain = (): number => Object.values(read().secrets).filter(v => vault().inKeychain(v)).length;
/** Moves them into the app's own file; macOS asks for the password of the Mac once. `move` false: they are forgotten, the user pastes them again. Returns how many work now. */
export function leaveKeychain(move: boolean): number {
  const s = read(), secrets = { ...s.secrets };
  let moved = 0;
  for (const [n, v] of Object.entries(secrets) as [SecretName, string | undefined][]) {
    if (!v || !vault().inKeychain(v)) continue;
    const plain = move ? vault().fromKeychain(v) : undefined;
    if (move && !plain) return moved;          // "Deny": nothing is lost, the app asks again at the next start
    if (plain) { secrets[n] = vault().lock(plain); moved++; } else delete secrets[n];
  }
  write({ ...s, secrets });
  return moved;
}

export function getSettings(): Settings {
  const s = read();
  const { secrets: all, ...rest } = s, secrets = Object.fromEntries(Object.entries(all).filter(([, v]) => !vault().inKeychain(v))) as Stored["secrets"];
  return {
    ...rest,
    ai: { ...s.ai, hasGeminiKey: !!secrets.gemini, hasClaudeKey: !!secrets.claude },
    music: { ...s.music, hasKlingKeys: !!(secrets.klingAccess && secrets.klingSecret), hasFalKey: !!(secrets.fal || process.env.FAL_KEY) },
    facebook: { ...s.facebook, hasToken: !!secrets.facebook },
    grow: { ...s.grow, hasYoutubeKey: !!(secrets.youtube || process.env.YOUTUBE_API_KEY) },
    studio: { ...s.studio, hasTikhubKey: !!(secrets.tikhub || process.env.TIKHUB_API_KEY), hasDtkKey: !!(secrets.dtk || process.env.DTK_API_KEY) },
    dub: { ...s.dub, hasAzureKey: !!(secrets.azure || process.env.AZURE_SPEECH_KEY) },
  };
}

export function updateSettings(patch: Partial<Settings>): Settings {
  const s = read();
  const next: Stored = {
    ...s, ...patch,
    queue: { ...s.queue, ...patch.queue },
    ai: { ...s.ai, ...(patch.ai ? { provider: patch.ai.provider, geminiModel: patch.ai.geminiModel, claudeModel: patch.ai.claudeModel } : {}) },
    music: { ...s.music, ...(patch.music ? stripFlag(stripFlag(patch.music, "hasKlingKeys"), "hasFalKey") : {}) },
    musicRender: { ...s.musicRender, ...patch.musicRender },
    facebook: { ...s.facebook, ...(patch.facebook ? stripFlag(patch.facebook, "hasToken") : {}) },
    grow: { ...s.grow, ...(patch.grow ? stripFlag(patch.grow, "hasYoutubeKey") : {}) },
    studio: cleanStudio({ ...s.studio, ...(patch.studio ? stripFlag(stripFlag(patch.studio, "hasTikhubKey"), "hasDtkKey") : {}) }),
    dub: cleanDub({ ...s.dub, ...(patch.dub ? stripFlag(patch.dub, "hasAzureKey") : {}) }),
    secrets: s.secrets,
  };
  next.music = currentModels(next.music);
  next.music.concurrency = Math.min(4, Math.max(1, Math.round(next.music.concurrency)));
  next.music.maxScenes = Math.min(80, Math.max(1, Math.round(next.music.maxScenes)));
  next.music.formats = (next.music.formats ?? []).filter((a, i, all) => ["9:16", "16:9", "1:1"].includes(a) && all.indexOf(a) === i).slice(0, 2);
  if (!next.music.formats.length) next.music.formats = ["9:16"];
  // target markets: known countries only, main market first; region follows the main market
  const ms = (Array.isArray(next.grow.markets) ? next.grow.markets : []).map(c => String(c).toUpperCase()).filter((c, i, a) => !!market(c) && a.indexOf(c) === i).slice(0, 12);
  const legacy = (next.grow.region || "").toUpperCase();
  next.grow.markets = ms.length ? ms : market(legacy) && legacy !== "US" ? [legacy, ...DEFAULT_GROW.markets.filter(c => c !== legacy)] : [...DEFAULT_GROW.markets];
  next.grow.region = next.grow.markets[0];
  next.grow.youtubeChannelId = (next.grow.youtubeChannelId ?? "").trim();
  next.grow.languages = (next.grow.languages ?? []).filter((l, i, a) => typeof l === "string" && a.indexOf(l) === i).slice(0, 10);
  next.grow.postTimes = (next.grow.postTimes ?? []).map(t => t.trim()).filter(t => /^([01]?\d|2[0-3]):[0-5]\d$/.test(t)).slice(0, 3);
  if (!next.grow.postTimes.length) next.grow.postTimes = [...DEFAULT_GROW.postTimes];
  next.queue.concurrency = Math.min(4, Math.max(1, Math.round(next.queue.concurrency)));
  next.queue.maxAttempts = Math.min(5, Math.max(1, Math.round(next.queue.maxAttempts)));
  write(next);
  return getSettings();
}

/** Web addresses only, known platforms only, numbers in range. */
function cleanStudio(x: StudioSettings): StudioSettings {
  const web = (u: string, d: string) => { try { const v = new URL(u.trim()); return /^https?:$/.test(v.protocol) ? v.href.replace(/\/+$/, "") : d; } catch { return d; } };
  const int = (n: unknown, lo: number, hi: number, d: number) => (Number.isFinite(Number(n)) ? Math.min(hi, Math.max(lo, Math.round(Number(n)))) : d);
  return {
    ...x, tikhubBase: web(x.tikhubBase || "", DEFAULT_STUDIO.tikhubBase), dtkBase: x.dtkBase?.trim() ? web(x.dtkBase, "") : "", instagramUserId: (x.instagramUserId ?? "").replace(/\D/g, ""),
    disabled: (x.disabled ?? []).filter(p => SOURCE_PLATFORMS.some(s => s.id === p)), prefer: (x.prefer ?? []).map(String).slice(0, 10), accounts: [...new Set((x.accounts ?? []).map(a => String(a).trim()).filter(Boolean))].slice(0, 50),
    feeds: (x.feeds ?? []).flatMap(f => { const url = web(String(f?.url ?? ""), ""); return url ? [{ name: String(f.name || new URL(url).host).slice(0, 40), url }] : []; }).slice(0, 10),
    downloadsAtOnce: int(x.downloadsAtOnce, 1, 6, 3), apiPort: int(x.apiPort, 1024, 65535, DEFAULT_STUDIO.apiPort), apiEnabled: !!x.apiEnabled, ttsModel: (x.ttsModel || "auto").trim(), handle: (x.handle ?? "").trim().slice(0, 60),
  };
}

/** Known values only. The region is written the way Microsoft writes it in addresses ("Southeast Asia" -> "southeastasia"). */
function cleanDub(x: DubSettings): DubSettings {
  const one = <T extends string>(v: unknown, list: readonly T[], d: T) => (list.includes(v as T) ? v as T : d), region = String(x.azureRegion ?? "").toLowerCase().replace(/[^a-z0-9]/g, "");
  return {
    listen: one(x.listen, ["tiny", "base", "turbo", "omni", "gemini"], DEFAULT_DUB.listen), target: dubLanguage(x.target) ? x.target : DEFAULT_DUB.target, azureRegion: /^[a-z]{4,}[a-z0-9]*$/.test(region) ? region : DEFAULT_DUB.azureRegion,
    engine: one(x.engine, ["auto", "azure", "gemini", "local"], "auto"), geminiVoiceModel: (x.geminiVoiceModel || "auto").trim(),
  };
}

function stripFlag<T extends object, K extends keyof T>(o: T, k: K): Omit<T, K> {
  const c = { ...o }; delete c[k]; return c;
}

export function setApiKey(which: SecretName, value: string): Settings {
  const s = read();
  const secrets = { ...s.secrets, [which]: value.trim() ? vault().lock(value.trim()) : undefined };
  write({ ...s, secrets });
  return getSettings();
}

export function getApiKeys(): { geminiKey?: string; claudeKey?: string } {
  const s = read();
  return { geminiKey: vault().open(s.secrets.gemini) || process.env.GEMINI_API_KEY, claudeKey: vault().open(s.secrets.claude) || process.env.ANTHROPIC_API_KEY };
}

export function getSecret(which: SecretName): string | undefined {
  const env: Partial<Record<SecretName, string | undefined>> = {
    klingAccess: process.env.KLING_ACCESS_KEY, klingSecret: process.env.KLING_SECRET_KEY, facebook: process.env.FB_PAGE_TOKEN,
    gemini: process.env.GEMINI_API_KEY, claude: process.env.ANTHROPIC_API_KEY, fal: process.env.FAL_KEY, youtube: process.env.YOUTUBE_API_KEY,
    tikhub: process.env.TIKHUB_API_KEY, dtk: process.env.DTK_API_KEY, azure: process.env.AZURE_SPEECH_KEY,
  };
  return vault().open(read().secrets[which]) || env[which];
}
