// Target markets: time zones, best posting hours, trends from several countries, translated titles, calendar zones.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { acrossMarkets, bestPostTimes, localHour, marketLanguages, mainZone, upcomingSlots, zonedTime } from "../src/shared/markets.ts";
import { planWeek } from "../src/main/grow/calendar.ts";
import { localizePack, packText } from "../src/main/grow/seo.ts";
import { GrowService } from "../src/main/grow/service.ts";
import type { MusicService } from "../src/main/music/service.ts";
import type { AiJson } from "../src/main/grow/ai.ts";
import { DEFAULT_GROW, type VideoIdea } from "../src/shared/grow.ts";
import { DEFAULT_STUDIO } from "../src/shared/studio.ts";
import { DEFAULT_DUB } from "../src/shared/dub";
import { DEFAULT_GEN, DEFAULT_RENDER } from "../src/shared/music.ts";
import type { Settings } from "../src/shared/types.ts";

test("time zones: local times to UTC across DST, labels per market, main zone", () => {
  const now = new Date("2026-12-27T12:00:00Z");
  assert.equal(zonedTime(now, 1, 19, 0, "America/New_York").toISOString(), "2026-12-29T00:00:00.000Z", "EST = UTC-5");
  assert.equal(zonedTime(now, 1, 18, 0, "Europe/Berlin").toISOString(), "2026-12-28T17:00:00.000Z", "CET = UTC+1");
  assert.equal(zonedTime(new Date("2026-07-01T12:00:00Z"), 0, 19, 0, "America/New_York").toISOString(), "2026-07-01T23:00:00.000Z", "EDT = UTC-4");
  assert.equal(zonedTime(now, 0, 20, 30, "Australia/Sydney").toISOString(), "2026-12-27T09:30:00.000Z", "AEDT = UTC+11");
  assert.equal(localHour(Date.parse("2026-12-28T17:00:00Z"), "Europe/London"), 17);
  assert.equal(acrossMarkets("2026-12-28T17:00:00Z", ["US", "CA", "GB", "DE", "AT", "AU"]), "12:00 PM New York · 5:00 PM London · 6:00 PM Berlin · 4:00 AM Sydney", "same clock shown once");
  assert.deepEqual(marketLanguages(["US", "DE", "CH", "NO", "GB"]), ["de", "fr", "nb"]);
  assert.equal(mainZone(["DE", "US"]), "Europe/Berlin");
  assert.equal(mainZone([]), "America/New_York");
});

test("best posting hours: evening for one market, a shared slot for US + Europe, 3 hours apart", () => {
  const now = new Date("2026-12-27T12:00:00Z");
  const us = bestPostTimes(["US"], 2, now);
  assert.equal(us.length, 2);
  assert.ok(us.some(t => ["19:00", "20:00"].includes(t.time)), JSON.stringify(us));
  const de = bestPostTimes(["DE"], 1, now);
  assert.ok(["19:00", "20:00"].includes(de[0].time), JSON.stringify(de));
  const mix = bestPostTimes(["US", "GB", "DE", "CA"], 3, now);
  const hours = mix.map(t => Number(t.time.slice(0, 2)));
  for (let i = 1; i < hours.length; i++) assert.ok(hours[i] - hours[i - 1] >= 3, JSON.stringify(mix));
  assert.ok(hours.some(h => h >= 12 && h <= 15), `an afternoon New York slot reaches the European evening: ${JSON.stringify(mix)}`);
  assert.match(mix[0].label, /New York · .* London · .* Berlin/);
  const slots = upcomingSlots(["GB", "US"], ["19:00"], now, 2);
  assert.equal(slots.length, 3);
  assert.equal(new Date(slots[0].iso).toISOString(), "2026-12-27T19:00:00.000Z");
  assert.match(slots[0].label, /= 7:00 PM London · 2:00 PM New York$/);
});

test("calendar: posting times follow the main market's time zone", () => {
  const ideas: VideoIdea[] = [{ title: "A", songTheme: "a", genre: "", hook: "", why: "", format: "music" }];
  const rows = planWeek({ start: new Date("2026-12-28T12:00:00Z"), days: 1, perDay: 2, times: ["12:00", "19:00"], tz: "Europe/Berlin", platforms: ["youtube"], ideas });
  assert.deepEqual(rows.map(r => r.when), ["2026-12-28T11:00:00.000Z", "2026-12-28T18:00:00.000Z"]);
});

