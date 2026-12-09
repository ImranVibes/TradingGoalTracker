import {
  fetchCTraderGoldCandles,
  getActiveSelection,
  getValidAccessToken,
  GoldCandle,
} from "./ctrader";

export type SupportedTimeframe = "1m" | "3m" | "5m" | "15m" | "30m" | "1h" | "4h" | "1d";

export const SUPPORTED_TIMEFRAMES: SupportedTimeframe[] = [
  "1m",
  "3m",
  "5m",
  "15m",
  "30m",
  "1h",
  "4h",
  "1d",
];

const TF_SECONDS: Record<SupportedTimeframe, number> = {
  "1m": 60,
  "3m": 180,
  "5m": 300,
  "15m": 900,
  "30m": 1800,
  "1h": 3600,
  "4h": 14400,
  "1d": 86400,
};

// Server-side short-lived cache for historical chunks to avoid redundant API hits
const chunkCache = new Map<string, { candles: GoldCandle[]; cachedAt: number }>();

async function fetchBinanceKlinesBatch(
  source: "XAUUSDT" | "PAXGUSDT",
  timeframe: SupportedTimeframe,
  endTimeMs?: number,
  limit = 1500
): Promise<GoldCandle[]> {
  const maxBatch = source === "XAUUSDT" ? 1500 : 1000;
  const safeLimit = Math.min(maxBatch, Math.max(1, limit));
  const cacheKey = `${source}:${timeframe}:${endTimeMs ? Math.floor(endTimeMs / 60000) : "latest"}:${safeLimit}`;
  const cached = chunkCache.get(cacheKey);
  if (endTimeMs && cached && Date.now() - cached.cachedAt < 10 * 60 * 1000) {
    return cached.candles;
  }

  const params = new URLSearchParams({
    symbol: source,
    interval: timeframe,
    limit: String(safeLimit),
  });
  if (endTimeMs) {
    params.set("endTime", String(endTimeMs));
  }

  const base =
    source === "XAUUSDT"
      ? "https://fapi.binance.com/fapi/v1/klines"
      : "https://api.binance.com/api/v3/klines";
  const res = await fetch(`${base}?${params.toString()}`, { cache: "no-store" });
  if (!res.ok) {
    throw new Error(`Binance ${source} HTTP ${res.status}`);
  }
  const raw = await res.json();
  if (!Array.isArray(raw)) {
    return [];
  }

  const candles: GoldCandle[] = raw
    .map((k) => ({
      time: Math.floor(Number(k[0]) / 1000),
      open: Number(k[1]),
      high: Number(k[2]),
      low: Number(k[3]),
      close: Number(k[4]),
      volume: Number(k[5]),
    }))
    .filter((c) => c.time > 0 && Number.isFinite(c.open) && Number.isFinite(c.close));

  if (endTimeMs && candles.length > 0) {
    chunkCache.set(cacheKey, { candles, cachedAt: Date.now() });
    if (chunkCache.size > 400) {
      const firstKey = chunkCache.keys().next().value;
      if (firstKey) chunkCache.delete(firstKey);
    }
  }
  return candles;
}

async function fetchYahooGoldDailyMax(): Promise<GoldCandle[]> {
  const cacheKey = "YAHOO:GC=F:1d";
  const cached = chunkCache.get(cacheKey);
  if (cached && Date.now() - cached.cachedAt < 30 * 60 * 1000) {
    return cached.candles;
  }
  const nowSec = Math.floor(Date.now() / 1000);
  // period1=820454400 (1996-01-01) pulls full ~26+ years of GC=F daily history
  const url = `https://query1.finance.yahoo.com/v8/finance/chart/GC=F?period1=820454400&period2=${nowSec}&interval=1d`;
  const res = await fetch(url, {
    headers: { "User-Agent": "Mozilla/5.0" },
    cache: "no-store",
  });
  if (!res.ok) throw new Error(`Yahoo GC=F HTTP ${res.status}`);
  const json = await res.json();
  const r = json?.chart?.result?.[0];
  const ts: number[] = r?.timestamp || [];
  const q = r?.indicators?.quote?.[0] || {};
  const candles: GoldCandle[] = [];
  for (let i = 0; i < ts.length; i++) {
    const o = Number(q.open?.[i]);
    const h = Number(q.high?.[i]);
    const l = Number(q.low?.[i]);
    const c = Number(q.close?.[i]);
    const v = Number(q.volume?.[i] || 0);
    if (ts[i] > 0 && Number.isFinite(o) && Number.isFinite(h) && Number.isFinite(l) && Number.isFinite(c) && c > 0) {
      candles.push({ time: ts[i], open: o, high: h, low: l, close: c, volume: v });
    }
  }
  if (candles.length > 0) {
    chunkCache.set(cacheKey, { candles, cachedAt: Date.now() });
  }
  return candles;
}

export interface HistoricalCandlesResult {
  candles: GoldCandle[];
  totalLoaded: number;
  oldestTimestamp: number | null;
  newestTimestamp: number | null;
  hasMoreHistory: boolean;
  source:
    | "FP Markets cTrader (XAUUSD)"
    | "Binance Futures (XAUUSDT)"
    | "Binance Gold (XAUUSDT + PAXGUSDT 2020-Present)"
    | "Yahoo Finance GC=F (2000-Present)";
}

/**
 * Fetches deep real historical Gold candles (up to 60,000 intraday bars back to Aug 2020 via
 * XAUUSDT + PAXGUSDT, or 26+ years of Daily bars via Yahoo GC=F) without synthetic data.
 */
