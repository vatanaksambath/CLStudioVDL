// Claude inside the Video Editor: the user types what they want ("cut the silences, add captions,
// make it 30 seconds with fast cuts") and Claude edits the timeline with tools.
// Every tool goes through the same operations as the UI. One assistant turn = one undo step.
import Anthropic from "@anthropic-ai/sdk";
import { betaZodTool } from "@anthropic-ai/sdk/helpers/beta/zod";
import type { BetaMessageParam, BetaToolResultContentBlockParam } from "@anthropic-ai/sdk/resources/beta/messages/messages";
import fs from "node:fs";
import { z } from "zod";
import { applyOp, type EditOp } from "./ops";
import * as T from "./timeline";
import { TRANSITIONS, FILTERS, type EditProject } from "../../shared/editor";
import type { EditorService } from "./service";

export interface AssistantEvent { kind: "text" | "tool" | "result" | "error" | "done"; text: string }

const SYSTEM = `You are the video editor built into CLStudioVDL, a desktop app for making short and long social videos (Facebook Reels, YouTube, TikTok). You edit the user's open project with the tools you have, then tell them what you did.

How the project works:
- Times are in seconds. The main track is a list of clips played one after another; each clip uses part of a media file (source in/out) at a speed. A transition on a clip overlaps it with the next clip, so the video gets shorter by the transition length.
- Texts (titles and captions) sit on top at timeline times. Audio clips (music, voice, sound effects) play from a timeline start time. "duck" lowers music while the clips' own sound plays.
- The canvas is the output shape: 9:16 for Reels/Shorts/TikTok, 16:9 for YouTube, 1:1 or 4:5 for feed posts.

How to work:
- Each user message starts with a short summary of the current timeline. Call get_timeline when you need the full detail, and again after big changes if you need fresh clip ids (ids change when clips are split).
- Use look_at_frames to see the picture before choosing where to cut, what text to write, or which clip is the best hook. The frames show the source picture without text and colour effects.
- For talking videos, find_silences then remove_time_ranges removes pauses; leave short gaps (under about 0.3 s) for natural speech.
- Good social edits: strongest moment in the first 2 seconds, a short punchy title, cuts every 2-4 seconds for fast pacing, readable captions in the middle-lower part of a 9:16 frame (y about 0.65-0.8), music ducked under speech, a 1-3 s fade out at the end.
- Make the changes; do not ask for permission for normal edits. The user can undo your whole turn with one click. Ask a short question only when the request is truly unclear (for example which of two very different things they mean).
- You cannot create new footage, download media, or post anything online. If they need more clips, say what to import.
- Reply in plain, simple English (the user may not be a native speaker): short sentences, what you changed, and anything they should check. No markdown tables.`;

const range = z.object({ start: z.number().describe("seconds"), end: z.number().describe("seconds") });
const clipPatch = z.object({
  speed: z.number().min(0.25).max(4).optional(),
  volume: z.number().min(0).max(2).optional().describe("1 = original"),
  muted: z.boolean().optional(),
  reverse: z.boolean().optional(),
  fit: z.enum(["fill", "fit-blur", "fit-black"]).optional().describe("fill crops to the canvas; fit-blur shows the whole picture on a blurred copy"),
  zoom: z.enum(["none", "in", "out", "pan-left", "pan-right"]).optional().describe("slow Ken Burns movement"),
  rotate: z.union([z.literal(0), z.literal(90), z.literal(180), z.literal(270)]).optional(),
  flipH: z.boolean().optional(),
  filter: z.enum(FILTERS as [string, ...string[]]).optional(),
  adjust: z.object({
    brightness: z.number().min(-0.5).max(0.5).optional(), contrast: z.number().min(0.5).max(2).optional(),
    saturation: z.number().min(0).max(3).optional(), temperature: z.number().min(-1).max(1).optional().describe("-1 cool to 1 warm"),
    vignette: z.boolean().optional(), sharpen: z.boolean().optional(),
  }).optional(),
  fadeIn: z.number().min(0).optional(), fadeOut: z.number().min(0).optional(),
});
const textFields = {
  x: z.number().min(0).max(1).optional().describe("centre, 0 = left, 1 = right"),
  y: z.number().min(0).max(1).optional().describe("centre, 0 = top, 1 = bottom"),
  size: z.number().min(1.5).max(25).optional().describe("% of the frame height; captions 4.5-6, titles 7-10"),
  font: z.enum(["Montserrat ExtraBold", "Montserrat Bold", "Anton"]).optional(),
  color: z.string().optional().describe("#RRGGBB"),
  outline: z.string().optional(), outlineWidth: z.number().optional(),
  box: z.boolean().optional().describe("text on a dark box"),
  anim: z.enum(["none", "fade", "pop", "slide-up", "typewriter"]).optional(),
  kind: z.enum(["title", "caption", "text"]).optional(),
};

