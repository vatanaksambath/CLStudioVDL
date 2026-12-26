// Dubbing Studio: the project model and all rules that the app and its window share (languages, voices, does the voice fit, subtitles files).

// ------------------------------------------------------------ models of the speech engine
export type SpeechModelId = "tiny" | "base" | "turbo" | "omni" | "speakers" | "music" | "voices";
export interface ModelInfo { id: SpeechModelId; use: "listen" | "who" | "music" | "voices"; name: string; hint: string; mb: number; ready: boolean }
/** How the app listens to the video. "gemini" = over the internet with the user's own key. */
export type ListenWith = "tiny" | "base" | "turbo" | "omni" | "gemini";

// ------------------------------------------------------------ languages
export interface DubLanguage { code: string; name: string; own: string; locale: string; male?: string; female?: string; free?: boolean; per: number; hello: string }
/**
 * Languages to dub into. `locale` + `male` / `female` = Microsoft's standard voices (the full list comes from Microsoft when a key is saved),
 * `free` = the free voices on this PC speak it, `per` = letters a voice says in one second, `hello` = a short sentence to try a voice.
 */
export const DUB_LANGUAGES: DubLanguage[] = [
  { code: "km", name: "Khmer", own: "ខ្មែរ", locale: "km-KH", male: "PisethNeural", female: "SreymomNeural", per: 8, hello: "សួស្តី! នេះជាសំឡេងរបស់ខ្ញុំ។" },
  { code: "en", name: "English", own: "English", locale: "en-US", male: "GuyNeural", female: "JennyNeural", free: true, per: 13, hello: "Hello! This is my voice." },
  { code: "zh", name: "Chinese", own: "中文", locale: "zh-CN", male: "YunxiNeural", female: "XiaoxiaoNeural", per: 4.6, hello: "你好！这是我的声音。" },
  { code: "th", name: "Thai", own: "ไทย", locale: "th-TH", male: "NiwatNeural", female: "PremwadeeNeural", per: 9.5, hello: "สวัสดี นี่คือเสียงของฉัน" },
  { code: "vi", name: "Vietnamese", own: "Tiếng Việt", locale: "vi-VN", male: "NamMinhNeural", female: "HoaiMyNeural", free: true, per: 12, hello: "Xin chào! Đây là giọng nói của tôi." },
  { code: "lo", name: "Lao", own: "ລາວ", locale: "lo-LA", male: "ChanthavongNeural", female: "KeomanyNeural", per: 9, hello: "ສະບາຍດີ! ນີ້ແມ່ນສຽງຂອງຂ້ອຍ." },
  { code: "my", name: "Burmese", own: "မြန်မာ", locale: "my-MM", male: "ThihaNeural", female: "NilarNeural", per: 8, hello: "မင်္ဂလာပါ။ ဒါက ကျွန်တော့်အသံပါ။" },
  { code: "id", name: "Indonesian", own: "Indonesia", locale: "id-ID", male: "ArdiNeural", female: "GadisNeural", free: true, per: 13, hello: "Halo! Ini suara saya." },
  { code: "ms", name: "Malay", own: "Bahasa Melayu", locale: "ms-MY", male: "OsmanNeural", female: "YasminNeural", per: 13, hello: "Helo! Ini suara saya." },
  { code: "fil", name: "Filipino (Tagalog)", own: "Filipino", locale: "fil-PH", male: "AngeloNeural", female: "BlessicaNeural", per: 13, hello: "Kumusta! Ito ang boses ko." },
  { code: "ja", name: "Japanese", own: "日本語", locale: "ja-JP", male: "KeitaNeural", female: "NanamiNeural", free: true, per: 6.5, hello: "こんにちは！これが私の声です。" },
  { code: "ko", name: "Korean", own: "한국어", locale: "ko-KR", male: "InJoonNeural", female: "SunHiNeural", free: true, per: 5.5, hello: "안녕하세요! 이것이 제 목소리입니다." },
  { code: "hi", name: "Hindi", own: "हिन्दी", locale: "hi-IN", male: "MadhurNeural", female: "SwaraNeural", free: true, per: 10, hello: "नमस्ते! यह मेरी आवाज़ है।" },
  { code: "ar", name: "Arabic", own: "العربية", locale: "ar-SA", male: "HamedNeural", female: "ZariyahNeural", free: true, per: 11, hello: "مرحبا! هذا هو صوتي." },
  { code: "es", name: "Spanish", own: "Español", locale: "es-MX", male: "JorgeNeural", female: "DaliaNeural", free: true, per: 14, hello: "¡Hola! Esta es mi voz." },
  { code: "pt", name: "Portuguese (Brazil)", own: "Português", locale: "pt-BR", male: "AntonioNeural", female: "FranciscaNeural", free: true, per: 13, hello: "Olá! Esta é a minha voz." },
  { code: "fr", name: "French", own: "Français", locale: "fr-FR", male: "HenriNeural", female: "DeniseNeural", free: true, per: 13, hello: "Bonjour ! Voici ma voix." },
  { code: "de", name: "German", own: "Deutsch", locale: "de-DE", male: "ConradNeural", female: "KatjaNeural", free: true, per: 13, hello: "Hallo! Das ist meine Stimme." },
  { code: "it", name: "Italian", own: "Italiano", locale: "it-IT", male: "DiegoNeural", female: "ElsaNeural", free: true, per: 13, hello: "Ciao! Questa è la mia voce." },
  { code: "ru", name: "Russian", own: "Русский", locale: "ru-RU", male: "DmitryNeural", female: "SvetlanaNeural", free: true, per: 12, hello: "Привет! Это мой голос." },
  { code: "tr", name: "Turkish", own: "Türkçe", locale: "tr-TR", male: "AhmetNeural", female: "EmelNeural", free: true, per: 12, hello: "Merhaba! Bu benim sesim." },
  { code: "nl", name: "Dutch", own: "Nederlands", locale: "nl-NL", male: "MaartenNeural", female: "ColetteNeural", free: true, per: 13, hello: "Hallo! Dit is mijn stem." },
  { code: "pl", name: "Polish", own: "Polski", locale: "pl-PL", male: "MarekNeural", female: "ZofiaNeural", free: true, per: 12, hello: "Cześć! To jest mój głos." },
  { code: "uk", name: "Ukrainian", own: "Українська", locale: "uk-UA", male: "OstapNeural", female: "PolinaNeural", free: true, per: 12, hello: "Привіт! Це мій голос." },
];
export const dubLanguage = (code: string): DubLanguage | undefined => DUB_LANGUAGES.find(l => l.code === code);
/** "Voices made with AI" in the language of the video. The licenses of the voices ask for it, and Facebook, YouTube and TikTok too. */
const AI_NOTE: Record<string, string> = {
  en: "Voices made with AI.", km: "សំឡេងបង្កើតដោយ AI។", zh: "配音由 AI 生成。", th: "เสียงพากย์สร้างด้วย AI", vi: "Giọng nói được tạo bằng AI.", lo: "ສຽງສ້າງດ້ວຍ AI", my: "အသံများကို AI ဖြင့် ဖန်တီးထားသည်။", id: "Suara dibuat dengan AI.", ms: "Suara dibuat dengan AI.", fil: "Gawa ng AI ang mga boses.",
  ja: "音声はAIで作成しています。", ko: "음성은 AI로 만들었습니다.", hi: "आवाज़ें AI से बनाई गई हैं।", ar: "الأصوات مُنشأة بالذكاء الاصطناعي.", es: "Voces creadas con IA.", pt: "Vozes criadas com IA.", fr: "Voix créées avec l'IA.", de: "Stimmen mit KI erstellt.", it: "Voci create con l'IA.",
  ru: "Голоса созданы с помощью ИИ.", tr: "Sesler yapay zekâ ile oluşturuldu.", nl: "Stemmen gemaakt met AI.", pl: "Głosy stworzone przez AI.", uk: "Голоси створено за допомогою ШІ.",
};
export const aiNote = (lang: string): string => `🤖 ${AI_NOTE[lang] ?? AI_NOTE.en}`;
const MORE: Record<string, string> = { yue: "Cantonese", bn: "Bengali", ta: "Tamil", te: "Telugu", ur: "Urdu", fa: "Persian", he: "Hebrew", el: "Greek", sv: "Swedish", no: "Norwegian", nb: "Norwegian", da: "Danish", fi: "Finnish", cs: "Czech", hu: "Hungarian", ro: "Romanian", bg: "Bulgarian", sk: "Slovak", hr: "Croatian", ca: "Catalan", tl: "Filipino (Tagalog)", jw: "Javanese", su: "Sundanese", ne: "Nepali", si: "Sinhala", mn: "Mongolian" };
export const dubLangName = (code: string): string => dubLanguage(code)?.name ?? MORE[code] ?? (code ? code.toUpperCase() : "");
/** Whisper hears these languages badly; the model for 1,600 languages is made for them. */
export const NEEDS_OMNI = ["km", "lo", "my"];
/** Whisper and Google sometimes use another short name for the same language. */
export const sameCode = (c: string): string => ({ tl: "fil", yue: "zh", no: "nb", iw: "he", in: "id" } as Record<string, string>)[c] ?? c;

