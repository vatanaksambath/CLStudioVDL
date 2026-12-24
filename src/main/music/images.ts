// Picture generation with Gemini's image model, using reference pictures so the character stays the same.
import fs from "node:fs";
import path from "node:path";
import type { GoogleGenAI } from "@google/genai";
import { gemini } from "../gemini";
import type { Aspect } from "../../shared/music";

const FALLBACK_IMAGE_MODEL = "gemini-3.1-flash-image";
let autoModel: string | null = null;

/** "auto": the newest fast picture model of the list; the big ones ("pro", Nano Banana 3) only when there is nothing else, because they cost more. */
export function pickImageModel(names: string[]): string | null {
  const v = (n: string) => Number(/(?:gemini|banana)-(\d+(?:\.\d+)?)/.exec(n)?.[1] ?? 0);
  const rank = (n: string) => (/^gemini-nano-banana-2/.test(n) ? 0 : /flash-image/.test(n) ? 1 : /flash-lite-image/.test(n) ? 2 : /nano-banana-3/.test(n) ? 3 : 4);
  return names.filter(n => /^gemini-.*(image|nano-banana)/.test(n) && !/tts|edit|preview/.test(n)).sort((a, b) => rank(a) - rank(b) || v(b) - v(a))[0] ?? null;
}
export async function resolveImageModel(g: GoogleGenAI, wanted: string): Promise<string> {
  if (wanted && wanted !== "auto") return wanted;
  if (autoModel) return autoModel;
  try {
    const names: string[] = [];
    const pager = await g.models.list({ config: { pageSize: 200 } });
    for await (const m of pager) {
      const n = (m.name ?? "").replace(/^models\//, "");
      if ((m.supportedActions ?? ["generateContent"]).includes("generateContent")) names.push(n);
    }
    autoModel = pickImageModel(names) ?? FALLBACK_IMAGE_MODEL;
  } catch { autoModel = FALLBACK_IMAGE_MODEL; }
  return autoModel;
}

/** Composition per screen shape, so each video looks made for its screen (not just cropped). */
export const FRAMING: Record<Aspect, string> = {
  "9:16": "Vertical 9:16 phone composition: the character large and centred, head and shoulders well inside the frame, space above the head, background stacked vertically.",
  "16:9": "Wide 16:9 landscape composition: cinematic rule-of-thirds, the character off-centre with the scenery and environment visible around her.",
  "1:1": "Square composition: the character centred, balanced space on all sides.",
};

const mime = (f: string) => (/\.png$/i.test(f) ? "image/png" : /\.webp$/i.test(f) ? "image/webp" : "image/jpeg");

export async function generateImage(opts: {
  apiKey: string; model: string; prompt: string; refs: string[]; aspect: Aspect; out: string; signal?: AbortSignal;
  sceneRef?: string;            // the same scene already made in the other shape: re-frame it, keep the look
}): Promise<string> {
  const g = gemini(opts.apiKey);
  const model = await resolveImageModel(g, opts.model);
  const parts: { inlineData?: { data: string; mimeType: string }; text?: string }[] = opts.refs
    .filter(f => fs.existsSync(f)).slice(0, 3)
    .map(f => ({ inlineData: { data: fs.readFileSync(f).toString("base64"), mimeType: mime(f) } }));
  const refNote = parts.length
    ? "Use the attached reference picture(s) for the main character: keep exactly the same face, hair, skin tone, body and outfit. "
    : "";
  let sceneNote = "";
  if (opts.sceneRef && fs.existsSync(opts.sceneRef)) {
    parts.push({ inlineData: { data: fs.readFileSync(opts.sceneRef).toString("base64"), mimeType: mime(opts.sceneRef) } });
    sceneNote = "The last attached picture is this same scene made for another screen shape: keep the same place, light, outfit and moment, but compose it fresh for the new shape. ";
  }
  parts.push({ text: `${refNote}${sceneNote}${opts.prompt}\n${FRAMING[opts.aspect]}\nPhotorealistic, cinematic music-video still, ${opts.aspect} frame, no text, no watermark, no logos.` });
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
