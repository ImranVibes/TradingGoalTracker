import { getSettingValue, setSettingValue } from "./db";
import { goldScopedKey } from "./goldTenant";

export type NewsImpactLevel = "VERY_HIGH" | "HIGH" | "MEDIUM" | "LOW";

export interface GoldNewsRestrictions {
  enabled: boolean;
  veryHighMins: number; // default 45
  highMins: number; // default 30
  mediumMins: number; // default 15
  lowMins: number; // default 5
  blockUsdOnly: boolean;
}

export const DEFAULT_NEWS_RESTRICTIONS: GoldNewsRestrictions = {
  enabled: true,
  veryHighMins: 45,
  highMins: 45,
  mediumMins: 15,
  lowMins: 0,
  blockUsdOnly: true,
};

export const NEWS_RESTRICTIONS_KEY = "gold_news_restrictions_v1";

export async function getNewsRestrictions(userId?: string): Promise<GoldNewsRestrictions> {
  const saved = await getSettingValue<Partial<GoldNewsRestrictions>>(goldScopedKey(NEWS_RESTRICTIONS_KEY, userId));
  return { ...DEFAULT_NEWS_RESTRICTIONS, ...(saved || {}) };
}

export async function saveNewsRestrictions(patch: Partial<GoldNewsRestrictions>, userId?: string): Promise<GoldNewsRestrictions> {
  const cur = await getNewsRestrictions(userId);
  const next = { ...cur, ...patch };
  await setSettingValue(goldScopedKey(NEWS_RESTRICTIONS_KEY, userId), next);
  return next;
}

export interface EconomicEventItem {
  id: string;
  title: string;
  country: string;
  impact: NewsImpactLevel;
  rawImpact: string;
  timestampMs: number;
  bdtTime: string; // Bangladesh Time UTC+6
  forecast: string;
  previous: string;
  source: string;
  minutesUntil: number;
}

export interface MacroMarketSnapshot {
  dxyPrice: number | null;
  dxyChangePct: number | null;
  us10yYield: number | null;
  us10yChangePct: number | null;
  /** US 10Y real yield from FRED DFII10 (null = N/A). */
  usRealYield?: number | null;
  /** COMEX GC=F futures last price (null = N/A). */
  goldFuturesPrice?: number | null;
  macroNote: string;
  updatedAt: number;
}

export interface NewsLockoutStatus {
  isLocked: boolean;
  reason: string | null;
  activeEvent: EconomicEventItem | null;
  nextHighEvent: EconomicEventItem | null;
}

let cachedCalendar: { events: EconomicEventItem[]; fetchedAt: number } | null = null;
let calendarNextRetryAt = 0;
let cachedMacro: { data: MacroMarketSnapshot; fetchedAt: number } | null = null;
let macroNextRetryAt = 0;

function classifyImpact(title: string, rawImpact: string, country: string): NewsImpactLevel {
  const t = title.toLowerCase();
  const isUsd = country.toUpperCase() === "USD" || country.toUpperCase() === "ALL";
  const veryHighKeywords = [
    "fomc",
    "federal funds",
    "fed interest",
    "non-farm",
    "nonfarm",
    "nfp",
    "cpi",
    "pce",
    "unemployment rate",
    "powell",
    "gdp",
  ];
  if (isUsd && veryHighKeywords.some((k) => t.includes(k))) {
    return "VERY_HIGH";
  }
  const r = rawImpact.toLowerCase();
  if (r === "high") return "HIGH";
  if (r === "medium") return "MEDIUM";
  return "LOW";
}

export function formatBangladeshTime(ms: number): string {
  return new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Dhaka",
    day: "2-digit",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
    hour12: true,
  }).format(new Date(ms));
}

