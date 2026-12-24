// The checklist before the export: rights and credit, AI label, caption timing, safe zones, own value, length, sound, quality, "I watched it".
// "fail" blocks the export; "warn" is shown and the user decides.
import path from "node:path";
import { LOUDNESS, RIGHTS_LABEL, presetSpec, rightsOk, type RepurposeOptions, type SafeZone, type SourceVideo, type StudioClip } from "../../shared/studio";
import type { CheckItem } from "../../shared/grow";
import { timingProblems } from "./captions";
import type { Look } from "./track";

/** Part of the pictures (0-1) in which a face is where the app's buttons and text are. */
export function facesCovered(look: Look | null, safe: SafeZone): number {
  const pts = look?.shots.flatMap(s => s.tracks.flatMap(t => t.pts)) ?? [];
  return pts.length > 4 ? pts.filter(p => p.y + p.s * 0.45 > 1 - safe.bottom / 1920 || p.y - p.s * 0.3 < safe.top / 1920 - 0.06).length / pts.length : 0;
}
/** Facts from the render that the clip itself does not show. Saved next to the clip. */
export interface RenderFacts { aiVoice: boolean; ownVoice: boolean; covered: number; sourceLines: number; music: string | null; broll: number; pip: boolean; notes: string[] }

/** May this video be used today? */
export function rightsCheck(source: SourceVideo): CheckItem {
  const r = source.rights, item = (level: CheckItem["level"], detail: string): CheckItem => ({ id: "rights", label: "Rights", level, detail });
  if (!rightsOk(source)) return item("fail", r?.expires_on && r.expires_on < new Date().toISOString().slice(0, 10) ? `The permission ended on ${r.expires_on}.` : "Nobody has confirmed the rights for this video. Open Repurpose → Check rights.");
  return item("ok", `${RIGHTS_LABEL[source.rights_status]}, confirmed ${r!.confirmed_at.slice(0, 10)}${r!.expires_on ? `, ends ${r!.expires_on}` : ""}.${r!.proof ? ` Proof: ${r!.proof.slice(0, 120)}` : ""}`);
}

export function checkClip(clip: StudioClip, source: SourceVideo | null, o: RepurposeOptions, f: RenderFacts): CheckItem[] {
  const out: CheckItem[] = [], add = (id: string, label: string, level: CheckItem["level"], detail: string) => out.push({ id, label, level, detail });
  const specs = o.presets.map(presetSpec);

  if (source) out.push(rightsCheck(source));
  else add("rights", "Rights", "fail", "The source video is not in your list any more, so there is no record of the permission. Add it again and confirm the rights.");

  const need = source?.rights_status === "licensed" || source?.rights_status === "approved";
  if (need && !clip.attribution.trim()) add("credit", "Credit", "fail", "Write who made the video (credit line). It goes into the post text.");
  else add("credit", "Credit", "ok", clip.attribution.trim() ? `"${clip.attribution.trim()}" is in the post text${o.credit ? " and on the video" : ""}.` : "Not needed for this video.");

  const d = clip.disclosure;
  if (f.aiVoice && !d.ai_voice) add("ai", "AI label", "warn", "This clip has an AI voice, but the label is off. Switch \"AI voice\" on, so the post text says it.");
  else if (d.ai_voice || d.ai_edited) add("ai", "AI label", "ok", "The post text says that AI was used. When you post, also switch on \"AI-generated content\" on TikTok and the AI label on Instagram and Facebook.");
  else add("ai", "AI label", "info", "No AI label. If the pictures or the voice were made with AI, switch the label on: realistic AI videos must be labeled.");

  const bad = timingProblems(clip.captions, clip.duration_sec);
  if (!clip.captions.length) add("captions", "Captions", "info", "No captions. Many people watch without sound: add some in \"Change clip\".");
  else if (bad.length) add("captions", "Captions", "warn", `${bad.length} of ${clip.captions.length} need a look: ${bad.slice(0, 3).map(b => `"${b.text.slice(0, 24)}" ${b.problem}`).join("; ")}.`);
  else add("captions", "Captions", "ok", `${clip.captions.length} captions, readable and in time.`);

  const whole = clip.layout === "blur" || clip.layout === "safe-pad" || clip.layout === "split";
  if (!whole && f.covered > 0.3) add("safe", "Safe zone", "warn", "A face is partly behind the app's buttons or text. Try the layout \"Keep clear of buttons\" or \"Blurred background\".");
  else add("safe", "Safe zone", "ok", `Texts stay clear of the buttons of ${specs.map(s => (s.id === "all_9_16" ? "TikTok, Instagram and Facebook" : s.name)).join(", ")}.`);

  const added = [f.ownVoice ? "your voice" : f.aiVoice ? "a new voice-over" : "", clip.captions.length ? "captions" : "", f.broll ? "extra shots" : "", f.pip ? "your reaction" : "", f.music ? "new music" : ""].filter(Boolean);
  if (source && source.rights_status !== "owned" && !f.ownVoice && !f.aiVoice && !f.pip) add("value", "New value", "warn", "Somebody else's video without your voice or reaction. The apps show such videos to fewer people and may not pay for them. Use Commentary or Full remix.");
  else add("value", "New value", "ok", source?.rights_status === "owned" ? "Your own video." : `Added: ${added.join(", ")}.`);

  const long = specs.filter(s => clip.duration_sec > s.maxSec + 0.5), short = specs.filter(s => clip.duration_sec < s.minSec);
  if (long.length || short.length) add("length", "Length", "warn", `${clip.duration_sec.toFixed(0)} s is too ${long.length ? "long" : "short"} for ${(long.length ? long : short).map(s => s.name).join(", ")}.`);
  else add("length", "Length", "ok", `${clip.duration_sec.toFixed(0)} seconds.`);

  if (clip.loudness_lufs === null) add("sound", "Sound", "info", "This clip has no sound. Add a voice or music.");
  else if (Math.abs(clip.loudness_lufs - LOUDNESS.lufs) > 1.5) add("sound", "Sound", "info", `${clip.loudness_lufs.toFixed(1)} LUFS (goal ${LOUDNESS.lufs}): loud peaks do not allow more.`);
  else add("sound", "Sound", "ok", `${clip.loudness_lufs.toFixed(1)} LUFS: as loud as other videos in the apps.`);
  if (f.music) add("music", "Music", "info", `"${path.basename(f.music)}": use only music that you may use in videos that earn money (own, licensed or royalty-free).`);

  if (f.sourceLines && f.sourceLines < 700) add("quality", "Quality", "warn", `The source has only ${f.sourceLines} lines, so the clip can look soft. Use the original file if you can.`);
  else add("quality", "Quality", "ok", `1080x1920, ${specs.length} file${specs.length > 1 ? "s" : ""}.`);

  add("watched", "Watched", clip.reviewed ? "ok" : "warn", clip.reviewed ? "You watched this clip." : "Nobody has watched this clip yet. Play it once, then tick \"I watched it\".");
  return out;
}
export const blocking = (c: CheckItem[]) => c.filter(i => i.level === "fail");