export interface AssistantDeps {
  editor: EditorService;
  client: () => Anthropic;              // created on demand (key comes from Settings)
  model: () => string;
  log(msg: string, level?: "info" | "warn" | "error"): void;
}

export class EditAssistant {
  private chats = new Map<string, BetaMessageParam[]>();
  private busy = new Map<string, AbortController>();
  constructor(private d: AssistantDeps) {}

  reset(id: string) { this.chats.delete(id); }
  stop(id: string) { this.busy.get(id)?.abort(); }
  history(id: string): { role: "user" | "assistant"; text: string }[] {
    return (this.chats.get(id) ?? []).flatMap((m): { role: "user" | "assistant"; text: string }[] => {
      if (m.role !== "user" && m.role !== "assistant") return [];
      if (!m.content) return [];
      if (typeof m.content === "string") return [{ role: m.role, text: m.content }];
      const text = m.content.filter(b => b.type === "text").map(b => (b as { text: string }).text).join("\n").replace(/^\[Timeline now:[\s\S]*?\]\n\n/, "");
      return text ? [{ role: m.role, text }] : [];
    });
  }

  async send(id: string, message: string, onEvent: (e: AssistantEvent) => void): Promise<{ reply: string; changed: boolean; project: EditProject }> {
    if (this.busy.has(id)) throw new Error("Claude is still working on your last request.");
    const ctl = new AbortController();
    this.busy.set(id, ctl);
    const ed = this.d.editor;
    ed.hold(id, true);
    let before = JSON.stringify(ed.get(id));
    let p: EditProject = JSON.parse(before);
    p.dir = ed.get(id).dir;
    let changed = false;
    const commit = () => { if (changed) { ed.replace(id, p, before); before = JSON.stringify(p); changed = false; } };
    const edit = (ops: EditOp[]): string => {
      const trial = structuredClone(p);
      const results = ops.map(op => applyOp(trial, op));     // all or nothing
      p = trial; changed = true;
      ed.preview(p);
      const r = `${results.join(" ")} Timeline is now ${T.duration(p).toFixed(2)} s with ${p.clips.length} clips.`;
      onEvent({ kind: "result", text: r });
      return r;
    };

    const tools = [
      betaZodTool({ name: "get_timeline", description: "Full detail of the project: media files, clips (ids, timeline and source times), texts, audio, canvas.",
        inputSchema: z.object({}), run: async () => JSON.stringify(T.summary(p)) }),
      betaZodTool({ name: "look_at_frames", description: "See the picture at up to 8 timeline times (seconds). Returns small JPEG frames.",
        inputSchema: z.object({ times: z.array(z.number()).min(1).max(8) }),
        run: async ({ times }) => {
          const out: BetaToolResultContentBlockParam[] = [];
          for (const t of times) {
            const f = await ed.frameAt(p, t, 384);
            if (!f) { out.push({ type: "text", text: `${t.toFixed(2)} s: nothing there.` }); continue; }
            const hit = T.at(p, t);
            out.push({ type: "text", text: `Frame at ${t.toFixed(2)} s (clip ${hit?.placed.clip.id}, source ${hit?.source.toFixed(2)} s):` });
            out.push({ type: "image", source: { type: "base64", media_type: "image/jpeg", data: fs.readFileSync(f).toString("base64") } });
          }
          return out;
        } }),
      betaZodTool({ name: "look_at_media", description: "See a picture from an imported media file that is not on the timeline yet (time in its own seconds).",
        inputSchema: z.object({ mediaId: z.string(), times: z.array(z.number()).min(1).max(6) }),
        run: async ({ mediaId, times }) => {
          const m = T.media(p, mediaId);
          const { thumbnail } = await import("./media");
          const out: BetaToolResultContentBlockParam[] = [];
          for (const t of times) {
            const f = await thumbnail(m, t, `${p.dir}/frames/m_${m.id}_${Math.round(t * 1000)}.jpg`, 384);
            out.push({ type: "text", text: `${m.name} at ${t.toFixed(2)} s:` }, { type: "image", source: { type: "base64", media_type: "image/jpeg", data: fs.readFileSync(f).toString("base64") } });
          }
          return out;
        } }),
      betaZodTool({ name: "add_clip", description: "Put a video or picture from the media list on the main track. Default: at the end, the whole file (pictures: 4 s).",
        inputSchema: z.object({ mediaId: z.string(), index: z.number().int().optional().describe("position, 0 = first"), in: z.number().optional(), out: z.number().optional() }),
        run: async i => edit([{ type: "add_clip", ...i }]) }),
      betaZodTool({ name: "split_clips", description: "Split the main track at timeline times (seconds). Use before deleting or moving a part.",
        inputSchema: z.object({ times: z.array(z.number()).min(1) }),
        run: async ({ times }) => edit([...times].sort((a, b) => b - a).map(time => ({ type: "split" as const, time }))) }),
      betaZodTool({ name: "trim_clip", description: "Change which part of its source a clip uses (source seconds).",
        inputSchema: z.object({ clipId: z.string(), in: z.number().optional(), out: z.number().optional() }),
        run: async i => edit([{ type: "trim", ...i }]) }),
      betaZodTool({ name: "delete_clips", description: "Remove clips from the main track (the rest closes the gap).",
        inputSchema: z.object({ clipIds: z.array(z.string()).min(1) }), run: async ({ clipIds }) => edit([{ type: "delete_clips", clipIds }]) }),
      betaZodTool({ name: "move_clip", description: "Move a clip to a new position on the main track (0 = first).",
        inputSchema: z.object({ clipId: z.string(), index: z.number().int() }), run: async i => edit([{ type: "move_clip", ...i }]) }),
      betaZodTool({ name: "duplicate_clip", description: "Copy a clip right after itself.",
        inputSchema: z.object({ clipId: z.string() }), run: async i => edit([{ type: "duplicate_clip", ...i }]) }),
      betaZodTool({ name: "update_clips", description: "Change speed, sound, framing, zoom, colour filter, adjustments or fades of one or more clips ('all' for every clip).",
        inputSchema: z.object({ clipIds: z.union([z.array(z.string()).min(1), z.literal("all")]), changes: clipPatch }),
        run: async ({ clipIds, changes }) => edit([{ type: "update_clips", clipIds, patch: changes as never }]) }),
      betaZodTool({ name: "set_transition", description: `Transition from a clip into the next one ('all' = between every clip). Types: ${TRANSITIONS.join(", ")}, or none.`,
        inputSchema: z.object({ clipId: z.string().describe("clip id or 'all'"), type: z.enum(["none", ...TRANSITIONS] as [string, ...string[]]), duration: z.number().min(0.1).max(3).optional() }),
        run: async ({ clipId, type, duration }) => edit([{ type: "set_transition", clipId, transition: type as never, duration }]) }),
      betaZodTool({ name: "remove_time_ranges", description: "Cut parts out of the timeline (timeline seconds), e.g. silences or mistakes. Text moves with the video.",
        inputSchema: z.object({ ranges: z.array(range).min(1) }), run: async ({ ranges }) => edit([{ type: "remove_ranges", ranges }]) }),
      betaZodTool({ name: "find_silences", description: "Find quiet parts in the clips' own sound. Returns timeline ranges; does not change anything.",
        inputSchema: z.object({ minSeconds: z.number().min(0.2).optional(), noiseDb: z.number().max(-10).optional().describe("default -35; higher (e.g. -30) finds more") }),
        run: async ({ minSeconds, noiseDb }) => JSON.stringify(await ed.silencesOf(p, minSeconds ?? 0.6, noiseDb ?? -35)) }),
      betaZodTool({ name: "find_scene_changes", description: "Times (in the media file's own seconds) where the picture changes a lot in a video file.",
        inputSchema: z.object({ mediaId: z.string(), threshold: z.number().min(0.05).max(0.9).optional() }),
        run: async ({ mediaId, threshold }) => { const { detectScenes } = await import("./media"); return JSON.stringify(await detectScenes(T.media(p, mediaId).path, threshold ?? 0.3)); } }),
      betaZodTool({ name: "add_text", description: "Add a title, caption or label on top of the video.",
        inputSchema: z.object({ text: z.string().min(1), start: z.number(), end: z.number(), ...textFields }),
        run: async i => edit([{ type: "add_text", text: i as never }]) }),
      betaZodTool({ name: "update_text", description: "Change a text item (words, time, position, style).",
        inputSchema: z.object({ textId: z.string(), text: z.string().optional(), start: z.number().optional(), end: z.number().optional(), ...textFields }),
        run: async ({ textId, ...patch }) => edit([{ type: "update_text", textId, patch: patch as never }]) }),
      betaZodTool({ name: "delete_texts", description: "Delete texts by id, or 'all-captions', or 'all'.",
        inputSchema: z.object({ textIds: z.union([z.array(z.string()).min(1), z.literal("all-captions"), z.literal("all")]) }),
        run: async ({ textIds }) => edit([{ type: "delete_texts", textIds }]) }),
      betaZodTool({ name: "auto_captions", description: "Listen to the clips' sound and write timed captions (replaces existing captions). Takes a little while.",
        inputSchema: z.object({ style: z.enum(["bold-pop", "clean", "boxed", "karaoke-yellow"]).optional(), maxWords: z.number().int().min(1).max(8).optional(), language: z.string().optional() }),
        run: async ({ style, maxWords, language }) => {
          const trial = structuredClone(p);
          const n = await ed.captionsFor(trial, style ?? "bold-pop", maxWords ?? 4, language, ctl.signal);
          p = trial; changed = true; ed.preview(p);
          return `Added ${n} captions.`;
        } }),
      betaZodTool({ name: "add_audio", description: "Add a sound file from the media list (music, voice-over or effect) at a timeline time.",
        inputSchema: z.object({ mediaId: z.string(), start: z.number().optional(), volume: z.number().min(0).max(2).optional(), duck: z.boolean().optional(),
          role: z.enum(["music", "voice", "sfx"]).optional(), in: z.number().optional(), out: z.number().optional(), fadeIn: z.number().optional(), fadeOut: z.number().optional() }),
        run: async ({ mediaId, start, ...patch }) => edit([{ type: "add_audio", mediaId, start, patch }]) }),
      betaZodTool({ name: "update_audio", description: "Change an audio clip (start, part used, volume, fades, ducking).",
        inputSchema: z.object({ audioId: z.string(), start: z.number().optional(), in: z.number().optional(), out: z.number().optional(), volume: z.number().min(0).max(2).optional(),
          fadeIn: z.number().optional(), fadeOut: z.number().optional(), duck: z.boolean().optional() }),
        run: async ({ audioId, ...patch }) => edit([{ type: "update_audio", audioId, patch }]) }),
      betaZodTool({ name: "delete_audio", description: "Remove audio clips.", inputSchema: z.object({ audioIds: z.array(z.string()).min(1) }),
        run: async ({ audioIds }) => edit([{ type: "delete_audio", audioIds }]) }),
      betaZodTool({ name: "fit_music_to_video", description: "Trim music that runs past the end of the video, with a fade out.", inputSchema: z.object({}),
        run: async () => edit([{ type: "fit_music" }]) }),
      betaZodTool({ name: "set_canvas", description: "Output shape, resolution (height in pixels) and frame rate.",
        inputSchema: z.object({ aspect: z.enum(["9:16", "16:9", "1:1", "4:5"]).optional(), height: z.number().int().optional(), fps: z.number().int().optional() }),
        run: async i => edit([{ type: "canvas", patch: i }]) }),
      betaZodTool({ name: "set_master_sound", description: "Overall volume, the volume of the clips' own sound (0 = mute all clips), and loudness normalising for social media.",
        inputSchema: z.object({ volume: z.number().optional(), clipAudio: z.number().optional(), normalize: z.boolean().optional() }),
        run: async i => edit([{ type: "master", patch: i }]) }),
      betaZodTool({ name: "export_video", description: "Save the edit as an MP4 (draft = fast check, standard, high). Saves your changes first.",
        inputSchema: z.object({ quality: z.enum(["draft", "standard", "high"]) }),
        run: async ({ quality }) => {
          commit();
          const r = await ed.export(id, { quality });
          return `Exported ${r.file} (${r.seconds.toFixed(1)} s).`;
        } }),
    ];

    const prev = this.chats.get(id) ?? [];
    const s = T.summary(p) as { duration: number; clips: unknown[]; texts: unknown[]; audio: unknown[]; media: unknown[]; canvas: unknown };
    const head = `[Timeline now: ${s.duration} s, ${s.clips.length} clips, ${s.texts.length} texts, ${s.audio.length} audio, ${s.media.length} media files, canvas ${JSON.stringify(s.canvas)}]\n\n`;
    const messages: BetaMessageParam[] = [...prev, { role: "user", content: [{ type: "text", text: head + message }] }];

    try {
      const runner = this.d.client().beta.messages.toolRunner({
        model: this.d.model(),
        max_tokens: 16000,
        thinking: { type: "adaptive" },
        output_config: { effort: "medium" },
        cache_control: { type: "ephemeral" },
        betas: ["server-side-fallback-2026-07-01"],
        fallbacks: "default",
        thread: false,
        max_iterations: 40,
        system: SYSTEM,
        tools,
        messages,
      }, { signal: ctl.signal });
      let reply = "";
      for await (const msg of runner) {
        if (msg.stop_reason === "refusal") throw new Error("Claude declined this request. Try asking in a different way.");
        for (const b of msg.content) {
          if (b.type === "text" && b.text.trim()) { reply = b.text; onEvent({ kind: "text", text: b.text }); }
          if (b.type === "tool_use") onEvent({ kind: "tool", text: `${b.name} ${JSON.stringify(b.input).slice(0, 160)}` });
        }
      }
      this.chats.set(id, [...runner.params.messages]);
      commit();
      onEvent({ kind: "done", text: reply });
      return { reply, changed: true, project: ed.get(id) };
    } catch (e) {
      commit();                                   // keep the edits that were done before the error (one undo step)
      const err = e as Error;
      const msg = err instanceof Anthropic.AuthenticationError ? "The Claude API key is not valid. Check it in Settings."
        : err instanceof Anthropic.RateLimitError ? "Claude is busy (rate limit). Wait a minute and try again."
          : err instanceof Anthropic.APIConnectionError ? "Cannot reach Claude. Check the internet connection."
            : ctl.signal.aborted ? "Stopped." : err.message;
      onEvent({ kind: "error", text: msg });
      throw new Error(msg);
    } finally { this.busy.delete(id); ed.hold(id, false); }
  }
}