export async function fetchEconomicCalendar(): Promise<{
  events: EconomicEventItem[];
  error: string | null;
}> {
  const now = Date.now();
  // Weekly calendar: cache successes for 30 minutes.
  if (cachedCalendar && now - cachedCalendar.fetchedAt < 30 * 60 * 1000) {
    return { events: cachedCalendar.events, error: null };
  }
  // Back off after HTTP 429 / network errors so we don't keep hammering ForexFactory every 15s.
  if (now < calendarNextRetryAt) {
    return { events: cachedCalendar?.events || [], error: null };
  }

  try {
    const res = await fetch("https://nfs.faireconomy.media/ff_calendar_thisweek.json", {
      cache: "no-store",
      headers: { "User-Agent": "Mozilla/5.0" },
    });
    if (!res.ok) {
      calendarNextRetryAt = Date.now() + (res.status === 429 ? 30 * 60 * 1000 : 10 * 60 * 1000);
      return { events: cachedCalendar?.events || [], error: `Calendar HTTP ${res.status}` };
    }
    const raw = await res.json();
    if (!Array.isArray(raw)) {
      calendarNextRetryAt = Date.now() + 10 * 60 * 1000;
      return { events: cachedCalendar?.events || [], error: "Unexpected calendar payload" };
    }

    const events: EconomicEventItem[] = raw
      .map((item: any, idx: number) => {
        const ts = Date.parse(item.date || "");
        if (!Number.isFinite(ts)) return null;
        const country = String(item.country || "USD");
        const title = String(item.title || "Economic Event");
        const rawImpact = String(item.impact || "Low");
        const impact = classifyImpact(title, rawImpact, country);
        return {
          id: `${ts}_${country}_${idx}`,
          title,
          country,
          impact,
          rawImpact,
          timestampMs: ts,
          bdtTime: `${formatBangladeshTime(ts)} (UTC+6)`,
          forecast: String(item.forecast || "-"),
          previous: String(item.previous || "-"),
          source: "ForexFactory Weekly Feed",
          minutesUntil: Math.round((ts - now) / 60000),
        } as EconomicEventItem;
      })
      .filter((e): e is EconomicEventItem => e !== null)
      .sort((a, b) => a.timestampMs - b.timestampMs);

    cachedCalendar = { events, fetchedAt: Date.now() };
    calendarNextRetryAt = 0;
    return { events, error: null };
  } catch (err: any) {
    calendarNextRetryAt = Date.now() + 10 * 60 * 1000;
    return { events: cachedCalendar?.events || [], error: err?.message || "Calendar fetch failed" };
  }
}

export async function fetchMacroMarketSnapshot(): Promise<MacroMarketSnapshot> {
  const nowMacro = Date.now();
  if (cachedMacro && nowMacro - cachedMacro.fetchedAt < 5 * 60 * 1000) {
    return cachedMacro.data;
  }
  if (nowMacro < macroNextRetryAt && cachedMacro) {
    return cachedMacro.data;
  }

  let dxyPrice: number | null = null;
  let dxyChangePct: number | null = null;
  let us10yYield: number | null = null;
  let us10yChangePct: number | null = null;
  let usRealYield: number | null = null;
  let goldFuturesPrice: number | null = null;

  try {
    const [rDxy, rTnx, rReal, rGc] = await Promise.all([
      fetch("https://query1.finance.yahoo.com/v8/finance/chart/DX-Y.NYB?range=2d&interval=1h", {
        headers: { "User-Agent": "Mozilla/5.0" },
        cache: "no-store",
      }),
      fetch("https://query1.finance.yahoo.com/v8/finance/chart/%5ETNX?range=2d&interval=1h", {
        headers: { "User-Agent": "Mozilla/5.0" },
        cache: "no-store",
      }),
      fetch("https://fred.stlouisfed.org/graph/fredgraph.csv?id=DFII10", {
        headers: { "User-Agent": "Mozilla/5.0" },
        cache: "no-store",
      }).catch(() => null),
      fetch("https://query1.finance.yahoo.com/v8/finance/chart/GC%3DF?range=1d&interval=5m", {
        headers: { "User-Agent": "Mozilla/5.0" },
        cache: "no-store",
      }).catch(() => null),
    ]);

    if (rDxy.ok) {
      const d = await rDxy.json();
      const meta = d?.chart?.result?.[0]?.meta;
      if (meta?.regularMarketPrice) {
        dxyPrice = Number(meta.regularMarketPrice.toFixed(3));
        const prev = Number(meta.chartPreviousClose || meta.previousClose || dxyPrice);
        if (prev > 0) dxyChangePct = Number((((dxyPrice - prev) / prev) * 100).toFixed(2));
      }
    }

    if (rTnx.ok) {
      const d = await rTnx.json();
      const meta = d?.chart?.result?.[0]?.meta;
      if (meta?.regularMarketPrice) {
        us10yYield = Number(meta.regularMarketPrice.toFixed(3));
        const prev = Number(meta.chartPreviousClose || meta.previousClose || us10yYield);
        if (prev > 0) us10yChangePct = Number((((us10yYield - prev) / prev) * 100).toFixed(2));
      }
    }

    // US 10Y real yield (FRED DFII10 CSV: header + "date,value" rows; "." = missing).
    try {
      if (rReal && rReal.ok) {
        const text = await rReal.text();
        const lines = text.trim().split(/\r?\n/);
        for (let i = lines.length - 1; i >= 1; i--) {
          const parts = lines[i].split(",");
          const val = Number(parts[1]);
          if (Number.isFinite(val) && val > 0) {
            usRealYield = Number(val.toFixed(2));
            break;
          }
        }
      }
    } catch {
      usRealYield = null;
    }

    // COMEX GC=F gold futures for futures-vs-spot basis.
    try {
      if (rGc && rGc.ok) {
        const d = await rGc.json();
        const meta = d?.chart?.result?.[0]?.meta;
        if (meta?.regularMarketPrice) goldFuturesPrice = Number(Number(meta.regularMarketPrice).toFixed(2));
      }
    } catch {
      goldFuturesPrice = null;
    }
  } catch {
    macroNextRetryAt = Date.now() + 10 * 60 * 1000;
  }

  let macroNote = "DXY & US 10Y Treasury yields monitored live.";
  if (dxyChangePct !== null && us10yChangePct !== null) {
    if (dxyChangePct > 0.25 && us10yChangePct > 0.5) {
      macroNote = "DXY & US 10Y Yields rising together — watch for Gold headwinds, verify actual XAU price reaction.";
    } else if (dxyChangePct < -0.25 && us10yChangePct < -0.5) {
      macroNote = "DXY & US 10Y Yields softening — supportive macro backdrop for Gold, confirm with structure.";
    } else {
      macroNote = "Mixed DXY / US 10Y yield flows — rely primarily on XAUUSD technical structure & liquidity.";
    }
  }

  const data: MacroMarketSnapshot = {
    dxyPrice,
    dxyChangePct,
    us10yYield,
    us10yChangePct,
    usRealYield,
    goldFuturesPrice,
    macroNote,
    updatedAt: Date.now(),
  };
  cachedMacro = { data, fetchedAt: Date.now() };
  return data;
}