// ------------------------------------------------------------ voices
export type VoiceEngine = "azure" | "gemini" | "local";
export type Gender = "male" | "female" | "unknown";
export interface VoiceRef { engine: VoiceEngine; id: string }
export interface VoiceInfo extends VoiceRef { name: string; gender: Gender; hint?: string; styles?: string[] }
/** The service the app takes when a character has no voice of its own: the user's choice, or the first one that is ready. */
export function voiceService(want: VoiceEngine | "auto", has: { azure: boolean; gemini: boolean }, lang: string): VoiceEngine {
  const can: Record<VoiceEngine, boolean> = { ...has, local: !!dubLanguage(lang)?.free };
  return want !== "auto" && can[want] ? want : can.azure ? "azure" : can.gemini ? "gemini" : can.local ? "local" : "azure";
}
export const ENGINES: { id: VoiceEngine; name: string }[] = [{ id: "azure", name: "Microsoft Azure" }, { id: "gemini", name: "Google Gemini" }, { id: "local", name: "Free, on this PC" }];

const g = (id: string, gender: Gender, hint: string): VoiceInfo => ({ engine: "gemini", id, name: id, gender, hint });
/** Google's voices (names and descriptions as Google lists them). Every voice speaks every language. */
export const GEMINI_VOICES: VoiceInfo[] = [
  g("Kore", "female", "firm"), g("Puck", "male", "upbeat"), g("Aoede", "female", "breezy"), g("Charon", "male", "informative"), g("Leda", "female", "youthful"), g("Orus", "male", "firm"),
  g("Sulafat", "female", "warm"), g("Fenrir", "male", "excitable"), g("Zephyr", "female", "bright"), g("Achird", "male", "friendly"), g("Vindemiatrix", "female", "gentle"), g("Algieba", "male", "smooth"),
  g("Gacrux", "female", "mature"), g("Algenib", "male", "gravelly"), g("Laomedeia", "female", "upbeat"), g("Sadachbia", "male", "lively"), g("Despina", "female", "smooth"), g("Iapetus", "male", "clear"),
  g("Achernar", "female", "soft"), g("Enceladus", "male", "breathy"), g("Callirrhoe", "female", "easy-going"), g("Umbriel", "male", "easy-going"), g("Autonoe", "female", "bright"), g("Alnilam", "male", "firm"),
  g("Erinome", "female", "clear"), g("Rasalgethi", "male", "informative"), g("Pulcherrima", "female", "forward"), g("Schedar", "male", "even"), g("Sadaltager", "male", "knowledgeable"), g("Zubenelgenubi", "male", "casual"),
];
const l = (n: number, gender: Gender, name: string): VoiceInfo => ({ engine: "local", id: String(n), name, gender });
/** The free voices on this PC: the number is the voice's place in the model. */
export const LOCAL_VOICES: VoiceInfo[] = [l(0, "female", "Bright woman"), l(1, "female", "Clear woman"), l(2, "female", "Calm woman"), l(3, "female", "Lively woman"), l(4, "female", "Warm woman"), l(5, "male", "Young man"), l(6, "male", "Deep man"), l(7, "male", "Friendly man"), l(8, "male", "Clear man"), l(9, "male", "Very deep man")];

