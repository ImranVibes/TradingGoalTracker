import type { GoldCandle } from "./ctrader";

export type WeekdayBias = "BULLISH" | "BEARISH" | "NEUTRAL";

export interface WeekdayStat {
  dayIndex: number; // 1=Mon .. 5=Fri
  dayName: string;
  totalDays: number;
  upDays: number;
  downDays: number;
  flatDays: number;
  upPct: number;
  downPct: number;
  avgReturnPct: number;
  avgRangeUsd: number;
  bias: WeekdayBias;
  biasStrength: "STRONG" | "MODERATE" | "NEUTRAL";
  recommendation: string;
}

export interface EnvironmentRegimeStat {
  id: string;
  label: string;
  totalDays: number;
  upDays: number;
  downDays: number;
  upPct: number;
  downPct: number;
  avgReturnPct: number;
  bias: WeekdayBias;
  insight: string;
}

export interface GoldDailySeasonalityReport {
  source: string;
  totalBars: number;
  weekdayBars: number;
  fromDate: string;
  toDate: string;
  overallUpDays: number;
  overallDownDays: number;
  overallUpPct: number;
  bestDay: string;
  worstDay: string;
  weekdays: WeekdayStat[];
  regimes: EnvironmentRegimeStat[];
  fetchedAt: number;
}

const WEEKDAY_NAMES: Record<number, string> = {
  1: "Monday",
  2: "Tuesday",
  3: "Wednesday",
  4: "Thursday",
  5: "Friday",
};

