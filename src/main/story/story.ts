// Story Studio: one idea -> a series plan with scene prompts ready for Flow.
// Works with Gemini (free key from AI Studio) or Claude (best story quality).
import { z } from "zod";
import Anthropic from "@anthropic-ai/sdk";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import { gemini } from "../gemini";
import { freeJson, orFree } from "../ai/free";
import { aiFor } from "../grow/ai";
import type { StoryRequest } from "../../shared/types";
import { templateById } from "./templates";

export const SceneSchema = z.object({
  shot: z.number().int().describe("1-based shot number inside the episode"),
  camera: z.string().describe("camera type, different for every shot, e.g. 'drone wide', 'close-up on hands', 'low-angle tracking'"),
  imagePrompt: z.string().describe("English prompt for the FIRST FRAME picture. Starts with the camera framing. Uses the character DNA word for word."),
  motionPrompt: z.string().describe("English Veo prompt for the clip: continuous action in 3 timed beats, sounds, 'no music, no text'."),
  voiceover: z.string().describe("What the narrator says in this shot, in the requested voice language. Short enough for the clip length."),
});

export const EpisodeSchema = z.object({
  number: z.number().int(),
  title: z.string(),
  hook: z.string().describe("On-screen hook for the first second, max 7 words. Wrap 1-2 key words in *stars* to highlight them."),
  scenes: z.array(SceneSchema),
  caption: z.string().describe("Facebook/TikTok caption in the caption language: a real question to viewers, no 'comment YES' bait."),
  hashtags: z.array(z.string()).describe("5 hashtags without spaces, starting with #"),
  youtubeTitle: z.string().describe("YouTube Shorts title under 90 characters, ends with #shorts"),
});

export const StoryPlanSchema = z.object({
  seriesTitle: z.string(),
  logline: z.string(),
  character: z.object({
    name: z.string(),
    dna: z.string().describe("Exact visual description reused in every prompt: face, hair, skin, outfit, accessories."),
  }),
  episodes: z.array(EpisodeSchema),
  continuitySummary: z.string().describe("3-5 sentences summarising what happened so far, for writing the next episodes."),
});

export type StoryPlan = z.infer<typeof StoryPlanSchema>;

export const SYSTEM_PROMPT = `You are the head writer of a faceless short-video channel that posts AI-generated vertical videos (9:16) made with Google Veo in Google Flow.
Your plans must be ready to paste into Flow and must make viewers stop scrolling, watch to the end, comment and follow.

Rules that come from real Reels data:
- The first second decides everything: the hook text and the first shot must show the most interesting thing immediately.
- One clear, satisfying action per shot. No talking heads, no slow establishing shots.
- Every shot uses a DIFFERENT camera type and a DIFFERENT action, so the shots never look the same.
- Character consistency: copy the character DNA word for word into every imagePrompt, and in motionPrompt say "keep her/his face and clothes exactly the same".
- imagePrompt describes only the first frame (a still picture). motionPrompt describes the movement over the clip in 3 timed beats, plus sounds.
- Voiceover is narration only (the character does not speak on camera). Natural, warm, simple words.
- All prompts are in English, even if the idea is written in another language (for example Khmer).
- No real people, no celebrities, no brands, no violence or gore, no injured or suffering animals.
- Captions ask a real question (e.g. "Which one would you build, and why?"), never engagement bait like "comment YES".
- Each episode must give a reason to watch the next one.`;

export function buildUserPrompt(req: StoryRequest, clipSeconds: number): string {
  const t = templateById(req.template);
  const end = req.startEpisode + req.episodes - 1;
  return [
    `IDEA (may be in any language): ${req.idea}`,
    `FORMAT: ${t.name}. ${t.guide}`,
    `Write episodes ${req.startEpisode} to ${end} (${req.episodes} episodes), each with exactly ${req.scenesPerEpisode} shots.`,
    `Each shot is one ${clipSeconds}-second Veo clip: motion beats must fit ${clipSeconds} seconds and the voiceover must be speakable in about ${Math.max(3, clipSeconds - 2)} seconds.`,
    `Voiceover language: ${req.voiceLanguage}. Caption language: ${req.captionLanguage}. Prompts: English.`,
    req.characterDna ? `CHARACTER LOCK (use exactly, do not change): ${req.characterDna}` : `Invent one memorable main character and give a precise visual DNA.`,
    req.previousSummary ? `STORY SO FAR (continue from here, keep continuity): ${req.previousSummary}` : "",
  ].filter(Boolean).join("\n");
}

export interface StoryKeys { geminiKey?: string; claudeKey?: string }