// ------------------------------------------------------------ characters
export type VoiceEffect = "none" | "phone" | "radio" | "echo" | "hall" | "thought" | "robot" | "monster";
export const EFFECTS: { id: VoiceEffect; name: string }[] = [{ id: "none", name: "No effect" }, { id: "phone", name: "Phone call" }, { id: "radio", name: "Old radio" }, { id: "echo", name: "Echo" }, { id: "hall", name: "Big hall" }, { id: "thought", name: "Thoughts" }, { id: "robot", name: "Robot" }, { id: "monster", name: "Monster" }];

export interface VoicePreset { id: string; name: string; pitch: number; speed: number; style: string; azure?: string[] }
/** How a character speaks. `style` is told to Gemini; `azure` = Microsoft's names for it (only some voices have them); pitch and speed work with every voice. */
export const PRESETS: VoicePreset[] = [
  { id: "natural", name: "Natural", pitch: 0, speed: 1, style: "a natural, friendly voice" },
  { id: "narrator", name: "Storyteller", pitch: 0, speed: 0.96, style: "a calm storyteller, warm and clear", azure: ["narration-relaxed", "narration-professional", "documentary-narration"] },
  { id: "excited", name: "Excited", pitch: 1, speed: 1.06, style: "a very excited, energetic voice", azure: ["excited", "cheerful"] },
  { id: "calm", name: "Calm", pitch: 0, speed: 0.94, style: "a soft, calm voice", azure: ["calm", "gentle"] },
  { id: "serious", name: "Serious", pitch: -1, speed: 0.98, style: "a serious, confident voice", azure: ["serious", "newscast"] },
  { id: "sad", name: "Sad", pitch: -1, speed: 0.92, style: "a sad, quiet voice", azure: ["sad", "depressed"] },
  { id: "angry", name: "Angry", pitch: 0, speed: 1.05, style: "an angry, loud voice", azure: ["angry"] },
  { id: "villain", name: "Villain", pitch: -3, speed: 0.93, style: "a dark, dangerous villain, slow and threatening", azure: ["angry", "serious"] },
  { id: "child", name: "Child", pitch: 4, speed: 1.05, style: "a cheerful little child", azure: ["cheerful"] },
  { id: "old", name: "Old person", pitch: -2, speed: 0.88, style: "a kind old person who speaks slowly" },
];
export const preset = (id: string): VoicePreset => PRESETS.find(p => p.id === id) ?? PRESETS[0];

