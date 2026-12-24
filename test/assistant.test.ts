import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import Anthropic from "@anthropic-ai/sdk";
import { EditorService } from "../src/main/editor/service.ts";
import { EditAssistant, type AssistantEvent } from "../src/main/editor/assistant.ts";
import * as T from "../src/main/editor/timeline.ts";
import { ffmpegPath } from "../src/main/music/ffmpeg.ts";
import type { Settings } from "../src/shared/types.ts";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "fas-asst-"));
const vid = path.join(tmp, "clip.mp4");
execFileSync(ffmpegPath(), ["-v", "error", "-y", "-f", "lavfi", "-i", "testsrc2=s=320x568:r=30:d=12", "-f", "lavfi", "-i", "sine=d=12",
  "-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p", "-c:a", "aac", vid]);

const settings = { outputDir: tmp, ai: { provider: "claude", geminiModel: "gemini-flash-latest", claudeModel: "claude-opus-5-5" } } as unknown as Settings;
const events: { ch: string; data: unknown }[] = [];
const editor = new EditorService({ settings: () => settings, keys: () => ({}), fontsDir: path.resolve("assets/fonts"), log: () => {}, emit: (ch, data) => events.push({ ch, data }) });

// A fake Claude: replies are scripted turn by turn; every request body is recorded.
function fakeClaude(script: ((body: any) => object)[]) {
  const bodies: any[] = [];
  const fetchImpl = async (url: string | URL | Request, init?: RequestInit) => {
    const u = String(url);
    assert.match(u, /\/v1\/messages/);
    const body = JSON.parse(String(init!.body));
    bodies.push(body);
    const step = script[bodies.length - 1];
    if (!step) throw new Error("unexpected extra request");
    const content = step(body);
    const msg = { id: `msg_${bodies.length}`, type: "message", role: "assistant", model: body.model, stop_sequence: null,
      usage: { input_tokens: 100, output_tokens: 20 }, ...content };
    return new Response(JSON.stringify(msg), { status: 200, headers: { "content-type": "application/json", "request-id": "req_x" } });
  };
  return { bodies, client: new Anthropic({ apiKey: "test", fetch: fetchImpl as typeof fetch, maxRetries: 0 }) };
}
const tool = (id: string, name: string, input: object) => ({ type: "tool_use", id, name, input });

