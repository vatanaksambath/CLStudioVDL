// Auto captions: Gemini listens to the timeline's sound and returns timed words/phrases,
// which become short caption texts (a few words each, like Reels/Shorts captions).
import { GoogleGenAI } from "@google/genai";
import { z } from "zod";
import type { TextItem } from "../../shared/editor";

const TranscriptSchema = z.object({
  segments: z.array(z.object({ start: z.number(), end: z.number(), text: z.string() })),
});
export type Segment = z.infer<typeof TranscriptSchema>["segments"][number];

export async function transcribeWithGemini(audioPath: string, apiKey: string, model: string, duration: number, language = "the spoken language"): Promise<Segment[]> {
  const g = new GoogleGenAI({ apiKey });
  const file = await g.files.upload({ file: audioPath, config: { mimeType: "audio/mpeg" } });
  for (let i = 0; i < 60 && file.state && String(file.state) === "PROCESSING"; i++) {
    await new Promise(r => setTimeout(r, 2000));
    Object.assign(file, await g.files.get({ name: file.name! }));
  }
  const res = await g.models.generateContent({
    model,
    contents: [{ role: "user", parts: [
      { fileData: { fileUri: file.uri!, mimeType: file.mimeType! } },
      { text: `Transcribe the speech and singing in this ${Math.round(duration)}-second audio in ${language}. ` +
        `Split it into short phrases of 1 to 6 words, each with the start and end time in seconds when it is heard. ` +
        `Leave out music without words. Times must increase and stay within 0-${duration.toFixed(1)}. Return JSON.` },
    ] }],
    config: { responseMimeType: "application/json", responseJsonSchema: z.toJSONSchema(TranscriptSchema), temperature: 0 },
  });
  if (!res.text) throw new Error("Gemini returned no transcript.");
  return cleanSegments(TranscriptSchema.parse(JSON.parse(res.text)).segments, duration);
}

export function cleanSegments(segs: Segment[], duration: number): Segment[] {
  const out: Segment[] = [];
  for (const s of [...segs].sort((a, b) => a.start - b.start)) {
    const text = s.text.replace(/\s+/g, " ").trim();
    if (!text) continue;
    const start = Math.max(0, Math.min(duration, s.start, out.length ? Math.max(out[out.length - 1].end, s.start) : s.start));
    const end = Math.min(duration, Math.max(start + 0.3, s.end));
    if (end - start < 0.1) continue;
    out.push({ start: round(start), end: round(end), text });
  }
  return out;
}

export type CaptionStyle = "bold-pop" | "clean" | "boxed" | "karaoke-yellow";

/** Turns transcript segments into caption text items, at most `maxWords` words each. */
export function captionsFromSegments(segs: Segment[], style: CaptionStyle = "bold-pop", maxWords = 4, uppercase = true): Omit<TextItem, "id">[] {
  const items: Omit<TextItem, "id">[] = [];
  for (const s of segs) {
    const words = s.text.split(" ");
    const chunks: string[][] = [];
    for (let i = 0; i < words.length; i += maxWords) chunks.push(words.slice(i, i + maxWords));
    const per = (s.end - s.start) / Math.max(1, words.length);
    let w = 0;
    for (const ch of chunks) {
      const start = s.start + w * per, end = s.start + (w + ch.length) * per;
      w += ch.length;
      const text = uppercase ? ch.join(" ").toUpperCase() : ch.join(" ");
      items.push({
        kind: "caption", text, start: round(start), end: round(Math.max(start + 0.35, end)), x: 0.5, y: 0.72,
        size: style === "clean" ? 4.5 : 5.5, font: style === "clean" ? "Montserrat Bold" : "Montserrat ExtraBold",
        color: style === "karaoke-yellow" ? "#FFE14D" : "#FFFFFF", outline: "#000000", outlineWidth: style === "clean" ? 2 : 4,
        box: style === "boxed", boxColor: "#000000", bold: false, italic: false, anim: style === "clean" ? "fade" : "pop",
      });
    }
  }
  return items;
}

const round = (x: number) => Math.round(x * 1000) / 1000;