export interface DubCharacter {
  id: string; name: string; gender: Gender; color: string;
  voice: VoiceRef | null;        // null = the app chooses one
  preset: string;
  pitch: number;                 // half tones, -8…8
  speed: number;                 // 0.7…1.4
  volume: number;                // 0…2
  effect: VoiceEffect;
}
/** "Add character" offers these. */
export const ROLES: { name: string; gender: Gender; preset: string }[] = [
  { name: "Narrator", gender: "unknown", preset: "narrator" }, { name: "Hero", gender: "male", preset: "natural" }, { name: "Heroine", gender: "female", preset: "natural" }, { name: "Villain", gender: "male", preset: "villain" },
  { name: "Child", gender: "female", preset: "child" }, { name: "Old man", gender: "male", preset: "old" }, { name: "Old woman", gender: "female", preset: "old" },
];
export const COLORS = ["#5B8CFF", "#FF7A59", "#2EC4A6", "#C77DFF", "#FFC145", "#FF5D8F", "#4CC9F0", "#9BC53D", "#B08968", "#8D99AE"];

// ------------------------------------------------------------ lines
export interface LineVoice {
  file: string;                  // name in the "voices" folder of the project: only the words, without pitch, speed and effect
  seconds: number;
  from: "ai" | "recording" | "file";
  key: string;                   // made with this voice, style and text; when one of them changes, the voice is old
}
export interface DubLine { id: string; start: number; end: number; speaker: string; text: string; translation: string; voice?: LineVoice; error?: string }

export type SoundMode = "music" | "duck" | "quiet" | "off";
export const SOUND_MODES: { id: SoundMode; name: string; hint: string }[] = [
  { id: "music", name: "Keep music, remove voices", hint: "The old voices are taken out of the sound. Music and noises stay." },
  { id: "duck", name: "Lower it while somebody speaks", hint: "Like the news: you still hear the old voice quietly behind the new one." },
  { id: "quiet", name: "Quiet all the time", hint: "The whole old sound stays, but quiet." },
  { id: "off", name: "No old sound", hint: "Only the new voices." },
];
export interface DubSound { mode: SoundMode; original: number; voice: number }          // original = loudness of the old sound, 0…1.5; voice 0…2