test("assistant edits the timeline with tools, sees frames, and one undo reverts the whole turn", async () => {
  const p0 = editor.create("Assistant test", "9:16");
  await editor.importMedia(p0.id, [vid]);
  const clipId = editor.get(p0.id).clips[0].id;

  const fake = fakeClaude([
    () => ({ stop_reason: "tool_use", content: [
      { type: "thinking", thinking: "", signature: "sig1" },
      tool("t1", "get_timeline", {}), tool("t2", "look_at_frames", { times: [1, 8] }), tool("t3", "split_clips", { times: [4, 8] }),
    ] }),
    body => {
      // the tool results came back: timeline JSON, two JPEG frames, and the split result
      const last = body.messages[body.messages.length - 1];
      assert.equal(last.role, "user");
      const results = last.content.filter((b: any) => b.type === "tool_result");
      assert.equal(results.length, 3);
      const frames = results.find((r: any) => r.tool_use_id === "t2").content.filter((b: any) => b.type === "image");
      assert.equal(frames.length, 2);
      assert.equal(frames[0].source.media_type, "image/jpeg");
      assert.ok(frames[0].source.data.length > 1000);
      assert.match(JSON.stringify(results.find((r: any) => r.tool_use_id === "t3")), /3 clips/);
      // thinking block is sent back unchanged
      assert.deepEqual(body.messages[body.messages.length - 2].content[0], { type: "thinking", thinking: "", signature: "sig1" });
      return { stop_reason: "tool_use", content: [
        tool("t4", "get_timeline", {}),
      ] };
    },
    body => {
      const tl = JSON.parse(body.messages.at(-1).content[0].content[0]?.text ?? body.messages.at(-1).content[0].content);
      const middle = tl.clips[1].id;
      return { stop_reason: "tool_use", content: [
        tool("t5", "delete_clips", { clipIds: [middle] }),
        tool("t6", "add_text", { text: "DAY 1 IN THE JUNGLE", start: 0, end: 2.5, y: 0.2, size: 8, anim: "pop", kind: "title" }),
        tool("t7", "set_transition", { clipId: "all", type: "fade", duration: 0.4 }),
        tool("t8", "update_clips", { clipIds: "all", changes: { filter: "warm", fit: "fill" } }),
        tool("t9", "split_clips", { times: [999] }),                // bad call: comes back as an error, nothing breaks
      ] };
    },
    body => {
      const errs = body.messages.at(-1).content.filter((b: any) => b.is_error);
      assert.equal(errs.length, 1);
      assert.match(JSON.stringify(errs[0]), /Nothing on the timeline/);
      return { stop_reason: "end_turn", content: [{ type: "text", text: "I cut out the middle part, added a title and soft fades." }] };
    },
  ]);

  const asst = new EditAssistant({ editor, client: () => fake.client, model: () => "claude-opus-5-5", log: () => {} });
  const ev: AssistantEvent[] = [];
  const r = await asst.send(p0.id, "Remove the middle part and add a title", e => ev.push(e));

  // request shape
  const b0 = fake.bodies[0];
  assert.equal(b0.model, "claude-opus-5-5");
  assert.deepEqual(b0.thinking, { type: "adaptive" });
  assert.equal(b0.fallbacks, "default");
  assert.deepEqual(b0.cache_control, { type: "ephemeral" });
  assert.ok(b0.tools.some((t: any) => t.name === "look_at_frames"));
  assert.match(b0.messages[0].content[0].text, /^\[Timeline now: 12 s, 1 clips/);

  // result
  assert.match(r.reply, /added a title/);
  const p = editor.get(p0.id);
  assert.equal(p.clips.length, 2);
  assert.ok(p.clips.every(c => c.filter === "warm" && c.fit === "fill"));
  assert.equal(p.clips[0].transition?.type, "fade");
  assert.equal(p.texts[0].text, "DAY 1 IN THE JUNGLE");
  assert.ok(Math.abs(8 - 0.4 - (await import("../src/main/editor/timeline.ts")).duration(p)) < 0.01);
  assert.ok(ev.some(e => e.kind === "tool" && e.text.startsWith("look_at_frames")));
  assert.ok(events.some(e => e.ch === "editor:project" && (e.data as any).preview));   // live preview while working

  // one undo = back to the single original clip
  const u = editor.undoStep(p0.id);
  assert.equal(u.clips.length, 1);
  assert.equal(u.clips[0].id, clipId);
  assert.equal(u.texts.length, 0);
  editor.redoStep(p0.id);
  assert.equal(editor.get(p0.id).clips.length, 2);

  // the conversation continues: the next request replays the history unchanged (append-only)
  const fake2Bodies = fake.bodies.length;
  const fake2 = fakeClaude([() => ({ stop_reason: "end_turn", content: [{ type: "text", text: "It is 7.6 seconds long." }] })]);
  (asst as any).d.client = () => fake2.client;
  await asst.send(p0.id, "How long is it?", () => {});
  const hist = fake2.bodies[0].messages;
  assert.equal(hist.length, fake2Bodies * 2 + 1);
  assert.deepEqual(hist.slice(0, 2)[1].content[0], { type: "thinking", thinking: "", signature: "sig1" });
  assert.equal(asst.history(p0.id).at(-1)?.text, "It is 7.6 seconds long.");
});

test("assistant turns API errors into plain messages and keeps the project safe", async () => {
  const p0 = editor.create("Err test");
  await editor.importMedia(p0.id, [vid]);
  const client = new Anthropic({ apiKey: "bad", maxRetries: 0, fetch: (async () => new Response(JSON.stringify({ type: "error", error: { type: "authentication_error", message: "invalid x-api-key" } }), { status: 401, headers: { "content-type": "application/json" } })) as typeof fetch });
  const asst = new EditAssistant({ editor, client: () => client, model: () => "claude-opus-5-5", log: () => {} });
  await assert.rejects(asst.send(p0.id, "cut it", () => {}), /API key is not valid/);
  assert.equal(editor.get(p0.id).clips.length, 1);
});

test("nothing gets lost: changes that are made while Claude, the captions or an import are still at work", async () => {
  const p = editor.create("Busy", "9:16"), texts = () => editor.get(p.id).texts.map(t => t.text), add = (text: string) => editor.apply(p.id, [{ type: "add_text", text: { text, start: 0, end: 1 } }]);
  // an import reads the file for a while: the text that was added in the meantime stays
  const work = editor.importMedia(p.id, [vid]);
  add("during the import"); await work;
  assert.deepEqual([texts(), editor.get(p.id).clips.length, editor.get(p.id).canvas.aspect], [["during the import"], 1, "9:16"]);

  // the same for captions; the person hears about it when the clips were changed
  const real = editor.captionsFor;
  const listen = (meanwhile: () => void) => { editor.captionsFor = async q => { meanwhile(); q.texts = q.texts.filter(t => t.kind !== "caption"); T.addText(q, { text: "Hello", start: 0, end: 1, kind: "caption" }); return 1; }; return editor.autoCaptions(p.id); };
  assert.equal((await listen(() => add("during the captions"))).moved, false);
  assert.deepEqual(texts(), ["during the import", "during the captions", "Hello"]);
  assert.equal((await listen(() => void editor.apply(p.id, [{ type: "split", time: 4 }]))).moved, true);
  assert.deepEqual([texts(), editor.get(p.id).clips.length], [["during the import", "during the captions", "Hello"], 2], "the old captions are replaced, the cut stays");
  editor.captionsFor = real;

  // Claude works on its own copy: other changes have to wait, and say so
  const wait = /Claude is working on this edit\. Wait until it is done, or press Stop\./, tried: string[] = [], other = editor.create("Other edit");
  const fake = fakeClaude([
    () => ({ stop_reason: "tool_use", content: [tool("t1", "add_text", { text: "By Claude", start: 2, end: 3 })] }),
    () => {
      for (const [name, f] of Object.entries({ apply: () => add("lost"), undo: () => editor.undoStep(p.id), redo: () => editor.redoStep(p.id), rename: () => editor.rename(p.id, "x"), remove: () => editor.remove(p.id) }))
        try { f(); tried.push(`${name} was taken`); } catch (e) { tried.push(wait.test((e as Error).message) ? name : `${name}: ${(e as Error).message}`); }
      editor.rename(other.id, "Still free");
      return { stop_reason: "end_turn", content: [{ type: "text", text: "Done." }] };
    },
  ]);
  const asst = new EditAssistant({ editor, client: () => fake.client, model: () => "claude-opus-5-5", log: () => {} });
  const turn = asst.send(p.id, "Add a text", () => {});
  await Promise.all([assert.rejects(editor.importMedia(p.id, [vid]), wait), assert.rejects(editor.autoCaptions(p.id), wait), turn]);
  assert.deepEqual(tried, ["apply", "undo", "redo", "rename", "remove"]);
  assert.deepEqual([texts().at(-1), texts().length, editor.get(other.id).name], ["By Claude", 4, "Still free"]);
  add("after Claude"); assert.equal(texts().at(-1), "after Claude");                       // free again
  (asst as any).d.client = () => { throw new Error("no key"); };
  await assert.rejects(asst.send(p.id, "again", () => {})); add("after an error"); assert.equal(texts().at(-1), "after an error");
});
