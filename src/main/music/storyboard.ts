// Storyboard: cut list on the beat + scenes (unique pictures/clips) + AI scene prompts.
import { z } from "zod";
import Anthropic from "@anthropic-ai/sdk";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import { gemini } from "../gemini";
import { freeJson, orFree } from "../ai/free";
import { aiFor } from "../grow/ai";
import type { AudioAnalysis, LyricLine, MusicRenderSettings, Scene, Shot, SongPlan, SongSection } from "../../shared/music";

/** Section at time t: from the timed lyrics, else from loudness (loud = chorus-like). */
export function sectionAt(t: number, lyrics: LyricLine[], a: AudioAnalysis): SongSection {
  const l = lyrics.find(x => t >= x.start - 0.25 && t < x.end + 0.75) ?? [...lyrics].reverse().find(x => x.start <= t);
  if (l && t - l.end < 6) return l.section;
  const i = a.beats.findIndex(b => b > t);
  const e = a.energy[Math.max(0, (i < 0 ? a.beats.length : i) - 1)] ?? 0.5;
  if (t < (lyrics[0]?.start ?? 8)) return "intro";
  if (lyrics.length && t > lyrics[lyrics.length - 1].end) return "outro";
  return e > 0.7 ? "chorus" : "instrumental";
}

const FAST: SongSection[] = ["chorus"];

/**
 * Cut list: a new shot every N beats (fewer in the chorus = faster cuts), cuts snapped to bar starts when close,
 * first shot at 0, last shot ends at the end of the song.
 */
export function planCuts(a: AudioAnalysis, lyrics: LyricLine[], r: Pick<MusicRenderSettings, "beatsPerCutVerse" | "beatsPerCutChorus" | "punchOnDownbeat">): { start: number; end: number; section: SongSection; punch: boolean }[] {
  const beats = a.beats.length ? a.beats : Array.from({ length: Math.floor(a.duration / 0.5) }, (_, i) => i * 0.5);
  const isDown = (t: number) => a.downbeats.some(d => Math.abs(d - t) < 0.03);
  const cuts: number[] = [0];
  let i = 0;
  // first cut on the first bar start after ~1.5 s (intros stay on one picture a bit longer)
  while (i < beats.length && beats[i] < 1.5) i++;
  while (i < beats.length) {
    const t = beats[i];
    const sec = sectionAt(t, lyrics, a);
    const step = Math.max(1, FAST.includes(sec) ? r.beatsPerCutChorus : r.beatsPerCutVerse);
    if (t - cuts[cuts.length - 1] >= 0.8) cuts.push(t);
    let j = i + step;
    // prefer landing on a bar start if one is within one beat
    if (j < beats.length && !isDown(beats[j])) {
      if (isDown(beats[j + 1] ?? -1)) j += 1; else if (isDown(beats[j - 1] ?? -1) && j - 1 > i) j -= 1;
    }
    i = j;
  }
  const end = a.duration;
  while (cuts.length > 1 && end - cuts[cuts.length - 1] < 1.0) cuts.pop();
  return cuts.map((s, k) => {
    const e = k < cuts.length - 1 ? cuts[k + 1] : end;
    const section = sectionAt(s + 0.05, lyrics, a);
    return { start: r3(s), end: r3(e), section, punch: r.punchOnDownbeat && FAST.includes(section) && k > 0 && isDown(s) };
  });
}

const r3 = (x: number) => Math.round(x * 1000) / 1000;

/**
 * Groups the cuts into at most `maxScenes` scenes (one picture + one animated clip each).
 * Each scene keeps consecutive shots; shots reuse different parts of the scene's clip.
 */