export type SubText = "translation" | "original" | "both";
export interface DubSubs { on: boolean; text: SubText; size: number; y: number; color: string; box: boolean }       // size = % of the shorter side of the picture, y = lower edge of the text, 0 (top) … 100 (bottom)
export type LogoCorner = "tl" | "tr" | "bl" | "br";
export interface DubLogo { file: string; corner: LogoCorner; size: number; opacity: number }          // size = % of the picture width
export type LookId = "none" | "warm" | "cool" | "cinematic" | "vivid" | "noir" | "vintage" | "soft";
export const LOOKS: { id: LookId; name: string }[] = [{ id: "none", name: "Original" }, { id: "warm", name: "Warm" }, { id: "cool", name: "Cool" }, { id: "cinematic", name: "Cinema" }, { id: "vivid", name: "Vivid" }, { id: "noir", name: "Noir" }, { id: "vintage", name: "Vintage" }, { id: "soft", name: "Soft" }];
export interface DubLook { id: LookId; brightness: number; contrast: number; saturation: number; warm: number; vignette: number; fadeIn: number; fadeOut: number }      // brightness, warm: -1…1 (0 = no change); contrast, saturation: 0…2 (1); vignette 0…1; fades in seconds

export interface DubRights { kind: "own" | "permission"; note: string; at: number }
export interface DubMedia { duration: number; width: number; height: number; fps: number; hasAudio: boolean }
export interface DubExport { file: string; at: number; seconds: number; mb: number; subs: string[] }
export type DubSize = "original" | 1080 | 720;
/** `size` = the shorter side of the picture. `subsFiles` = also save .srt and .vtt next to the video. */
export interface DubExportOptions { size: DubSize; subsFiles: boolean }
export interface DubListenOptions { with: ListenWith; language: string; speakers: number }          // language "" = find out, speakers 0 = find out
/** Loudness of the old sound in LUFS: all of it, its voices alone, and the music and noises alone (null = silent or not known). */
export interface DubLoudness { all: number | null; voices: number | null; music: number | null }
export interface DubProject {
  id: string; name: string; dir: string; createdAt: number; updatedAt: number;
  video: string; media: DubMedia; rights: DubRights;
  source: string;                // language spoken in the video ("" = not known yet)
  target: string;
  lines: DubLine[]; characters: DubCharacter[];
  sound: DubSound; subs: DubSubs; logo: DubLogo | null; look: DubLook;
  split?: DubLoudness;           // the sound was taken apart: sound/music.flac and sound/voices.flac are there
  lastExport?: DubExport;
}
export const DEFAULT_SOUND: DubSound = { mode: "music", original: 1, voice: 1 };
export const DEFAULT_SUBS: DubSubs = { on: true, text: "translation", size: 7, y: 93, color: "#FFFFFF", box: false };
export const DEFAULT_LOOK: DubLook = { id: "none", brightness: 0, contrast: 1, saturation: 1, warm: 0, vignette: 0, fadeIn: 0, fadeOut: 0 };
export const samePicture = (p: Pick<DubProject, "look" | "logo" | "subs" | "lines">): boolean => !p.logo && !(p.subs.on && p.lines.length) && JSON.stringify(p.look) === JSON.stringify(DEFAULT_LOOK);

// ------------------------------------------------------------ colours
/**
 * One step of a look: light (`b`), contrast (`c`) and strength of the colours (`s`), or red, green and blue from their darkest to their brightest value.
 * Every step is linear, so the window can show the same colours as the finished video with one colour matrix.
 */
