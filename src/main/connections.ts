// "Connections" in Settings: each service the user connects with their own account or key, and a live check.
import Anthropic from "@anthropic-ai/sdk";
import { gemini } from "./gemini";
import { getApiKeys, getSecret, getSettings } from "./settings";
import { KlingProvider } from "./music/videoProviders";
import { pickImageModel } from "./music/images";
import { FalLipSync } from "./music/lipsync";
import type { MusicService } from "./music/service";
import { sentence } from "../shared/errors";
import type { FlowStatus } from "../shared/types";
import { NANO_BANANA_PRO } from "../shared/music";
import { googleTrends, youtubeTrending } from "./grow/trends";
import { youtubeStats } from "./grow/analytics";
import { azureFor, azureVoices } from "./dub/voices";

export type ConnectionId = "flow" | "gemini" | "claude" | "kling" | "fal" | "facebook" | "youtube" | "trends" | "azure";
export interface ConnectionResult { ok: boolean; message: string }

const plain = (e: unknown) => sentence(String((e as Error).message ?? e).replace(/^Error: /, "")).slice(0, 240);

export async function testConnection(which: ConnectionId, d: { music: MusicService; flow: () => Promise<FlowStatus> }): Promise<ConnectionResult> {
  const s = getSettings();
  try {
    switch (which) {
      case "flow": {
        const st = await d.flow();
        if (st.step === "no_browser") return { ok: false, message: "Flow needs Google Chrome on this computer (free: google.com/chrome)." };
        if (!st.open) return { ok: false, message: "The Flow window is closed. Open it on the page Flow account." };
        if (st.loggedIn === null) return { ok: false, message: "Flow is still loading. Try again in a moment." };
        return st.loggedIn ? { ok: true, message: `Signed in. Flow is ready in ${st.browser}.` } : { ok: false, message: "Not signed in yet. Sign in to Google in the Flow window (page Flow account)." };
      }
      case "gemini": {
        const key = getApiKeys().geminiKey;
        if (!key) return { ok: false, message: "No Gemini API key. Get one free at aistudio.google.com → Get API key." };
        const g = gemini(key);
        const names: string[] = [];
        for await (const m of await g.models.list({ config: { pageSize: 200 } })) names.push((m.name ?? "").replace(/^models\//, ""));
        // the list can work with a key that Google refuses for real work: so ask for one word too
        if (names.includes(s.ai.geminiModel)) await g.models.generateContent({ model: s.ai.geminiModel, contents: "Say OK.", config: { maxOutputTokens: 16 } });
        const has = (what: string, n: string) => `${what}: ${n} ${names.includes(n) ? "✅" : "⚠ not in the list of this key"}`;
        return { ok: true, message: `Key works. ${[has("Text", s.ai.geminiModel), has("Pictures", s.music.imageModel === "auto" ? pickImageModel(names) ?? NANO_BANANA_PRO : s.music.imageModel),
          ...(s.music.videoProvider === "veo" ? [has("Videos", s.music.veoModel)] : [])].join(" · ")}` };
      }
      case "claude": {
        const key = getApiKeys().claudeKey;
        if (!key) return { ok: false, message: "No Claude API key. Create one at platform.claude.com → API keys." };
        const m = await new Anthropic({ apiKey: key }).models.retrieve(s.ai.claudeModel);
        return { ok: true, message: `Key works. Model: ${m.display_name ?? m.id}.` };
      }
      case "kling": {
        const a = getSecret("klingAccess"), b = getSecret("klingSecret");
        if (!a || !b) return { ok: false, message: "Kling keys are not set (only needed if you animate with Kling)." };
        await new KlingProvider({ accessKey: a, secretKey: b, baseUrl: s.music.klingBaseUrl, model: s.music.klingModel, mode: s.music.klingMode }).check();
        return { ok: true, message: "Kling keys work." };
      }
      case "fal": {
        const k = getSecret("fal");
        if (!k) return { ok: false, message: "No fal.ai key. Needed to lip-sync Flow / Veo clips (fal.ai → Dashboard → Keys)." };
        await new FalLipSync({ apiKey: k, model: s.music.falModel }).check();
        return { ok: true, message: `fal.ai key accepted (${s.music.falModel}).` };
      }
      case "youtube": {
        const k = getSecret("youtube");
        if (!k) return { ok: false, message: "No YouTube Data API key. Google Cloud Console → enable \"YouTube Data API v3\" → Credentials → API key." };
        const base = process.env.FAS_YT_BASE;
        const t = await youtubeTrending(k, s.grow.markets[0] ?? "US", { youtubeBase: base });
        if (!s.grow.youtubeChannelId) return { ok: true, message: `Key works (${t.length} trending videos). Add your channel ID below for your own stats.` };
        const ch = await youtubeStats(k, s.grow.youtubeChannelId, { base });
        return { ok: true, message: `Key works. Channel "${ch.channel.name}": ${ch.channel.followers.toLocaleString()} subscribers.` };
      }
      case "azure": {
        const key = getSecret("azure"), region = s.dub.azureRegion;
        if (!key) return { ok: false, message: "No Azure Speech key. Free plan: portal.azure.com → create \"Speech service\" (price F0) → Keys and Endpoint: copy KEY 1 and the region." };
        const list = await azureVoices({ key, region, base: process.env.FAS_AZURE_BASE }), km = azureFor("km", list).filter(v => list.some(x => x.id === v.id));
        return { ok: true, message: `Key works in ${region}: ${list.length} voices${km.length ? `, Khmer: ${km.map(v => v.name).join(", ")}` : ". This region has no Khmer voices; Southeast Asia has them"}.` };
      }
      case "trends": {
        const t = await googleTrends(s.grow.markets[0] ?? "US", { trendsUrl: process.env.FAS_TRENDS_URL });
        return { ok: t.length > 0, message: t.length ? `Google Trends works: ${t.length} trending searches in ${s.grow.markets[0] ?? "US"} now (e.g. "${t[0].title}").` : "Google Trends answered but had no trends." };
      }
      case "facebook": {
        const p = await d.music.fb().check();
        return { ok: true, message: `Connected to the Page "${p.name}".` };
      }
    }
  } catch (e) {
    return { ok: false, message: plain(e) };
  }
}
