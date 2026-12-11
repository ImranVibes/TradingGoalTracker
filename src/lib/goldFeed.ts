/**
 * Single source of truth for which gold feed the bot analyses.
 *
 * Priority: the MT5 broker terminal you actually trade on > Binance XAUUSDT (fallback only).
 * The MT5 feed is the same instrument, clock and spread as your fills; the Binance futures proxy
 * is a different instrument quoted in USDT and can differ by dollars, so it must never silently
 * drive signals. Callers that trade should check `source` and refuse to act on a proxy feed.
 */
import type { GoldCandle } from "./ctrader";
import { fetchFallbackGoldCandles } from "./ctrader";
import { getExnessGoldCandles, getGoldExnessConfig } from "./goldExness";
import { getMt5GoldCandles, getGoldMt5Config } from "./goldMt5";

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

export function getLastGoldFeedMeta() {
  return lastFeedMeta;
}

/** Broker candles when Exness API or MT5 is connected; otherwise Yahoo Gold XAUUSD fallback. */
export async function fetchGoldFeed(
  timeframe: string,
  limit = 500,
  trackMeta = true
): Promise<GoldFeedResult> {
  const exnessCfg = await getGoldExnessConfig().catch(() => null);
  let exnessErrMsg: string | null = null;

  if (exnessCfg?.enabled && exnessCfg.apiKey && exnessCfg.accountId) {
    try {
      const candles = await getExnessGoldCandles(exnessCfg, timeframe, limit);
      if (candles.length > 20) {
        const last = candles[candles.length - 1];
        const staleMs = Math.abs(Date.now() - last.time * 1000);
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

  if (mt5Cfg?.enabled && mt5Cfg.login && mt5Cfg.server) {
    try {
      const candles = await getMt5GoldCandles(mt5Cfg, timeframe, limit);
      if (candles.length > 20) {
        const last = candles[candles.length - 1];
        const staleMs = Math.abs(Date.now() - last.time * 1000);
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
      // Fall through to Yahoo Gold XAUUSD fallback, and report why broker feed was unavailable.
      const proxy = await fetchFallbackGoldCandles(timeframe, limit);
      if (trackMeta) {
        lastFeedMeta = { source: "YAHOO_GOLD", spreadUsd: null, at: Date.now() };
      }
      return {
        candles: proxy,
        source: "YAHOO_GOLD",
        symbol: "XAUUSD",
        spreadUsd: null,
        staleMs: null,
        error: `MT5 feed unavailable: ${err?.message || "unknown error"}`,
      };
    }
  }

  const proxy = await fetchFallbackGoldCandles(timeframe, limit);
  if (trackMeta) {
    lastFeedMeta = { source: "YAHOO_GOLD", spreadUsd: null, at: Date.now() };
  }
  return {
    candles: proxy,
    source: "YAHOO_GOLD",
    symbol: "XAUUSD",
    spreadUsd: null,
    staleMs: null,
    error: exnessErrMsg || (mt5Cfg?.enabled ? "MT5 account not configured" : "Broker feed disabled"),
  };
}