import {
  fetchCTraderGoldCandles,
  getActiveSelection,
  getValidAccessToken,
  GoldCandle,
} from "./ctrader";

export type SupportedTimeframe = "1m" | "5m" | "15m" | "30m" | "1h" | "4h" | "1d";

export const SUPPORTED_TIMEFRAMES: SupportedTimeframe[] = [
  "1m",
  "5m",
  "15m",
  "30m",
  "1h",
  "4h",
  "1d",
];

const TF_SECONDS: Record<SupportedTimeframe, number> = {
  "1m": 60,
  "5m": 300,
  "15m": 900,
  "30m": 1800,
  "1h": 3600,
  "4h": 14400,
  "1d": 86400,
};

// Server-side short-lived cache for historical chunks to avoid redundant API hits
const chunkCache = new Map<string, { candles: GoldCandle[]; cachedAt: number }>();

async function fetchBinanceXauBatch(
  timeframe: SupportedTimeframe,
  endTimeMs?: number,
  limit = 1500
): Promise<GoldCandle[]> {
  const safeLimit = Math.min(1500, Math.max(1, limit));
  const cacheKey = `${timeframe}:${endTimeMs ? Math.floor(endTimeMs / 60000) : "latest"}:${safeLimit}`;
  const cached = chunkCache.get(cacheKey);
  // Only cache historical (non-latest) chunks for 5 minutes
  if (endTimeMs && cached && Date.now() - cached.cachedAt < 5 * 60 * 1000) {
    return cached.candles;
  }

  const params = new URLSearchParams({
    symbol: "XAUUSDT",
    interval: timeframe,
    limit: String(safeLimit),
  });
  if (endTimeMs) {
    params.set("endTime", String(endTimeMs));
  }

  const url = `https://fapi.binance.com/fapi/v1/klines?${params.toString()}`;
  const res = await fetch(url, { cache: "no-store" });
  if (!res.ok) {
    throw new Error(`Binance XAUUSDT HTTP ${res.status}`);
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
    if (chunkCache.size > 120) {
      const firstKey = chunkCache.keys().next().value;
      if (firstKey) chunkCache.delete(firstKey);
    }
  }
  return candles;
}

export interface HistoricalCandlesResult {
  candles: GoldCandle[];
  totalLoaded: number;
  oldestTimestamp: number | null;
  newestTimestamp: number | null;
  hasMoreHistory: boolean;
  source: "FP Markets cTrader (XAUUSD)" | "Binance Futures (XAUUSDT)";
}

/**
 * Fetches paginated real historical Gold candles (up to 10,000+ bars) without
 * generating fake candles. Supports `endTimeSec` for backward scroll pagination.
 */
export async function fetchPaginatedGoldCandles(params: {
  timeframe: SupportedTimeframe;
  targetCount?: number; // e.g. 5000 or 10000
  endTimeSec?: number; // exclusive upper bound for backward scroll
}): Promise<HistoricalCandlesResult> {
  const timeframe = SUPPORTED_TIMEFRAMES.includes(params.timeframe) ? params.timeframe : "5m";
  const targetCount = Math.min(10000, Math.max(100, params.targetCount || 5000));

  // Try cTrader first only if connected & no deep pagination requested beyond cTrader's chunk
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
      // Fall back to consistent Binance XAUUSDT historical feed
    }
  }

  const allMap = new Map<number, GoldCandle>();
  let cursorEndMs: number | undefined = params.endTimeSec
    ? params.endTimeSec * 1000 - 1
    : undefined;
  let hasMoreHistory = true;
  const maxBatches = Math.ceil(targetCount / 1500) + 1;

  for (let i = 0; i < maxBatches && allMap.size < targetCount; i++) {
    const remaining = targetCount - allMap.size;
    const batchLimit = Math.min(1500, remaining);
    const batch = await fetchBinanceXauBatch(timeframe, cursorEndMs, batchLimit);

    if (batch.length === 0) {
      hasMoreHistory = false;
      break;
    }

    for (const c of batch) {
      allMap.set(c.time, c);
    }

    const earliestTimeSec = batch[0].time;
    const nextCursorMs = earliestTimeSec * 1000 - 1;

    // If Binance returned fewer than requested, we hit the earliest available candle (2025-12-11)
    if (batch.length < batchLimit || (cursorEndMs !== undefined && nextCursorMs >= cursorEndMs)) {
      hasMoreHistory = false;
      break;
    }

    cursorEndMs = nextCursorMs;
  }

  const sorted = Array.from(allMap.values()).sort((a, b) => a.time - b.time);

  // Sanity check: remove any duplicate or out-of-range timestamps
  const tfSec = TF_SECONDS[timeframe];
  const cleaned: GoldCandle[] = [];
  for (const c of sorted) {
    if (cleaned.length === 0 || c.time - cleaned[cleaned.length - 1].time >= tfSec * 0.5) {
      cleaned.push(c);
    }
  }

  return {
    candles: cleaned,
    totalLoaded: cleaned.length,
    oldestTimestamp: cleaned.length > 0 ? cleaned[0].time : null,
    newestTimestamp: cleaned.length > 0 ? cleaned[cleaned.length - 1].time : null,
    hasMoreHistory,
    source: "Binance Futures (XAUUSDT)",
  };
}
