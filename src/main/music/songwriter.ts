// Song Writer: one idea -> a FULL-length song package for Suno (lyrics, style, exclude) + video concept + post text.
// Suno has no public API, so the user pastes these into Suno, makes the song there, and drops the audio file back in.
import { z } from "zod";
import Anthropic from "@anthropic-ai/sdk";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import { gemini } from "../gemini";
import { freeJson, orFree } from "../ai/free";
import { aiFor } from "../grow/ai";
import type { SongPlan } from "../../shared/music";

export interface SongRequest {
  idea: string;
  genre: string;            // e.g. "country pop", "lo-fi R&B", "epic cinematic"
  mood: string;
  vocal: string;            // e.g. "warm female vocal"
  targetMinutes: number;    // 2.5 - 5
  characterDna?: string;    // locked look for the video
  audience: string;         // "US / English-speaking"
}

export const SongPlanSchema = z.object({
  title: z.string(),
  concept: z.string().describe("One or two sentences: what the song and the video are about."),
  genre: z.string(),
  sunoStyle: z.string().describe("Suno 'Style of Music': genre, sub-genre, tempo feel and BPM, instruments, vocal type, mood, production. Comma separated, under 900 characters. NO artist or band names."),
  sunoExclude: z.string().describe("Suno 'Exclude styles': comma separated things to avoid, e.g. 'spoken word, lo-fi noise, male vocals'."),
  lyrics: z.string().describe("FULL song lyrics with Suno section tags on their own lines: [Intro] [Verse 1] [Pre-Chorus] [Chorus] [Verse 2] [Pre-Chorus] [Chorus] [Bridge] [Final Chorus] [Outro] [End]. Instrumental cue tags like [Guitar Solo] allowed."),
  targetMinutes: z.number(),
  character: z.object({ name: z.string(), dna: z.string().describe("Exact visual description reused in every picture: face, hair, skin, outfit, accessories.") }),
  visualConcept: z.string().describe("The look of the whole music video: locations, time of day, color palette, recurring visual motifs."),
  caption: z.string().describe("Facebook/Reels caption for a US audience: 1-3 short lines and a real question to viewers. No engagement bait."),
  hashtags: z.array(z.string()).describe("6-8 hashtags starting with #"),
  youtubeTitle: z.string().describe("Under 90 characters."),
  youtubeDescription: z.string().describe("2-4 lines about the song + a line saying the music and video are AI-generated."),
});

export const SONG_SYSTEM = `You are a hit songwriter and music-video director for an English-speaking (mostly US) Facebook and YouTube audience.
You write ORIGINAL songs to be produced in Suno and turned into AI music videos.

Song rules:
- Write a FULL-length song, never a short jingle: at least two verses, a pre-chorus, a chorus that repeats 3 times, a bridge and an outro.
  Aim for the requested length: about 70-90 sung words per minute plus instrumental sections.
- Put each Suno section tag alone on its own line, e.g. [Verse 1]. End with [Outro] then [End] so the song resolves instead of cutting off.
- The chorus must be the hook: short lines, singable, the title in the first or last line, identical every time it repeats.
- Concrete images that can be filmed (places, objects, actions, weather, light) so every line can become a scene.
- Original words only: never quote or imitate existing songs, never name real artists, brands or celebrities.
- Clean language, suitable for a monetized Facebook page.
- The Suno style prompt describes sound only (genre, BPM, instruments, vocal, mood, production). Never put artist names in it: Suno rejects them.

Video rules:
- One main character with a precise visual DNA that stays the same in every scene.
- A visual concept with 3-5 recurring locations and a clear color palette, so the video feels like one story.`;

export function songUserPrompt(r: SongRequest): string {
  return [
    `IDEA: ${r.idea}`,
    `GENRE: ${r.genre || "choose the best fit"}. MOOD: ${r.mood || "choose"}. VOCAL: ${r.vocal || "choose"}.`,
    `TARGET LENGTH: about ${r.targetMinutes} minutes (full song).`,
    `AUDIENCE: ${r.audience || "US / English-speaking"}.`,
    r.characterDna ? `CHARACTER LOCK (use exactly): ${r.characterDna}` : "Invent the main character for the video.",
  ].join("\n");
}