export function analyzeDailyGoldSeasonality(
  candles: GoldCandle[],
  source = "Gold Daily History"
): GoldDailySeasonalityReport {
  const buckets: Record<
    number,
    { total: number; up: number; down: number; flat: number; sumRetPct: number; sumRangeUsd: number }
  > = {
    1: { total: 0, up: 0, down: 0, flat: 0, sumRetPct: 0, sumRangeUsd: 0 },
    2: { total: 0, up: 0, down: 0, flat: 0, sumRetPct: 0, sumRangeUsd: 0 },
    3: { total: 0, up: 0, down: 0, flat: 0, sumRetPct: 0, sumRangeUsd: 0 },
    4: { total: 0, up: 0, down: 0, flat: 0, sumRetPct: 0, sumRangeUsd: 0 },
    5: { total: 0, up: 0, down: 0, flat: 0, sumRetPct: 0, sumRangeUsd: 0 },
  };

  let overallUpDays = 0;
  let overallDownDays = 0;

  for (const c of candles) {
    if (!c || c.open <= 0 || c.close <= 0) continue;
    const dow = new Date(c.time * 1000).getUTCDay(); // 0=Sun..6=Sat
    if (dow < 1 || dow > 5) continue;

    const b = buckets[dow];
    b.total++;
    if (c.close > c.open) {
      b.up++;
      overallUpDays++;
    } else if (c.close < c.open) {
      b.down++;
      overallDownDays++;
    } else {
      b.flat++;
    }
    b.sumRetPct += ((c.close - c.open) / c.open) * 100;
    b.sumRangeUsd += Math.max(0, c.high - c.low);
  }

  const weekdays: WeekdayStat[] = [1, 2, 3, 4, 5].map((dayIndex) => {
    const b = buckets[dayIndex];
    const validDirectional = Math.max(1, b.up + b.down);
    const upPct = b.total > 0 ? Number(((b.up / validDirectional) * 100).toFixed(1)) : 50;
    const downPct = b.total > 0 ? Number(((b.down / validDirectional) * 100).toFixed(1)) : 50;
    const avgReturnPct = b.total > 0 ? Number((b.sumRetPct / b.total).toFixed(3)) : 0;
    const avgRangeUsd = b.total > 0 ? Number((b.sumRangeUsd / b.total).toFixed(2)) : 0;

    let bias: WeekdayBias = "NEUTRAL";
    let biasStrength: "STRONG" | "MODERATE" | "NEUTRAL" = "NEUTRAL";
    let recommendation = "Balanced day — trade both BUY & SELL normally";

    if (upPct >= 56) {
      bias = "BULLISH";
      biasStrength = upPct >= 62 ? "STRONG" : "MODERATE";
      recommendation = `Favor BUY setups (${upPct}% Up) • Reduce SELL exposure`;
    } else if (downPct >= 56) {
      bias = "BEARISH";
      biasStrength = downPct >= 62 ? "STRONG" : "MODERATE";
      recommendation = `Favor SELL setups (${downPct}% Down) • Reduce BUY exposure`;
    }

    return {
      dayIndex,
      dayName: WEEKDAY_NAMES[dayIndex],
      totalDays: b.total,
      upDays: b.up,
      downDays: b.down,
      flatDays: b.flat,
      upPct,
      downPct,
      avgReturnPct,
      avgRangeUsd,
      bias,
      biasStrength,
      recommendation,
    };
  });

  const weekdayBars = weekdays.reduce((s, w) => s + w.totalDays, 0);
  const sortedByUp = [...weekdays].sort((a, b) => b.upPct - a.upPct);
  const sortedByDown = [...weekdays].sort((a, b) => b.downPct - a.downPct);
  const fromDate = candles.length > 0 ? new Date(candles[0].time * 1000).toISOString().slice(0, 10) : "";
  const toDate =
    candles.length > 0 ? new Date(candles[candles.length - 1].time * 1000).toISOString().slice(0, 10) : "";

  // Environment-Conditioned Regime Analysis (Trend EMA50, Prior-Day Direction, Expansion Day)
  const monFriCandles = candles.filter((c) => {
    if (!c || c.open <= 0 || c.close <= 0) return false;
    const dow = new Date(c.time * 1000).getUTCDay();
    return dow >= 1 && dow <= 5;
  });

  const makeRegime = (
    id: string,
    label: string,
    items: GoldCandle[],
    insightFn: (upPct: number, downPct: number) => string
  ): EnvironmentRegimeStat => {
    let up = 0;
    let down = 0;
    let sumRet = 0;
    for (const c of items) {
      if (c.close > c.open) up++;
      else if (c.close < c.open) down++;
      sumRet += ((c.close - c.open) / c.open) * 100;
    }
    const dirTotal = Math.max(1, up + down);
    const upPct = items.length > 0 ? Number(((up / dirTotal) * 100).toFixed(1)) : 50;
    const downPct = items.length > 0 ? Number(((down / dirTotal) * 100).toFixed(1)) : 50;
    const avgReturnPct = items.length > 0 ? Number((sumRet / items.length).toFixed(3)) : 0;
    const bias: WeekdayBias = upPct >= 56 ? "BULLISH" : downPct >= 56 ? "BEARISH" : "NEUTRAL";
    return {
      id,
      label,
      totalDays: items.length,
      upDays: up,
      downDays: down,
      upPct,
      downPct,
      avgReturnPct,
      bias,
      insight: insightFn(upPct, downPct),
    };
  };

  // Compute 50-day EMA across Mon-Fri daily closes
  const ema50List: number[] = [];
  const k50 = 2 / 51;
  for (let i = 0; i < monFriCandles.length; i++) {
    const close = monFriCandles[i].close;
    ema50List.push(i === 0 ? close : close * k50 + ema50List[i - 1] * (1 - k50));
  }

  const uptrendDays: GoldCandle[] = [];
  const downtrendDays: GoldCandle[] = [];
  const afterGreenDays: GoldCandle[] = [];
  const afterRedDays: GoldCandle[] = [];
  const afterExpansionDays: GoldCandle[] = [];

  for (let i = 1; i < monFriCandles.length; i++) {
    const cur = monFriCandles[i];
    const prev = monFriCandles[i - 1];
    if (i >= 50) {
      if (prev.close > ema50List[i - 1]) uptrendDays.push(cur);
      else downtrendDays.push(cur);
    }
    if (prev.close > prev.open) afterGreenDays.push(cur);
    else if (prev.close < prev.open) afterRedDays.push(cur);

    if (i >= 20) {
      const avgRange20 =
        monFriCandles.slice(i - 20, i).reduce((s, x) => s + Math.max(0, x.high - x.low), 0) / 20;
      const prevRange = Math.max(0, prev.high - prev.low);
      if (avgRange20 > 0 && prevRange > avgRange20 * 1.5) {
        afterExpansionDays.push(cur);
      }
    }
  }

  const regimes: EnvironmentRegimeStat[] = [
    makeRegime(
      "above_ema50",
      "Uptrend Environment (Above Daily EMA 50)",
      uptrendDays,
      (u) => (u >= 56 ? `Strong BUY environment (${u}% Up)` : `Bullish trend bias (${u}% Up)`)
    ),
    makeRegime(
      "below_ema50",
      "Downtrend Environment (Below Daily EMA 50)",
      downtrendDays,
      (u, d) => (d >= 56 ? `Strong SELL environment (${d}% Down)` : `Bearish trend bias (${d}% Down)`)
    ),
    makeRegime(
      "after_green",
      "Day After Green Daily Candle",
      afterGreenDays,
      (u, d) => (u >= 55 ? `Continuation edge (${u}% Up)` : d >= 55 ? `Mean-revert edge (${d}% Down)` : "Balanced next day")
    ),
    makeRegime(
      "after_red",
      "Day After Red Daily Candle",
      afterRedDays,
      (u, d) => (u >= 55 ? `Bounce / Reversal edge (${u}% Up)` : d >= 55 ? `Continuation down (${d}% Down)` : "Balanced next day")
    ),
    makeRegime(
      "after_expansion",
      "Day After Big Expansion (>1.5x Avg Range)",
      afterExpansionDays,
      (u, d) => `Post-expansion day (${u}% Up / ${d}% Down — watch PDH/PDL sweeps)`
    ),
  ];

  return {
    source,
    totalBars: candles.length,
    weekdayBars,
    fromDate,
    toDate,
    overallUpDays,
    overallDownDays,
    overallUpPct:
      overallUpDays + overallDownDays > 0
        ? Number(((overallUpDays / (overallUpDays + overallDownDays)) * 100).toFixed(1))
        : 50,
    bestDay: sortedByUp[0] ? `${sortedByUp[0].dayName} (${sortedByUp[0].upPct}% Up)` : "-",
    worstDay: sortedByDown[0] ? `${sortedByDown[0].dayName} (${sortedByDown[0].downPct}% Down)` : "-",
    weekdays,
    regimes,
    fetchedAt: Date.now(),
  };
}

