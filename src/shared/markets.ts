// Target markets: countries with high ad rates (CPM), their languages, time zones and good posting hours.
// Shared by the main process (trends, calendar, post kit) and the UI (settings, analytics, review times).

/** Rough ad-rate tier. A guide from public advertiser-rate reports; real CPM depends on niche, season and platform. */
export type CpmTier = "top" | "high" | "medium";
export interface Market { code: string; name: string; langs: string[]; tz: string; city: string; cpm: CpmTier }

export const MARKETS: Market[] = [
  { code: "US", name: "United States", langs: ["en"], tz: "America/New_York", city: "New York", cpm: "top" },
  { code: "AU", name: "Australia", langs: ["en"], tz: "Australia/Sydney", city: "Sydney", cpm: "top" },
  { code: "NO", name: "Norway", langs: ["nb"], tz: "Europe/Oslo", city: "Oslo", cpm: "top" },
  { code: "CH", name: "Switzerland", langs: ["de", "fr"], tz: "Europe/Zurich", city: "Zurich", cpm: "top" },
  { code: "CA", name: "Canada", langs: ["en", "fr"], tz: "America/Toronto", city: "Toronto", cpm: "high" },
  { code: "GB", name: "United Kingdom", langs: ["en"], tz: "Europe/London", city: "London", cpm: "high" },
  { code: "DE", name: "Germany", langs: ["de"], tz: "Europe/Berlin", city: "Berlin", cpm: "high" },
  { code: "NZ", name: "New Zealand", langs: ["en"], tz: "Pacific/Auckland", city: "Auckland", cpm: "high" },
  { code: "IE", name: "Ireland", langs: ["en"], tz: "Europe/Dublin", city: "Dublin", cpm: "high" },
  { code: "DK", name: "Denmark", langs: ["da"], tz: "Europe/Copenhagen", city: "Copenhagen", cpm: "high" },
  { code: "SE", name: "Sweden", langs: ["sv"], tz: "Europe/Stockholm", city: "Stockholm", cpm: "high" },
  { code: "NL", name: "Netherlands", langs: ["nl"], tz: "Europe/Amsterdam", city: "Amsterdam", cpm: "high" },
  { code: "AT", name: "Austria", langs: ["de"], tz: "Europe/Vienna", city: "Vienna", cpm: "high" },
  { code: "FI", name: "Finland", langs: ["fi"], tz: "Europe/Helsinki", city: "Helsinki", cpm: "high" },
  { code: "BE", name: "Belgium", langs: ["nl", "fr"], tz: "Europe/Brussels", city: "Brussels", cpm: "high" },
  { code: "FR", name: "France", langs: ["fr"], tz: "Europe/Paris", city: "Paris", cpm: "medium" },
  { code: "JP", name: "Japan", langs: ["ja"], tz: "Asia/Tokyo", city: "Tokyo", cpm: "medium" },
  { code: "SG", name: "Singapore", langs: ["en"], tz: "Asia/Singapore", city: "Singapore", cpm: "medium" },
  { code: "AE", name: "United Arab Emirates", langs: ["ar", "en"], tz: "Asia/Dubai", city: "Dubai", cpm: "medium" },
];

export const MARKET_PRESETS: { id: string; label: string; codes: string[] }[] = [
  { id: "english", label: "English, high CPM", codes: ["US", "CA", "GB", "AU", "NZ", "IE"] },
  { id: "europe", label: "Europe, high CPM", codes: ["DE", "CH", "NO", "SE", "DK", "NL", "AT", "FI", "BE"] },
  { id: "top", label: "Top CPM worldwide", codes: ["US", "AU", "NO", "CH", "CA", "GB", "DE"] },
];

export const DEFAULT_MARKETS = ["US", "GB", "CA", "AU", "DE"];
export const CPM_LABEL: Record<CpmTier, string> = { top: "Top", high: "High", medium: "Medium" };
const TIER_WEIGHT: Record<CpmTier, number> = { top: 1, high: 0.8, medium: 0.55 };

export const market = (code: string) => MARKETS.find(m => m.code === code);
/** Known markets in the given order (unknown codes dropped). */
export const marketsOf = (codes: string[]) => codes.map(market).filter((m): m is Market => !!m);
/** Non-English languages spoken in the markets, most important market first, no repeats. */
export function marketLanguages(codes: string[]): string[] {
  return [...new Set(marketsOf(codes).flatMap(m => m.langs))].filter(l => l !== "en");
}
/** The main market (first chosen) decides the time zone of the posting times. */
export const mainZone = (codes: string[]) => marketsOf(codes)[0]?.tz ?? "America/New_York";