export async function writeSong(
  r: SongRequest,
  ai: { provider: "gemini" | "claude"; geminiModel: string; claudeModel: string },
  keys: { geminiKey?: string; claudeKey?: string },
): Promise<SongPlan> {
  const use = aiFor(ai, keys), free = (busy?: boolean) => freeJson(SongPlanSchema, SONG_SYSTEM, songUserPrompt(r), { title: "Song", busy });
  return checkSong(await (use ? orFree(() => songWithKey(r, use, keys), free) : free()));
}
async function songWithKey(r: SongRequest, ai: { provider: "gemini" | "claude"; geminiModel: string; claudeModel: string }, keys: { geminiKey?: string; claudeKey?: string }): Promise<SongPlan> {
  if (ai.provider === "claude") {
    const client = new Anthropic({ apiKey: keys.claudeKey });
    const res = await client.beta.messages.parse({
      model: ai.claudeModel,
      max_tokens: 16000,
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      system: SONG_SYSTEM,
      messages: [{ role: "user", content: songUserPrompt(r) }],
      output_config: { effort: "high", format: betaZodOutputFormat(SongPlanSchema) },
    });
    if (res.stop_reason === "refusal") throw new Error("Claude declined this song idea. Try rewording it.");
    if (!res.parsed_output) throw new Error("Claude's answer could not be read as a song.");
    return res.parsed_output;
  }
  const g = gemini(keys.geminiKey!);
  const res = await g.models.generateContent({
    model: ai.geminiModel,
    contents: songUserPrompt(r),
    config: { systemInstruction: SONG_SYSTEM, responseMimeType: "application/json", responseJsonSchema: z.toJSONSchema(SongPlanSchema), temperature: 1 },
  });
  if (!res.text) throw new Error("Gemini returned an empty answer (the idea may have been blocked).");
  return SongPlanSchema.parse(JSON.parse(res.text));
}

/** Makes sure the lyrics are full-length and Suno-friendly; fixes small problems. */
export function checkSong(s: SongPlan): SongPlan {
  let lyrics = s.lyrics.replace(/\r/g, "").replace(/\n{3,}/g, "\n\n").trim();
  if (!/\[End\]\s*$/i.test(lyrics)) lyrics += "\n\n[End]";
  const style = s.sunoStyle.length > 1000 ? s.sunoStyle.slice(0, 1000).replace(/,[^,]*$/, "") : s.sunoStyle;
  return { ...s, lyrics, sunoStyle: style, hashtags: s.hashtags.map(h => (h.startsWith("#") ? h : `#${h}`).replace(/\s+/g, "")) };
}

/** Rough check used by the UI: is this long enough to be a full song? */
export function lyricStats(lyrics: string): { words: number; sections: number; choruses: number; estMinutes: number } {
  const lines = lyrics.split("\n");
  const sections = lines.filter(l => /^\s*\[.+\]\s*$/.test(l));
  const words = lines.filter(l => !/^\s*\[.+\]\s*$/.test(l)).join(" ").split(/\s+/).filter(Boolean).length;
  const choruses = sections.filter(l => /chorus/i.test(l) && !/pre/i.test(l)).length;
  const instrumental = sections.filter(l => /(intro|outro|solo|instrumental|break|interlude)/i.test(l)).length;
  return { words, sections: sections.length, choruses, estMinutes: Math.round((words / 80 + instrumental * 0.2) * 10) / 10 };
}

/** Step-by-step text shown in the app for making the FULL song in Suno (no unofficial API). */
export const SUNO_STEPS = [
  "Open suno.com in your browser and sign in. Use a paid plan if the page is monetized: songs made on Suno's free plan are not licensed for commercial use (check Suno's current terms).",
  "Click Create and switch on Custom mode.",
  "Paste LYRICS into the Lyrics box, STYLE into Style of Music, and EXCLUDE into Exclude styles. Paste the TITLE.",
  "Choose the newest model, then Create. Suno makes 2 versions: listen to both and keep the best one.",
  "Full length: if the song stops before [Outro]/[End], open the menu on that song, choose Extend from the last line, generate, then use Get Whole Song so you have one complete track.",
  "Download the full song (MP3, or WAV if your plan has it) and drop the file into Step 2.",
];