export function getWeekdayBiasConfidenceDelta(
  stat: Pick<WeekdayStat, "bias" | "upPct" | "downPct"> | null | undefined,
  side: "BUY" | "SELL"
): number {
  if (!stat || stat.bias === "NEUTRAL") return 0;
  const domPct = stat.bias === "BULLISH" ? stat.upPct : stat.downPct;
  const isStrong = domPct >= 62;
  if (stat.bias === "BULLISH") {
    return side === "BUY" ? (isStrong ? 8 : 6) : isStrong ? -12 : -8;
  }
  return side === "SELL" ? (isStrong ? 8 : 6) : isStrong ? -12 : -8;
}

let cachedReport: GoldDailySeasonalityReport | null = null;
let cachedReportMaxBars = 10000;
const CACHE_TTL_MS = 4 * 60 * 60 * 1000;

async function fetchYahooDailyGold(maxBars = 10000): Promise<GoldCandle[]> {
  try {
    const res = await fetch(
      "https://query1.finance.yahoo.com/v8/finance/chart/GC=F?interval=1d&range=max",
      {
        headers: { "User-Agent": "Mozilla/5.0" },
        cache: "no-store",
        signal: AbortSignal.timeout(10_000),
      }
    );
    if (!res.ok) return [];
    const data = await res.json();
    const result = data?.chart?.result?.[0];
    const timestamps: number[] = result?.timestamp || [];
    const q = result?.indicators?.quote?.[0] || {};
    const opens: Array<number | null> = q.open || [];
    const highs: Array<number | null> = q.high || [];
    const lows: Array<number | null> = q.low || [];
    const closes: Array<number | null> = q.close || [];
    const vols: Array<number | null> = q.volume || [];

    const out: GoldCandle[] = [];
    for (let i = 0; i < timestamps.length; i++) {
      const o = opens[i];
      const h = highs[i];
      const l = lows[i];
      const c = closes[i];
      if (o == null || h == null || l == null || c == null || o <= 0 || c <= 0) continue;
      out.push({
        time: timestamps[i],
        open: Number(o.toFixed(2)),
        high: Number(h.toFixed(2)),
        low: Number(l.toFixed(2)),
        close: Number(c.toFixed(2)),
        volume: Number(vols[i] ?? 0),
      });
    }
    return out.slice(-maxBars);
  } catch {
    return [];
  }
}

