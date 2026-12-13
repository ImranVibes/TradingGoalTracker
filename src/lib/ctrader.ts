// Shared Gold market types & public fallback candle feed (Yahoo Finance GC=F + Binance emergency backup).
// cTrader Open API / Spotware integration has been removed.

export interface CTraderPosition {
  positionId: number;
  symbolId: number;
  symbolName: string;
  side: "BUY" | "SELL";
  volumeRaw: number;
  lots: number;
  entryPrice: number;
  stopLoss?: number;
  takeProfit?: number;
  swap: number;
  commission: number;
  unrealizedPnl: number;
  openTimestamp: number;
  comment?: string;
}

export interface CTraderDeal {
  dealId: number;
  orderId: number;
  positionId: number;
  side: "BUY" | "SELL";
  lots: number;
  executionPrice: number;
  grossProfit: number;
  commission: number;
  swap: number;
  netPnl: number;
  timestamp: number;
  isClosing: boolean;
}

export interface GoldSpotQuote {
  bid: number;
  ask: number;
  mid: number;
  spread: number;
  updatedAt: number;
  source: "fallback";
}

export interface GoldCandle {
  time: number; // unix seconds
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

const YF_INTERVAL_MAP: Record<string, { interval: string; range: string }> = {
  "1m": { interval: "1m", range: "1d" },
  "3m": { interval: "2m", range: "5d" },
  "5m": { interval: "5m", range: "5d" },
  "15m": { interval: "15m", range: "1mo" },
  "30m": { interval: "30m", range: "1mo" },
  "1h": { interval: "1h", range: "3mo" },
  "4h": { interval: "1h", range: "6mo" },
  "1d": { interval: "1d", range: "2y" },
};

async function fetchYahooGoldCandles(timeframe: string, limit = 200): Promise<GoldCandle[]> {
  const cfg = YF_INTERVAL_MAP[timeframe] || YF_INTERVAL_MAP["5m"];
  const url = `https://query1.finance.yahoo.com/v8/finance/chart/GC=F?interval=${encodeURIComponent(cfg.interval)}&range=${encodeURIComponent(cfg.range)}`;
  try {
    const res = await fetch(url, {
      headers: { "User-Agent": "Mozilla/5.0" },
      cache: "no-store",
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) return [];
    const json: any = await res.json().catch(() => null);
    const result = json?.chart?.result?.[0];
    const timestamps: number[] = result?.timestamp || [];
    const q = result?.indicators?.quote?.[0];
    if (!Array.isArray(timestamps) || !q) return [];
    const out: GoldCandle[] = [];
    for (let i = 0; i < timestamps.length; i++) {
      const t = Number(timestamps[i]);
      const o = Number(q.open?.[i]);
      const h = Number(q.high?.[i]);
      const l = Number(q.low?.[i]);
      const c = Number(q.close?.[i]);
      const v = Number(q.volume?.[i] || 0);
      if (Number.isFinite(t) && t > 0 && Number.isFinite(c) && c > 0 && Number.isFinite(o) && o > 0) {
        out.push({
          time: t,
          open: o,
          high: Math.max(h || c, o, c),
          low: Math.min(l || c, o, c),
          close: c,
          volume: Number.isFinite(v) ? v : 0,
        });
      }
    }
    return out.slice(-limit);
  } catch {
    return [];
  }
}

export async function fetchFallbackGoldCandlesDetailed(
  timeframe: string,
  limit = 200
): Promise<{ candles: GoldCandle[]; source: "YAHOO_GOLD" | "BINANCE_XAUUSDT" }> {
  const yfCandles = await fetchYahooGoldCandles(timeframe, limit);
  if (yfCandles.length > 20) {
    return { candles: yfCandles, source: "YAHOO_GOLD" };
  }

  const binanceInterval = ["1m", "3m", "5m", "15m", "30m", "1h", "4h", "1d"].includes(timeframe)
    ? timeframe
    : "5m";
  const url = `https://fapi.binance.com/fapi/v1/klines?symbol=XAUUSDT&interval=${binanceInterval}&limit=${limit}`;

  for (let attempt = 1; attempt <= 2; attempt++) {
    try {
      const res = await fetch(url, {
        cache: "no-store",
        signal: AbortSignal.timeout(12_000),
      });
      if (!res.ok) {
        console.warn(`[GoldFeed] Emergency fallback ${timeframe} returned HTTP ${res.status}`);
        return { candles: [], source: "BINANCE_XAUUSDT" };
      }
      const data: any[] = await res.json();
      if (!Array.isArray(data)) {
        return { candles: [], source: "BINANCE_XAUUSDT" };
      }
      const candles = data
        .map((k) => ({
          time: Math.floor(Number(k[0]) / 1000),
          open: Number(k[1]),
          high: Number(k[2]),
          low: Number(k[3]),
          close: Number(k[4]),
          volume: Number(k[5]),
        }))
        .filter((c) => Number.isFinite(c.time) && c.time > 0 && Number.isFinite(c.close) && c.close > 0);
      return { candles, source: "BINANCE_XAUUSDT" };
    } catch (err: any) {
      const cause = err?.cause?.code || err?.cause?.message || err?.name || err?.message || "unknown error";
      if (attempt === 2) {
        console.error(
          `[GoldFeed] Fallback ${timeframe} fetch failed after retry (${cause}) — cycle will continue without fresh candles`
        );
        return { candles: [], source: "BINANCE_XAUUSDT" };
      }
      console.warn(`[GoldFeed] Fallback ${timeframe} fetch failed (${cause}), retrying…`);
      await new Promise((resolve) => setTimeout(resolve, 750));
    }
  }
  return { candles: [], source: "BINANCE_XAUUSDT" };
}

export async function fetchFallbackGoldCandles(timeframe: string, limit = 200): Promise<GoldCandle[]> {
  const res = await fetchFallbackGoldCandlesDetailed(timeframe, limit);
  return res.candles;
}
