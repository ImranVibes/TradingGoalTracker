import type { GoldCandle } from "./ctrader";

export interface EliteAlgo13Params {
  sens: number;
  atrPeriod: number;
  cloud: "Short term" | "Long term";
  trendOnly: boolean;
}

/**
 * Exact 576k-backtest + 4,095-combo winning Scalping settings per timeframe
 * (6m + 7m + 9m + 10m + 12m + 13m = +$5,999.23 Blind OOS @ 0.05 lot, PF 1.20).
 */
export const ELITE_ALGO_13_SCALP_PARAMS: Record<string, EliteAlgo13Params> = {
  "4m": { sens: 2.0, atrPeriod: 1, cloud: "Short term", trendOnly: true },
  "5m": { sens: 2.0, atrPeriod: 6, cloud: "Short term", trendOnly: true },
  "6m": { sens: 2.0, atrPeriod: 36, cloud: "Long term", trendOnly: true },
  "7m": { sens: 2.0, atrPeriod: 80, cloud: "Long term", trendOnly: true },
  "8m": { sens: 1.9, atrPeriod: 4, cloud: "Long term", trendOnly: true },
  "9m": { sens: 1.9, atrPeriod: 12, cloud: "Short term", trendOnly: false },
  "10m": { sens: 1.8, atrPeriod: 10, cloud: "Short term", trendOnly: false },
  "11m": { sens: 1.7, atrPeriod: 11, cloud: "Short term", trendOnly: false },
  "12m": { sens: 1.6, atrPeriod: 12, cloud: "Short term", trendOnly: false },
  "13m": { sens: 1.6, atrPeriod: 6, cloud: "Short term", trendOnly: false },
  "14m": { sens: 1.7, atrPeriod: 11, cloud: "Short term", trendOnly: false },
  "15m": { sens: 1.3, atrPeriod: 5, cloud: "Long term", trendOnly: true },
};

export const ELITE_ALGO_13_INTRADAY_PARAMS: Record<string, EliteAlgo13Params> = {
  "12m": { sens: 1.9, atrPeriod: 27, cloud: "Short term", trendOnly: true },
  "13m": { sens: 1.8, atrPeriod: 24, cloud: "Short term", trendOnly: true },
  "14m": { sens: 1.2, atrPeriod: 30, cloud: "Short term", trendOnly: true },
};

export interface EliteAlgo13SignalResult {
  side: "BUY" | "SELL";
  entryPrice: number;
  slDistance: number;
  tpDistance: number;
  reason: string;
  params: EliteAlgo13Params;
}

function computeRMA(src: Float64Array, len: number): Float64Array {
  const n = src.length;
  const rma = new Float64Array(n).fill(NaN);
  if (n < len) return rma;
  let sum = 0;
  for (let i = 0; i < len; i++) sum += src[i];
  let prev = sum / len;
  rma[len - 1] = prev;
  const alpha = 1 / len;
  for (let i = len; i < n; i++) {
    prev = alpha * src[i] + (1 - alpha) * prev;
    rma[i] = prev;
  }
  return rma;
}

export function resampleGoldCandlesFrom1m(candles1m: GoldCandle[], tfMinutes: number): GoldCandle[] {
  if (tfMinutes <= 1 || candles1m.length === 0) return candles1m;
  const periodSec = tfMinutes * 60;
  const out: GoldCandle[] = [];
  let curBucket = -1;
  let o = 0, h = -Infinity, l = Infinity, c = 0, v = 0;
  for (let i = 0; i < candles1m.length; i++) {
    const k = candles1m[i];
    const bucket = Math.floor(k.time / periodSec) * periodSec;
    if (bucket !== curBucket) {
      if (curBucket !== -1) {
        out.push({ time: curBucket, open: o, high: h, low: l, close: c, volume: v });
      }
      curBucket = bucket;
      o = k.open;
      h = k.high;
      l = k.low;
      c = k.close;
      v = k.volume || 0;
    } else {
      if (k.high > h) h = k.high;
      if (k.low < l) l = k.low;
      c = k.close;
      v += k.volume || 0;
    }
  }
  if (curBucket !== -1) {
    out.push({ time: curBucket, open: o, high: h, low: l, close: c, volume: v });
  }
  return out;
}

