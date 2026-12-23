// Content calendar: plan a week of videos, make them in a batch, send them to Review with their post time.
// Posting still needs the user's approval of each video in Review; Facebook then publishes at the planned time.
import fs from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import type { CalendarItem, Platform, VideoIdea } from "../../shared/grow";
import type { PostItem } from "../../shared/music";
import { zonedTime } from "../../shared/markets";

export class CalendarStore {
  constructor(private dataDir: string) {}
  private file() { return path.join(this.dataDir, "calendar.json"); }
  list(): CalendarItem[] {
    try { return (JSON.parse(fs.readFileSync(this.file(), "utf8")) as CalendarItem[]).sort((a, b) => a.when.localeCompare(b.when)); } catch { return []; }
  }
  save(items: CalendarItem[]): CalendarItem[] {
    fs.mkdirSync(this.dataDir, { recursive: true });
    fs.writeFileSync(this.file(), JSON.stringify(items, null, 2));
    return this.list();
  }
  add(items: Omit<CalendarItem, "id">[]): CalendarItem[] { return this.save([...this.list(), ...items.map(i => ({ ...i, id: randomUUID() }))]); }
  update(id: string, patch: Partial<Omit<CalendarItem, "id">>): CalendarItem[] {
    const items = this.list();
    const it = items.find(x => x.id === id);
    if (!it) throw new Error("Calendar item not found.");
    if (patch.when && Number.isNaN(Date.parse(patch.when))) throw new Error("Pick a valid date and time.");
    Object.assign(it, patch);
    return this.save(items);
  }
  remove(id: string): CalendarItem[] { return this.save(this.list().filter(x => x.id !== id)); }
}

export interface WeekPlan {
  start: Date;                  // first day (its date in the main market's time zone is used)
  days: number;                 // 1-14
  perDay: number;               // videos per day (1-3)
  times: string[];              // "HH:MM" in `tz`, used in order
  tz?: string;                  // time zone of the times (main market); default New York
  platforms: Platform[];        // each video is planned for these platforms (one row each)
  ideas: VideoIdea[];
}

/** Spreads ideas over the days at the main market's posting times. Ideas are reused in order if there are fewer. */
export function planWeek(w: WeekPlan): Omit<CalendarItem, "id">[] {
  if (!w.ideas.length) throw new Error("Find or write some ideas first.");
  const days = Math.min(14, Math.max(1, Math.round(w.days))), per = Math.min(3, Math.max(1, Math.round(w.perDay)));
  const times = (w.times.length ? w.times : ["12:00", "19:00", "21:00"]).map(t => {
    const m = /^(\d{1,2}):(\d{2})$/.exec(t.trim());
    if (!m || +m[1] > 23 || +m[2] > 59) throw new Error(`"${t}" is not a time like 19:00.`);
    return [+m[1], +m[2]] as const;
  });
  const platforms = w.platforms.length ? w.platforms : ["facebook" as Platform];
  const out: Omit<CalendarItem, "id">[] = [];
  let k = 0;
  for (let d = 0; d < days; d++) {
    for (let i = 0; i < per; i++) {
      const idea = w.ideas[k++ % w.ideas.length];
      const [h, m] = times[i % times.length];
      const when = zonedTime(w.start, d, h, m, w.tz ?? "America/New_York").toISOString();
      for (const platform of platforms)
        out.push({ when, platform, title: idea.title, idea: idea.songTheme, genre: idea.genre, status: "idea", note: idea.hook });
    }
  }
  return out;
}

/** Status from the linked music project / Review item. */
export function syncStatus(items: CalendarItem[], posts: PostItem[], musicState: (id: string) => "none" | "audio" | "video" | "missing", now = Date.now()): CalendarItem[] {
  return items.map(it => {
    if (it.status === "skipped") return it;
    const post = it.postId ? posts.find(p => p.id === it.postId) : undefined;
    if (post) {
      const st = post.status === "posted" ? (post.scheduledAt && Date.parse(post.scheduledAt) > now ? "scheduled" : "posted")
        : post.status === "rejected" ? "skipped" : "in-review";
      return { ...it, status: st };
    }
    if (it.musicId) {
      const m = musicState(it.musicId);
      if (m === "missing") return { ...it, musicId: undefined, status: "idea" };
      return { ...it, status: m === "video" ? "ready" : "making" };
    }
    return it.status === "posted" ? it : { ...it, status: "idea" };
  });
}

/** Facebook can schedule only 10 minutes to 30 days ahead; outside that the item goes to Review without a time. */
export function scheduleFor(when: string, now = Date.now()): string | undefined {
  const t = Date.parse(when);
  return t > now + 11 * 60_000 && t < now + 29.5 * 86400_000 ? new Date(t).toISOString() : undefined;
}
