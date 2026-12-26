// English and Khmer: every text of the menu and the Dubbing page has a Khmer version, nothing is left over, and messages of the app are translated sentence by sentence.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { KM, KM_SAID } from "../src/renderer/km";
import { macWords, many, t, tSaid } from "../src/renderer/i18n";
import { DUB_LANGUAGES, EFFECTS, ENGINES, GEMINI_VOICES, LOCAL_VOICES, LOOKS, PRESETS, ROLES, SOUND_MODES } from "../src/shared/dub";
import { MODELS } from "../src/main/speech/models";

const read = (f: string) => fs.readFileSync(f, "utf8"), TEXT = '"((?:[^"\\\\]|\\\\.)*)"', plain = (x: string) => JSON.parse(`"${x}"`) as string;
const all = (s: string, r: RegExp) => [...s.matchAll(r)], main = ["service", "listen", "voices", "translate", "mix"].map(f => read(`src/main/dub/${f}.ts`)).join("\n");
/** Texts in the code of the window: t("…"), h("…"), T("…") and both forms of many(n, "…", "…"). */
function inCode(): Map<string, string> {
  const found = new Map<string, string>();
  for (const f of ["dub.ts", "dubPlayer.ts", "ui.ts", "free.ts"]) {
    const s = read(`src/renderer/${f}`);
    for (const m of all(s, new RegExp(`\\b[thT]\\(\\s*${TEXT}`, "g"))) found.set(plain(m[1]), f);
    for (const m of all(s, new RegExp(`\\b[thT]\\([^"()]*\\? ${TEXT} : ${TEXT}`, "g"))) { found.set(plain(m[1]), f); found.set(plain(m[2]), f); }
    for (const m of all(s, new RegExp(`\\bmany\\([^"]*?,\\s*${TEXT},\\s*${TEXT}`, "g"))) { found.set(plain(m[1]), f); found.set(plain(m[2]), f); }
  }
  const html = read("src/renderer/index.html");
  for (const m of all(html, /data-t>([^<]+)</g)) found.set(m[1].replace("&amp;", "&").trim(), "index.html");
  for (const m of all(html, /data-tt="([^"]+)"/g)) found.set(m[1], "index.html");
  return found;
}
/** Names that come from lists and from the main process. */
function names(): Map<string, string> {
  const x: [string, string][] = [
    ...DUB_LANGUAGES.map(l => [l.name, "a language"]), ...GEMINI_VOICES.map(v => [v.hint!, "a voice of Google"]), ...LOCAL_VOICES.map(v => [v.name, "a free voice"]), ...EFFECTS.map(e => [e.name, "an effect"]), ...PRESETS.map(p => [p.name, "a style"]),
    ...ROLES.map(r => [r.name, "a character"]), ...SOUND_MODES.flatMap(m => [[m.name, "a sound"], [m.hint, "a sound"]]), ...LOOKS.map(l => [l.name, "a look"]), ...MODELS.map(m => [m.name, "a model"]), ...["Woman", "Man", "Speaker", "Person"].map(n => [n, "a found person"]),
    ...ENGINES.filter(e => e.id === "local").map(e => [e.name, "a service"]),
    ...all(main, new RegExp(`(?:\\bstage|onStage\\?\\.|this\\.task)\\((?:id, )?${TEXT}`, "g")).map(m => [plain(m[1]), "progress"]),
    ...all(main, new RegExp(`\\? ${TEXT} : ${TEXT}, x\\)`, "g")).flatMap(m => [[plain(m[1]), "progress"], [plain(m[2]), "progress"]]),
    ...["story/story", "music/songwriter", "music/storyboard", "grow/service", "dub/service"].flatMap(f => all(read(`src/main/${f}.ts`), new RegExp(`(?:\\btitle: |aiOrFree\\([\\w.()]+, |this\\.ai\\()${TEXT}`, "g")).map(m => [plain(m[1]), "a request for a free AI chat"])),
  ] as [string, string][];
  return new Map(x);
}
const holes = (s: string) => all(s, /\{\w+\}/g).map(m => m[0]).sort().join();

