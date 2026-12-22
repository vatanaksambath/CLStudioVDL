// Picture generation with Gemini's image model, using reference pictures so the character stays the same.
import fs from "node:fs";
import path from "node:path";
import { GoogleGenAI } from "@google/genai";
import type { Aspect } from "../../shared/music";

const FALLBACK_IMAGE_MODEL = "gemini-2.5-flash-image";
let autoModel: string | null = null;

/** "auto": newest Gemini model that can output images through generateContent. */
export async function resolveImageModel(g: GoogleGenAI, wanted: string): Promise<string> {
  if (wanted && wanted !== "auto") return wanted;
  if (autoModel) return autoModel;
  try {
    const names: string[] = [];
    const pager = await g.models.list({ config: { pageSize: 200 } });
    for await (const m of pager) {
      const n = (m.name ?? "").replace(/^models\//, "");
      if (/gemini.*image/i.test(n) && !/preview-tts|edit/i.test(n) && (m.supportedActions ?? ["generateContent"]).includes("generateContent")) names.push(n);
    }
    // newest version number first, "flash" before "pro" for cost
    names.sort((a, b) => ver(b) - ver(a) || (a.includes("flash") ? -1 : 1));
    autoModel = names[0] ?? FALLBACK_IMAGE_MODEL;
  } catch { autoModel = FALLBACK_IMAGE_MODEL; }
  return autoModel;
}
const ver = (n: string) => Number((/gemini-(\d+(?:\.\d+)?)/.exec(n) ?? [])[1] ?? 0);

const mime = (f: string) => (/\.png$/i.test(f) ? "image/png" : /\.webp$/i.test(f) ? "image/webp" : "image/jpeg");

export async function generateImage(opts: {
  apiKey: string; model: string; prompt: string; refs: string[]; aspect: Aspect; out: string; signal?: AbortSignal;
}): Promise<string> {
  const g = new GoogleGenAI({ apiKey: opts.apiKey });
  const model = await resolveImageModel(g, opts.model);
  const parts: { inlineData?: { data: string; mimeType: string }; text?: string }[] = opts.refs
    .filter(f => fs.existsSync(f)).slice(0, 3)
    .map(f => ({ inlineData: { data: fs.readFileSync(f).toString("base64"), mimeType: mime(f) } }));
  const refNote = parts.length
    ? "Use the attached reference picture(s) for the main character: keep exactly the same face, hair, skin tone, body and outfit. "
    : "";
  parts.push({ text: `${refNote}${opts.prompt}\nPhotorealistic, cinematic music-video still, ${opts.aspect} frame, no text, no watermark, no logos.` });
  const res = await g.models.generateContent({
    model,
    contents: [{ role: "user", parts }],
    config: { responseModalities: ["IMAGE"], imageConfig: { aspectRatio: opts.aspect }, abortSignal: opts.signal },
  });
  const img = res.candidates?.[0]?.content?.parts?.find(p => p.inlineData?.data);
  if (!img?.inlineData?.data) {
    const why = res.promptFeedback?.blockReason ?? res.candidates?.[0]?.finishReason ?? "no picture returned";
    throw new Error(`Picture not created (${why}). Edit the prompt and try again.`);
  }
  fs.mkdirSync(path.dirname(opts.out), { recursive: true });
  fs.writeFileSync(opts.out, Buffer.from(img.inlineData.data, "base64"));
  return opts.out;
}
