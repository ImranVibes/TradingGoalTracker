import type { GoldCandle } from "./ctrader";
import type { GoldStrategyId } from "./goldConstants";
import type { ExtraCandidate, ExtraStrategyContext } from "./goldStrategiesExtra";

export interface QuantStrategyContext extends ExtraStrategyContext {
  sentimentScore?: number;
  htfSupports?: number[];
  htfResistances?: number[];
}

export interface KalmanPoint {
  level: number;
  velocity: number;
}

/**
 * Causal 2-state local-linear-trend Kalman filter (level + velocity).
 * Inspired by Quant_Trading's LocalTrendKalman and aurum's kalman_trend.
 */
export function calcKalmanSeries(closes: number[], atr: number): KalmanPoint[] {
  const n = closes.length;
  if (n === 0) return [];
  const scale = Math.max(0.25, atr);
  const rObs = scale * scale * 0.45;
  const qLevel = scale * scale * 0.03;
  const qVel = scale * scale * 0.005;

  let level = closes[0];
  let vel = 0;
  let p00 = scale * scale;
  let p01 = 0;
  let p11 = scale * scale * 0.1;

  const out: KalmanPoint[] = [{ level, velocity: vel }];
  for (let i = 1; i < n; i++) {
    // Predict: level' = level + vel, vel' = vel
    const predLevel = level + vel;
    const predVel = vel;
    const np00 = p00 + 2 * p01 + p11 + qLevel;
    const np01 = p01 + p11;
    const np11 = p11 + qVel;

    // Update with observation closes[i]
    const innov = closes[i] - predLevel;
    const s = np00 + rObs;
    const k0 = np00 / s;
    const k1 = np01 / s;

    level = predLevel + k0 * innov;
    vel = predVel + k1 * innov;

    p00 = (1 - k0) * np00;
    p01 = (1 - k0) * np01;
    p11 = np11 - k1 * np01;

    out.push({ level, velocity: vel });
  }
  return out;
}

/**
 * Ornstein-Uhlenbeck rolling mean-reversion z-score.
 */
export function calcOrnsteinUhlenbeckZ(closes: number[], period = 20): number {
  if (closes.length < period) return 0;
  const slice = closes.slice(-period);
  const mean = slice.reduce((a, b) => a + b, 0) / slice.length;
  const variance = slice.reduce((a, b) => a + (b - mean) ** 2, 0) / slice.length;
  const std = Math.sqrt(variance);
  if (std <= 1e-9) return 0;
  return (closes[closes.length - 1] - mean) / std;
}

/**
 * Kaufman Efficiency Ratio in [0, 1]. Higher = cleaner trend; lower = chop/range.
 */
export function calcKaufmanER(closes: number[], period = 20): number {
  if (closes.length <= period) return 0.5;
  const start = closes.length - 1 - period;
  const netMove = Math.abs(closes[closes.length - 1] - closes[start]);
  let sumSteps = 0;
  for (let i = start + 1; i < closes.length; i++) {
    sumSteps += Math.abs(closes[i] - closes[i - 1]);
  }
  if (sumSteps <= 1e-9) return 0;
  return Math.min(1, netMove / sumSteps);
}

/**
 * Realized volatility ratio RV(fast) / RV(slow) for trend vs range regime classification.
 */
export function calcRealizedVolRatio(closes: number[], fast = 20, slow = 100): number {
  if (closes.length < slow + 1) return 1;
  const rets: number[] = [];
  for (let i = closes.length - slow; i < closes.length; i++) {
    if (closes[i - 1] > 0 && closes[i] > 0) {
      rets.push(Math.log(closes[i] / closes[i - 1]));
    }
  }
  if (rets.length < fast) return 1;
  const fastSlice = rets.slice(-fast);
  const rvFast = Math.sqrt(fastSlice.reduce((s, r) => s + r * r, 0) / fastSlice.length);
  const rvSlow = Math.sqrt(rets.reduce((s, r) => s + r * r, 0) / rets.length);
  if (rvSlow <= 1e-9) return 1;
  return rvFast / rvSlow;
}

