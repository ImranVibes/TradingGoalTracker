import type { GoldCandle } from "./ctrader";
import type { GoldStrategyId } from "./goldConstants";
import type { ExtraCandidate, ExtraStrategyContext } from "./goldStrategiesExtra";

export interface ProStrategyContext extends ExtraStrategyContext {
  sentimentScore?: number;
  htfSupports?: number[];
  htfResistances?: number[];
}

function findSwingLows(candles: GoldCandle[], lookback = 80, wing = 2): number[] {
  const start = Math.max(wing, candles.length - lookback);
  const end = candles.length - 1 - wing;
  const lows: number[] = [];
  for (let i = start; i <= end; i++) {
    let ok = true;
    for (let j = 1; j <= wing; j++) {
      if (candles[i].low > candles[i - j].low || candles[i].low > candles[i + j].low) {
        ok = false;
        break;
      }
    }
    if (ok) lows.push(candles[i].low);
  }
  return lows;
}

function findSwingHighs(candles: GoldCandle[], lookback = 80, wing = 2): number[] {
  const start = Math.max(wing, candles.length - lookback);
  const end = candles.length - 1 - wing;
  const highs: number[] = [];
  for (let i = start; i <= end; i++) {
    let ok = true;
    for (let j = 1; j <= wing; j++) {
      if (candles[i].high < candles[i - j].high || candles[i].high < candles[i + j].high) {
        ok = false;
        break;
      }
    }
    if (ok) highs.push(candles[i].high);
  }
  return highs;
}

function countZoneTouches(levels: number[], zone: number, tol: number): number {
  let count = 0;
  for (const lvl of levels) {
    if (Math.abs(lvl - zone) <= tol) count++;
  }
  return count;
}

/**
 * 10 Pro Gold strategies (strictly non-repainting; reads only closed candles).
 */
