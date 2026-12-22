// "Connections" in Settings: each service the user connects with their own account or key, and a live check.
import Anthropic from "@anthropic-ai/sdk";
import { GoogleGenAI } from "@google/genai";
import { getApiKeys, getSecret, getSettings } from "./settings";
import { KlingProvider } from "./music/videoProviders";
import { FalLipSync } from "./music/lipsync";
import type { MusicService } from "./music/service";
import type { FlowStatus } from "../shared/types";
import { NANO_BANANA_PRO } from "../shared/music";

export type ConnectionId = "flow" | "gemini" | "claude" | "kling" | "fal" | "facebook";
export interface ConnectionResult { ok: boolean; message: string }

const plain = (e: unknown) => String((e as Error).message ?? e).replace(/^Error: /, "").slice(0, 240);

export async function testConnection(which: ConnectionId, d: { music: MusicService; flow: () => Promise<FlowStatus> }): Promise<ConnectionResult> {
  const s = getSettings();
  try {
    switch (which) {
      case "flow": {
        const st = await d.flow();
        if (!st.open) return { ok: false, message: "Flow window is closed. Open it in the Flow account tab and sign in with your Google AI Pro/Ultra account." };
        if (st.loggedIn === false) return { ok: false, message: "Not signed in. Sign in to Google in the Flow window." };
        return st.promptReady ? { ok: true, message: "Signed in, Flow is ready." } : { ok: false, message: "Flow is open but no project is ready yet. Open a project in the Flow window." };
      }
      case "gemini": {
        const key = getApiKeys().geminiKey;
        if (!key) return { ok: false, message: "No Gemini API key. Get one free at aistudio.google.com → Get API key." };
        const g = new GoogleGenAI({ apiKey: key });
        const want = s.music.imageModel === "auto" ? NANO_BANANA_PRO : s.music.imageModel;
        const names: string[] = [];
        for await (const m of await g.models.list({ config: { pageSize: 200 } })) names.push((m.name ?? "").replace(/^models\//, ""));
        const img = names.includes(want), veo = names.some(n => n === s.music.veoModel);
        return { ok: true, message: `Key works. Pictures: ${want} ${img ? "✅" : "⚠ not listed for this key (needs billing?)"} · Veo: ${s.music.veoModel} ${veo ? "✅" : "⚠ not listed (Veo needs billing)"}` };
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
      case "facebook": {
        const p = await d.music.fb().check();
        return { ok: true, message: `Connected to the Page "${p.name}".` };
      }
    }
  } catch (e) {
    return { ok: false, message: plain(e) };
  }
}