export interface MetaQualityInput {
  side: "BUY" | "SELL";
  isTrendStrategy: boolean;
  isMeanRevert: boolean;
  adx: number;
  atr: number;
  avgAtr20: number;
  er20: number;
  rvRatio: number;
  volRatio: number;
  buyPressure: number;
  sellPressure: number;
  candle: GoldCandle;
  htfScore: number;
}

/**
 * Causal statistical Meta-Labeling quality scorer (0..100).
 * Combines regime-strategy fit, HTF alignment, volatility health, volume, and candle displacement
 * without any future-bar leakage.
 */
export function computeMetaQualityAdjustment(input: MetaQualityInput): {
  metaScore: number;
  confDelta: number;
} {
  let score = 50;

  // 1. Regime-strategy fit
  if (input.isTrendStrategy) {
    if (input.adx >= 22 && input.er20 >= 0.30) score += 14;
    else if (input.adx >= 18 && input.er20 >= 0.22) score += 7;
    else if (input.adx < 16 && input.er20 < 0.20) score -= 10;
  } else if (input.isMeanRevert) {
    if (input.er20 <= 0.32 && input.adx <= 26) score += 12;
    else if (input.adx >= 34 && input.er20 >= 0.45) score -= 10;
  }

  // 2. HTF trend alignment
  if (input.side === "BUY" && input.htfScore >= 2) score += 10;
  else if (input.side === "SELL" && input.htfScore <= -2) score += 10;
  else if (input.side === "BUY" && input.htfScore <= -2) score -= 8;
  else if (input.side === "SELL" && input.htfScore >= 2) score -= 8;

  // 3. Volatility health (sweet spot vs dead sleep or extreme news spike)
  const atrRatio = input.avgAtr20 > 0 ? input.atr / input.avgAtr20 : 1;
  if (atrRatio >= 0.80 && atrRatio <= 1.85) score += 8;
  else if (atrRatio < 0.60 || atrRatio > 2.75) score -= 10;

  // 4. Volume & orderflow confirmation
  if (input.volRatio >= 1.25) score += 8;
  else if (input.volRatio >= 1.0) score += 4;
  else if (input.volRatio < 0.75) score -= 6;

  const sidePressure = input.side === "BUY" ? input.buyPressure : input.sellPressure;
  if (sidePressure >= 0.62) score += 6;
  else if (sidePressure < 0.40) score -= 6;

  // 5. Candle displacement in trade direction
  const range = Math.max(0.01, input.candle.high - input.candle.low);
  const bodyRatio = Math.abs(input.candle.close - input.candle.open) / range;
  const dirMatch =
    (input.side === "BUY" && input.candle.close > input.candle.open) ||
    (input.side === "SELL" && input.candle.close < input.candle.open);
  if (dirMatch && bodyRatio >= 0.50) score += 6;
  else if (!dirMatch && bodyRatio >= 0.50) score -= 5;

  const clamped = Math.max(10, Math.min(98, Math.round(score)));
  const confDelta = Math.max(-6, Math.min(9, Math.round((clamped - 55) / 5)));
  return { metaScore: clamped, confDelta };
}

/**
 * 4 high-accuracy quant strategies synthesized from Quant_Trading, FvgGold-EA, MARS-QUANT, and aurum.
 * Strictly non-repainting (uses only closed candles).
 */