type LookStep = { b: number; c: number; s: number } | { rgb: [number, number][] };
const LOOK_STEPS: Record<LookId, LookStep[]> = {
  none: [], warm: [{ b: 0.01, c: 1, s: 1.08 }, { rgb: [[0, 1.08], [0, 1.01], [0, 0.86]] }], cool: [{ b: 0, c: 1.02, s: 0.95 }, { rgb: [[0, 0.91], [0, 1], [0, 1.12]] }],
  cinematic: [{ b: -0.005, c: 1.12, s: 0.9 }, { rgb: [[-0.02, 1.05], [0.005, 1], [0.045, 0.92]] }], vivid: [{ b: 0, c: 1.08, s: 1.4 }], noir: [{ b: -0.02, c: 1.28, s: 0 }],
  vintage: [{ b: 0, c: 0.95, s: 0.72 }, { rgb: [[0.07, 1], [0.045, 0.94], [0.1, 0.8]] }], soft: [{ b: 0.035, c: 0.88, s: 0.88 }],
};
export function lookSteps(l: DubLook): LookStep[] {
  const w = l.warm, own = l.brightness || l.contrast !== 1 || l.saturation !== 1;
  return [...(LOOK_STEPS[l.id] ?? []), ...(own ? [{ b: l.brightness * 0.3, c: l.contrast, s: l.saturation }] : []), ...(w ? [{ rgb: [[0, 1 + 0.16 * w], [0, 1 + 0.01 * w], [0, 1 - 0.2 * w]] as [number, number][] }] : [])];
}
/** How dark the corners are, 0…1. */
export const vignetteOf = (l: DubLook): number => Math.max(l.vignette, l.id === "cinematic" ? 0.45 : l.id === "noir" ? 0.5 : 0);
/** Light that is left at the corners' distance `d` (0 = middle, 1 = corner). */
export const vignetteLight = (v: number, d: number): number => (v > 0 ? Math.cos((0.25 + v * 0.55) * d) ** 4 : 1);
/** The look as a colour matrix for the window: rows for red, green, blue and "see through", each with 5 numbers (what an SVG filter wants). */
export function lookMatrix(l: DubLook): number[] {
  const W = [0.2126, 0.7152, 0.0722], int = Math.trunc;
  let m = [[1, 0, 0, 0], [0, 1, 0, 0], [0, 0, 1, 0]];
  for (const x of lookSteps(l)) {
    // ffmpeg counts light and contrast in whole steps of the picture's numbers (16…235 for black…white) and always rounds down; a new strength of the colours also moves them by one step.
    // It keeps the settings as short numbers (float): 0.06 is a tiny bit less than 0.06 there, and that makes two steps
    const eq = (c: number, b: number) => int((int(100 * Math.fround(b) + 100) * 511) / 200) - 128 - int(int(Math.fround(c) * 4096) / 32) - (c === 1 || !c ? 0 : 0.5);
    const k = "rgb" in x ? x.rgb.map(([lo, hi], i) => [0, 1, 2].map(j => (i === j ? hi - lo : 0)).concat(lo - 0.005))          // and it rounds down once more on the way to red, green, blue and back
      : [0, 1, 2].map(i => W.map((y, j) => (i === j ? x.s : 0) + (x.c - x.s) * y).concat((x.c === 1 && !x.b ? 0 : (16 * x.c + eq(x.c, x.b) - 16) / 219) + (x.s === 1 ? 0 : ((128 * x.s + eq(x.s, 0) - 128) / 224) * [1.5748, -0.6555, 1.8556][i])));
    m = k.map(r => [0, 1, 2, 3].map(j => r[0] * m[0][j] + r[1] * m[1][j] + r[2] * m[2][j] + (j === 3 ? r[3] : 0)));
  }
  return [...m.flatMap(r => [r[0], r[1], r[2], 0, r[3]]), 0, 0, 0, 1, 0].map(x => Math.round(x * 1e4) / 1e4);
}

/**
 * How much louder (dB) the old sound becomes. The new voices speak at -18 LUFS: the old sound changes so that its own voices would be as loud,
 * then music and noises keep their strength. But music never gets so loud that nobody understands the words.
 */
export function oldGain(mode: SoundMode, loud: DubLoudness | undefined): number {
  if (!loud) return 0;
  const wish = (mode === "music" ? [-18 - (loud.voices ?? NaN), -22 - (loud.music ?? NaN)] : [-18 - (loud.all ?? NaN)]).filter(Number.isFinite);
  return wish.length ? Math.max(-20, Math.min(20, ...wish)) : 0;
}
/** The old sound while somebody speaks the new text: 1 = as loud as before. */
export const DUCK: Record<SoundMode, number> = { music: 0.7, duck: 0.16, quiet: 1, off: 0 };
export const QUIET = 0.16;

/** The words the new voice says. In the same language as the video, the original text is enough. */
export const spoken = (p: Pick<DubProject, "source" | "target">, l: Pick<DubLine, "text" | "translation">): string => l.translation.trim() || (p.source && p.source === p.target ? l.text.trim() : "");

const MARK = /\p{M}/u;
export const letters = (t: string): number => [...t].reduce((n, c) => n + (MARK.test(c) || /\s/.test(c) || c === "\u200B" ? 0 : 1), 0);
/** Letters per second: measured from the voices that are already there, or the usual value of the language. */
export function voiceSpeed(p: Pick<DubProject, "lines" | "source" | "target">): number {
  let n = 0, sec = 0, count = 0;
  for (const l of p.lines) if (l.voice?.from === "ai" && l.voice.seconds > 0.8) { n += letters(spoken(p, l)); sec += l.voice.seconds - 0.15; count++; }
  const usual = dubLanguage(p.target)?.per ?? 12;
  return count >= 3 && sec > 6 ? Math.min(usual * 1.8, Math.max(usual * 0.5, n / sec)) : usual;
}
/** About how long a voice needs for this text (before it is made). `per` = letters per second. */
export const guessSeconds = (text: string, per: number): number => (text.trim() ? Math.max(0.5, letters(text) / per + 0.15) : 0);
/** Most letters that fit into this time. */
export const roomForLetters = (seconds: number, per: number): number => Math.max(4, Math.floor((seconds - 0.1) * per * 1.1));

