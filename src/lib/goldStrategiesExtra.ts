import type { GoldCandle } from "./ctrader";
import type { GoldStrategyId } from "./goldConstants";

/**
 * Extra strategy pack. Every rule here reads ONLY closed candles: the caller passes
 * `candles` with the just-closed bar last, and nothing looks at an in-progress candle,
 * a future bar, or a live tick. Entry happens on the next bar open, so none of these
 * can repaint.
 */

export interface ExtraStrategyContext {
  candles: GoldCandle[];
  atr: number;
  adx: number;
  ema200: number;
  rsi: number;
  volRatio: number;
  buyPressure: number;
  sellPressure: number;
  vwap: number;
  bbUpper: number;
  bbLower: number;
  pdh: number | null;
  pdl: number | null;
}

export interface ExtraCandidate {
  id: GoldStrategyId;
  label: string;
  side: "BUY" | "SELL";
  confidence: number;
  reason: string;
  isTrend: boolean;
  isMeanRevert: boolean;
  /** Range strategies must survive the dead-chop gate, which exists for breakout logic. */
  allowChop: boolean;
  slMult: number;
}

const ema = (values: number[], period: number): number[] => {
  const out: number[] = [];
  const k = 2 / (period + 1);
  let prev = values[0] ?? 0;
  for (let i = 0; i < values.length; i++) {
    prev = i === 0 ? values[0] : values[i] * k + prev * (1 - k);
    out.push(prev);
  }
  return out;
};

const trueRange = (c: GoldCandle, prev?: GoldCandle): number => {
  if (!prev) return c.high - c.low;
  return Math.max(c.high - c.low, Math.abs(c.high - prev.close), Math.abs(c.low - prev.close));
};

const atrAt = (candles: GoldCandle[], period = 14): number => {
  const slice = candles.slice(-(period + 1));
  if (slice.length < 2) return 0;
  let sum = 0;
  for (let i = 1; i < slice.length; i++) sum += trueRange(slice[i], slice[i - 1]);
  return sum / (slice.length - 1);
};

const utcDay = (sec: number): string => new Date(sec * 1000).toISOString().slice(0, 10);
const utcHour = (sec: number): number => new Date(sec * 1000).getUTCHours();
const utcMinute = (sec: number): number => new Date(sec * 1000).getUTCMinutes();

const dayRange = (candles: GoldCandle[], day: string): { high: number; low: number; close: number } | null => {
  const rows = candles.filter((c) => utcDay(c.time) === day);
  if (rows.length === 0) return null;
  return {
    high: Math.max(...rows.map((c) => c.high)),
    low: Math.min(...rows.map((c) => c.low)),
    close: rows[rows.length - 1].close,
  };
};

/** Wilder directional movement so +DI/-DI cross without smoothing noise from a SMA. */
function directional(candles: GoldCandle[], period = 14) {
  const plusDM: number[] = [0];
  const minusDM: number[] = [0];
  const tr: number[] = [0];
  for (let i = 1; i < candles.length; i++) {
    const up = candles[i].high - candles[i - 1].high;
    const down = candles[i - 1].low - candles[i].low;
    plusDM.push(up > down && up > 0 ? up : 0);
    minusDM.push(down > up && down > 0 ? down : 0);
    tr.push(trueRange(candles[i], candles[i - 1]));
  }
  const wilder = (arr: number[]): number[] => {
    const out = new Array(arr.length).fill(0);
    if (arr.length <= period) return arr.slice();
    let sum = 0;
    for (let i = 1; i <= period; i++) sum += arr[i];
    out[period] = sum;
    for (let i = period + 1; i < arr.length; i++) {
      out[i] = out[i - 1] - out[i - 1] / period + arr[i];
    }
    return out;
  };
  const trS = wilder(tr);
  const pS = wilder(plusDM);
  const mS = wilder(minusDM);
  const plusDI: number[] = [];
  const minusDI: number[] = [];
  for (let i = 0; i < candles.length; i++) {
    const t = trS[i];
    plusDI.push(t > 0 ? (100 * pS[i]) / t : 0);
    minusDI.push(t > 0 ? (100 * mS[i]) / t : 0);
  }
  return { plusDI, minusDI };
}

