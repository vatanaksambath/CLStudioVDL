// Finding videos: trending lists, keywords, hashtags, creators, niches and pasted links, over all connected sources.
// Everything found lands in the review queue as "unverified".
import fs from "node:fs";
import path from "node:path";
import { z } from "zod";
import { CHECKED_SITES, SOURCE_PLATFORMS, isChinese, isFree, platformName, type DiscoveryResult, type HotTopic, type SourceFilters, type SourcePlatform, type SourceVideo, type TrendQuery, type Watch } from "../../shared/studio";
import type { AiJson } from "../grow/ai";
import { StudioError, errorInfo, retryAfterSeconds } from "./http";
import { ADAPTERS, candidates, firstThatWorks, type AdapterContext, type Note, type SourceAdapter } from "./adapters/index";
import { makeSource } from "./adapters/normalize";
import { passes, readJson, writeJson, type Library } from "./library";
import { expandShort, findLinks, type LinkRef } from "./urls";

export const WordsSchema = z.object({ words: z.array(z.string()).describe("Search words, best first.") });
const HAN = /\p{Script=Han}/u, KHMER = /\p{Script=Khmer}/u;

export interface DiscoverDeps { ctx: AdapterContext; library: Library; dir: string; ai(): AiJson | undefined; adapters?: SourceAdapter[]; log(msg: string, level?: "info" | "warn" | "error"): void }

export class Discovery {
  constructor(private d: DiscoverDeps) {}
  private get list() { return this.d.adapters ?? ADAPTERS; }