// ------------------------------------------------------------ does the voice fit?
export type Fit = "none" | "ok" | "pause" | "faster" | "long";
export interface Planned {
  id: string; fit: Fit;
  at: number;                    // when the voice starts
  seconds: number;               // how long it speaks in the video
  tempo: number;                 // 1 = as it was made
  slot: number;                  // time of the line
  room: number;                  // time until the next line starts
  guess: boolean;                // there is no voice yet: an estimate
}
/** The voice may be made this much faster without sounding strange, and at most this much. */
export const FASTER = 1.3, FASTEST = 1.55;
/**
 * When every voice speaks and how fast. A voice that is longer than its line first uses the pause after it, then it speaks faster;
 * if that is not enough, the line is "long": its text must be shorter. Words are never cut off.
 */
export function plan(p: Pick<DubProject, "lines" | "characters" | "media" | "source" | "target">): Planned[] {
  const lines = [...p.lines].sort((a, b) => a.start - b.start), who = new Map(p.characters.map(c => [c.id, c])), per = voiceSpeed(p), up = (x: number) => Math.ceil(x * 100 - 1e-6) / 100;
  return lines.map((l, i) => {
    const speed = who.get(l.speaker)?.speed ?? 1, slot = Math.max(0.1, l.end - l.start), guess = !l.voice, raw = l.voice?.seconds ?? guessSeconds(spoken(p, l), per);
    const next = lines.slice(i + 1).find(x => (x.voice || spoken(p, x)) && x.start > l.start + 0.05)?.start ?? p.media.duration, room = Math.max(0.2, Math.max(next, Math.min(l.end, p.media.duration)) - l.start - (next > l.end ? 0.06 : 0));
    const normal = raw / speed, base = { id: l.id, at: l.start, slot, room, guess };
    if (!raw) return { ...base, fit: "none", seconds: 0, tempo: speed };
    if (normal <= slot * 1.02 + 0.05) return { ...base, fit: "ok", seconds: normal, tempo: speed };
    if (normal <= room) return { ...base, fit: "pause", seconds: normal, tempo: speed };
    const need = normal / room, tempo = up(speed * Math.min(FASTEST, need));
    return { ...base, fit: need <= FASTER ? "faster" : "long", seconds: raw / tempo, tempo };
  });
}
/** When the subtitle of a line is on the screen: as long as somebody speaks it. */
export const subTimes = (p: Pick<DubProject, "lines">, pl: Planned[]): { start: number; end: number; line: DubLine }[] => {
  const by = new Map(pl.map(x => [x.id, x])), s = [...p.lines].sort((a, b) => a.start - b.start);
  return s.map((line, i) => { const x = by.get(line.id), end = Math.max(line.end, x && !x.guess ? x.at + x.seconds : 0), next = s[i + 1]?.start ?? Infinity; return { start: line.start, end: Math.max(line.start + 0.2, Math.min(end, Math.max(next, line.start + 0.2))), line }; });
};

