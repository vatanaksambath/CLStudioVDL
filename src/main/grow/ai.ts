// One call to Claude or Gemini that must answer as JSON matching a schema. Used by trends, post kit, subtitles and Repurpose.
import fs from "node:fs";
import { z } from "zod";
import Anthropic from "@anthropic-ai/sdk";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import { gemini } from "../gemini";
import { freeChat, freeJson, orFree } from "../ai/free";

export interface AiConfig { provider: "gemini" | "claude"; geminiModel: string; claudeModel: string }
export interface AiKeys { geminiKey?: string; claudeKey?: string }

/** Signature of the AI call; tests replace it with a fake. `images` = picture files (jpg or png) the AI should look at. */
export type AiJson = <T>(schema: z.ZodType<T>, system: string, user: string, images?: string[]) => Promise<T>;

const picture = (f: string) => ({ type: /\.png$/i.test(f) ? "image/png" as const : "image/jpeg" as const, data: fs.readFileSync(f).toString("base64") });

/** The AI that can be used: the chosen one, or the other one when only that has a key. Null = no key at all. */
export const aiFor = (ai: AiConfig, keys: AiKeys): AiConfig | null =>
  (ai.provider === "claude" ? keys.claudeKey : keys.geminiKey) ? ai : keys.geminiKey ? { ...ai, provider: "gemini" } : keys.claudeKey ? { ...ai, provider: "claude" } : null;
/** The AI call with the user's keys. Undefined without a key: then features use templates, or `freeAi`. */
export const aiWithKey = (ai: AiConfig, keys: AiKeys): AiJson | undefined => { const use = aiFor(ai, keys); return use ? makeAiJson(use, keys) : undefined; };
/** The same call without a key: the user takes the request to a free AI chat. Undefined when there is no window to show it. */
export const freeAi = (title: string, signal?: AbortSignal, busy?: boolean): AiJson | undefined => (freeChat.ready() ? (schema, system, user) => freeJson(schema, system, user, { title, signal, busy }) : undefined);
/** The AI for one piece of work: the user's own, and the free AI chat when there is none or when it is busy. */
export const aiOrFree = (own: AiJson | undefined, title: string, signal?: AbortSignal): AiJson | undefined =>
  own ? (schema, system, user, images) => orFree(() => own(schema, system, user, images), busy => freeAi(title, signal, busy)!(schema, system, user)) : freeAi(title, signal);

export function makeAiJson(ai: AiConfig, keys: AiKeys): AiJson {
  return async <T>(schema: z.ZodType<T>, system: string, user: string, images: string[] = []): Promise<T> => {
    const pics = images.map(picture);
    if (ai.provider === "claude") {
      if (!keys.claudeKey) throw new Error("Add your Claude API key in Settings → Connections.");
      const client = new Anthropic({ apiKey: keys.claudeKey });
      const res = await client.beta.messages.parse({
        model: ai.claudeModel,
        max_tokens: 16000,
        betas: ["server-side-fallback-2026-07-01"],
        fallbacks: "default",
        system,
        messages: [{ role: "user", content: pics.length ? [...pics.map(p => ({ type: "image" as const, source: { type: "base64" as const, media_type: p.type, data: p.data } })), { type: "text" as const, text: user }] : user }],
        output_config: { effort: "medium", format: betaZodOutputFormat(schema as z.ZodType<T> & z.ZodObject) },
      });
      if (res.stop_reason === "refusal") throw new Error("Claude declined this request. Try rewording it.");
      if (!res.parsed_output) throw new Error("Claude's answer could not be read.");
      return res.parsed_output as T;
    }
    if (!keys.geminiKey) throw new Error("Add your Gemini API key in Settings → Connections (free at aistudio.google.com).");
    const g = gemini(keys.geminiKey);
    const res = await g.models.generateContent({
      model: ai.geminiModel,
      contents: pics.length ? [{ role: "user", parts: [...pics.map(p => ({ inlineData: { mimeType: p.type, data: p.data } })), { text: user }] }] : user,
      config: { systemInstruction: system, responseMimeType: "application/json", responseJsonSchema: z.toJSONSchema(schema), temperature: 0.9 },
    });
    if (!res.text) throw new Error("Gemini returned an empty answer.");
    return schema.parse(JSON.parse(res.text));
  };
}