async function fetchBinancePaxgDaily(maxBars = 10000): Promise<GoldCandle[]> {
  const all: GoldCandle[] = [];
  let endTime: number | undefined = undefined;
  const maxPages = Math.ceil(maxBars / 1000);
  for (let p = 0; p < maxPages; p++) {
    const qs = new URLSearchParams({ symbol: "PAXGUSDT", interval: "1d", limit: "1000" });
    if (endTime) qs.set("endTime", String(endTime));
    try {
      const res = await fetch(`https://api.binance.com/api/v3/klines?${qs.toString()}`, {
        cache: "no-store",
        signal: AbortSignal.timeout(10_000),
      });
      if (!res.ok) break;
      const rows: any[] = await res.json();
      if (!Array.isArray(rows) || rows.length === 0) break;
      const mapped: GoldCandle[] = rows.map((k) => ({
        time: Math.floor(Number(k[0]) / 1000),
        open: Number(k[1]),
        high: Number(k[2]),
        low: Number(k[3]),
        close: Number(k[4]),
        volume: Number(k[5]),
      }));
      all.unshift(...mapped);
      const oldestMs = Number(rows[0][0]);
      endTime = oldestMs - 1;
      if (rows.length < 1000) break;
    } catch {
      break;
    }
  }
  const dedup = new Map<number, GoldCandle>();
  for (const c of all) dedup.set(c.time, c);
  return Array.from(dedup.values()).sort((a, b) => a.time - b.time).slice(-maxBars);
}

export async function getGoldDailySeasonalityReport(
  forceRefresh = false,
  maxBars = 10000
): Promise<GoldDailySeasonalityReport> {
  if (
    !forceRefresh &&
    cachedReport &&
    cachedReportMaxBars === maxBars &&
    Date.now() - cachedReport.fetchedAt < CACHE_TTL_MS
  ) {
    return cachedReport;
  }

  let candles = await fetchYahooDailyGold(maxBars);
  let source = "COMEX Gold Futures (GC=F Daily)";

  if (candles.length < 500) {
    const paxg = await fetchBinancePaxgDaily(maxBars);
    if (paxg.length > candles.length) {
      candles = paxg;
      source = "Binance Gold Proxy (PAXGUSDT Daily)";
    }
  }

  const nowUtc = new Date();
  const todayStartSec = Math.floor(
    Date.UTC(nowUtc.getUTCFullYear(), nowUtc.getUTCMonth(), nowUtc.getUTCDate()) / 1000
  );
  const closedCandles = candles.filter((c) => c.time < todayStartSec);

  const report = analyzeDailyGoldSeasonality(closedCandles, source);
  if (report.totalBars > 0) {
    cachedReport = report;
    cachedReportMaxBars = maxBars;
  }
  return report;
}