export async function generateWithGemini(req: StoryRequest, clipSeconds: number, apiKey: string, model: string): Promise<StoryPlan> {
  const ai = gemini(apiKey);
  const res = await ai.models.generateContent({
    model,
    contents: buildUserPrompt(req, clipSeconds),
    config: {
      systemInstruction: SYSTEM_PROMPT,
      responseMimeType: "application/json",
      responseJsonSchema: z.toJSONSchema(StoryPlanSchema),
      temperature: 0.9,
    },
  });
  const text = res.text;
  if (!text) throw new Error("Gemini returned an empty answer (the idea may have been blocked by safety filters).");
  return StoryPlanSchema.parse(JSON.parse(text));
}

export async function generateWithClaude(req: StoryRequest, clipSeconds: number, apiKey: string, model: string): Promise<StoryPlan> {
  const client = new Anthropic({ apiKey });
  const res = await client.beta.messages.parse({
    model,
    max_tokens: 16000,
    betas: ["server-side-fallback-2026-07-01"],
    fallbacks: "default",   // if the main model declines, the API retries on a fallback model
    system: SYSTEM_PROMPT,
    messages: [{ role: "user", content: buildUserPrompt(req, clipSeconds) }],
    output_config: { effort: "medium", format: betaZodOutputFormat(StoryPlanSchema) },
  });
  if (res.stop_reason === "refusal") throw new Error("Claude declined this idea. Try rewording it.");
  if (res.stop_reason === "max_tokens") throw new Error("The plan was too long. Ask for fewer episodes at a time.");
  if (!res.parsed_output) throw new Error("Claude's answer could not be read as a story plan.");
  return res.parsed_output;
}

export async function generateStory(
  req: StoryRequest, clipSeconds: number,
  ai: { provider: "gemini" | "claude"; geminiModel: string; claudeModel: string }, keys: StoryKeys,
): Promise<StoryPlan> {
  const r: StoryRequest = { ...req, episodes: Math.min(10, Math.max(1, req.episodes)), scenesPerEpisode: Math.min(6, Math.max(1, req.scenesPerEpisode)) };
  const use = aiFor(ai, keys);
  if (!use) return generateFree(r, clipSeconds);
  return orFree(() => (use.provider === "claude" ? generateWithClaude(r, clipSeconds, keys.claudeKey!, use.claudeModel) : generateWithGemini(r, clipSeconds, keys.geminiKey!, use.geminiModel)), busy => generateFree(r, clipSeconds, busy));
}

/** Without a key, or when its service is busy: a free AI chat. Free chats cut long answers off, so at most 12 shots are asked for at a time. */
async function generateFree(r: StoryRequest, clipSeconds: number, busy?: boolean): Promise<StoryPlan> {
  const per = Math.max(1, Math.floor(12 / r.scenesPerEpisode)), parts = Math.ceil(r.episodes / per);
  let plan: StoryPlan | undefined;
  for (let i = 0; i < parts; i++) {
    const first = r.startEpisode + i * per, episodes = Math.min(per, r.episodes - i * per);
    const more = plan ? { characterDna: r.characterDna || plan.character.dna, previousSummary: plan.continuitySummary } : {};
    const p = await freeJson(StoryPlanSchema, SYSTEM_PROMPT, buildUserPrompt({ ...r, ...more, startEpisode: first, episodes }, clipSeconds), {
      title: "Story", busy, part: parts > 1 ? [i + 1, parts] : undefined,
      check: v => (v.episodes.length < episodes ? `Episodes are missing: ${episodes} were asked for, ${v.episodes.length} came.` : v.episodes.some(e => !e.scenes.length) ? "An episode has no shots." : null),
    });
    const got = p.episodes.slice(0, episodes).map((e, n) => ({ ...e, number: first + n, scenes: e.scenes.map((s, k) => ({ ...s, shot: k + 1 })) }));
    plan = { ...(plan ?? p), episodes: [...(plan?.episodes ?? []), ...got], continuitySummary: p.continuitySummary };
  }
  return plan!;
}

/** Turns a plan into queue jobs: one Flow prompt per shot. */
export function planToJobs(plan: StoryPlan, project: string, characterDna?: string) {
  const dna = characterDna || plan.character.dna;
  return plan.episodes.flatMap(ep => ep.scenes.map(sc => ({
    project,
    name: `EP${String(ep.number).padStart(2, "0")}_S${sc.shot}`,
    kind: "text2video" as const,
    aspect: "9:16",
    prompt: `${sc.imagePrompt} ${sc.motionPrompt}${dna && !sc.imagePrompt.includes(dna.slice(0, 40)) ? ` Character: ${dna}.` : ""}` +
      (sc.voiceover ? ` Voiceover narration, calm warm voice, narration only (no lip-sync): "${sc.voiceover}"` : ""),
  })));
}