  /** Words to search for. Chinese platforms are searched in Chinese when an AI key can translate; answers are remembered. */
  async searchWords(text: string, p: SourcePlatform, niche: boolean, notes: Note[] = []): Promise<string[]> {
    const plain = text.split(/[,;\n]+/).map(s => s.trim()).filter(Boolean), chinese = isChinese(p) && !HAN.test(text), english = isFree(p) && KHMER.test(text);
    if (!niche && !chinese && !english) return [text.trim()];
    const file = path.join(this.d.dir, "words.json"), known = readJson<Record<string, string[]>>(file, {}), key = `${niche ? "niche" : "word"}|${chinese ? "zh" : english ? "en" : "same"}|${text.toLowerCase().trim()}`;
    if (known[key]) return known[key];
    const ai = this.d.ai();
    if (!ai) {
      if (chinese) notes.push({ platform: p, adapter: "words", code: "tip", message: `${platformName(p)} works best with Chinese words. Add a Gemini key to translate automatically, or type Chinese words.` });
      if (english) notes.push({ platform: p, adapter: "words", code: "tip", message: `${platformName(p)} is in English. Type English words, or add a Gemini key: then the app translates them.` });
      return niche ? plain.slice(0, 3) : [text.trim()];
    }
    try {
      const r = await ai(WordsSchema, "You choose search words for short-video platforms. Answer with short, common words that people really type. No hashtags signs, no explanations.",
        niche ? `Niche: "${text}". Give 3 different search phrases${chinese ? " in Simplified Chinese, as people type them on Douyin or Xiaohongshu" : english ? " in English" : " in the same language as the niche"}.` : english ? `Translate this video search into English: "${text}". Give 1 phrase.` : `Translate this video search into Simplified Chinese as people type it on ${platformName(p)}: "${text}". Give 1 phrase.`);
      const words = r.words.map(w => w.replace(/^#/, "").trim()).filter(Boolean).slice(0, niche ? 3 : 1);
      if (!words.length) return plain.slice(0, 3);
      writeJson(file, { ...known, [key]: words });
      return words;
    } catch (e) {
      notes.push({ platform: p, adapter: "words", code: "tip", message: `Could not translate the search words: ${errorInfo(e).message}` });
      return niche ? plain.slice(0, 3) : [text.trim()];
    }
  }

  /** Platforms that are switched on and have a connected source for this kind of search. */
  readyPlatforms(mode: TrendQuery["mode"]): SourcePlatform[] {
    const m = mode === "niche" ? "keyword" : mode;
    return SOURCE_PLATFORMS.map(p => p.id).filter(p => p !== "upload" && !this.d.ctx.studio().disabled.includes(p) && candidates(this.d.ctx, p, "discover", m, this.list).some(a => !a.missing(this.d.ctx, p)));
  }

  async trends(q: TrendQuery, signal?: AbortSignal, foundBy?: string): Promise<DiscoveryResult> {
    const mode = q.mode ?? (q.keyword ? "keyword" : "trending"), kw = (q.keyword ?? "").trim();
    if (mode !== "trending" && !kw) throw new StudioError("bad_request", "Write what to look for.");
    const platforms = q.platform === "all" ? this.readyPlatforms(mode) : q.platform === "free" ? this.readyPlatforms(mode).filter(p => CHECKED_SITES.includes(p)) : [q.platform], per = new Map<SourcePlatform, SourceVideo[]>();
    if (!platforms.length) throw new StudioError("not_ready", "No source is connected for this kind of search yet.", { hint: "Open Repurpose → Sources and connect at least one. YouTube is free." });
    const limit = Math.min(50, Math.max(1, Math.round(q.limit ?? 20))), notes: Note[] = [], found: SourceVideo[] = [], errors: StudioError[] = [];
    const filters: SourceFilters = { min_views: q.min_views, min_likes: q.min_likes, min_duration: q.min_duration, max_duration: q.max_duration, region: q.region?.toUpperCase(), since_days: q.since_days, orientation: q.orientation, cc_only: q.cc_only };
    await Promise.all(platforms.map(async p => {
      try {
        const words = mode === "trending" || mode === "creator" ? [kw] : await this.searchWords(kw, p, mode === "niche", notes), m = mode === "niche" ? "keyword" as const : mode;
        for (const w of words) {
          const { value, adapter } = await firstThatWorks(this.d.ctx, p, "discover", m, a => a.discover!({ platform: p, mode: m, keyword: w, limit, filters, signal }, this.d.ctx), notes, this.list);
          per.set(p, [...(per.get(p) ?? []), ...value.map(v => ({ ...v, adapter: adapter.id, found_by: foundBy ?? (mode === "trending" ? "trending" : `${mode}: ${w}`), region: v.region ?? filters.region ?? null }))]);
        }
      } catch (e) {
        const err = e instanceof StudioError ? e : new StudioError("server", errorInfo(e).message);
        if (err.code === "cancelled") throw err;
        errors.push(err);
        if (!notes.some(n => n.platform === p && err.message.startsWith(n.message.slice(0, 40)))) notes.push({ platform: p, adapter: "", code: err.code, message: err.o.hint ? `${err.message} ${err.o.hint}` : err.message });
      }
    }));
    // one from each platform in turn, so the first page shows all of them
    const all = platforms.map(p => per.get(p) ?? []);
    for (let i = 0; all.some(l => i < l.length); i++) for (const l of all) if (l[i]) found.push(l[i]);
    if (!found.length && errors.length === platforms.length) throw errors[0];
    return this.keep(found, filters, q.platform === "free" ? limit : limit * platforms.length, notes);
  }

  private keep(found: SourceVideo[], f: SourceFilters, max: number, notes: Note[]): DiscoveryResult {
    const once = [...new Map(found.map(v => [v.id, v])).values()], good = once.filter(v => passes(v, f, this.d.ctx.now())).slice(0, max);
    const { added, updated } = this.d.library.upsert(good);
    this.d.log(`Repurpose: ${added.length} new videos, ${updated.length} already known, ${once.length - good.length} filtered out.`);
    const seen = new Set<string>();
    return { items: good.map(v => this.d.library.get(v.id)), added: added.length, updated: updated.length, filtered: once.length - good.length, notes: notes.filter(n => { const k = `${n.platform}|${n.message}`; return seen.has(k) ? false : (seen.add(k), true); }) };
  }

  runWatch(w: Watch, signal?: AbortSignal): Promise<DiscoveryResult> {
    // several platforms: each one is asked, one that fails does not stop the others
    return (async () => {
      const all: DiscoveryResult = { items: [], added: 0, updated: 0, filtered: 0, notes: [] };
      let last: unknown = null, ok = 0;
      for (const p of w.platforms) {
        try { const r = await this.trends({ ...w.filters, platform: p, mode: w.mode, keyword: w.keyword, limit: w.limit }, signal, `auto: ${w.name}`); ok++; all.items.push(...r.items); all.added += r.added; all.updated += r.updated; all.filtered += r.filtered; all.notes.push(...r.notes); }
        catch (e) { last = e; const i = errorInfo(e); all.notes.push({ platform: p, adapter: "", code: i.code, message: i.hint ? `${i.message} ${i.hint}` : i.message }); }
      }
      if (!ok && last) throw last;
      return all;
    })();
  }

  /**
   * Pasted text with one or more links. A link that no source can read is still added (platform and id only),
   * so the user can confirm the rights and attach the file.
   */
  async links(text: string, signal?: AbortSignal): Promise<DiscoveryResult> {
    const refs = findLinks(text).slice(0, 50), notes: Note[] = [], found: SourceVideo[] = [], errors: StudioError[] = [];
    if (!refs.length) throw new StudioError("bad_request", "No link found in this text.", { hint: "Copy the link with the Share button of the video, then paste it here." });
    for (const r0 of refs) {
      let ref: LinkRef = r0;
      try {
        if (ref.kind === "short") ref = await expandShort(ref, this.d.ctx.fetchImpl, signal);
        if (ref.kind === "page" && ref.platform !== "other") throw new StudioError("bad_request", `This ${platformName(ref.platform)} link is not a video or a creator page.`);
        if (ref.kind === "creator") {
          const { value, adapter } = await firstThatWorks(this.d.ctx, ref.platform, "discover", "creator", a => a.discover!({ platform: ref.platform, mode: "creator", keyword: ref.url, limit: 20, filters: {}, signal }, this.d.ctx), notes, this.list);
          found.push(...value.map(v => ({ ...v, adapter: adapter.id, found_by: `creator: ${ref.id}` })));
          continue;
        }
        const { value, adapter } = await firstThatWorks(this.d.ctx, ref.platform, "byLink", undefined, a => a.byLink!(ref, this.d.ctx, signal), notes, this.list);
        found.push({ ...value, adapter: adapter.id, found_by: "link" });
      } catch (e) {
        const err = e instanceof StudioError ? e : new StudioError("server", errorInfo(e).message);
        if (err.code === "cancelled") throw err;
        if (ref.kind === "video" && ref.platform !== "other" && !["not_found", "private"].includes(err.code)) {
          found.push({ ...makeSource({ platform: ref.platform, video_id: ref.id, source_url: ref.url }), adapter: "link", found_by: "link" });
          notes.push({ platform: ref.platform, adapter: "link", code: err.code, message: `Added the link without details. ${err.message}${err.o.hint ? ` ${err.o.hint}` : ""}` });
        } else { errors.push(err); notes.push({ platform: ref.platform, adapter: "", code: err.code, message: err.o.hint ? `${err.message} ${err.o.hint}` : err.message }); }
      }
    }
    if (!found.length) throw errors[0] ?? new StudioError("not_found", "No video found.");
    return this.keep(found, {}, 1000, notes);
  }

  async topics(p: SourcePlatform | "all", region: string, signal?: AbortSignal): Promise<{ topics: HotTopic[]; notes: Note[] }> {
    const list = p === "all" ? (["douyin", "kuaishou", "bilibili", "tiktok"] as SourcePlatform[]).filter(x => !this.d.ctx.studio().disabled.includes(x)) : [p], notes: Note[] = [], topics: HotTopic[] = [];
    await Promise.all(list.map(async x => {
      try { topics.push(...(await firstThatWorks(this.d.ctx, x, "topics", undefined, a => a.topics!(x, region, this.d.ctx, signal), notes, this.list)).value.slice(0, 20)); }
      catch (e) { const i = errorInfo(e); if (p !== "all" || i.code !== "not_ready") notes.push({ platform: x, adapter: "", code: i.code, message: i.hint ? `${i.message} ${i.hint}` : i.message }); }
    }));
    return { topics, notes };
  }

  /** Small local copies of the preview pictures: the app's window loads nothing from the internet. */
  async thumbs(items: SourceVideo[], signal?: AbortSignal): Promise<number> {
    const dir = path.join(this.d.dir, "thumbs"), todo = items.filter(v => v.thumbnail_url && !(v.thumbnail_file && fs.existsSync(v.thumbnail_file))), again = new Set<string>();
    let done = 0, i = 0, got = new Map<string, string>();
    const keep = () => { const g = got; got = new Map(); done += this.d.library.setThumbnails(g); };
    await Promise.all(Array.from({ length: 4 }, async () => {
      while (i < todo.length && !signal?.aborted) {
        const v = todo[i++];
        try {
          const r = await this.d.ctx.fetchImpl(v.thumbnail_url!, { signal: AbortSignal.timeout(15_000), headers: { Referer: new URL(v.source_url || v.thumbnail_url!).origin + "/", ...(isFree(v.platform) ? { "User-Agent": "video-studio/1.0 (desktop video editor)" } : {}) } });
          const type = r.headers.get("content-type") ?? "", ext = /png/.test(type) ? "png" : /webp/.test(type) ? "webp" : /gif/.test(type) ? "gif" : "jpg";
          if (r.status === 429 && !again.has(v.id)) { again.add(v.id); todo.push(v); await this.d.ctx.wait(Math.min(15, retryAfterSeconds(r.headers.get("retry-after")) ?? 5) * 1000, signal); continue; }          // too fast: once more, later
          if (!r.ok || !/^image\//.test(type)) continue;
          const buf = Buffer.from(await r.arrayBuffer());
          if (!buf.length || buf.length > 6_000_000) continue;
          const f = path.join(dir, `${v.id.replace(/[^\w.-]+/g, "_").slice(0, 120)}.${ext}`);
          fs.mkdirSync(dir, { recursive: true });
          fs.writeFileSync(f, buf);
          got.set(v.id, f);
          if (got.size >= 8) keep();
        } catch { /* no picture: the list shows an icon */ }
      }
    }));
    keep();
    return done;
  }
}
