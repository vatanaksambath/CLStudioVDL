// Video editor project model (shared by main process, UI and the Claude assistant).

export type MediaKind = "video" | "image" | "audio";
export interface MediaItem {
  id: string; path: string; name: string; kind: MediaKind;
  duration: number;            // seconds (images: 0)
  width: number; height: number; fps: number; hasAudio: boolean;
}

export type TransitionType = "fade" | "fadeblack" | "fadewhite" | "dissolve" | "wipeleft" | "wiperight" | "slideleft" | "slideright" | "slideup" | "circleopen" | "zoomin" | "pixelize";
export const TRANSITIONS: TransitionType[] = ["fade", "fadeblack", "fadewhite", "dissolve", "wipeleft", "wiperight", "slideleft", "slideright", "slideup", "circleopen", "zoomin", "pixelize"];

export type FilterPreset = "none" | "warm" | "cool" | "cinematic" | "vivid" | "bw" | "vintage" | "fade";
export const FILTERS: FilterPreset[] = ["none", "warm", "cool", "cinematic", "vivid", "bw", "vintage", "fade"];

export interface Adjust { brightness: number; contrast: number; saturation: number; temperature: number; vignette: boolean; sharpen: boolean }
export const NO_ADJUST: Adjust = { brightness: 0, contrast: 1, saturation: 1, temperature: 0, vignette: false, sharpen: false };

export interface Clip {
  id: string;
  mediaId: string;
  in: number; out: number;      // source seconds (images: 0..duration you want)
  speed: number;                // 0.25 - 4
  volume: number;               // 0 - 2 (1 = original)
  muted: boolean;
  reverse: boolean;
  fit: "fill" | "fit-blur" | "fit-black";
  zoom: "none" | "in" | "out" | "pan-left" | "pan-right";
  rotate: 0 | 90 | 180 | 270;
  flipH: boolean;
  filter: FilterPreset;
  adjust: Adjust;
  fadeIn: number; fadeOut: number;   // seconds, picture + sound from/to black/silence
  transition?: { type: TransitionType; duration: number };  // into the NEXT clip
}

export type TextAnim = "none" | "fade" | "pop" | "slide-up" | "typewriter";
export interface TextItem {
  id: string;
  text: string;
  start: number; end: number;   // timeline seconds
  x: number; y: number;         // centre, 0..1 of the frame
  size: number;                 // % of frame height (e.g. 6)
  font: "Montserrat ExtraBold" | "Montserrat Bold" | "Anton";
  color: string; outline: string; outlineWidth: number;
  box: boolean; boxColor: string;
  bold: boolean; italic: boolean;
  anim: TextAnim;
  kind: "title" | "caption" | "text";
}

export interface AudioClip {
  id: string; mediaId: string;
  start: number;                // timeline seconds
  in: number; out: number;      // source seconds
  volume: number; fadeIn: number; fadeOut: number;
  duck: boolean;                // lower this track while clips have sound (voice)
  role: "music" | "voice" | "sfx";
}

export interface Canvas {
  aspect: "9:16" | "16:9" | "1:1" | "4:5";
  height: number;               // 1920 for 1080x1920
  fps: number;
  background: string;           // #RRGGBB for fit-black bars
}

export interface EditProject {
  id: string; name: string; dir: string; createdAt: number; updatedAt: number;
  canvas: Canvas;
  media: MediaItem[];
  clips: Clip[];
  texts: TextItem[];
  audio: AudioClip[];
  master: { volume: number; normalize: boolean; clipAudio: number };  // clipAudio = volume of the clips' own sound
  lastExport?: string;
}

export interface ExportOptions { quality: "draft" | "standard" | "high"; height?: number; range?: { start: number; end: number } }

export function canvasSize(c: Pick<Canvas, "aspect" | "height">): [number, number] {
  const r = c.aspect === "16:9" ? 16 / 9 : c.aspect === "1:1" ? 1 : c.aspect === "4:5" ? 4 / 5 : 9 / 16;
  const h = Math.round(c.height / 2) * 2;
  return [Math.round((h * r) / 2) * 2, h];
}