export function evaluateQuantStrategies(
  ctx: QuantStrategyContext,
  enabled: Set<GoldStrategyId>
): ExtraCandidate[] {
  const { candles, atr, adx, ema200, rsi, volRatio, buyPressure, sellPressure } = ctx;
  const out: ExtraCandidate[] = [];
  if (candles.length < 105 || atr <= 0) return out;

  const closes = candles.map((c) => c.close);
  const cLast = candles[candles.length - 1];
  const cPrev = candles[candles.length - 2];

  const er20 = calcKaufmanER(closes, 20);
  const rvRatio = calcRealizedVolRatio(closes, 20, 100);
  const ouZ = calcOrnsteinUhlenbeckZ(closes, 20);
  const kalman = calcKalmanSeries(closes.slice(-80), atr);
  const kLast = kalman[kalman.length - 1];
  const kPrev3 = kalman[Math.max(0, kalman.length - 4)];

  // Rolling 20-bar ATR proxy for squeeze/spike detection
  const trs: number[] = [];
  for (let i = Math.max(1, candles.length - 60); i < candles.length; i++) {
    const cur = candles[i];
    const prev = candles[i - 1];
    trs.push(Math.max(cur.high - cur.low, Math.abs(cur.high - prev.close), Math.abs(cur.low - prev.close)));
  }
  const avgAtr20 =
    trs.slice(-20).reduce((a, b) => a + b, 0) / Math.max(1, Math.min(20, trs.length));

  // 1. KALMAN_OU_REGIME: Trend (Kalman level+velocity) vs Range (OU z-score + RSI)
  if (enabled.has("KALMAN_OU_REGIME") && kLast && kPrev3) {
    const isTrendRegime = rvRatio > 0.95 && adx >= 17;
    const last3 = candles.slice(-3);
    const k3 = kalman.slice(-3);
    if (isTrendRegime && k3.length === 3) {
      const allAbove = last3.every((c, idx) => c.close > k3[idx].level);
      const allBelow = last3.every((c, idx) => c.close < k3[idx].level);
      if (allAbove && kLast.velocity > 0 && cLast.close > ema200) {
        out.push({
          id: "KALMAN_OU_REGIME",
          label: "Kalman + OU Regime (Trend)",
          side: "BUY",
          confidence: Math.min(84, 72 + Math.round(er20 * 14)),
          reason: `Kalman trend confirmed (3 closes > Kalman level, +velocity, ER=${er20.toFixed(2)}, RV=${rvRatio.toFixed(2)})`,
          isTrend: true,
          isMeanRevert: false,
          slMult: 1.45,
          allowChop: false,
        });
      } else if (allBelow && kLast.velocity < 0 && cLast.close < ema200) {
        out.push({
          id: "KALMAN_OU_REGIME",
          label: "Kalman + OU Regime (Trend)",
          side: "SELL",
          confidence: Math.min(84, 72 + Math.round(er20 * 14)),
          reason: `Kalman downtrend confirmed (3 closes < Kalman level, -velocity, ER=${er20.toFixed(2)}, RV=${rvRatio.toFixed(2)})`,
          isTrend: true,
          isMeanRevert: false,
          slMult: 1.45,
          allowChop: false,
        });
      }
    } else if (!isTrendRegime && er20 < 0.42) {
      // Mean-reversion mode using Ornstein-Uhlenbeck z-score + RSI reclaim
      if (ouZ <= -1.75 && rsi <= 44 && cLast.close > cLast.open && cLast.close > cPrev.low) {
        out.push({
          id: "KALMAN_OU_REGIME",
          label: "Kalman + OU Regime (Mean-Revert)",
          side: "BUY",
          confidence: Math.min(82, 71 + Math.round(Math.min(2.5, Math.abs(ouZ)) * 4)),
          reason: `OU Z-Score oversold (${ouZ.toFixed(2)}σ), RSI ${rsi.toFixed(1)}, bullish reclaim in range regime`,
          isTrend: false,
          isMeanRevert: true,
          slMult: 1.25,
          allowChop: true,
        });
      } else if (ouZ >= 1.75 && rsi >= 56 && cLast.close < cLast.open && cLast.close < cPrev.high) {
        out.push({
          id: "KALMAN_OU_REGIME",
          label: "Kalman + OU Regime (Mean-Revert)",
          side: "SELL",
          confidence: Math.min(82, 71 + Math.round(Math.min(2.5, Math.abs(ouZ)) * 4)),
          reason: `OU Z-Score overbought (+${ouZ.toFixed(2)}σ), RSI ${rsi.toFixed(1)}, bearish rejection in range regime`,
          isTrend: false,
          isMeanRevert: true,
          slMult: 1.25,
          allowChop: true,
        });
      }
    }
  }

  // 2. SCORED_FVG_OB: Weighted 0-100 FVG + Order Block confluence (FvgGold-EA)
  if (enabled.has("SCORED_FVG_OB")) {
    const scanStart = Math.max(2, candles.length - 26);
    const scanEnd = candles.length - 2;
    let bestFvg: { side: "BUY" | "SELL"; score: number; bottom: number; top: number; age: number } | null = null;

    for (let i = scanStart; i <= scanEnd; i++) {
      const c0 = candles[i - 2];
      const c1 = candles[i - 1];
      const c2 = candles[i];
      const age = candles.length - 1 - i;

      // Bullish FVG: c2.low > c0.high
      if (c2.low > c0.high + atr * 0.15) {
        let invalidated = false;
        for (let k = i + 1; k <= candles.length - 2; k++) {
          if (candles[k].close < c0.high) {
            invalidated = true;
            break;
          }
        }
        const gap = c2.low - c0.high;
        const inZone = !invalidated && cLast.low <= c2.low && cLast.close >= c0.high - atr * 0.15 && cLast.close > cLast.open;
        if (inZone) {
          let score = Math.min(25, (gap / atr) * 20);
          const disp = Math.abs(c1.close - c1.open) / Math.max(0.01, c1.high - c1.low);
          score += disp * 25;
          if (cLast.close > ema200) score += 20;
          score += Math.max(0, 10 - age * 0.4);
          // OB bonus: opposite-color c0 with strong impulse c1
          if (c0.close < c0.open && Math.abs(c1.close - c1.open) >= atr * 0.9) score += 20;
          if (score >= 65 && (!bestFvg || score > bestFvg.score)) {
            bestFvg = { side: "BUY", score, bottom: c0.high, top: c2.low, age };
          }
        }
      }

      // Bearish FVG: c2.high < c0.low
      if (c2.high < c0.low - atr * 0.15) {
        let invalidated = false;
        for (let k = i + 1; k <= candles.length - 2; k++) {
          if (candles[k].close > c0.low) {
            invalidated = true;
            break;
          }
        }
        const gap = c0.low - c2.high;
        const inZone = !invalidated && cLast.high >= c2.high && cLast.close <= c0.low + atr * 0.15 && cLast.close < cLast.open;
        if (inZone) {
          let score = Math.min(25, (gap / atr) * 20);
          const disp = Math.abs(c1.close - c1.open) / Math.max(0.01, c1.high - c1.low);
          score += disp * 25;
          if (cLast.close < ema200) score += 20;
          score += Math.max(0, 10 - age * 0.4);
          if (c0.close > c0.open && Math.abs(c1.close - c1.open) >= atr * 0.9) score += 20;
          if (score >= 65 && (!bestFvg || score > bestFvg.score)) {
            bestFvg = { side: "SELL", score, bottom: c2.high, top: c0.low, age };
          }
        }
      }
    }

    if (bestFvg) {
      out.push({
        id: "SCORED_FVG_OB",
        label: "Scored FVG + Order Block",
        side: bestFvg.side,
        confidence: Math.min(88, Math.round(54 + bestFvg.score * 0.34)),
        reason: `FVG+OB score ${Math.round(bestFvg.score)}/100 retested (${bestFvg.bottom.toFixed(2)}–${bestFvg.top.toFixed(2)}, age ${bestFvg.age}b)`,
        isTrend: false,
        isMeanRevert: false,
        slMult: 1.25,
        allowChop: true,
      });
    }
  }

  // 3. MTF_DONCHIAN_VOL: 20-bar Donchian breakout + HTF bias + volatility gate (MARS-QUANT)
  if (enabled.has("MTF_DONCHIAN_VOL")) {
    const prior20 = candles.slice(-21, -1);
    const high20 = Math.max(...prior20.map((c) => c.high));
    const low20 = Math.min(...prior20.map((c) => c.low));
    const atrHealthy = avgAtr20 > 0 ? atr >= avgAtr20 * 0.72 && atr <= avgAtr20 * 2.45 : true;

    if (atrHealthy && volRatio >= 1.15 && adx >= 20) {
      const sentiment = ctx.sentimentScore ?? 0;
      if (cLast.close > high20 && cPrev.close <= high20 && cLast.close > ema200 && sentiment >= -0.5) {
        out.push({
          id: "MTF_DONCHIAN_VOL",
          label: "MTF Donchian + Vol Gate",
          side: "BUY",
          confidence: Math.min(85, 73 + (buyPressure >= 0.58 ? 5 : 0) + (adx >= 22 ? 4 : 0)),
          reason: `Closed above 20-bar high (${high20.toFixed(2)}) with healthy vol gate & EMA200 alignment`,
          isTrend: true,
          isMeanRevert: false,
          slMult: 1.4,
          allowChop: false,
        });
      } else if (cLast.close < low20 && cPrev.close >= low20 && cLast.close < ema200 && sentiment <= 0.5) {
        out.push({
          id: "MTF_DONCHIAN_VOL",
          label: "MTF Donchian + Vol Gate",
          side: "SELL",
          confidence: Math.min(85, 73 + (sellPressure >= 0.58 ? 5 : 0) + (adx >= 22 ? 4 : 0)),
          reason: `Closed below 20-bar low (${low20.toFixed(2)}) with healthy vol gate & EMA200 alignment`,
          isTrend: true,
          isMeanRevert: false,
          slMult: 1.4,
          allowChop: false,
        });
      }
    }
  }

  // 4. SQUEEZE_KALMAN_BREAK: Compressed ATR + flat Kalman -> expansion breakout (Quant_Trading)
  if (enabled.has("SQUEEZE_KALMAN_BREAK") && kLast && kPrev3 && trs.length >= 40) {
    const sortedTr = [...trs.slice(-50)].sort((a, b) => a - b);
    const p30 = sortedTr[Math.floor(sortedTr.length * 0.30)] ?? avgAtr20;
    const prevTr = trs[trs.length - 2] ?? atr;
    const kalmanFlat = Math.abs(kLast.level - kPrev3.level) <= atr * 0.65;
    const wasCompressed = prevTr <= p30 * 1.15;
    const curRange = cLast.high - cLast.low;
    const prior15 = candles.slice(-16, -1);
    const high15 = Math.max(...prior15.map((c) => c.high));
    const low15 = Math.min(...prior15.map((c) => c.low));

    if (wasCompressed && kalmanFlat && curRange >= atr * 1.1 && volRatio >= 1.25) {
      if (cLast.close > high15 && cLast.close > cLast.open && cLast.close > ema200) {
        out.push({
          id: "SQUEEZE_KALMAN_BREAK",
          label: "Kalman Squeeze Breakout",
          side: "BUY",
          confidence: Math.min(86, 74 + (volRatio >= 1.3 ? 6 : 2)),
          reason: `Volatility squeeze release (Kalman flat, 15-bar high ${high15.toFixed(2)} broken, vol ${volRatio.toFixed(2)}x)`,
          isTrend: true,
          isMeanRevert: false,
          slMult: 1.3,
          allowChop: true,
        });
      } else if (cLast.close < low15 && cLast.close < cLast.open && cLast.close < ema200) {
        out.push({
          id: "SQUEEZE_KALMAN_BREAK",
          label: "Kalman Squeeze Breakout",
          side: "SELL",
          confidence: Math.min(86, 74 + (volRatio >= 1.3 ? 6 : 2)),
          reason: `Volatility squeeze release (Kalman flat, 15-bar low ${low15.toFixed(2)} broken, vol ${volRatio.toFixed(2)}x)`,
          isTrend: true,
          isMeanRevert: false,
          slMult: 1.3,
          allowChop: true,
        });
      }
    }
  }

  return out;
}