export function evaluateProStrategies(
  ctx: ProStrategyContext,
  enabled: Set<GoldStrategyId>
): ExtraCandidate[] {
  const { candles, atr, adx, ema200, rsi, volRatio, buyPressure, sellPressure, pdh, pdl } = ctx;
  const n = candles.length;
  if (n < 60 || atr <= 0) return [];

  const last = candles[n - 1];
  const prev = candles[n - 2];
  const prev2 = candles[n - 3];
  const out: ExtraCandidate[] = [];

  const range = Math.max(0.01, last.high - last.low);
  const body = Math.abs(last.close - last.open);
  const lowerWick = Math.min(last.open, last.close) - last.low;
  const upperWick = last.high - Math.max(last.open, last.close);

  const swingLows = findSwingLows(candles, 90, 2);
  const swingHighs = findSwingHighs(candles, 90, 2);
  const allSupports = [...swingLows, ...(ctx.htfSupports || []), ...(pdl ? [pdl] : [])];
  const allResistances = [...swingHighs, ...(ctx.htfResistances || []), ...(pdh ? [pdh] : [])];

  // 1. Multi-Touch S/R Bounce
  if (enabled.has("SR_BOUNCE_ZONE")) {
    const tol = Math.max(0.5, atr * 0.45);
    const nearSup = allSupports.find(
      (s) => Math.abs(last.low - s) <= tol && last.close > s && last.close > last.open
    );
    const nearRes = allResistances.find(
      (r) => Math.abs(last.high - r) <= tol && last.close < r && last.close < last.open
    );
    if (nearSup !== undefined && countZoneTouches(allSupports, nearSup, tol * 1.4) >= 2 && buyPressure >= 0.56) {
      out.push({
        id: "SR_BOUNCE_ZONE",
        label: "Multi-Touch S/R Bounce",
        side: "BUY",
        confidence: 74 + (last.close >= ema200 ? 6 : 0) + (volRatio >= 1.1 ? 4 : 0),
        reason: `Multi-touch Support bounce at $${nearSup.toFixed(2)} (${(buyPressure * 100).toFixed(0)}% buy flow)`,
        isTrend: false,
        isMeanRevert: true,
        allowChop: true,
        slMult: 1.35,
      });
    } else if (nearRes !== undefined && countZoneTouches(allResistances, nearRes, tol * 1.4) >= 2 && sellPressure >= 0.56) {
      out.push({
        id: "SR_BOUNCE_ZONE",
        label: "Multi-Touch S/R Bounce",
        side: "SELL",
        confidence: 74 + (last.close <= ema200 ? 6 : 0) + (volRatio >= 1.1 ? 4 : 0),
        reason: `Multi-touch Resistance rejection at $${nearRes.toFixed(2)} (${(sellPressure * 100).toFixed(0)}% sell flow)`,
        isTrend: false,
        isMeanRevert: true,
        allowChop: true,
        slMult: 1.35,
      });
    }
  }

  // 2. Supply & Demand Order Block (OB) Retest
  if (enabled.has("ORDER_BLOCK_RETEST")) {
    let bullOb: GoldCandle | null = null;
    let bearOb: GoldCandle | null = null;
    for (let i = n - 4; i >= Math.max(2, n - 45); i--) {
      const ob = candles[i];
      const disp = candles[i + 1];
      if (!bullOb && ob.close < ob.open && disp.close - disp.open >= atr * 1.35) {
        let invalidated = false;
        for (let k = i + 2; k <= n - 2; k++) {
          if (candles[k].close < ob.low) {
            invalidated = true;
            break;
          }
        }
        if (!invalidated) bullOb = ob;
      }
      if (!bearOb && ob.close > ob.open && disp.open - disp.close >= atr * 1.35) {
        let invalidated = false;
        for (let k = i + 2; k <= n - 2; k++) {
          if (candles[k].close > ob.high) {
            invalidated = true;
            break;
          }
        }
        if (!invalidated) bearOb = ob;
      }
      if (bullOb && bearOb) break;
    }

    if (
      bullOb &&
      last.low <= bullOb.high &&
      last.close >= bullOb.low &&
      last.close > last.open &&
      buyPressure >= 0.55
    ) {
      out.push({
        id: "ORDER_BLOCK_RETEST",
        label: "Supply/Demand Order Block",
        side: "BUY",
        confidence: 75 + (last.close >= ema200 ? 7 : 0),
        reason: `Bullish Order Block retest ($${bullOb.low.toFixed(2)}–$${bullOb.high.toFixed(2)})`,
        isTrend: true,
        isMeanRevert: false,
        allowChop: true,
        slMult: 1.4,
      });
    } else if (
      bearOb &&
      last.high >= bearOb.low &&
      last.close <= bearOb.high &&
      last.close < last.open &&
      sellPressure >= 0.55
    ) {
      out.push({
        id: "ORDER_BLOCK_RETEST",
        label: "Supply/Demand Order Block",
        side: "SELL",
        confidence: 75 + (last.close <= ema200 ? 7 : 0),
        reason: `Bearish Order Block retest ($${bearOb.low.toFixed(2)}–$${bearOb.high.toFixed(2)})`,
        isTrend: true,
        isMeanRevert: false,
        allowChop: true,
        slMult: 1.4,
      });
    }
  }

  // 3. Weekly High/Low (7-day rolling) Sweep & Reversal
  if (enabled.has("WEEKLY_HL_SWEEP")) {
    const weekAgoSec = last.time - 7 * 86400;
    const priorWeek = candles.slice(0, -1).filter((c) => c.time >= weekAgoSec && c.time < last.time - 86400);
    if (priorWeek.length >= 20) {
      const pwh = Math.max(...priorWeek.map((c) => c.high));
      const pwl = Math.min(...priorWeek.map((c) => c.low));
      if (last.low < pwl && last.close > pwl && lowerWick >= range * 0.42 && buyPressure >= 0.55) {
        out.push({
          id: "WEEKLY_HL_SWEEP",
          label: "Weekly High/Low Sweep",
          side: "BUY",
          confidence: 77 + (volRatio >= 1.2 ? 5 : 0),
          reason: `Swept Weekly Low $${pwl.toFixed(2)} and reclaimed inside`,
          isTrend: false,
          isMeanRevert: true,
          allowChop: true,
          slMult: 1.5,
        });
      } else if (last.high > pwh && last.close < pwh && upperWick >= range * 0.42 && sellPressure >= 0.55) {
        out.push({
          id: "WEEKLY_HL_SWEEP",
          label: "Weekly High/Low Sweep",
          side: "SELL",
          confidence: 77 + (volRatio >= 1.2 ? 5 : 0),
          reason: `Swept Weekly High $${pwh.toFixed(2)} and rejected inside`,
          isTrend: false,
          isMeanRevert: true,
          allowChop: true,
          slMult: 1.5,
        });
      }
    }
  }

  // 4. Double Top / Double Bottom (M / W) + Neckline Break
  if (enabled.has("DOUBLE_TOP_BOTTOM") && swingLows.length >= 2 && swingHighs.length >= 2) {
    const l1 = swingLows[swingLows.length - 2];
    const l2 = swingLows[swingLows.length - 1];
    const h1 = swingHighs[swingHighs.length - 2];
    const h2 = swingHighs[swingHighs.length - 1];
    const necklineHigh = swingHighs[swingHighs.length - 1];
    const necklineLow = swingLows[swingLows.length - 1];

    if (
      Math.abs(l1 - l2) <= atr * 0.75 &&
      last.close > necklineHigh &&
      prev.close <= necklineHigh &&
      buyPressure >= 0.58
    ) {
      out.push({
        id: "DOUBLE_TOP_BOTTOM",
        label: "Double Top / Bottom (M/W)",
        side: "BUY",
        confidence: 76 + (volRatio >= 1.2 ? 5 : 0),
        reason: `W-Bottom neckline break above $${necklineHigh.toFixed(2)}`,
        isTrend: true,
        isMeanRevert: false,
        allowChop: false,
        slMult: 1.5,
      });
    } else if (
      Math.abs(h1 - h2) <= atr * 0.75 &&
      last.close < necklineLow &&
      prev.close >= necklineLow &&
      sellPressure >= 0.58
    ) {
      out.push({
        id: "DOUBLE_TOP_BOTTOM",
        label: "Double Top / Bottom (M/W)",
        side: "SELL",
        confidence: 76 + (volRatio >= 1.2 ? 5 : 0),
        reason: `M-Top neckline break below $${necklineLow.toFixed(2)}`,
        isTrend: true,
        isMeanRevert: false,
        allowChop: false,
        slMult: 1.5,
      });
    }
  }

  // 5. Dynamic Trendline Break & Retest
  if (enabled.has("TRENDLINE_BREAK_RETEST") && swingHighs.length >= 2 && swingLows.length >= 2) {
    const recentHigh = Math.max(...candles.slice(-15, -1).map((c) => c.high));
    const recentLow = Math.min(...candles.slice(-15, -1).map((c) => c.low));
    const downTrendline = swingHighs[swingHighs.length - 1] < swingHighs[swingHighs.length - 2];
    const upTrendline = swingLows[swingLows.length - 1] > swingLows[swingLows.length - 2];

    if (downTrendline && last.close > swingHighs[swingHighs.length - 1] && prev.close <= swingHighs[swingHighs.length - 1] && last.close > prev2.high && buyPressure >= 0.58) {
      out.push({
        id: "TRENDLINE_BREAK_RETEST",
        label: "Trendline Break & Retest",
        side: "BUY",
        confidence: 73 + (volRatio >= 1.2 ? 5 : 0),
        reason: `Descending trendline break above $${swingHighs[swingHighs.length - 1].toFixed(2)}`,
        isTrend: true,
        isMeanRevert: false,
        allowChop: false,
        slMult: 1.45,
      });
    } else if (upTrendline && last.close < swingLows[swingLows.length - 1] && prev.close >= swingLows[swingLows.length - 1] && last.close < prev2.low && sellPressure >= 0.58) {
      out.push({
        id: "TRENDLINE_BREAK_RETEST",
        label: "Trendline Break & Retest",
        side: "SELL",
        confidence: 73 + (volRatio >= 1.2 ? 5 : 0),
        reason: `Ascending trendline break below $${swingLows[swingLows.length - 1].toFixed(2)}`,
        isTrend: true,
        isMeanRevert: false,
        allowChop: false,
        slMult: 1.45,
      });
    } else if (last.close > recentHigh && prev.close <= recentHigh && adx >= 20 && buyPressure >= 0.62) {
      out.push({
        id: "TRENDLINE_BREAK_RETEST",
        label: "Trendline Break & Retest",
        side: "BUY",
        confidence: 72,
        reason: `15-bar structure breakout above $${recentHigh.toFixed(2)}`,
        isTrend: true,
        isMeanRevert: false,
        allowChop: false,
        slMult: 1.45,
      });
    } else if (last.close < recentLow && prev.close >= recentLow && adx >= 20 && sellPressure >= 0.62) {
      out.push({
        id: "TRENDLINE_BREAK_RETEST",
        label: "Trendline Break & Retest",
        side: "SELL",
        confidence: 72,
        reason: `15-bar structure breakdown below $${recentLow.toFixed(2)}`,
        isTrend: true,
        isMeanRevert: false,
        allowChop: false,
        slMult: 1.45,
      });
    }
  }

  // 6. Pin Bar / Hammer / Shooting Star at S/R
  if (enabled.has("PINBAR_AT_SR")) {
    const tol = Math.max(0.6, atr * 0.5);
    const isBullPin = lowerWick >= range * 0.58 && body <= range * 0.3 && last.close >= last.low + range * 0.6;
    const isBearPin = upperWick >= range * 0.58 && body <= range * 0.3 && last.close <= last.high - range * 0.6;
    const atSup = allSupports.some((s) => Math.abs(last.low - s) <= tol);
    const atRes = allResistances.some((r) => Math.abs(last.high - r) <= tol);

    if (isBullPin && atSup && buyPressure >= 0.52) {
      out.push({
        id: "PINBAR_AT_SR",
        label: "Pin Bar / Hammer at S/R",
        side: "BUY",
        confidence: 75 + (rsi <= 42 ? 5 : 0),
        reason: `Bullish Pin Bar (${((lowerWick / range) * 100).toFixed(0)}% lower wick) at Support`,
        isTrend: false,
        isMeanRevert: true,
        allowChop: true,
        slMult: 1.3,
      });
    } else if (isBearPin && atRes && sellPressure >= 0.52) {
      out.push({
        id: "PINBAR_AT_SR",
        label: "Pin Bar / Hammer at S/R",
        side: "SELL",
        confidence: 75 + (rsi >= 58 ? 5 : 0),
        reason: `Bearish Shooting Star (${((upperWick / range) * 100).toFixed(0)}% upper wick) at Resistance`,
        isTrend: false,
        isMeanRevert: true,
        allowChop: true,
        slMult: 1.3,
      });
    }
  }

  // 7. Inside Bar Compression Breakout
  if (enabled.has("INSIDE_BAR_BREAKOUT")) {
    const isInsidePrev = prev.high < prev2.high && prev.low > prev2.low;
    if (isInsidePrev && volRatio >= 1.15) {
      if (last.close > prev2.high && buyPressure >= 0.58) {
        out.push({
          id: "INSIDE_BAR_BREAKOUT",
          label: "Inside Bar Compression Break",
          side: "BUY",
          confidence: 74 + (last.close >= ema200 ? 5 : 0),
          reason: `Inside-bar upward breakout above $${prev2.high.toFixed(2)} (${volRatio.toFixed(2)}x vol)`,
          isTrend: true,
          isMeanRevert: false,
          allowChop: false,
          slMult: 1.35,
        });
      } else if (last.close < prev2.low && sellPressure >= 0.58) {
        out.push({
          id: "INSIDE_BAR_BREAKOUT",
          label: "Inside Bar Compression Break",
          side: "SELL",
          confidence: 74 + (last.close <= ema200 ? 5 : 0),
          reason: `Inside-bar downward breakout below $${prev2.low.toFixed(2)} (${volRatio.toFixed(2)}x vol)`,
          isTrend: true,
          isMeanRevert: false,
          allowChop: false,
          slMult: 1.35,
        });
      }
    }
  }

  // 8. Psychological Round-Number ($25 / $50 / $100) Sweep & Reclaim
  if (enabled.has("ROUND_NUMBER_SWEEP")) {
    const nearest25 = Math.round(last.close / 25) * 25;
    if (last.low < nearest25 && last.close > nearest25 && lowerWick >= atr * 0.35 && buyPressure >= 0.56) {
      out.push({
        id: "ROUND_NUMBER_SWEEP",
        label: "Round Number ($25/$50) Sweep",
        side: "BUY",
        confidence: 73 + (nearest25 % 50 === 0 ? 5 : 0),
        reason: `Liquidity sweep below $${nearest25} round number & bullish reclaim`,
        isTrend: false,
        isMeanRevert: true,
        allowChop: true,
        slMult: 1.35,
      });
    } else if (last.high > nearest25 && last.close < nearest25 && upperWick >= atr * 0.35 && sellPressure >= 0.56) {
      out.push({
        id: "ROUND_NUMBER_SWEEP",
        label: "Round Number ($25/$50) Sweep",
        side: "SELL",
        confidence: 73 + (nearest25 % 50 === 0 ? 5 : 0),
        reason: `Liquidity sweep above $${nearest25} round number & bearish rejection`,
        isTrend: false,
        isMeanRevert: true,
        allowChop: true,
        slMult: 1.35,
      });
    }
  }

  // 9. London Gold Fix (10:30 & 15:00 UTC) Volatility Reversal
  if (enabled.has("LONDON_FIX_REVERSAL")) {
    const d = new Date(last.time * 1000);
    const utcMin = d.getUTCHours() * 60 + d.getUTCMinutes();
    const nearFix =
      (utcMin >= 620 && utcMin <= 655) || // 10:20 - 10:55 UTC (AM Fix)
      (utcMin >= 890 && utcMin <= 925);   // 14:50 - 15:25 UTC (PM Fix)
    if (nearFix && volRatio >= 1.25) {
      if (lowerWick >= range * 0.45 && last.close > last.open && buyPressure >= 0.56) {
        out.push({
          id: "LONDON_FIX_REVERSAL",
          label: "London Gold Fix Reversal",
          side: "BUY",
          confidence: 75,
          reason: `London Fix liquidity spike bullish reversal (${volRatio.toFixed(2)}x vol)`,
          isTrend: false,
          isMeanRevert: true,
          allowChop: true,
          slMult: 1.4,
        });
      } else if (upperWick >= range * 0.45 && last.close < last.open && sellPressure >= 0.56) {
        out.push({
          id: "LONDON_FIX_REVERSAL",
          label: "London Gold Fix Reversal",
          side: "SELL",
          confidence: 75,
          reason: `London Fix liquidity spike bearish reversal (${volRatio.toFixed(2)}x vol)`,
          isTrend: false,
          isMeanRevert: true,
          allowChop: true,
          slMult: 1.4,
        });
      }
    }
  }

  // 10. USD / Macro Inverse Confluence Trigger
  if (enabled.has("DXY_INVERSE_CONFLUENCE")) {
    const macro = ctx.sentimentScore ?? 0;
    if (macro >= 1.0 && last.close > ema200 && last.close > prev.high && adx >= 18 && buyPressure >= 0.58) {
      out.push({
        id: "DXY_INVERSE_CONFLUENCE",
        label: "USD/Macro Inverse Confluence",
        side: "BUY",
        confidence: 74 + Math.min(8, Math.round(macro * 2)),
        reason: `Macro/USD bullish Gold alignment (+${macro.toFixed(1)}) + structure break`,
        isTrend: true,
        isMeanRevert: false,
        allowChop: false,
        slMult: 1.5,
      });
    } else if (macro <= -1.0 && last.close < ema200 && last.close < prev.low && adx >= 18 && sellPressure >= 0.58) {
      out.push({
        id: "DXY_INVERSE_CONFLUENCE",
        label: "USD/Macro Inverse Confluence",
        side: "SELL",
        confidence: 74 + Math.min(8, Math.round(Math.abs(macro) * 2)),
        reason: `Macro/USD bearish Gold alignment (${macro.toFixed(1)}) + structure break`,
        isTrend: true,
        isMeanRevert: false,
        allowChop: false,
        slMult: 1.5,
      });
    }
  }

  // 11. NR7 Compression Breakout (15m 5-yr verified: 59% WR, PF 1.22, DD $29)
  if (enabled.has("NR7_BREAKOUT") && n >= 10 && volRatio >= 1.3) {
    const prevRng = prev.high - prev.low;
    let isNr7 = prevRng > 0;
    for (let j = n - 8; j < n - 2; j++) {
      if (candles[j].high - candles[j].low <= prevRng) {
        isNr7 = false;
        break;
      }
    }
    if (isNr7) {
      if (last.close > prev.high && last.close > last.open && last.close > ema200 && buyPressure >= 0.54) {
        out.push({
          id: "NR7_BREAKOUT",
          label: "NR7 Compression Breakout",
          side: "BUY",
          confidence: 80,
          reason: `NR7 compression breakout > $${prev.high.toFixed(2)} (${volRatio.toFixed(2)}x vol)`,
          isTrend: true,
          isMeanRevert: false,
          allowChop: true,
          slMult: 1.45,
        });
      } else if (last.close < prev.low && last.close < last.open && last.close < ema200 && sellPressure >= 0.54) {
        out.push({
          id: "NR7_BREAKOUT",
          label: "NR7 Compression Breakout",
          side: "SELL",
          confidence: 80,
          reason: `NR7 compression breakdown < $${prev.low.toFixed(2)} (${volRatio.toFixed(2)}x vol)`,
          isTrend: true,
          isMeanRevert: false,
          allowChop: true,
          slMult: 1.45,
        });
      }
    }
  }

  // 12. EMA 9/20 Momentum Cross (1h 5-yr verified: PF 1.65, DD $25)
  if (enabled.has("EMA9_20_CROSS") && n >= 55 && adx >= 22) {
    const calcSimpleEma = (len: number, sliceEnd: number) => {
      const k = 2 / (len + 1);
      let e = candles[0].close;
      for (let j = 1; j < sliceEnd; j++) e = candles[j].close * k + e * (1 - k);
      return e;
    };
    const e9Cur = calcSimpleEma(9, n);
    const e9Prev = calcSimpleEma(9, n - 1);
    const e20Cur = calcSimpleEma(20, n);
    const e20Prev = calcSimpleEma(20, n - 1);
    const e50Cur = calcSimpleEma(50, n);
    if (e9Prev <= e20Prev && e9Cur > e20Cur && last.close > e50Cur && last.close > last.open) {
      out.push({
        id: "EMA9_20_CROSS",
        label: "EMA 9/20 Momentum Cross",
        side: "BUY",
        confidence: 79,
        reason: `EMA9 crossed above EMA20 above EMA50 (ADX ${adx.toFixed(1)})`,
        isTrend: true,
        isMeanRevert: false,
        allowChop: false,
        slMult: 1.5,
      });
    } else if (e9Prev >= e20Prev && e9Cur < e20Cur && last.close < e50Cur && last.close < last.open) {
      out.push({
        id: "EMA9_20_CROSS",
        label: "EMA 9/20 Momentum Cross",
        side: "SELL",
        confidence: 79,
        reason: `EMA9 crossed below EMA20 below EMA50 (ADX ${adx.toFixed(1)})`,
        isTrend: true,
        isMeanRevert: false,
        allowChop: false,
        slMult: 1.5,
      });
    }
  }

  // 13. UT Bot + EMA200 + ADX (ported from ut_bot_ema_adx.mq5, closed-bar non-repainting)
  if (enabled.has("UT_BOT_EMA_ADX") && n >= 60 && adx >= 20) {
    const keyMult = 1.5;
    const nLoss = keyMult * atr;
    let trail = candles[0].close;
    let trailPrev = trail;
    for (let j = 1; j < n; j++) {
      trailPrev = trail;
      const c = candles[j].close;
      const cp = candles[j - 1].close;
      if (c > trail && cp > trail) trail = Math.max(trail, c - nLoss);
      else if (c < trail && cp < trail) trail = Math.min(trail, c + nLoss);
      else if (c > trail) trail = c - nLoss;
      else trail = c + nLoss;
    }
    if (prev.close <= trailPrev && last.close > trail && last.close > ema200) {
      out.push({
        id: "UT_BOT_EMA_ADX",
        label: "UT Bot + EMA200 + ADX",
        side: "BUY",
        confidence: 78,
        reason: `UT Bot bullish flip > $${trail.toFixed(2)} above EMA200 (ADX ${adx.toFixed(1)})`,
        isTrend: true,
        isMeanRevert: false,
        allowChop: false,
        slMult: 1.5,
      });
    } else if (prev.close >= trailPrev && last.close < trail && last.close < ema200) {
      out.push({
        id: "UT_BOT_EMA_ADX",
        label: "UT Bot + EMA200 + ADX",
        side: "SELL",
        confidence: 78,
        reason: `UT Bot bearish flip < $${trail.toFixed(2)} below EMA200 (ADX ${adx.toFixed(1)})`,
        isTrend: true,
        isMeanRevert: false,
        allowChop: false,
        slMult: 1.5,
      });
    }
  }

  // 14. MACD Regime Pullback (ported from arrow_macd_pullback.mq5, closed-bar non-repainting)
  if (enabled.has("MACD_PULLBACK_PRO") && n >= 80) {
    const emaSeries = (len: number) => {
      const k = 2 / (len + 1);
      const arr = new Array<number>(n);
      arr[0] = candles[0].close;
      for (let j = 1; j < n; j++) arr[j] = candles[j].close * k + arr[j - 1] * (1 - k);
      return arr;
    };
    const emaArr = (vals: number[], len: number) => {
      const k = 2 / (len + 1);
      const arr = new Array<number>(vals.length);
      arr[0] = vals[0];
      for (let j = 1; j < vals.length; j++) arr[j] = vals[j] * k + arr[j - 1] * (1 - k);
      return arr;
    };
    const e12 = emaSeries(12);
    const e26 = emaSeries(26);
    const e24 = emaSeries(24);
    const e52 = emaSeries(52);
    const fastMacd = e12.map((v, j) => v - e26[j]);
    const fastSig = emaArr(fastMacd, 9);
    const slowMacd = e24.map((v, j) => v - e52[j]);
    const sm = slowMacd[n - 1];
    const fm = fastMacd[n - 1];
    const fs = fastSig[n - 1];
    const fmPrev = fastMacd[n - 2];
    const fsPrev = fastSig[n - 2];
    const dippedNeg = fastMacd.slice(Math.max(0, n - 12), n - 1).some((v) => v < 0);
    const poppedPos = fastMacd.slice(Math.max(0, n - 12), n - 1).some((v) => v > 0);
    if (sm > 0 && dippedNeg && fmPrev <= fsPrev && fm > fs && last.close > ema200 && buyPressure >= 0.54) {
      out.push({
        id: "MACD_PULLBACK_PRO",
        label: "MACD Regime Pullback",
        side: "BUY",
        confidence: 77,
        reason: `Slow MACD bullish regime + Fast MACD pullback cross up`,
        isTrend: true,
        isMeanRevert: false,
        allowChop: false,
        slMult: 1.5,
      });
    } else if (sm < 0 && poppedPos && fmPrev >= fsPrev && fm < fs && last.close < ema200 && sellPressure >= 0.54) {
      out.push({
        id: "MACD_PULLBACK_PRO",
        label: "MACD Regime Pullback",
        side: "SELL",
        confidence: 77,
        reason: `Slow MACD bearish regime + Fast MACD pullback cross down`,
        isTrend: true,
        isMeanRevert: false,
        allowChop: false,
        slMult: 1.5,
      });
    }
  }

  // 15. Structural Swing Migration (ported from Structural_Swing_Migration_BUY_v1_01.mq5 + symmetric SELL)
  // Forensic-tuned: London/NY sessions only (07-21 UTC), ADX >= 22, volRatio >= 1.1 to eliminate Asian chop losses.
  if (enabled.has("SWING_MIGRATION") && n >= 60 && adx >= 22 && volRatio >= 1.1) {
    const hr = new Date(last.time * 1000).getUTCHours();
    if (hr >= 7 && hr < 21) {
      const wing = 4;
      const highsIdx: number[] = [];
      const lowsIdx: number[] = [];
      const startIdx = Math.max(wing, n - 45);
      for (let j = startIdx; j <= n - 1 - wing; j++) {
        let isH = true;
        let isL = true;
        for (let q = j - wing; q <= j + wing; q++) {
          if (q === j) continue;
          if (candles[j].high <= candles[q].high) isH = false;
          if (candles[j].low >= candles[q].low) isL = false;
        }
        if (isH) highsIdx.push(j);
        if (isL) lowsIdx.push(j);
      }
      if (highsIdx.length >= 2 && lowsIdx.length >= 2) {
        const hp = candles[highsIdx[highsIdx.length - 2]].high;
        const hn = candles[highsIdx[highsIdx.length - 1]].high;
        const lp = candles[lowsIdx[lowsIdx.length - 2]].low;
        const ln = candles[lowsIdx[lowsIdx.length - 1]].low;
        const mig = 0.25 * atr;
        const bullCloseLoc = range > 0 ? (last.close - last.low) / range : 0.5;
        const bearCloseLoc = range > 0 ? (last.high - last.close) / range : 0.5;
        if (hn - hp >= mig && ln - lp >= mig && last.close > last.open && bullCloseLoc >= 0.7 && last.close > ema200) {
          out.push({
            id: "SWING_MIGRATION",
            label: "Structural Swing Migration",
            side: "BUY",
            confidence: 80,
            reason: `London/NY Bullish swing migration (HH +$${(hn - hp).toFixed(1)}, HL +$${(ln - lp).toFixed(1)}, ADX ${adx.toFixed(0)})`,
            isTrend: true,
            isMeanRevert: false,
            allowChop: false,
            slMult: 1.5,
          });
        } else if (hp - hn >= mig && lp - ln >= mig && last.close < last.open && bearCloseLoc >= 0.7 && last.close < ema200) {
          out.push({
            id: "SWING_MIGRATION",
            label: "Structural Swing Migration",
            side: "SELL",
            confidence: 80,
            reason: `London/NY Bearish swing migration (LH -$${(hp - hn).toFixed(1)}, LL -$${(lp - ln).toFixed(1)}, ADX ${adx.toFixed(0)})`,
            isTrend: true,
            isMeanRevert: false,
            allowChop: false,
            slMult: 1.5,
          });
        }
      }
    }
  }

  // 17. Overnight Range Breakout (ported from Gold Breakout 15M [WillyAlgoTrader], closed-bar non-repainting)
  if (enabled.has("OVERNIGHT_RANGE_BREAK") && n >= 40) {
    const lastDt = new Date(last.time * 1000);
    const dayKey = `${lastDt.getUTCFullYear()}-${lastDt.getUTCMonth()}-${lastDt.getUTCDate()}`;
    const hr = lastDt.getUTCHours();
    if (hr >= 7 && hr < 20) {
      let rHigh = -Infinity;
      let rLow = Infinity;
      let rCount = 0;
      for (let j = Math.max(0, n - 120); j < n - 1; j++) {
        const dt = new Date(candles[j].time * 1000);
        const dk = `${dt.getUTCFullYear()}-${dt.getUTCMonth()}-${dt.getUTCDate()}`;
        const h = dt.getUTCHours();
        if (dk === dayKey && h >= 0 && h < 7) {
          if (candles[j].high > rHigh) rHigh = candles[j].high;
          if (candles[j].low < rLow) rLow = candles[j].low;
          rCount++;
        }
      }
      if (rCount >= 4 && Number.isFinite(rHigh) && Number.isFinite(rLow) && rHigh > rLow) {
        if (prev.close <= rHigh && last.close > rHigh && buyPressure >= 0.54) {
          out.push({
            id: "OVERNIGHT_RANGE_BREAK",
            label: "Overnight Range Breakout",
            side: "BUY",
            confidence: 78,
            reason: `Overnight range (00-07 UTC) breakout > $${rHigh.toFixed(2)}`,
            isTrend: true,
            isMeanRevert: false,
            allowChop: true,
            slMult: 1.6,
          });
        } else if (prev.close >= rLow && last.close < rLow && sellPressure >= 0.54) {
          out.push({
            id: "OVERNIGHT_RANGE_BREAK",
            label: "Overnight Range Breakout",
            side: "SELL",
            confidence: 78,
            reason: `Overnight range (00-07 UTC) breakdown < $${rLow.toFixed(2)}`,
            isTrend: true,
            isMeanRevert: false,
            allowChop: true,
            slMult: 1.6,
          });
        }
      }
    }
  }

  // 17. Golden Swap (Non-Repainting closed-bar port of indicator 2.txt - Zeiierman)
  if (enabled.has("GOLDEN_SWAP") && n >= 10) {
    const c2 = candles[n - 3];
    const c1 = candles[n - 2];
    const bullSwap =
      c2.close > c2.open &&
      c1.close > c2.close &&
      c1.close > c1.open &&
      last.low < Math.max(c2.close, c2.open) &&
      last.close > last.open &&
      buyPressure >= 0.56 &&
      last.close > ema200;
    const bearSwap =
      c2.close < c2.open &&
      c1.close < c2.close &&
      c1.close < c1.open &&
      last.high > Math.min(c2.close, c2.open) &&
      last.close < last.open &&
      sellPressure >= 0.56 &&
      last.close < ema200;
    if (bullSwap) {
      out.push({
        id: "GOLDEN_SWAP",
        label: "Golden Swap (Non-Repaint)",
        side: "BUY",
        confidence: 78,
        reason: `Non-repaint Golden Swap sweep & bullish reclaim (${volRatio.toFixed(2)}x vol)`,
        isTrend: true,
        isMeanRevert: false,
        allowChop: false,
        slMult: 1.45,
      });
    } else if (bearSwap) {
      out.push({
        id: "GOLDEN_SWAP",
        label: "Golden Swap (Non-Repaint)",
        side: "SELL",
        confidence: 78,
        reason: `Non-repaint Golden Swap sweep & bearish rejection (${volRatio.toFixed(2)}x vol)`,
        isTrend: true,
        isMeanRevert: false,
        allowChop: false,
        slMult: 1.45,
      });
    }
  }

  // 18. Confirmed Pivot Volatility Break (non-repainting port of ZZVolatility.mq5)
  if (enabled.has("ZZ_VOLATILITY_CONFIRMED") && n >= 30 && range >= atr * 1.35) {
    const lows = findSwingLows(candles, 35, 2);
    const highs = findSwingHighs(candles, 35, 2);
    const lastHigh = highs.length ? highs[highs.length - 1] : 0;
    const lastLow = lows.length ? lows[lows.length - 1] : 0;
    if (lastHigh > 0 && prev.close <= lastHigh && last.close > lastHigh && last.close > ema200 && buyPressure >= 0.58) {
      out.push({
        id: "ZZ_VOLATILITY_CONFIRMED",
        label: "Confirmed Pivot Vol Break",
        side: "BUY",
        confidence: 77,
        reason: `Confirmed pivot high break > $${lastHigh.toFixed(2)} (${(range / atr).toFixed(2)}x ATR)`,
        isTrend: true,
        isMeanRevert: false,
        allowChop: false,
        slMult: 1.5,
      });
    } else if (lastLow > 0 && prev.close >= lastLow && last.close < lastLow && last.close < ema200 && sellPressure >= 0.58) {
      out.push({
        id: "ZZ_VOLATILITY_CONFIRMED",
        label: "Confirmed Pivot Vol Break",
        side: "SELL",
        confidence: 77,
        reason: `Confirmed pivot low break < $${lastLow.toFixed(2)} (${(range / atr).toFixed(2)}x ATR)`,
        isTrend: true,
        isMeanRevert: false,
        allowChop: false,
        slMult: 1.5,
      });
    }
  }

  // 20. PA Pinbar/Engulfing Trend (closed-bar port of Daily_Price_Action_EA.mq5)
  if (enabled.has("DAILY_PA_EA") && n >= 60 && adx >= 20) {
    const bullPin = lowerWick >= range * 0.58 && body <= range * 0.3 && last.close > last.open;
    const bearPin = upperWick >= range * 0.58 && body <= range * 0.3 && last.close < last.open;
    const bullEng = prev.close < prev.open && last.close > last.open && last.close > prev.open && last.open <= prev.close;
    const bearEng = prev.close > prev.open && last.close < last.open && last.close < prev.open && last.open >= prev.close;
    if ((bullPin || bullEng) && last.close > ema200 && buyPressure >= 0.56) {
      out.push({
        id: "DAILY_PA_EA",
        label: "PA Pinbar/Engulfing Trend",
        side: "BUY",
        confidence: 77,
        reason: `Trend-aligned ${bullPin ? "Bullish Pinbar" : "Bullish Engulfing"} (ADX ${adx.toFixed(0)})`,
        isTrend: true,
        isMeanRevert: false,
        allowChop: false,
        slMult: 1.45,
      });
    } else if ((bearPin || bearEng) && last.close < ema200 && sellPressure >= 0.56) {
      out.push({
        id: "DAILY_PA_EA",
        label: "PA Pinbar/Engulfing Trend",
        side: "SELL",
        confidence: 77,
        reason: `Trend-aligned ${bearPin ? "Bearish Pinbar" : "Bearish Engulfing"} (ADX ${adx.toFixed(0)})`,
        isTrend: true,
        isMeanRevert: false,
        allowChop: false,
        slMult: 1.45,
      });
    }
  }

  return out;
}

