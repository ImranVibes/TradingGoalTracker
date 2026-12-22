import type { QxCandle } from "./quotexClient";
import { fetchQuotexBridgeCandles, fetchQuotex1mHistory } from "./quotexClient";
import { fetchHistData1mCandles } from "./histDataClient";
import { ensureLiveForexSubscriptions, getLiveForex1mCandles } from "./liveForexStream";
import { QX_TIMEFRAMES, timeframeToMinutes } from "./quotexStrategy";

/**
 * Free market-data feed for the Quotex desk.
 *
 * Nothing here uses Deriv. Chart and scan data comes from:
 *   1. Yahoo Finance 1m chart feed (free, no key, ~7 days of 1m bars) -> resampled locally
 *   2. TradingView live 1m feed (free, already used for FX charts) as fallback
 *   3. Quotex's own candle feed as a further fallback
 *   4. HistData.com 1m archives for deep backtest history
 */

const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

function yahooSymbolFor(asset: string): string | null {
  const clean = asset.replace(/_otc$/i, "").toUpperCase();
  const special: Record<string, string> = {
    XAUUSD: "GC=F",
    XAGUSD: "SI=F",
    XPTUSD: "PL=F",
    XPDUSD: "PA=F",
    USOIL: "CL=F",
    UKOIL: "BZ=F",
    NGAS: "NG=F",
    BTCUSD: "BTC-USD",
    ETHUSD: "ETH-USD",
    LTCUSD: "LTC-USD",
    XRPUSD: "XRP-USD",
    DOGEUSD: "DOGE-USD",
    SOLUSD: "SOL-USD",
    BNBUSD: "BNB-USD",
  };
  if (special[clean]) return special[clean];
  const m = /^([A-Z]{3})([A-Z]{3})$/.exec(clean);
  if (!m) return null;
  return m[1] === "USD" ? `${m[2]}=X` : `${m[1]}${m[2]}=X`;
}

const yahoo1mCache = new Map<string, { at: number; candles: QxCandle[] }>();
const yahooInflight = new Map<string, Promise<QxCandle[]>>();
const YAHOO_TTL_MS = 12_000;