test("translated title + description: one call, only the asked languages, limits kept, in the kit text", async () => {
  let asked = "";
  const ai: AiJson = (async (_s: unknown, _sys: string, user: string) => {
    asked = user;
    return { items: [{ lang: "DE", title: "Allein gebaut: Mein Bambushaus " + "x".repeat(120), description: "Beschreibung\n0:00 Intro" }, { lang: "xx", title: "nope", description: "" }, { lang: "fr", title: "", description: "vide" }] };
  }) as AiJson;
  const loc = await localizePack({ titles: ["I Built It Alone"], description: "Desc\n0:00 Intro" }, ["de", "fr", "en", "de"], ai);
  assert.match(asked, /Languages: de \(German\), fr \(French\)\n/);
  assert.equal(loc.length, 1, "empty and unknown answers dropped");
  assert.equal(loc[0].lang, "de"); assert.equal(loc[0].name, "German"); assert.equal(loc[0].title.length, 100);
  assert.deepEqual(await localizePack({ titles: ["x"], description: "y" }, ["en"], ai), []);
  const txt = packText({ titles: ["T"], description: "D", tags: [], hashtags: [], chapters: [], pinnedComment: "", facebookCaption: "", tiktokCaption: "", warnings: [], madeWith: "ai", localized: loc });
  assert.match(txt, /TITLE \+ DESCRIPTION IN GERMAN \(YouTube Studio → Translations → German\)\nAllein gebaut/);
});

function settings(markets: string[]): Settings {
  return {
    outputDir: fs.mkdtempSync(path.join(os.tmpdir(), "fas-mk-")), flowUrl: "", selectorsUrl: "", clipSeconds: 8, licenseKey: "",
    queue: { concurrency: 1, maxAttempts: 1, delayMinMs: 0, delayMaxMs: 0 },
    ai: { provider: "gemini", geminiModel: "x", claudeModel: "y", hasGeminiKey: false, hasClaudeKey: false },
    music: { ...DEFAULT_GEN, hasKlingKeys: false, hasFalKey: false }, musicRender: { ...DEFAULT_RENDER },
    facebook: { pageId: "", graphVersion: "v24.0", discloseAi: true, hasToken: false },
    grow: { ...DEFAULT_GROW, niche: "bamboo house", markets, region: markets[0], hasYoutubeKey: true },
    studio: { ...DEFAULT_STUDIO, hasTikhubKey: false, hasDtkKey: false },
    dub: { ...DEFAULT_DUB, hasAzureKey: false },
  };
}

test("trends from every target market: same video in two countries = one row with both, errors once, ideas know the markets", async () => {
  const calls: string[] = [];
  const fetchImpl = (async (url: string) => {
    calls.push(url);
    const u = new URL(url);
    const region = u.searchParams.get("regionCode");
    if (u.pathname.endsWith("/search")) return Response.json({ error: { message: "quota", errors: [{ reason: "quotaExceeded" }] } }, { status: 403 });
    const items = [{ id: "both", snippet: { title: "Winter Song" }, statistics: { viewCount: "5000000" } }];
    if (region === "DE") items.push({ id: "de1", snippet: { title: "Winterlied" }, statistics: { viewCount: "900000" } });
    return Response.json({ items });
  }) as typeof fetch;
  let prompt = "";
  const g = new GrowService({ settings: () => settings(["US", "DE"]), keys: () => ({}), secret: n => (n === "youtube" ? "K" : undefined), music: {} as MusicService,
    dataDir: fs.mkdtempSync(path.join(os.tmpdir(), "fas-mk-")), fontsDir: "", log: () => {}, emit: () => {}, fetchImpl, youtubeBase: "https://yt.test",
    aiJson: (async (_s: unknown, _sys: string, user: string) => { prompt = user; return { ideas: [] }; }) as AiJson });
  const r = await g.trends({ youtube: true, niche: true, google: false });
  assert.ok(calls.some(c => c.includes("regionCode=US")) && calls.some(c => c.includes("regionCode=DE")));
  assert.ok(calls.some(c => /search\?.*relevanceLanguage=de&regionCode=DE/.test(c)), "niche search in German for Germany");
  const both = r.items.find(i => i.title === "Winter Song")!;
  assert.deepEqual(both.markets, ["US", "DE"]);
  assert.equal(r.items.find(i => i.title === "Winterlied")!.markets![0], "DE");
  assert.equal(r.items.length, 2);
  assert.equal(r.errors.length, 1, JSON.stringify(r.errors));
  assert.match(r.errors[0], /YouTube niche: .*quota/);
  await g.ideas(r.items, 3);
  assert.match(prompt, /TARGET MARKETS \(main first\): United States \(US\), Germany \(DE\)/);
  assert.match(prompt, /\[youtube US\/DE\] Winter Song/);
});