// ------------------------------------------------------------ time zones
function parts(t: number, tz: string) {
  const p = new Intl.DateTimeFormat("en-US", { timeZone: tz, year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric", weekday: "short", hourCycle: "h23" }).formatToParts(new Date(t));
  const g = (k: string) => p.find(x => x.type === k)?.value ?? "";
  return { y: +g("year"), mo: +g("month"), d: +g("day"), h: +g("hour"), mi: +g("minute"), wd: g("weekday") };
}
/** Local hour (0-23) of an instant in a time zone. */
export const localHour = (t: number, tz: string) => parts(t, tz).h;

/** UTC instant of hh:mm local time in `tz`, `dayOffset` days after `now`'s date in that zone (DST-aware). */
export function zonedTime(now: Date, dayOffset: number, h: number, m: number, tz: string): Date {
  const day = parts(now.getTime() + dayOffset * 86400_000, tz);
  let t = Date.UTC(day.y, day.mo - 1, day.d, h, m);
  // correct twice for the zone's offset at that instant
  for (let i = 0; i < 2; i++) { const q = parts(t, tz); t -= (Date.UTC(q.y, q.mo - 1, q.d, q.h, q.mi) - Date.UTC(day.y, day.mo - 1, day.d, h, m)); }
  return new Date(t);
}

/** "6:00 PM" in a zone. */
export const clock = (t: number | string | Date, tz: string) =>
  new Intl.DateTimeFormat("en-US", { timeZone: tz, hour: "numeric", minute: "2-digit" }).format(new Date(t));

/** Short label of one instant in several markets: "12:00 PM New York · 5:00 PM London · 6:00 PM Berlin" (cities with the same clock shown once). */
export function acrossMarkets(t: number | string | Date, codes: string[], max = 4): string {
  const seen = new Set<string>();
  return marketsOf(codes).map(m => ({ m, c: clock(t, m.tz) })).filter(x => (seen.has(x.c) ? false : (seen.add(x.c), true))).slice(0, max).map(x => `${x.c} ${x.m.city}`).join(" · ");
}

// how good a local hour is for watching short music videos (evening best, night worst)
const HOUR_SCORE = [0.05, 0.02, 0, 0, 0, 0.02, 0.1, 0.3, 0.35, 0.3, 0.3, 0.4, 0.6, 0.6, 0.45, 0.45, 0.55, 0.7, 0.85, 1, 1, 0.95, 0.7, 0.35];

/**
 * The best hours to post for these markets together, as "HH:00" in the main market's time zone,
 * at least 3 hours apart. Each market counts by its ad-rate tier.
 */
export function bestPostTimes(codes: string[], n = 2, now = new Date()): { time: string; score: number; label: string }[] {
  const ms = marketsOf(codes);
  if (!ms.length) return [];
  const tz = ms[0].tz;
  const scored = Array.from({ length: 24 }, (_, h) => {
    const t = zonedTime(now, 1, h, 0, tz).getTime();
    const s = ms.reduce((a, m) => a + HOUR_SCORE[localHour(t, m.tz)] * TIER_WEIGHT[m.cpm], 0) / ms.reduce((a, m) => a + TIER_WEIGHT[m.cpm], 0);
    return { h, t, s };
  }).sort((a, b) => b.s - a.s);
  const out: typeof scored = [];
  for (const c of scored) {
    if (out.length >= n) break;
    if (out.every(o => Math.min(Math.abs(o.h - c.h), 24 - Math.abs(o.h - c.h)) >= 3)) out.push(c);
  }
  return out.sort((a, b) => a.h - b.h).map(o => ({ time: `${String(o.h).padStart(2, "0")}:00`, score: Math.round(o.s * 100) / 100, label: acrossMarkets(o.t, codes) }));
}

/** Upcoming posting slots (next few days) at the given main-zone times, with labels for the user and each market. */
export function upcomingSlots(codes: string[], times: string[], now = new Date(), days = 3): { label: string; iso: string }[] {
  const tz = mainZone(codes), out: { label: string; iso: string }[] = [];
  for (let d = 0; d <= days; d++) for (const s of times) {
    const m = /^(\d{1,2}):(\d{2})$/.exec(s);
    if (!m) continue;
    const t = zonedTime(now, d, +m[1], +m[2], tz);
    if (t.getTime() > now.getTime() + 15 * 60_000)
      out.push({ iso: t.toISOString(), label: `${t.toLocaleString(undefined, { weekday: "short", hour: "numeric", minute: "2-digit" })} your time = ${acrossMarkets(t, codes, 3)}` });
  }
  return out.slice(0, 8);
}
