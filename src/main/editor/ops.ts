// One entry point for every timeline change. The UI and the Claude assistant both send these operations,
// so they behave the same and every change can be undone.
import * as T from "./timeline";
import type { AudioClip, Canvas, Clip, EditProject, TextItem, TransitionType } from "../../shared/editor";

export type EditOp =
  | { type: "add_clip"; mediaId: string; index?: number; in?: number; out?: number }
  | { type: "update_clip"; clipId: string; patch: Partial<Clip> }
  | { type: "update_clips"; clipIds: string[] | "all"; patch: Partial<Clip> }
  | { type: "split"; time: number }
  | { type: "trim"; clipId: string; in?: number; out?: number }
  | { type: "delete_clips"; clipIds: string[] }
  | { type: "move_clip"; clipId: string; index: number }
  | { type: "duplicate_clip"; clipId: string }
  | { type: "set_transition"; clipId: string | "all"; transition: TransitionType | "none"; duration?: number }
  | { type: "remove_ranges"; ranges: { start: number; end: number }[] }
  | { type: "add_text"; text: Partial<TextItem> & { text: string; start: number; end: number } }
  | { type: "update_text"; textId: string; patch: Partial<TextItem> }
  | { type: "delete_texts"; textIds: string[] | "all-captions" | "all" }
  | { type: "add_audio"; mediaId: string; start?: number; patch?: Partial<AudioClip> }
  | { type: "update_audio"; audioId: string; patch: Partial<AudioClip> }
  | { type: "delete_audio"; audioIds: string[] }
  | { type: "fit_music" }
  | { type: "canvas"; patch: Partial<Canvas> }
  | { type: "master"; patch: Partial<EditProject["master"]> };

/** Applies one operation. Returns a short human-readable result (shown to the user and to Claude). */
export function applyOp(p: EditProject, op: EditOp): string {
  switch (op.type) {
    case "add_clip": {
      const c = T.addClip(p, op.mediaId, op.index, { ...(op.in !== undefined ? { in: op.in } : {}), ...(op.out !== undefined ? { out: op.out } : {}) });
      return `Added clip ${c.id} (${T.clipLen(c).toFixed(2)} s).`;
    }
    case "update_clip": T.updateClip(p, op.clipId, op.patch); return `Updated clip ${op.clipId}.`;
    case "update_clips": {
      const ids = op.clipIds === "all" ? p.clips.map(c => c.id) : op.clipIds;
      for (const id of ids) T.updateClip(p, id, op.patch);
      return `Updated ${ids.length} clips.`;
    }
    case "split": { const c = T.splitAt(p, op.time); return `Split at ${op.time.toFixed(2)} s. New clip ${c.id}.`; }
    case "trim": { const c = T.trimClip(p, op.clipId, op.in, op.out); return `Clip ${c.id} now uses ${c.in}-${c.out} s of its source.`; }
    case "delete_clips": return `Deleted ${T.deleteClips(p, op.clipIds)} clips.`;
    case "move_clip": T.moveClip(p, op.clipId, op.index); return `Moved clip ${op.clipId} to position ${op.index}.`;
    case "duplicate_clip": return `Duplicated as ${T.duplicateClip(p, op.clipId).id}.`;
    case "set_transition": {
      const ids = op.clipId === "all" ? p.clips.slice(0, -1).map(c => c.id) : [op.clipId];
      for (const id of ids) T.setTransition(p, id, op.transition, op.duration ?? 0.5);
      return `Transition ${op.transition} on ${ids.length} clip(s).`;
    }
    case "remove_ranges": return `Removed ${T.removeRanges(p, op.ranges).toFixed(2)} s.`;
    case "add_text": return `Added text ${T.addText(p, op.text).id}.`;
    case "update_text": T.updateText(p, op.textId, op.patch); return `Updated text ${op.textId}.`;
    case "delete_texts": {
      const ids = op.textIds === "all" ? p.texts.map(t => t.id) : op.textIds === "all-captions" ? p.texts.filter(t => t.kind === "caption").map(t => t.id) : op.textIds;
      return `Deleted ${T.deleteTexts(p, ids)} texts.`;
    }
    case "add_audio": return `Added audio ${T.addAudio(p, op.mediaId, op.start ?? 0, op.patch).id}.`;
    case "update_audio": T.updateAudio(p, op.audioId, op.patch); return `Updated audio ${op.audioId}.`;
    case "delete_audio": return `Deleted ${T.deleteAudio(p, op.audioIds)} audio clips.`;
    case "fit_music": T.fitMusicToVideo(p); return "Music trimmed to the video length.";
    case "canvas": {
      const c = { ...p.canvas, ...op.patch };
      if (!["9:16", "16:9", "1:1", "4:5"].includes(c.aspect)) throw new T.EditError("Aspect must be 9:16, 16:9, 1:1 or 4:5.");
      if (![24, 25, 30, 48, 50, 60].includes(c.fps)) throw new T.EditError("Frame rate must be 24, 25, 30, 48, 50 or 60.");
      c.height = Math.min(2160, Math.max(240, Math.round(c.height)));
      if (!/^#[0-9a-f]{6}$/i.test(c.background)) c.background = "#000000";
      p.canvas = c;
      return `Canvas ${c.aspect}, ${c.height}p, ${c.fps} fps.`;
    }
    case "master": {
      p.master = { ...p.master, ...op.patch };
      p.master.volume = Math.min(2, Math.max(0, p.master.volume));
      p.master.clipAudio = Math.min(2, Math.max(0, p.master.clipAudio));
      return "Updated the master sound.";
    }
  }
}