export async function fetchPaginatedGoldCandles(params: {
  timeframe: SupportedTimeframe;
  targetCount?: number;
  endTimeSec?: number;
}): Promise<HistoricalCandlesResult> {
  const timeframe = SUPPORTED_TIMEFRAMES.includes(params.timeframe) ? params.timeframe : "5m";
  const targetCount = Math.min(60000, Math.max(100, params.targetCount || 5000));

  // For 1d deep backtests, Yahoo GC=F gives 26+ years back to 2000 (~6,600 daily bars)
  if (timeframe === "1d" && !params.endTimeSec && targetCount > 1500) {
    try {
      const yahooBars = await fetchYahooGoldDailyMax();
      if (yahooBars.length > 500) {
        const sliced = yahooBars.slice(-targetCount);
        return {
          candles: sliced,
          totalLoaded: sliced.length,
          oldestTimestamp: sliced[0].time,
          newestTimestamp: sliced[sliced.length - 1].time,
          hasMoreHistory: false,
          source: "Yahoo Finance GC=F (2000-Present)",
        };
      }
    } catch {
      // Fall through to Binance
    }
  }

  // Try cTrader first only if connected & short window requested
  const accessToken = await getValidAccessToken();
  const active = await getActiveSelection();
  if (accessToken && active && !params.endTimeSec && targetCount <= 1000) {
    try {
      const ctCandles = await fetchCTraderGoldCandles(
        active.ctidTraderAccountId,
        active.isLive,
        accessToken,
        timeframe,
        targetCount
      );
      if (ctCandles.length > 0) {
        return {
          candles: ctCandles,
          totalLoaded: ctCandles.length,
          oldestTimestamp: ctCandles[0].time,
          newestTimestamp: ctCandles[ctCandles.length - 1].time,
          hasMoreHistory: ctCandles.length >= targetCount,
          source: "FP Markets cTrader (XAUUSD)",
        };
      }
    } catch {
      // Fall back to Binance XAUUSDT + PAXGUSDT
    }
  }

  const allMap = new Map<number, GoldCandle>();
  let cursorEndMs: number | undefined = params.endTimeSec
    ? params.endTimeSec * 1000 - 1
    : undefined;
  let hasMoreHistory = true;
  let usedPaxg = false;

  // Phase 1: Binance Futures XAUUSDT (Dec 2025 -> present)
  const maxXauBatches = Math.min(12, Math.ceil(targetCount / 1500) + 1);
  for (let i = 0; i < maxXauBatches && allMap.size < targetCount; i++) {
    const remaining = targetCount - allMap.size;
    const batchLimit = Math.min(1500, remaining);
    const batch = await fetchBinanceKlinesBatch("XAUUSDT", timeframe, cursorEndMs, batchLimit).catch(() => []);

    if (batch.length === 0) break;
    for (const c of batch) allMap.set(c.time, c);

    const earliestTimeSec = batch[0].time;
    const nextCursorMs = earliestTimeSec * 1000 - 1;
    if (batch.length < batchLimit || (cursorEndMs !== undefined && nextCursorMs >= cursorEndMs)) {
      cursorEndMs = nextCursorMs;
      break;
    }
    cursorEndMs = nextCursorMs;
  }

  // Phase 2: Seamless deep history backfill via Binance Spot PAXGUSDT (Aug 2020 -> Dec 2025)
  if (allMap.size < targetCount) {
    usedPaxg = true;
    const tfMs = TF_SECONDS[timeframe] * 1000;
    const concurrency = 6;
    let paxgCursor = cursorEndMs ?? Date.now();
    let hitFloor = false;

    for (let round = 0; round < 14 && allMap.size < targetCount && !hitFloor; round++) {
      const neededBatches = Math.min(concurrency, Math.ceil((targetCount - allMap.size) / 1000));
      const offsets = Array.from({ length: neededBatches }, (_, idx) => paxgCursor - idx * 1000 * tfMs);
      const results = await Promise.all(
        offsets.map((endMs) => fetchBinanceKlinesBatch("PAXGUSDT", timeframe, endMs, 1000).catch(() => []))
      );

      let earliestInRound = paxgCursor;
      for (const batch of results) {
        if (batch.length < 1000) hitFloor = true;
        for (const c of batch) {
          if (!allMap.has(c.time)) allMap.set(c.time, c);
        }
        if (batch.length > 0) {
          const firstMs = batch[0].time * 1000 - 1;
          if (firstMs < earliestInRound) earliestInRound = firstMs;
        }
      }
      if (earliestInRound >= paxgCursor) break;
      paxgCursor = earliestInRound;
    }
    if (hitFloor) hasMoreHistory = false;
  }

  const sorted = Array.from(allMap.values()).sort((a, b) => a.time - b.time);
  const tfSec = TF_SECONDS[timeframe];
  const cleaned: GoldCandle[] = [];
  for (const c of sorted) {
    if (cleaned.length === 0 || c.time - cleaned[cleaned.length - 1].time >= tfSec * 0.5) {
      cleaned.push(c);
    }
  }
  const finalCandles = cleaned.length > targetCount ? cleaned.slice(-targetCount) : cleaned;

  return {
    candles: finalCandles,
    totalLoaded: finalCandles.length,
    oldestTimestamp: finalCandles.length > 0 ? finalCandles[0].time : null,
    newestTimestamp: finalCandles.length > 0 ? finalCandles[finalCandles.length - 1].time : null,
    hasMoreHistory,
    source: usedPaxg ? "Binance Gold (XAUUSDT + PAXGUSDT 2020-Present)" : "Binance Futures (XAUUSDT)",
  };
}