export function evaluateExtraStrategies(ctx: ExtraStrategyContext): ExtraCandidate[] {
  const out: ExtraCandidate[] = [];
  const { candles, atr } = ctx;
  const n = candles.length;
  if (n < 60 || atr <= 0) return out;

  const last = candles[n - 1];
  const prev = candles[n - 2];
  const range = Math.max(0.01, last.high - last.low);
  const body = Math.abs(last.close - last.open);
  const upperWick = last.high - Math.max(last.open, last.close);
  const lowerWick = Math.min(last.open, last.close) - last.low;
  const closes = candles.map((c) => c.close);

  // 1. NY opening range (13:00-13:30 UTC) breakout, evaluated only after the range closed.
  {
    const today = utcDay(last.time);
    const orBars = candles.filter(
      (c) => utcDay(c.time) === today && utcHour(c.time) === 13 && utcMinute(c.time) < 30
    );
    const afterRange = utcHour(last.time) >= 13 && (utcHour(last.time) > 13 || utcMinute(last.time) >= 30);
    if (orBars.length >= 2 && afterRange && utcHour(last.time) < 17) {
      const orHigh = Math.max(...orBars.map((c) => c.high));
      const orLow = Math.min(...orBars.map((c) => c.low));
      if (last.close > orHigh + atr * 0.1 && prev.close <= orHigh) {
        out.push({
          id: "NY_OPENING_RANGE",
          label: "NY Opening Range Breakout",
          side: "BUY",
          confidence: 74,
          reason: `NY 13:00-13:30 range high ${orHigh.toFixed(2)} reclaimed on the close.`,
          isTrend: true,
          isMeanRevert: false,
          allowChop: false,
          slMult: 1.5,
        });
      } else if (last.close < orLow - atr * 0.1 && prev.close >= orLow) {
        out.push({
          id: "NY_OPENING_RANGE",
          label: "NY Opening Range Breakout",
          side: "SELL",
          confidence: 74,
          reason: `NY 13:00-13:30 range low ${orLow.toFixed(2)} lost on the close.`,
          isTrend: true,
          isMeanRevert: false,
          allowChop: false,
          slMult: 1.5,
        });
      }
    }
  }

  // 2. Keltner channel breakout (EMA20 +/- 2 ATR) with the EMA200 regime filter.
  {
    const mid = ema(closes, 20);
    const midNow = mid[n - 1];
    const midPrev = mid[n - 2];
    const atrNow = atrAt(candles);
    const atrPrev = atrAt(candles.slice(0, -1));
    const upperNow = midNow + atrNow * 2;
    const upperPrev = midPrev + atrPrev * 2;
    const lowerNow = midNow - atrNow * 2;
    const lowerPrev = midPrev - atrPrev * 2;
    if (last.close > upperNow && prev.close <= upperPrev && last.close > ctx.ema200 && ctx.volRatio >= 1.2) {
      out.push({
        id: "KELTNER_BREAKOUT",
        label: "Keltner Channel Breakout",
        side: "BUY",
        confidence: 73,
        reason: `Closed above the 2xATR Keltner band (${upperNow.toFixed(2)}) with trend support.`,
        isTrend: true,
        isMeanRevert: false,
        allowChop: false,
        slMult: 1.5,
      });
    } else if (last.close < lowerNow && prev.close >= lowerPrev && last.close < ctx.ema200 && ctx.volRatio >= 1.2) {
      out.push({
        id: "KELTNER_BREAKOUT",
        label: "Keltner Channel Breakout",
        side: "SELL",
        confidence: 73,
        reason: `Closed below the 2xATR Keltner band (${lowerNow.toFixed(2)}) with trend support.`,
        isTrend: true,
        isMeanRevert: false,
        allowChop: false,
        slMult: 1.5,
      });
    }
  }

  // 3. Ichimoku: price outside the cloud plus a fresh Tenkan/Kijun cross.
  if (n >= 78) {
    const tenkan = (idx: number) => (Math.max(...candles.slice(idx - 8, idx + 1).map((c) => c.high)) + Math.min(...candles.slice(idx - 8, idx + 1).map((c) => c.low))) / 2;
    const kijun = (idx: number) => (Math.max(...candles.slice(idx - 25, idx + 1).map((c) => c.high)) + Math.min(...candles.slice(idx - 25, idx + 1).map((c) => c.low))) / 2;
    const i = n - 1;
    const tk = tenkan(i);
    const kj = kijun(i);
    const tkPrev = tenkan(i - 1);
    const kjPrev = kijun(i - 1);
    // Cloud at bar i is the span value projected from 26 bars earlier: no lookahead.
    const j = i - 26;
    const spanA = (tenkan(j) + kijun(j)) / 2;
    const spanB = (Math.max(...candles.slice(j - 51, j + 1).map((c) => c.high)) + Math.min(...candles.slice(j - 51, j + 1).map((c) => c.low))) / 2;
    const cloudTop = Math.max(spanA, spanB);
    const cloudBottom = Math.min(spanA, spanB);
    if (tk > kj && tkPrev <= kjPrev && last.close > cloudTop) {
      out.push({
        id: "ICHIMOKU_TREND",
        label: "Ichimoku Cloud + TK Cross",
        side: "BUY",
        confidence: 75,
        reason: `Tenkan crossed Kijun above the cloud (top ${cloudTop.toFixed(2)}).`,
        isTrend: true,
        isMeanRevert: false,
        allowChop: false,
        slMult: 1.6,
      });
    } else if (tk < kj && tkPrev >= kjPrev && last.close < cloudBottom) {
      out.push({
        id: "ICHIMOKU_TREND",
        label: "Ichimoku Cloud + TK Cross",
        side: "SELL",
        confidence: 75,
        reason: `Tenkan crossed Kijun below the cloud (bottom ${cloudBottom.toFixed(2)}).`,
        isTrend: true,
        isMeanRevert: false,
        allowChop: false,
        slMult: 1.6,
      });
    }
  }

  // 4. Triple screen: EMA200 bias, RSI pullback, then a trigger bar.
  {
    const bias = ctx.ema200;
    const triggerUp = last.close > prev.high && body >= atr * 0.45 && last.close > last.open;
    const triggerDown = last.close < prev.low && body >= atr * 0.45 && last.close < last.open;
    if (triggerUp && last.close > bias && ctx.rsi >= 38 && ctx.rsi <= 60 && ctx.buyPressure >= 0.6) {
      out.push({
        id: "TRIPLE_SCREEN",
        label: "Triple Screen Pullback Trigger",
        side: "BUY",
        confidence: 72,
        reason: `Pullback resolved with a trigger close above the prior high; RSI ${ctx.rsi.toFixed(0)} reset from trend.`,
        isTrend: true,
        isMeanRevert: false,
        allowChop: false,
        slMult: 1.4,
      });
    } else if (triggerDown && last.close < bias && ctx.rsi >= 40 && ctx.rsi <= 62 && ctx.sellPressure >= 0.6) {
      out.push({
        id: "TRIPLE_SCREEN",
        label: "Triple Screen Pullback Trigger",
        side: "SELL",
        confidence: 72,
        reason: `Bounce resolved with a trigger close below the prior low; RSI ${ctx.rsi.toFixed(0)} reset from trend.`,
        isTrend: true,
        isMeanRevert: false,
        allowChop: false,
        slMult: 1.4,
      });
    }
  }

  // 5. Break-and-retest of the prior day high/low.
  if (ctx.pdh !== null && ctx.pdl !== null) {
    const window = candles.slice(-40);
    const brokeHigh = window.some((c) => c.close > ctx.pdh! + atr * 0.15 && c.time < last.time);
    const brokeLow = window.some((c) => c.close < ctx.pdl! - atr * 0.15 && c.time < last.time);
    if (brokeHigh && last.low <= ctx.pdh + atr * 0.2 && last.close > ctx.pdh && last.close > last.open) {
      out.push({
        id: "RANGE_RETEST",
        label: "Break & Retest of PDH/PDL",
        side: "BUY",
        confidence: 74,
        reason: `Prior day high ${ctx.pdh.toFixed(2)} broken earlier and defended on the retest.`,
        isTrend: true,
        isMeanRevert: false,
        allowChop: false,
        slMult: 1.4,
      });
    } else if (brokeLow && last.high >= ctx.pdl - atr * 0.2 && last.close < ctx.pdl && last.close < last.open) {
      out.push({
        id: "RANGE_RETEST",
        label: "Break & Retest of PDH/PDL",
        side: "SELL",
        confidence: 74,
        reason: `Prior day low ${ctx.pdl.toFixed(2)} broken earlier and rejected on the retest.`,
        isTrend: true,
        isMeanRevert: false,
        allowChop: false,
        slMult: 1.4,
      });
    }
  }

  // 6. VWAP mean reversion, only while the regime is genuinely ranging.
  if (ctx.vwap > 0 && ctx.adx < 22) {
    const dev = (last.close - ctx.vwap) / atr;
    if (dev <= -2.2 && last.close > last.open && lowerWick >= range * 0.45) {
      out.push({
        id: "VWAP_REVERSION",
        label: "VWAP Deviation Reversion",
        side: "BUY",
        confidence: 71,
        reason: `Price ${Math.abs(dev).toFixed(1)} ATR under VWAP with a rejection close in a range regime.`,
        isTrend: false,
        isMeanRevert: true,
        allowChop: true,
        slMult: 1.3,
      });
    } else if (dev >= 2.2 && last.close < last.open && upperWick >= range * 0.45) {
      out.push({
        id: "VWAP_REVERSION",
        label: "VWAP Deviation Reversion",
        side: "SELL",
        confidence: 71,
        reason: `Price ${dev.toFixed(1)} ATR over VWAP with a rejection close in a range regime.`,
        isTrend: false,
        isMeanRevert: true,
        allowChop: true,
        slMult: 1.3,
      });
    }
  }

  // 7. Classic floor pivot fade (S1 / R1) from the previous UTC day.
  {
    const today = utcDay(last.time);
    const priorDays = Array.from(new Set(candles.map((c) => utcDay(c.time)).filter((d) => d < today))).sort();
    const prevDay = priorDays[priorDays.length - 1];
    const pr = prevDay ? dayRange(candles, prevDay) : null;
    if (pr) {
      const pp = (pr.high + pr.low + pr.close) / 3;
      const s1 = 2 * pp - pr.high;
      const r1 = 2 * pp - pr.low;
      if (last.low <= s1 + atr * 0.15 && last.close > s1 && last.close > last.open && lowerWick >= range * 0.4) {
        out.push({
          id: "PIVOT_LEVEL_FADE",
          label: "Floor Pivot S1/R1 Fade",
          side: "BUY",
          confidence: 70,
          reason: `S1 ${s1.toFixed(2)} defended with a rejection close.`,
          isTrend: false,
          isMeanRevert: true,
          allowChop: true,
          slMult: 1.3,
        });
      } else if (last.high >= r1 - atr * 0.15 && last.close < r1 && last.close < last.open && upperWick >= range * 0.4) {
        out.push({
          id: "PIVOT_LEVEL_FADE",
          label: "Floor Pivot S1/R1 Fade",
          side: "SELL",
          confidence: 70,
          reason: `R1 ${r1.toFixed(2)} rejected with a reversal close.`,
          isTrend: false,
          isMeanRevert: true,
          allowChop: true,
          slMult: 1.3,
        });
      }
    }
  }

  // 8. Volume climax exhaustion with a rejection wick.
  if (ctx.volRatio >= 2.3) {
    if (lowerWick >= range * 0.55 && last.close >= last.low + range * 0.6) {
      out.push({
        id: "VOLUME_CLIMAX",
        label: "Volume Climax Exhaustion",
        side: "BUY",
        confidence: 70,
        reason: `${ctx.volRatio.toFixed(1)}x volume climax sold into and bought back (lower wick ${Math.round((lowerWick / range) * 100)}%).`,
        isTrend: false,
        isMeanRevert: true,
        allowChop: true,
        slMult: 1.3,
      });
    } else if (upperWick >= range * 0.55 && last.close <= last.low + range * 0.4) {
      out.push({
        id: "VOLUME_CLIMAX",
        label: "Volume Climax Exhaustion",
        side: "SELL",
        confidence: 70,
        reason: `${ctx.volRatio.toFixed(1)}x volume climax bought into and rejected (upper wick ${Math.round((upperWick / range) * 100)}%).`,
        isTrend: false,
        isMeanRevert: true,
        allowChop: true,
        slMult: 1.3,
      });
    }
  }

  // 9. +DI/-DI cross while ADX is expanding.
  if (n >= 40) {
    const { plusDI, minusDI } = directional(candles, 14);
    const p0 = plusDI[n - 1];
    const m0 = minusDI[n - 1];
    const p1 = plusDI[n - 2];
    const m1 = minusDI[n - 2];
    if (p0 > m0 && p1 <= m1 && ctx.adx >= 20 && last.close > ctx.ema200) {
      out.push({
        id: "ADX_DI_CROSS",
        label: "ADX +DI/-DI Expansion Cross",
        side: "BUY",
        confidence: 72,
        reason: `+DI crossed above -DI with ADX ${ctx.adx.toFixed(0)} and price above EMA200.`,
        isTrend: true,
        isMeanRevert: false,
        allowChop: false,
        slMult: 1.5,
      });
    } else if (m0 > p0 && m1 <= p1 && ctx.adx >= 20 && last.close < ctx.ema200) {
      out.push({
        id: "ADX_DI_CROSS",
        label: "ADX +DI/-DI Expansion Cross",
        side: "SELL",
        confidence: 72,
        reason: `-DI crossed above +DI with ADX ${ctx.adx.toFixed(0)} and price below EMA200.`,
        isTrend: true,
        isMeanRevert: false,
        allowChop: false,
        slMult: 1.5,
      });
    }
  }

  // 10. Engulfing rejection at a round number or the prior day extreme.
  {
    const round = Math.round(last.close / 10) * 10;
    const nearRound = Math.abs(last.low - round) <= atr * 0.3 || Math.abs(last.high - round) <= atr * 0.3;
    const nearPdh = ctx.pdh !== null && Math.abs(last.high - ctx.pdh) <= atr * 0.3;
    const nearPdl = ctx.pdl !== null && Math.abs(last.low - ctx.pdl) <= atr * 0.3;
    const bullEngulf = last.close > last.open && prev.close < prev.open && last.close >= prev.open && last.open <= prev.close && body >= atr * 0.55;
    const bearEngulf = last.close < last.open && prev.close > prev.open && last.close <= prev.open && last.open >= prev.close && body >= atr * 0.55;
    if (bullEngulf && (nearPdl || nearRound) && ctx.buyPressure >= 0.62) {
      out.push({
        id: "ENGULFING_LEVEL",
        label: "Engulfing at Key Level",
        side: "BUY",
        confidence: 71,
        reason: `Bullish engulfing off a defended level near ${round.toFixed(2)}.`,
        isTrend: false,
        isMeanRevert: true,
        allowChop: true,
        slMult: 1.3,
      });
    } else if (bearEngulf && (nearPdh || nearRound) && ctx.sellPressure >= 0.62) {
      out.push({
        id: "ENGULFING_LEVEL",
        label: "Engulfing at Key Level",
        side: "SELL",
        confidence: 71,
        reason: `Bearish engulfing at a rejected level near ${round.toFixed(2)}.`,
        isTrend: false,
        isMeanRevert: true,
        allowChop: true,
        slMult: 1.3,
      });
    }
  }

  return out;
}