test("every text has a Khmer version, and nothing in the list is left over", () => {
  const used = new Map([...names(), ...inCode()]);
  assert.ok(used.size > 380, `only ${used.size} texts found: does this test still know how texts are written?`);
  for (const progress of ["Making the voices", "Translating", "Listening", "Finding out who speaks", "Reading the sound", "Mixing the sound", "Unpacking the free voices", "Getting the free voices (129 MB, only once)", "Taking the voices out of the music"]) assert.ok(used.has(progress), `this test does not see "${progress}"`);
  assert.deepEqual([...used].filter(([k]) => !(k in KM)).map(([k, f]) => `${f}: ${k}`), [], "texts without a Khmer version (add them in src/renderer/km.ts)");
  assert.deepEqual(Object.keys(KM).filter(k => !used.has(k)), [], "texts in km.ts that nothing uses");
});

test("the Khmer texts are Khmer and keep the places for values", () => {
  for (const [en, km] of [...Object.entries(KM), ...Object.entries(KM_SAID)]) {
    assert.equal(holes(km), holes(en), `other places for values: ${en}`);
    assert.match(km, en === "Repurpose" ? /./ : /[\u1780-\u17FF]/, `no Khmer letters: ${en}`);
    assert.equal(km, km.normalize("NFC").trim(), en);
    assert.doesNotMatch(km, /\s[។?]|\.\s*$/, `the end of a sentence is written ។ without a space: ${en}`);
  }
});

test("a Mac gets the words of a Mac", () => {
  for (const [windows, mac] of [["Ctrl + D", "⌘ + D"], ["Ctrl + Z / Ctrl + Y", "⌘ + Z / ⇧ + ⌘ + Z"], ["Undo (Ctrl+Z)", "Undo (⌘Z)"], ["Redo (Ctrl+Y)", "Redo (⇧⌘Z)"], ["Ctrl+Enter", "⌘Enter"], ["Ctrl + 1 … 9", "⌘ + 1 … 9"], ["S split · Del delete · Ctrl+D duplicate", "S split · ⌫ delete · ⌘D duplicate"],
    ["This PC cannot show it", "This Mac cannot show it"], ["Free, on this PC", "Free, on this Mac"], ["This happens on your PC, free.", "This happens on your Mac, free."], ["Needs a PC with 8 GB memory.", "Needs a Mac with 8 GB memory."], ["Delete the PCM file", "Delete the PCM file"]]) assert.equal(macWords(windows), mac);
});

test("texts, numbers and messages in both languages", () => {
  const store = new Map<string, string>(); (globalThis as unknown as { localStorage: unknown }).localStorage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v) };
  assert.equal(t("Listen"), "Listen"); assert.equal(many(1, "1 line", "{n} lines"), "1 line"); assert.equal(many(5, "1 line", "{n} lines"), "5 lines"); assert.equal(tSaid("Gemini did not accept the key."), "Gemini did not accept the key.");
  store.set("lang", "km");
  assert.equal(t("Listen"), "ស្តាប់"); assert.equal(many(1, "1 line", "{n} lines"), "1 ប្រយោគ"); assert.equal(many(5, "1 line", "{n} lines"), "5 ប្រយោគ"); assert.equal(t("Zara"), "Zara", "a name stays");
  assert.equal(t("{a} of {b} done", { a: 3, b: "{a}" }), "រួចរាល់ 3 / {a}", "a value is not filled in twice");
  assert.equal(tSaid("There is no voice for Khmer yet. Add your Azure Speech key or Gemini key in Settings → Connections. Or record the lines yourself."), "មិនទាន់មានសំឡេងសម្រាប់ភាសាខ្មែរទេ។ សូមបញ្ចូល Key Azure Speech ឬ Key Gemini ក្នុង Settings → Connections។ ឬថតសំឡេងដោយខ្លួនឯង។");
  assert.equal(tSaid("The video file is gone: C:\\Zara\\roof (1).mp4 Press \"Find the video\" and choose it again."), "រកមិនឃើញឯកសារវីដេអូ៖ C:\\Zara\\roof (1).mp4 សូមចុច «ស្វែងរកវីដេអូ» រួចជ្រើសវាម្តងទៀត។");
  assert.equal(tSaid("Something new happened."), "Something new happened.", "an unknown message stays English");
});

test("the messages in the Khmer list are really said by the app", () => {
  const code = [main, ...["models", "client"].map(f => read(`src/main/speech/${f}.ts`)), read("src/main/studio/http.ts"), read("src/main/ai/free.ts")].join("\n").replace(/\\"/g, "\"").replace(/\$\{(?:[^{}]|\{[^{}]*\})*\}/g, "{}");
  assert.deepEqual(Object.keys(KM_SAID).filter(k => !code.includes(k.replace(/\{\w+\}/g, "{}"))), []);
});
