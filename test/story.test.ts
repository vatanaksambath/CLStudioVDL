import { test } from "node:test";
import assert from "node:assert/strict";
import { buildUserPrompt, planToJobs, StoryPlanSchema, type StoryPlan } from "../src/main/story/story.ts";
import { z } from "zod";

const plan: StoryPlan = {
  seriesTitle: "Bamboo House", logline: "She builds alone.",
  character: { name: "Zara", dna: "young woman, long loose dark hair, white ribbed crop tank top, frayed denim shorts" },
  continuitySummary: "Day 1 done.",
  episodes: [{
    number: 1, title: "The land", hook: "Building *alone*", caption: "Would you do it?", hashtags: ["#bamboo"], youtubeTitle: "Day 1 #shorts",
    scenes: [
      { shot: 1, camera: "drone", imagePrompt: "Drone wide shot of a jungle clearing.", motionPrompt: "0-3s: she walks in.", voiceover: "Day one." },
      { shot: 2, camera: "close-up", imagePrompt: "Close-up of hands. young woman, long loose dark hair, white ribbed crop tank top, frayed denim shorts", motionPrompt: "0-3s: hands tie vine.", voiceover: "" },
    ],
  }],
};

test("schema accepts a valid plan and exports a JSON schema", () => {
  assert.doesNotThrow(() => StoryPlanSchema.parse(plan));
  const js = z.toJSONSchema(StoryPlanSchema) as { properties: Record<string, unknown> };
  assert.ok(js.properties.episodes);
});

test("prompt includes format, character lock, continuity and languages", () => {
  const p = buildUserPrompt({ idea: "ផ្ទះឫស្សី", template: "build-series", episodes: 3, startEpisode: 4, scenesPerEpisode: 3,
    voiceLanguage: "Khmer", captionLanguage: "English", characterDna: "DNA-XYZ", previousSummary: "SO-FAR" }, 8);
  for (const s of ["ផ្ទះឫស្សី", "episodes 4 to 6", "DNA-XYZ", "SO-FAR", "Voiceover language: Khmer", "8-second"]) assert.ok(p.includes(s), s);
});

test("plan becomes one queue job per shot with stable names", () => {
  const jobs = planToJobs(plan, "Bamboo_House");
  assert.deepEqual(jobs.map(j => j.name), ["EP01_S1", "EP01_S2"]);
  assert.ok(jobs[0].prompt.includes("Character:"), "DNA appended when missing");
  assert.ok(!jobs[1].prompt.includes("Character:"), "DNA not duplicated");
  assert.ok(jobs[0].prompt.includes('"Day one."'));
  assert.ok(!jobs[1].prompt.includes("Voiceover"));
});