export function evaluateNewsLockout(
  events: EconomicEventItem[],
  restrictions: GoldNewsRestrictions
): NewsLockoutStatus {
  const now = Date.now();
  // Refresh minutesUntil relative to current time
  const relevant = events
    .map((e) => ({ ...e, minutesUntil: Math.round((e.timestampMs - now) / 60000) }))
    .filter((e) => {
      if (!restrictions.blockUsdOnly) return true;
      if (e.impact === "LOW") return false;
      return e.country.toUpperCase() === "USD" || e.country.toUpperCase() === "ALL" || e.impact === "VERY_HIGH";
    });

  const nextHighEvent =
    relevant.find(
      (e) => (e.impact === "VERY_HIGH" || e.impact === "HIGH") && e.minutesUntil >= -60
    ) || null;

  if (!restrictions.enabled) {
    return { isLocked: false, reason: null, activeEvent: null, nextHighEvent };
  }

  for (const ev of relevant) {
    if (restrictions.blockUsdOnly && ev.country.toUpperCase() !== "USD" && ev.country.toUpperCase() !== "ALL") {
      continue;
    }
    const windowMins =
      ev.impact === "VERY_HIGH"
        ? restrictions.veryHighMins
        : ev.impact === "HIGH"
        ? restrictions.highMins
        : ev.impact === "MEDIUM"
        ? restrictions.mediumMins
        : restrictions.lowMins;

    if (!Number.isFinite(windowMins) || windowMins <= 0) {
      continue;
    }

    if (Math.abs(ev.minutesUntil) <= windowMins) {
      const timing =
        ev.minutesUntil >= 0
          ? `in ${ev.minutesUntil}m`
          : `${Math.abs(ev.minutesUntil)}m ago`;
      return {
        isLocked: true,
        reason: `News Lockout (${ev.impact}): ${ev.title} (${ev.country}) ${timing} [±${windowMins}m window]`,
        activeEvent: ev,
        nextHighEvent,
      };
    }
  }

  return { isLocked: false, reason: null, activeEvent: null, nextHighEvent };
}