export function buildStoryboard(cuts: ReturnType<typeof planCuts>, lyrics: LyricLine[], maxScenes: number, clipSeconds: number): { scenes: Scene[]; shots: Shot[] } {
  const n = Math.max(1, Math.min(maxScenes, cuts.length));
  const total = cuts[cuts.length - 1]?.end ?? 0;
  const scenes: Scene[] = []; const shots: Shot[] = [];
  let si = -1, sceneStart = 0;
  cuts.forEach((c, k) => {
    // start a new scene when we pass the next equal-time boundary, or when the section changes (verse -> chorus)
    const boundary = ((si + 1) * total) / n;
    const sectionChange = k > 0 && c.section !== cuts[k - 1].section && (c.start - sceneStart) > 3;
    // a section change may open an extra scene only if scenes are left over for the rest of the song
    const spare = (n - scenes.length) > Math.ceil(((total - c.start) * n) / Math.max(1e-9, total));
    if (si < 0 || (scenes.length < n && (c.start >= boundary || (sectionChange && spare)))) {
      si = scenes.length; sceneStart = c.start;
      scenes.push({ id: si, section: c.section, start: c.start, end: c.end, lyric: "", camera: "", imagePrompt: "", motionPrompt: "",
        imageStatus: "todo", clipStatus: "todo" });
    }
    const sc = scenes[si];
    sc.end = c.end;
    const shotIdx = shots.filter(s => s.scene === si).length;
    const len = c.end - c.start;
    const maxOff = Math.max(0, clipSeconds - len);
    shots.push({ start: c.start, end: c.end, scene: si, offset: r3(maxOff > 0 ? (shotIdx * 1.7) % (maxOff + 0.001) : 0), punch: c.punch });
  });
  for (const sc of scenes) {
    sc.lyric = lyrics.filter(l => l.end > sc.start && l.start < sc.end).map(l => l.text).join(" / ");
  }
  return { scenes, shots };
}

const ScenePromptsSchema = z.object({
  scenes: z.array(z.object({
    id: z.number().int(),
    camera: z.string().describe("Camera framing and movement, different from the previous scene."),
    imagePrompt: z.string().describe("Picture prompt for the first frame. Starts with the framing. Includes the character DNA word for word when the character is in the shot."),
    motionPrompt: z.string().describe("What moves during the clip (character action, camera move, light, weather). One continuous shot, no cuts, no text."),
    sing: z.boolean().describe("true when the character sings this lyric to the camera in this scene (face clearly visible); false otherwise."),
  })),
});

export const SCENE_SYSTEM = `You direct AI music videos. You turn a song's timeline into scenes for an image model and an image-to-video model (Kling / Veo).
Rules:
- Every scene illustrates the lyric sung at that moment (or the mood, for instrumental parts), following the video's visual concept.
- The main character looks EXACTLY the same in every scene: copy the character DNA word for word into every imagePrompt where she/he appears.
- Vary framing: wide, medium, close-up, detail shots, drone. Never the same framing twice in a row.
- Choruses: bigger, brighter, more movement. Verses: intimate, story details. Bridge: a change of place or light.
- motionPrompt describes one continuous shot that fits the clip length: a clear action and a camera move. No cuts, no on-screen text.
- Singing scenes (when SINGING is on): set sing=true on about one scene in three where the character sings the lyric to the camera, mostly chorus and hook lines, never instrumental parts. A singing scene is a medium close-up or close-up, face toward the camera and well lit, mouth clearly visible and not covered (no hands, hair, microphone or objects in front of it). Its motionPrompt says she/he sings the line with feeling, natural mouth and jaw movement, small head movement, slow camera push-in. The mouth is matched to the song afterwards, so do not describe the words. All other scenes: sing=false, the character does not talk or sing.
- No real people, celebrities, brands, logos, violence or sexual content. Vertical or horizontal framing as requested.`;

export function scenePromptInput(song: SongPlan, scenes: Scene[], aspect: string, clipSeconds: number, dna: string, singing = false): string {
  return [
    `SINGING: ${singing ? "on (mark singing close-ups with sing=true)" : "off (sing=false for every scene)"}`,
    `SONG: "${song.title}" (${song.genre}). ${song.concept}`,
    `VISUAL CONCEPT: ${song.visualConcept}`,
    `CHARACTER: ${song.character.name}. DNA: ${dna}`,
    `FRAME: ${aspect}. Each clip is ${clipSeconds} seconds.`,
    `SCENES (write prompts for every id):`,
    ...scenes.map(s => `id ${s.id} | ${s.section} | ${s.start.toFixed(1)}-${s.end.toFixed(1)} s | lyric: ${s.lyric || "(instrumental)"}`),
  ].join("\n");
}