async function fetchYahoo1mRaw(asset: string): Promise<QxCandle[]> {
  const ys = yahooSymbolFor(asset);
  if (!ys) return [];
  const now = Date.now();
  const cached = yahoo1mCache.get(ys);
  if (cached && now - cached.at < YAHOO_TTL_MS) return cached.candles;
  const existing = yahooInflight.get(ys);
  if (existing) return existing;

  const load = (async () => {
    try {
      const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(ys)}?interval=1m&range=7d`;
      const res = await fetch(url, {
        headers: { "User-Agent": UA, Accept: "application/json" },
        signal: AbortSignal.timeout(12_000),
        cache: "no-store",
      });
      if (!res.ok) return [];
      const json: any = await res.json();
      const r = json?.chart?.result?.[0];
      const ts: number[] = r?.timestamp || [];
      const q = r?.indicators?.quote?.[0];
      if (!Array.isArray(ts) || !q) return [];
      const out: QxCandle[] = [];
      for (let i = 0; i < ts.length; i++) {
        const o = Number(q.open?.[i]);
        const h = Number(q.high?.[i]);
        const l = Number(q.low?.[i]);
        const c = Number(q.close?.[i]);
        if (!Number.isFinite(c) || c <= 0 || !Number.isFinite(o)) continue;
        const t = Math.floor(Number(ts[i]) / 60) * 60;
        if (!Number.isFinite(t)) continue;
        out.push({
          time: t,
          open: o,
          high: Number.isFinite(h) && h > 0 ? h : c,
          low: Number.isFinite(l) && l > 0 ? l : c,
          close: c,
          volume: Number(q.volume?.[i]) || 0,
        });
      }
      out.sort((a, b) => a.time - b.time);
      if (out.length > 0) yahoo1mCache.set(ys, { at: Date.now(), candles: out });
      return out;
    } catch {
      return [];
    } finally {
      yahooInflight.delete(ys);
    }
  })();

  yahooInflight.set(ys, load);
  return load;
}

export function resampleCandles1m(candles1m: QxCandle[], minutes: number): QxCandle[] {
  const tf = Math.max(1, Math.round(minutes)) * 60;
  if (tf <= 60) return candles1m.slice();
  const buckets = new Map<number, QxCandle>();
  for (const c of candles1m) {
    const t = Math.floor(c.time / tf) * tf;
    const cur = buckets.get(t);
    if (!cur) {
      buckets.set(t, { time: t, open: c.open, high: c.high, low: c.low, close: c.close, volume: c.volume || 0 });
    } else {
      if (c.high > cur.high) cur.high = c.high;
      if (c.low < cur.low) cur.low = c.low;
      cur.close = c.close;
      cur.volume = (cur.volume || 0) + (c.volume || 0);
    }
  }
  return Array.from(buckets.values()).sort((a, b) => a.time - b.time);
}

export interface QxChartCandlesResult {
  candles: QxCandle[];
  source: "YAHOO" | "TV_LIVE" | "QUOTEX" | "HISTDATA" | "NONE";
}

/**
 * Last `count` candles for one pair/timeframe. Never touches Deriv.
 */
export async function fetchQuotexChartCandles(
  asset: string,
  tfMinutes: number,
  count = 200
): Promise<QxChartCandlesResult> {
  const mins = Math.max(1, Math.round(tfMinutes));
  const need1m = Math.max(120, mins * (count + 10));

  // 1) Yahoo 1m -> local resample
  try {
    const y1m = await fetchYahoo1mRaw(asset);
    if (y1m.length >= 40) {
      const res = resampleCandles1m(y1m, mins).slice(-count);
      if (res.length >= 10) return { candles: res, source: "YAHOO" };
    }
  } catch {
    // next source
  }

  // 2) TradingView live 1m stream
  try {
    await ensureLiveForexSubscriptions([asset.replace(/_otc$/i, "")]).catch(() => {});
    const tv = getLiveForex1mCandles(asset.replace(/_otc$/i, ""));
    if (tv && tv.length >= 40) {
      const res = resampleCandles1m(tv as QxCandle[], mins).slice(-count);
      if (res.length >= 10) return { candles: res, source: "TV_LIVE" };
    }
  } catch {
    // next source
  }

  // 3) Quotex's own candles
  try {
    const qxCandles = await fetchQuotexBridgeCandles(asset, mins * 60, count);
    if (qxCandles.length >= 10) return { candles: qxCandles.slice(-count), source: "QUOTEX" };
  } catch {
    // next source
  }

  // 4) HistData 1m history
  try {
    const days = Math.min(30, Math.max(2, Math.ceil(need1m / 1000) + 2));
    const hist = await fetchHistData1mCandles(asset.replace(/_otc$/i, "").toUpperCase(), days);
    if (hist.length >= 40) {
      const res = resampleCandles1m(hist as QxCandle[], mins).slice(-count);
      if (res.length >= 10) return { candles: res, source: "HISTDATA" };
    }
  } catch {
    // nothing left
  }

  return { candles: [], source: "NONE" };
}

/**
 * Deep 1m history for backtests + optimizer. Prefers Quotex's own history when the
 * bridge is connected, otherwise HistData.com archives, otherwise the Yahoo 7-day feed.
 */
export async function fetchQuotexBacktest1m(asset: string, lookbackDays: number): Promise<{
  candles: QxCandle[];
  source: "QUOTEX" | "HISTDATA" | "YAHOO" | "NONE";
}> {
  const days = Math.min(30, Math.max(1, Math.round(lookbackDays)));
  const clean = asset.replace(/_otc$/i, "").toUpperCase();

  try {
    const qx = await fetchQuotex1mHistory(asset, days);
    if (qx.length >= 500) return { candles: qx, source: "QUOTEX" };
  } catch {
    // fall through
  }

  try {
    const hist = await fetchHistData1mCandles(clean, days);
    if (hist.length >= 500) return { candles: hist as QxCandle[], source: "HISTDATA" };
  } catch {
    // fall through
  }

  try {
    const y = await fetchYahoo1mRaw(asset);
    if (y.length >= 200) return { candles: y, source: "YAHOO" };
  } catch {
    // none
  }

  return { candles: [], source: "NONE" };
}

/** Build every 1m–15m timeframe from one 1m series. */
export function buildAllTimeframes(
  candles1m: QxCandle[],
  countPerTf = 240
): Record<string, QxCandle[]> {
  const out: Record<string, QxCandle[]> = {};
  for (const tf of QX_TIMEFRAMES) {
    out[tf.id] = resampleCandles1m(candles1m, tf.minutes).slice(-countPerTf);
  }
  return out;
}

/** Live 1m candles for the multi-timeframe scanner (never Deriv). */
export async function fetchQuotexLive1m(asset: string, minBars = 1500): Promise<{
  candles: QxCandle[];
  source: "YAHOO" | "TV_LIVE" | "QUOTEX" | "HISTDATA" | "NONE";
}> {
  try {
    const y1m = await fetchYahoo1mRaw(asset);
    if (y1m.length >= 40) return { candles: y1m, source: "YAHOO" };
  } catch {
    // next
  }
  try {
    const clean = asset.replace(/_otc$/i, "").toUpperCase();
    await ensureLiveForexSubscriptions([clean]).catch(() => {});
    const tv = getLiveForex1mCandles(clean);
    if (tv && tv.length >= 40) return { candles: tv as QxCandle[], source: "TV_LIVE" };
  } catch {
    // next
  }
  try {
    const need = Math.min(2000, Math.max(600, minBars));
    const qx = await fetchQuotexBridgeCandles(asset, 60, need);
    if (qx.length >= 40) return { candles: qx, source: "QUOTEX" };
  } catch {
    // next
  }
  try {
    const days = Math.min(30, Math.max(3, Math.ceil(minBars / 900) + 3));
    const hist = await fetchHistData1mCandles(asset.replace(/_otc$/i, "").toUpperCase(), days);
    if (hist.length >= 40) return { candles: hist as QxCandle[], source: "HISTDATA" };
  } catch {
    // none
  }
  return { candles: [], source: "NONE" };
}

/** Live chart data with timeframe ID like "5m". */
export async function fetchQuotexChartByTf(asset: string, tfId: string, count = 200) {
  return fetchQuotexChartCandles(asset, timeframeToMinutes(tfId), count);
}
