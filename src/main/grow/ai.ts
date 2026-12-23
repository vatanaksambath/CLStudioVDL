// One call to Claude or Gemini that must answer as JSON matching a schema. Used by trends, post kit and subtitles.
import { z } from "zod";
import Anthropic from "@anthropic-ai/sdk";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import { GoogleGenAI } from "@google/genai";

export interface AiConfig { provider: "gemini" | "claude"; geminiModel: string; claudeModel: string }
export interface AiKeys { geminiKey?: string; claudeKey?: string }

/** Signature of the AI call; tests replace it with a fake. */
export type AiJson = <T>(schema: z.ZodType<T>, system: string, user: string) => Promise<T>;

/** True when the chosen AI provider has a key. Without one, features fall back to templates. */
export const hasAi = (ai: AiConfig, keys: AiKeys) => (ai.provider === "claude" ? !!keys.claudeKey : !!keys.geminiKey);

export function makeAiJson(ai: AiConfig, keys: AiKeys): AiJson {
  return async <T>(schema: z.ZodType<T>, system: string, user: string): Promise<T> => {
    if (ai.provider === "claude") {
      if (!keys.claudeKey) throw new Error("Add your Claude API key in Settings → Connections.");
      const client = new Anthropic({ apiKey: keys.claudeKey });
      const res = await client.beta.messages.parse({
        model: ai.claudeModel,
        max_tokens: 16000,
        betas: ["server-side-fallback-2026-07-01"],
        fallbacks: "default",
        system,
        messages: [{ role: "user", content: user }],
        output_config: { effort: "medium", format: betaZodOutputFormat(schema as z.ZodType<T> & z.ZodObject) },
      });
      if (res.stop_reason === "refusal") throw new Error("Claude declined this request. Try rewording it.");
      if (!res.parsed_output) throw new Error("Claude's answer could not be read.");
      return res.parsed_output as T;
    }
    if (!keys.geminiKey) throw new Error("Add your Gemini API key in Settings → Connections (free at aistudio.google.com).");
    const g = new GoogleGenAI({ apiKey: keys.geminiKey });
    const res = await g.models.generateContent({
      model: ai.geminiModel,
      contents: user,
      config: { systemInstruction: system, responseMimeType: "application/json", responseJsonSchema: z.toJSONSchema(schema), temperature: 0.9 },
    });
    if (!res.text) throw new Error("Gemini returned an empty answer.");
    return schema.parse(JSON.parse(res.text));
  };
}
