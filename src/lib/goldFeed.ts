/**
 * Single source of truth for which gold feed the bot analyses.
 *
 * Priority: the MT5 broker terminal you actually trade on > Binance XAUUSDT (fallback only).
 * The MT5 feed is the same instrument, clock and spread as your fills; the Binance futures proxy
 * is a different instrument quoted in USDT and can differ by dollars, so it must never silently
 * drive signals. Callers that trade should check `source` and refuse to act on a proxy feed.
 */
import type { GoldCandle } from "./ctrader";
import { fetchFallbackGoldCandlesDetailed } from "./ctrader";
import { resampleGoldCandlesFrom1m } from "./goldEliteAlgo13";
import { getExnessGoldCandles, getExnessGoldCandlesPaged, getGoldExnessConfig } from "./goldExness";
import { getMt5GoldCandles, getGoldMt5Config } from "./goldMt5";

const CUSTOM_MINUTE_TFS: Record<string, number> = {
  "6m": 6,
  "7m": 7,
  "9m": 9,
  "10m": 10,
  "11m": 11,
  "12m": 12,
  "13m": 13,
  "14m": 14,
};

export type GoldFeedSource = "EXNESS_API" | "MT5_BROKER" | "YAHOO_GOLD" | "BINANCE_XAUUSDT";

export interface GoldFeedResult {
  candles: GoldCandle[];
  source: GoldFeedSource;
  symbol: string;
  /** Bid/ask spread in USD at the last tick, when the broker feed is active. */
  spreadUsd: number | null;
  staleMs: number | null;
  error: string | null;
}

let lastFeedMeta: { source: GoldFeedSource; spreadUsd: number | null; at: number } | null = null;
const sharedFeedCache = new Map<string, { at: number; res: GoldFeedResult }>();

let lastFallbackMeta: { source: GoldFeedSource; at: number } | null = null;

/** Last time any non-broker fallback feed (Yahoo/Binance) was actually used this process. */
export function getLastGoldFallbackMeta() {
  return lastFallbackMeta;
}

export function getLastGoldFeedMeta() {
  return lastFeedMeta;
}

/**
 * Shared 8-second cached market candle feed for multi-user chart & strategy evaluation.
 * Prevents N concurrent users from hammering Exness/Yahoo/Binance with identical candle requests.
 */
export async function fetchSharedGoldFeed(
  timeframe: string,
  limit = 500
): Promise<GoldFeedResult> {
  const key = `${timeframe}:${limit}`;
  const hit = sharedFeedCache.get(key);
  // Deep 1m history (for custom resampled timeframes) is cached longer to limit broker calls.
  const ttlMs = timeframe === "1m" && limit > 1000 ? 60_000 : 8_000;
  if (hit && Date.now() - hit.at < ttlMs) {
    if (hit.res.source === "YAHOO_GOLD" || hit.res.source === "BINANCE_XAUUSDT") {
      lastFallbackMeta = { source: hit.res.source, at: Date.now() };
    }
    return hit.res;
  }
  const res = await fetchGoldFeed(timeframe, limit, true);
  if (res.candles.length > 0) {
    if (sharedFeedCache.size > 20) sharedFeedCache.clear();
    sharedFeedCache.set(key, { at: Date.now(), res });
  }
  return res;
}

/** Broker candles when Exness API or MT5 is connected; otherwise Yahoo Gold XAUUSD fallback. */
export async function fetchGoldFeed(
  timeframe: string,
  limit = 500,
  trackMeta = true
): Promise<GoldFeedResult> {
  const customMin = CUSTOM_MINUTE_TFS[timeframe];
  if (customMin) {
    // Use one shared deep 1m window (4500 bars = 69h for 13m) so 13m Donchian (211 bars)
    // and 12m Elite (100 bars) always have enough history, with a single cached fetch.
    const needed1m = Math.max(400, limit * customMin);
    const baseLimit = needed1m <= 1000 ? needed1m : 4500;
    const base1m = await fetchSharedGoldFeed("1m", baseLimit);
    const resampled = resampleGoldCandlesFrom1m(base1m.candles, customMin);
    const last = resampled[resampled.length - 1];
    return {
      ...base1m,
      candles: resampled.slice(-limit),
      staleMs: last ? Math.max(0, Date.now() - last.time * 1000) : base1m.staleMs,
    };
  }

  const exnessCfg = await getGoldExnessConfig().catch(() => null);
  let exnessErrMsg: string | null = null;

  if (exnessCfg?.enabled && exnessCfg.apiKey && exnessCfg.accountId) {
    try {
      const candles =
        timeframe === "1m" && limit > 1000
          ? await getExnessGoldCandlesPaged(exnessCfg, timeframe, limit)
          : await getExnessGoldCandles(exnessCfg, timeframe, limit);
      if (candles.length > 20) {
        const last = candles[candles.length - 1];
        const staleMs = Math.max(0, Date.now() - last.time * 1000);
        if (trackMeta) {
          lastFeedMeta = { source: "EXNESS_API", spreadUsd: null, at: Date.now() };
        }
        return {
          candles,
          source: "EXNESS_API",
          symbol: exnessCfg.symbol || "XAUUSD",
          spreadUsd: null,
          staleMs,
          error: null,
        };
      }
    } catch (err: any) {
      exnessErrMsg = `Exness API feed unavailable: ${err?.message || "unknown error"}`;
    }
  }

  const mt5Cfg = await getGoldMt5Config().catch(() => null);
  let mt5ErrMsg: string | null = null;

  if (mt5Cfg?.enabled && mt5Cfg.login && mt5Cfg.server) {
    try {
      const candles = await getMt5GoldCandles(mt5Cfg, timeframe, limit);
      if (candles.length > 20) {
        const last = candles[candles.length - 1];
        const staleMs = Math.max(0, Date.now() - last.time * 1000);
        if (trackMeta) {
          lastFeedMeta = { source: "MT5_BROKER", spreadUsd: null, at: Date.now() };
        }
        return {
          candles,
          source: "MT5_BROKER",
          symbol: mt5Cfg.symbol || "XAUUSD",
          spreadUsd: null,
          staleMs,
          error: null,
        };
      }
    } catch (err: any) {
      mt5ErrMsg = `MT5 feed unavailable: ${err?.message || "unknown error"}`;
    }
  }

  const fb = await fetchFallbackGoldCandlesDetailed(timeframe, limit);
  const fbSource: GoldFeedSource = fb.source === "BINANCE_XAUUSDT" ? "BINANCE_XAUUSDT" : "YAHOO_GOLD";
  lastFallbackMeta = { source: fbSource, at: Date.now() };
  if (trackMeta) {
    lastFeedMeta = { source: fbSource, spreadUsd: null, at: Date.now() };
  }
  const combinedErr = [exnessErrMsg, mt5ErrMsg].filter(Boolean).join(" | ");
  return {
    candles: fb.candles,
    source: fbSource,
    symbol: fbSource === "BINANCE_XAUUSDT" ? "XAUUSDT" : "XAUUSD",
    spreadUsd: null,
    staleMs: null,
    error: combinedErr || (mt5Cfg?.enabled ? "MT5 account not configured" : "Broker feed disabled"),
  };
}