function evaluateEliteAlgo13Core(
  candles: GoldCandle[],
  timeframe: string,
  params: EliteAlgo13Params,
  slMult: number,
  rrTarget: number,
  useVolGate: boolean,
  maxSlDist: number,
  styleLabel: string
): EliteAlgo13SignalResult | null {
  const n = candles.length;
  if (n < Math.max(100, params.atrPeriod + 15)) return null;

  const tr = new Float64Array(n);
  const ohlc4 = new Float64Array(n);
  tr[0] = candles[0].high - candles[0].low;
  ohlc4[0] = (candles[0].open + candles[0].high + candles[0].low + candles[0].close) * 0.25;

  for (let i = 1; i < n; i++) {
    const k = candles[i];
    const prevC = candles[i - 1].close;
    const hl = k.high - k.low;
    const hc = Math.abs(k.high - prevC);
    const lc = Math.abs(k.low - prevC);
    tr[i] = hl >= hc && hl >= lc ? hl : hc >= lc ? hc : lc;
    ohlc4[i] = (k.open + k.high + k.low + k.close) * 0.25;
  }

  const atrArr = computeRMA(tr, params.atrPeriod);
  const atr14 = computeRMA(tr, 14);

  // Supertrend Cloud
  const stPeriod = params.cloud === "Short term" ? 10 : 20;
  const stFactor = params.cloud === "Short term" ? 3.0 : 5.0;
  const stAtr = computeRMA(tr, stPeriod);
  const dir = new Int8Array(n);
  const upperArr = new Float64Array(n);
  const lowerArr = new Float64Array(n);
  const st = new Float64Array(n);

  for (let i = 0; i < n; i++) {
    if (Number.isNaN(stAtr[i])) {
      dir[i] = 1;
      upperArr[i] = NaN;
      lowerArr[i] = NaN;
      st[i] = NaN;
      continue;
    }
    const hl2 = (candles[i].high + candles[i].low) * 0.5;
    let ub = hl2 + stFactor * stAtr[i];
    let lb = hl2 - stFactor * stAtr[i];
    const prevUb = upperArr[i - 1];
    const prevLb = lowerArr[i - 1];
    if (!Number.isNaN(prevLb) && !(lb > prevLb || candles[i - 1].close < prevLb)) lb = prevLb;
    if (!Number.isNaN(prevUb) && !(ub < prevUb || candles[i - 1].close > prevUb)) ub = prevUb;
    upperArr[i] = ub;
    lowerArr[i] = lb;
    let d = 1;
    if (i > 0 && !Number.isNaN(stAtr[i - 1])) {
      d = st[i - 1] === prevUb ? (candles[i].close > ub ? -1 : 1) : (candles[i].close < lb ? 1 : -1);
    }
    dir[i] = d;
    st[i] = d === -1 ? lb : ub;
  }

  // ATR Entry Trail
  let prevEntryAtr = ohlc4[0];
  let prevSrc = ohlc4[0];
  let lastSignal: "BUY" | "SELL" | null = null;
  let lastAtr = 0;

  const lastIdx = n - 1;
  for (let i = 1; i <= lastIdx; i++) {
    const s = ohlc4[i];
    const atrVal = atrArr[i];
    if (Number.isNaN(atrVal)) {
      prevEntryAtr = s;
      prevSrc = s;
      continue;
    }
    const loss = params.sens * atrVal;
    const ps = prevEntryAtr;
    const curEntryAtr =
      s > ps && prevSrc > ps
        ? Math.max(ps, s - loss)
        : s < ps && prevSrc < ps
          ? Math.min(ps, s + loss)
          : s > ps
            ? s - loss
            : s + loss;

    if (i === lastIdx) {
      let sum50 = 0;
      let cnt50 = 0;
      for (let j = Math.max(0, i - 49); j <= i; j++) {
        if (!Number.isNaN(atr14[j])) {
          sum50 += atr14[j];
          cnt50++;
        }
      }
      const avgAtr50 = cnt50 > 0 ? sum50 / cnt50 : atr14[i];
      const volOk = !useVolGate || (!Number.isNaN(atr14[i]) && atr14[i] >= avgAtr50 * 0.85);

      if (volOk) {
        const rawLong = s > curEntryAtr && prevSrc <= prevEntryAtr;
        const rawShort = s < curEntryAtr && prevSrc >= prevEntryAtr;
        const longOk = !params.trendOnly || dir[i] === -1;
        const shortOk = !params.trendOnly || dir[i] === 1;

        if (rawLong && longOk) {
          lastSignal = "BUY";
          lastAtr = atrVal;
        } else if (rawShort && shortOk) {
          lastSignal = "SELL";
          lastAtr = atrVal;
        }
      }
    }

    prevEntryAtr = curEntryAtr;
    prevSrc = s;
  }

  if (!lastSignal || !(lastAtr > 0)) return null;

  const entryPrice = candles[lastIdx].close;
  const rawSl = Math.max(0.8, slMult * lastAtr);
  const slDistance = Number(Math.min(maxSlDist, rawSl).toFixed(2));
  const tpDistance = Number((slDistance * rrTarget).toFixed(2));

  return {
    side: lastSignal,
    entryPrice,
    slDistance,
    tpDistance,
    reason: `Elite Algo 13 NR ${styleLabel} (${timeframe}: Sens=${params.sens}, ATR=${params.atrPeriod}, ${params.cloud}, TO=${params.trendOnly ? "ON" : "OFF"}, 1:${rrTarget} RR, SL<=$${maxSlDist})`,
    params,
  };
}

/**
 * Evaluate the closed-bar non-repainting Elite Algo 13 Scalp signal on `candles`.
 * Matches `scan_scalp_576k.mjs`: 1.5x ATR SL (capped), 1:2 RR, Volatility Gate >= 0.85x Avg50.
 */
export function evaluateEliteAlgo13Scalp(
  candles: GoldCandle[],
  timeframe: string,
  maxSlDist = 5.0
): EliteAlgo13SignalResult | null {
  const params = ELITE_ALGO_13_SCALP_PARAMS[timeframe] ?? {
    sens: 1.8,
    atrPeriod: 10,
    cloud: "Short term",
    trendOnly: false,
  };
  return evaluateEliteAlgo13Core(candles, timeframe, params, 1.5, 2.0, true, maxSlDist, "Scalp");
}

/**
 * Evaluate the closed-bar non-repainting Elite Algo 13 Intraday signal on `candles`.
 * Matches 12m 5-year champion (`Sens=1.9, ATR=27, Short term, TO=ON`): 2.5x ATR SL, 1:2 RR (TP1 1R / TP2 2R).
 */
export function evaluateEliteAlgo13Intraday(
  candles: GoldCandle[],
  timeframe: string,
  maxSlDist = 8.0
): EliteAlgo13SignalResult | null {
  const params = ELITE_ALGO_13_INTRADAY_PARAMS[timeframe];
  if (!params) return null;
  return evaluateEliteAlgo13Core(candles, timeframe, params, 2.5, 2.0, false, maxSlDist, "Intraday");
}