export async function writeScenePrompts(
  song: SongPlan, scenes: Scene[], aspect: string, clipSeconds: number, dna: string,
  ai: { provider: "gemini" | "claude"; geminiModel: string; claudeModel: string },
  keys: { geminiKey?: string; claudeKey?: string },
  singing = false,
): Promise<Scene[]> {
  type Prompts = z.infer<typeof ScenePromptsSchema>;
  const use = aiFor(ai, keys);
  const free = async (busy?: boolean): Promise<Prompts> => {          // a free AI chat: it cuts long answers off, so 12 scenes at a time
    const out: Prompts = { scenes: [] };
    for (let i = 0; i < scenes.length; i += 12) {
      const part = scenes.slice(i, i + 12), missing = (v: Prompts) => part.filter(s => !v.scenes.some(x => x.id === s.id)).map(s => s.id);
      const r = await freeJson(ScenePromptsSchema, SCENE_SYSTEM, scenePromptInput(song, part, aspect, clipSeconds, dna, singing), {
        title: "Scenes", busy, part: scenes.length > 12 ? [i / 12 + 1, Math.ceil(scenes.length / 12)] : undefined, check: v => (missing(v).length ? `Scenes are missing: id ${missing(v).join(", ")}.` : null),
      });
      out.scenes.push(...r.scenes);
    }
    return out;
  };
  const withKey = async (): Promise<Prompts> => {
    const input = scenePromptInput(song, scenes, aspect, clipSeconds, dna, singing);
    if (use!.provider === "claude") {
      const client = new Anthropic({ apiKey: keys.claudeKey });
      const stream = client.beta.messages.stream({
        model: ai.claudeModel, max_tokens: 64000,
        betas: ["server-side-fallback-2026-07-01"], fallbacks: "default",
        system: SCENE_SYSTEM, messages: [{ role: "user", content: input }],
        output_config: { effort: "medium", format: betaZodOutputFormat(ScenePromptsSchema) },
      });
      const msg = await stream.finalMessage();
      if (msg.stop_reason === "refusal") throw new Error("Claude declined to write these scenes.");
      const text = msg.content.map(b => (b.type === "text" ? b.text : "")).join("");
      return ScenePromptsSchema.parse(JSON.parse(text));
    }
    const g = gemini(keys.geminiKey!);
    const res = await g.models.generateContent({
      model: ai.geminiModel, contents: input,
      config: { systemInstruction: SCENE_SYSTEM, responseMimeType: "application/json", responseJsonSchema: z.toJSONSchema(ScenePromptsSchema), temperature: 0.9 },
    });
    if (!res.text) throw new Error("Gemini returned no scenes.");
    return ScenePromptsSchema.parse(JSON.parse(res.text));
  };
  const out = await (use ? orFree(withKey, free) : free());
  const by = new Map(out.scenes.map(s => [s.id, s]));
  return scenes.map(s => {
    const p = by.get(s.id);
    return p ? { ...s, camera: p.camera, imagePrompt: p.imagePrompt, motionPrompt: p.motionPrompt, sing: singing && p.sing && !!s.lyric } : s;
  });
}

/**
 * Lip-sync needs each singing scene to be ONE generated clip that covers its part of the song in real time.
 * Singing scenes longer than a clip are split into clip-sized pieces (at shot boundaries where possible) that
 * re-use the first piece's picture. Shots inside singing scenes play the clip time-aligned (offset = time into the scene).
 * Scene ids are renumbered 0..n-1 (ids are array indexes elsewhere).
 */
export function splitSingScenes(scenes: Scene[], shots: Shot[], clipSeconds: number): { scenes: Scene[]; shots: Shot[] } {
  const max = Math.max(1, clipSeconds - 0.05);
  const outScenes: Scene[] = [];
  const outShots: Shot[] = [];
  for (const sc of scenes) {
    const own = shots.filter(s => s.scene === sc.id).sort((a, b) => a.start - b.start);
    if (!sc.sing) {
      const id = outScenes.length;
      outScenes.push({ ...sc, id });
      for (const sh of own) outShots.push({ ...sh, scene: id });
      continue;
    }
    // cut long shots at clip length, then group shots into pieces no longer than a clip
    const pieces: Shot[] = [];
    for (const sh of own) {
      for (let t = sh.start; t < sh.end - 0.01; t += max) pieces.push({ ...sh, start: r3(t), end: r3(Math.min(sh.end, t + max)), punch: sh.punch && t === sh.start });
    }
    let first = -1, chunkStart = -1;
    for (const sh of pieces) {
      if (chunkStart < 0 || sh.end - chunkStart > max + 1e-6) {
        const id = outScenes.length;
        chunkStart = sh.start;
        outScenes.push({ ...sc, id, start: sh.start, end: sh.end, ...(first >= 0 ? { imageOf: first, image: undefined, imageStatus: "todo" as const } : {}), clip: undefined, clipStatus: "todo", klingVideoId: undefined, lipsync: undefined, lipsyncStatus: undefined });
        if (first < 0) first = id;
      }
      const cur = outScenes[outScenes.length - 1];
      cur.end = sh.end;
      outShots.push({ ...sh, scene: cur.id, offset: r3(sh.start - cur.start) });
    }
    if (!pieces.length) { const id = outScenes.length; outScenes.push({ ...sc, id }); }
  }
  return { scenes: outScenes, shots: outShots };
}