// ------------------------------------------------------------ SRT and VTT files
export interface TimedText { start: number; end: number; text: string }
const stamp = (t: number, dot: string) => { const ms = Math.max(0, Math.round(t * 1000)), p = (n: number, w = 2) => String(n).padStart(w, "0"); return `${p(Math.floor(ms / 3600000))}:${p(Math.floor(ms / 60000) % 60)}:${p(Math.floor(ms / 1000) % 60)}${dot}${p(ms % 1000, 3)}`; };
export const toSrt = (lines: TimedText[]): string => lines.map((l, i) => `${i + 1}\r\n${stamp(l.start, ",")} --> ${stamp(l.end, ",")}\r\n${l.text}\r\n`).join("\r\n");
export const toVtt = (lines: TimedText[]): string => `WEBVTT\n\n${lines.map((l, i) => `${i + 1}\n${stamp(l.start, ".")} --> ${stamp(l.end, ".")}\n${l.text}\n`).join("\n")}`;
/** Reads .srt and .vtt, also with small mistakes in them: no numbers, "." or ",", no hours, names of speakers. */
export function readSubs(file: string): (TimedText & { speaker?: string })[] {
  const sec = (s: string) => { const m = /(?:(\d+):)?(\d{1,2}):(\d{1,2})(?:[.,](\d{1,3}))?/.exec(s); return m ? Number(m[1] ?? 0) * 3600 + +m[2] * 60 + +m[3] + Number(`0.${m[4] ?? 0}`) : NaN; };
  const out: (TimedText & { speaker?: string })[] = [], rows = file.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n").split("\n");
  for (let i = 0; i < rows.length; i++) {
    if (!rows[i].includes("-->")) continue;
    const [a, b] = rows[i].split("-->"), start = sec(a), end = sec(b), text: string[] = [];
    // the text ends at an empty row; a number in front of the next time belongs to the next line
    for (i++; i < rows.length && rows[i].trim() && !rows[i].includes("-->"); i++) text.push(rows[i]);
    if (rows[i]?.includes("-->")) { i--; if (/^\d+$/.test(text[text.length - 1]?.trim() ?? "")) text.pop(); }
    const raw = text.join(" "), speaker = /<v(?:\.[\w.-]+)?\s+([^>]+)>/.exec(raw)?.[1].trim();
    const t = raw.replace(/<[^>]*>|\{\\[^}]*\}/g, "").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&nbsp;/g, " ").replace(/\s+/g, " ").trim();
    if (t && Number.isFinite(start) && end > start) out.push({ start, end, text: t, ...(speaker ? { speaker } : {}) });
  }
  return out.sort((x, y) => x.start - y.start);
}

// ------------------------------------------------------------ what the window gets
export type VoiceState = "none" | "ok" | "old";
/** One subtitle as it stands in the video. `rows`: broken where the video breaks it (languages with spaces are also broken by the player); `scale`: smaller letters for a very long text; `small`: the second language. */
export interface DubCaption { start: number; end: number; text: string; rows: string[]; scale: number; small?: string; smallRows?: string[] }
export type DubView = Omit<DubProject, "lines"> & {
  lines: (DubLine & { state: VoiceState })[];
  used: Record<string, VoiceInfo | null>;        // the voice that speaks for every character: the chosen one, or the one the app has found
  captions: DubCaption[];                        // the subtitles exactly as they will be in the video
  music: string | null;                          // the sound without voices, for the player
  missing: boolean;                              // the video file is not there any more
  canUndo: boolean; canRedo: boolean;
};
/** `share` = 0…1. stage "" = nothing runs any more. */
export interface DubProgress { id: string; stage: string; share: number; note?: string }
/** The model that hears a video without a key, for the captions of the other pages. `mb` = what has to be downloaded first (0 = nothing). */
export interface EarModel { id: SpeechModelId; name: string; mb: number }
export interface DubState { models: ModelInfo[]; hasAi: boolean; hasGemini: boolean; hasAzure: boolean; running: DubProgress[]; settings: DubSettings }
/** One finished voice for the player: with pitch, speed, loudness and effect. */
export interface DubSoundFile { id: string; file: string; at: number; seconds: number }
export interface DubListItem { id: string; name: string; updatedAt: number; duration: number; lines: number; target: string; voices: number; exported: boolean }

/** Settings of the Dubbing page that are the same for all projects. */
export interface DubSettings { listen: ListenWith; target: string; azureRegion: string; engine: VoiceEngine | "auto"; geminiVoiceModel: string }
export const DEFAULT_DUB: DubSettings = { listen: "base", target: "km", azureRegion: "southeastasia", engine: "auto", geminiVoiceModel: "auto" };
/** Regions of Microsoft Azure where the Speech service exists; the first ones are near Cambodia. */
export const AZURE_REGIONS = ["southeastasia", "eastasia", "japaneast", "japanwest", "koreacentral", "australiaeast", "centralindia", "eastus", "eastus2", "centralus", "northcentralus", "southcentralus", "westcentralus", "westus", "westus2", "westus3", "canadacentral", "brazilsouth", "northeurope", "westeurope", "francecentral", "germanywestcentral", "italynorth", "norwayeast", "swedencentral", "switzerlandnorth", "switzerlandwest", "uksouth", "uaenorth", "qatarcentral", "southafricanorth"];
