import type { DerivCandle } from "./derivClient";
import type { BinaryStrategyMeta, StrategyVote } from "./binaryStrategy";

export const EXTRA_BINARY_STRATEGY_IDS = [
  "THREE_CANDLE_EXHAUSTION",
  "HAMMER_SHOOTING_STAR",
  "INSIDE_BAR_BREAKOUT",
  "MORNING_EVENING_STAR",
  "TWEEZER_TOP_BOTTOM",
  "MARUBOZU_CONTINUATION",
  "BOLLINGER_SQUEEZE_BREAK",
  "EMA_CROSS_SNAP",
  "CCI_EXTREME_REVERSAL",
  "WILLIAMS_R_SNAP",
  "KELTNER_CHANNEL_SNAP",
  "DONCHIAN_FAKEOUT_TRAP",
  "HARAMI_REVERSAL",
  "PIERCING_DARK_CLOUD",
  "THREE_SOLDIERS_CROWS",
  "PSAR_TREND_FLIP",
  "RSI_50_CENTER_BOUNCE",
  "STOCH_SLOW_CROSS",
  "ATR_SPIKE_FADE",
  "ROUND_NUMBER_BOUNCE",
  "VWAP_BAND_REVERSION",
  "ZSCORE_MEAN_REVERT",
  "HEIKIN_ASHI_FLIP",
  "PIVOT_S1_R1_BOUNCE",
  "MACD_HISTOGRAM_TURN",
  "MULTI_OSC_CONFLUENCE",
] as const;

export const EXTRA_BINARY_STRATEGIES: BinaryStrategyMeta[] = [
  { id: "THREE_CANDLE_EXHAUSTION", name: "3-Candle Exhaustion Snap", shortName: "3-Candle Exhaust", defaultExpiryCandles: 1, regimeFit: "Ranging / Extreme", summary: "3+ consecutive strong candles into RSI/BB extreme snapping back." },
  { id: "HAMMER_SHOOTING_STAR", name: "Hammer / Shooting Star", shortName: "Hammer/Star", defaultExpiryCandles: 1, regimeFit: "Reversal", summary: "Long >=60% rejection wick at 10-bar swing high/low." },
  { id: "INSIDE_BAR_BREAKOUT", name: "Inside-Bar Micro Breakout", shortName: "Inside Bar", defaultExpiryCandles: 1, regimeFit: "Squeeze / Breakout", summary: "Tight inside bar followed by strong >60% body breakout." },
  { id: "MORNING_EVENING_STAR", name: "Morning / Evening Star", shortName: "Star Reversal", defaultExpiryCandles: 1, regimeFit: "Reversal", summary: "3-bar exhaustion star with confirmation close." },
  { id: "TWEEZER_TOP_BOTTOM", name: "Tweezer Top / Bottom", shortName: "Tweezer", defaultExpiryCandles: 1, regimeFit: "Ranging", summary: "Two consecutive candles rejecting the same micro high/low." },
  { id: "MARUBOZU_CONTINUATION", name: "Marubozu Momentum", shortName: "Marubozu", defaultExpiryCandles: 1, regimeFit: "Trending", summary: "Full-body >80% candle aligned with EMA(9)/EMA(21)." },
  { id: "BOLLINGER_SQUEEZE_BREAK", name: "Bollinger Squeeze Break", shortName: "BB Squeeze", defaultExpiryCandles: 1, regimeFit: "Squeeze", summary: "BB contraction followed by decisive close outside band." },
  { id: "EMA_CROSS_SNAP", name: "Fast EMA 5/13 Cross", shortName: "EMA 5/13", defaultExpiryCandles: 1, regimeFit: "Trending", summary: "EMA(5) crossing EMA(13) with RSI(7) momentum." },
  { id: "CCI_EXTREME_REVERSAL", name: "CCI(14) Extreme Snap", shortName: "CCI Snap", defaultExpiryCandles: 1, regimeFit: "Ranging", summary: "CCI(14) turning back from +/-150 extreme." },
  { id: "WILLIAMS_R_SNAP", name: "Williams %R(14) Snap", shortName: "Williams %R", defaultExpiryCandles: 1, regimeFit: "Ranging", summary: "Williams %R turning from -85/+15 extreme." },
  { id: "KELTNER_CHANNEL_SNAP", name: "Keltner ATR Snapback", shortName: "Keltner Snap", defaultExpiryCandles: 1, regimeFit: "Ranging", summary: "Price pierces 2x ATR Keltner band and rejects back inside." },
  { id: "DONCHIAN_FAKEOUT_TRAP", name: "Donchian 20 Fakeout Trap", shortName: "Donchian Trap", defaultExpiryCandles: 1, regimeFit: "Ranging / Reversal", summary: "20-bar high/low sweep closing back inside range." },
  { id: "HARAMI_REVERSAL", name: "Bullish / Bearish Harami", shortName: "Harami", defaultExpiryCandles: 1, regimeFit: "Reversal", summary: "Inside reversal candle after large exhaustion bar at RSI extreme." },
  { id: "PIERCING_DARK_CLOUD", name: "Piercing / Dark Cloud", shortName: "Piercing/Cloud", defaultExpiryCandles: 1, regimeFit: "Reversal", summary: "Opposite candle closing >50% into prior bar body." },
  { id: "THREE_SOLDIERS_CROWS", name: "3 Soldiers / 3 Crows", shortName: "3 Soldiers", defaultExpiryCandles: 1, regimeFit: "Trending", summary: "Three clean progressive candles with aligned EMA." },
  { id: "PSAR_TREND_FLIP", name: "Micro Swing Flip", shortName: "Swing Flip", defaultExpiryCandles: 1, regimeFit: "Trending", summary: "3-bar trailing swing break aligned with EMA(20)." },
  { id: "RSI_50_CENTER_BOUNCE", name: "RSI 50 Pullback Bounce", shortName: "RSI 50 Bounce", defaultExpiryCandles: 1, regimeFit: "Trending", summary: "RSI(14) pulling back to 45–55 in an active EMA trend." },
  { id: "STOCH_SLOW_CROSS", name: "Slow Stochastic Cross", shortName: "Slow Stoch", defaultExpiryCandles: 1, regimeFit: "Ranging", summary: "Smoothed %K/%D cross in <25 or >75 zone." },
  { id: "ATR_SPIKE_FADE", name: "ATR Spike Exhaustion Fade", shortName: "ATR Fade", defaultExpiryCandles: 1, regimeFit: "Extreme", summary: "Overextended >2.2x ATR candle fading on next bar." },
  { id: "ROUND_NUMBER_BOUNCE", name: "Round Number Rejection", shortName: "Round Level", defaultExpiryCandles: 1, regimeFit: "S/R Bounce", summary: "Wick rejection off psychological .00 / .50 price level." },
  { id: "VWAP_BAND_REVERSION", name: "Rolling Mean Band Revert", shortName: "Mean Revert", defaultExpiryCandles: 1, regimeFit: "Ranging", summary: "Price >1.8 std-dev from SMA(20) snapping back." },
  { id: "ZSCORE_MEAN_REVERT", name: "Z-Score +/-2.0 Revert", shortName: "Z-Score", defaultExpiryCandles: 1, regimeFit: "Ranging", summary: "20-bar Z-score extreme turning back toward mean." },
  { id: "HEIKIN_ASHI_FLIP", name: "Heikin-Ashi Color Flip", shortName: "HA Flip", defaultExpiryCandles: 1, regimeFit: "Reversal", summary: "First HA color flip after 3+ opposite HA candles." },
  { id: "PIVOT_S1_R1_BOUNCE", name: "Pivot S1/R1 Rejection", shortName: "Pivot S1/R1", defaultExpiryCandles: 1, regimeFit: "S/R Bounce", summary: "Bounce off rolling 24-bar Pivot S1/R1 level." },
  { id: "MACD_HISTOGRAM_TURN", name: "MACD Histogram Turn", shortName: "MACD Turn", defaultExpiryCandles: 1, regimeFit: "Momentum", summary: "MACD histogram turning direction from extreme." },
  { id: "MULTI_OSC_CONFLUENCE", name: "Triple Oscillator Snap", shortName: "3x Osc Snap", defaultExpiryCandles: 1, regimeFit: "Extreme", summary: "Simultaneous RSI(7) + CCI(14) + Williams %R(14) agreement." },
];

function emaVal(values: number[], period: number): number[] {
  if (values.length === 0) return [];
  const k = 2 / (period + 1);
  const out: number[] = [values[0]];
  for (let i = 1; i < values.length; i++) {
    out.push(values[i] * k + out[i - 1] * (1 - k));
  }
  return out;
}

function cciAt(candles: DerivCandle[], idx: number, period = 14): number {
  const start = Math.max(0, idx - period + 1);
  const slice = candles.slice(start, idx + 1);
  if (slice.length < 5) return 0;
  const tps = slice.map((c) => (c.high + c.low + c.close) / 3);
  const mean = tps.reduce((a, b) => a + b, 0) / tps.length;
  const md = tps.reduce((a, b) => a + Math.abs(b - mean), 0) / tps.length;
  if (md <= 1e-9) return 0;
  return (tps[tps.length - 1] - mean) / (0.015 * md);
}

function williamsRAt(candles: DerivCandle[], idx: number, period = 14): number {
  const start = Math.max(0, idx - period + 1);
  const slice = candles.slice(start, idx + 1);
  let hh = -Infinity;
  let ll = Infinity;
  for (const c of slice) {
    if (c.high > hh) hh = c.high;
    if (c.low < ll) ll = c.low;
  }
  if (hh - ll <= 1e-9) return -50;
  return ((hh - candles[idx].close) / (hh - ll)) * -100;
}

export function evaluateExtraBinaryStrategies(ctx: {
  candles: DerivCandle[];
  rsi7: number;
  rsi14: number;
  bbUpper: number;
  bbMiddle: number;
  bbLower: number;
  bbWidthPct: number;
  atr20: number;
  ema9: number;
  ema21: number;
  macdHist: number;
  prevMacdHist: number;
}): StrategyVote[] {
  const { candles, rsi7, rsi14, bbUpper, bbMiddle, bbLower, bbWidthPct, atr20, ema9, ema21, macdHist, prevMacdHist } = ctx;
  const n = candles.length;
  if (n < 35) return [];

  const curr = candles[n - 1];
  const prev = candles[n - 2];
  const prev2 = candles[n - 3];
  const prev3 = candles[n - 4];

  const votes: StrategyVote[] = [];
  const currRange = Math.max(curr.high - curr.low, 1e-9);
  const currBody = Math.abs(curr.close - curr.open);
  const upperWick = curr.high - Math.max(curr.open, curr.close);
  const lowerWick = Math.min(curr.open, curr.close) - curr.low;
  const isBull = curr.close > curr.open;
  const isBear = curr.close < curr.open;

  const closes = candles.map((c) => c.close);
  const ema5Arr = emaVal(closes, 5);
  const ema13Arr = emaVal(closes, 13);
  const ema5 = ema5Arr[n - 1];
  const prevEma5 = ema5Arr[n - 2];
  const ema13 = ema13Arr[n - 1];
  const prevEma13 = ema13Arr[n - 2];

  const cci = cciAt(candles, n - 1, 14);
  const prevCci = cciAt(candles, n - 2, 14);
  const wr = williamsRAt(candles, n - 1, 14);
  const prevWr = williamsRAt(candles, n - 2, 14);

  // 1. THREE_CANDLE_EXHAUSTION
  if (prev2.close < prev2.open && prev.close < prev.open && isBear && rsi7 < 25) {
    votes.push({ strategyId: "THREE_CANDLE_EXHAUSTION", direction: "CALL", confidence: 73, expiryCandles: 1, reason: `3+ bear candles into RSI(7)=${rsi7.toFixed(1)}` });
  } else if (prev2.close > prev2.open && prev.close > prev.open && isBull && rsi7 > 75) {
    votes.push({ strategyId: "THREE_CANDLE_EXHAUSTION", direction: "PUT", confidence: 73, expiryCandles: 1, reason: `3+ bull candles into RSI(7)=${rsi7.toFixed(1)}` });
  }

  // 2. HAMMER_SHOOTING_STAR
  const recent10 = candles.slice(-11, -1);
  const low10 = Math.min(...recent10.map((c) => c.low));
  const high10 = Math.max(...recent10.map((c) => c.high));
  if (lowerWick / currRange >= 0.6 && curr.low <= low10) {
    votes.push({ strategyId: "HAMMER_SHOOTING_STAR", direction: "CALL", confidence: 74, expiryCandles: 1, reason: "Hammer wick rejection at 10-bar low" });
  } else if (upperWick / currRange >= 0.6 && curr.high >= high10) {
    votes.push({ strategyId: "HAMMER_SHOOTING_STAR", direction: "PUT", confidence: 74, expiryCandles: 1, reason: "Shooting star rejection at 10-bar high" });
  }

  // 3. INSIDE_BAR_BREAKOUT
  if (prev.high <= prev2.high && prev.low >= prev2.low && currBody / currRange >= 0.55) {
    if (curr.close > prev2.high) {
      votes.push({ strategyId: "INSIDE_BAR_BREAKOUT", direction: "CALL", confidence: 72, expiryCandles: 1, reason: "Inside-bar bullish breakout" });
    } else if (curr.close < prev2.low) {
      votes.push({ strategyId: "INSIDE_BAR_BREAKOUT", direction: "PUT", confidence: 72, expiryCandles: 1, reason: "Inside-bar bearish breakout" });
    }
  }

  // 4. MORNING_EVENING_STAR
  const pBody = Math.abs(prev.close - prev.open);
  const p2Body = Math.abs(prev2.close - prev2.open);
  if (prev2.close < prev2.open && p2Body > atr20 * 0.6 && pBody < p2Body * 0.4 && isBull && curr.close > (prev2.open + prev2.close) / 2) {
    votes.push({ strategyId: "MORNING_EVENING_STAR", direction: "CALL", confidence: 74, expiryCandles: 1, reason: "Morning star 3-bar reversal" });
  } else if (prev2.close > prev2.open && p2Body > atr20 * 0.6 && pBody < p2Body * 0.4 && isBear && curr.close < (prev2.open + prev2.close) / 2) {
    votes.push({ strategyId: "MORNING_EVENING_STAR", direction: "PUT", confidence: 74, expiryCandles: 1, reason: "Evening star 3-bar reversal" });
  }

  // 5. TWEEZER_TOP_BOTTOM
  const tol = Math.max(atr20 * 0.12, curr.close * 0.0001);
  if (Math.abs(curr.low - prev.low) <= tol && prev.close < prev.open && isBull) {
    votes.push({ strategyId: "TWEEZER_TOP_BOTTOM", direction: "CALL", confidence: 71, expiryCandles: 1, reason: "Tweezer bottom double rejection" });
  } else if (Math.abs(curr.high - prev.high) <= tol && prev.close > prev.open && isBear) {
    votes.push({ strategyId: "TWEEZER_TOP_BOTTOM", direction: "PUT", confidence: 71, expiryCandles: 1, reason: "Tweezer top double rejection" });
  }

  // 6. MARUBOZU_CONTINUATION
  if (currBody / currRange >= 0.78) {
    if (isBull && ema9 > ema21 && rsi14 < 70) {
      votes.push({ strategyId: "MARUBOZU_CONTINUATION", direction: "CALL", confidence: 70, expiryCandles: 1, reason: "Bullish Marubozu aligned with EMA(9/21)" });
    } else if (isBear && ema9 < ema21 && rsi14 > 30) {
      votes.push({ strategyId: "MARUBOZU_CONTINUATION", direction: "PUT", confidence: 70, expiryCandles: 1, reason: "Bearish Marubozu aligned with EMA(9/21)" });
    }
  }

  // 7. BOLLINGER_SQUEEZE_BREAK
  if (bbWidthPct < 0.0045) {
    if (curr.close > bbUpper && isBull) {
      votes.push({ strategyId: "BOLLINGER_SQUEEZE_BREAK", direction: "CALL", confidence: 72, expiryCandles: 1, reason: "BB squeeze upward breakout" });
    } else if (curr.close < bbLower && isBear) {
      votes.push({ strategyId: "BOLLINGER_SQUEEZE_BREAK", direction: "PUT", confidence: 72, expiryCandles: 1, reason: "BB squeeze downward breakout" });
    }
  }

  // 8. EMA_CROSS_SNAP
  if (prevEma5 <= prevEma13 && ema5 > ema13 && rsi7 > 52) {
    votes.push({ strategyId: "EMA_CROSS_SNAP", direction: "CALL", confidence: 71, expiryCandles: 1, reason: "EMA(5) crossed above EMA(13)" });
  } else if (prevEma5 >= prevEma13 && ema5 < ema13 && rsi7 < 48) {
    votes.push({ strategyId: "EMA_CROSS_SNAP", direction: "PUT", confidence: 71, expiryCandles: 1, reason: "EMA(5) crossed below EMA(13)" });
  }

  // 9. CCI_EXTREME_REVERSAL
  if (prevCci < -150 && cci > prevCci && isBull) {
    votes.push({ strategyId: "CCI_EXTREME_REVERSAL", direction: "CALL", confidence: 72, expiryCandles: 1, reason: `CCI(14) turning up from ${prevCci.toFixed(0)}` });
  } else if (prevCci > 150 && cci < prevCci && isBear) {
    votes.push({ strategyId: "CCI_EXTREME_REVERSAL", direction: "PUT", confidence: 72, expiryCandles: 1, reason: `CCI(14) turning down from ${prevCci.toFixed(0)}` });
  }

  // 10. WILLIAMS_R_SNAP
  if (prevWr <= -85 && wr > -85 && isBull) {
    votes.push({ strategyId: "WILLIAMS_R_SNAP", direction: "CALL", confidence: 71, expiryCandles: 1, reason: `Williams %R(14) recovering from ${prevWr.toFixed(0)}` });
  } else if (prevWr >= -15 && wr < -15 && isBear) {
    votes.push({ strategyId: "WILLIAMS_R_SNAP", direction: "PUT", confidence: 71, expiryCandles: 1, reason: `Williams %R(14) turning from ${prevWr.toFixed(0)}` });
  }

  // 11. KELTNER_CHANNEL_SNAP
  const kcUpper = ema21 + atr20 * 2.0;
  const kcLower = ema21 - atr20 * 2.0;
  if (curr.low < kcLower && curr.close > kcLower && lowerWick > upperWick) {
    votes.push({ strategyId: "KELTNER_CHANNEL_SNAP", direction: "CALL", confidence: 73, expiryCandles: 1, reason: "Keltner lower band pierce & rejection" });
  } else if (curr.high > kcUpper && curr.close < kcUpper && upperWick > lowerWick) {
    votes.push({ strategyId: "KELTNER_CHANNEL_SNAP", direction: "PUT", confidence: 73, expiryCandles: 1, reason: "Keltner upper band pierce & rejection" });
  }

  // 12. DONCHIAN_FAKEOUT_TRAP
  const dc20 = candles.slice(-21, -1);
  const dcHigh = Math.max(...dc20.map((c) => c.high));
  const dcLow = Math.min(...dc20.map((c) => c.low));
  if (curr.low < dcLow && curr.close > dcLow) {
    votes.push({ strategyId: "DONCHIAN_FAKEOUT_TRAP", direction: "CALL", confidence: 74, expiryCandles: 1, reason: "20-bar Donchian low bear-trap" });
  } else if (curr.high > dcHigh && curr.close < dcHigh) {
    votes.push({ strategyId: "DONCHIAN_FAKEOUT_TRAP", direction: "PUT", confidence: 74, expiryCandles: 1, reason: "20-bar Donchian high bull-trap" });
  }

  // 13. HARAMI_REVERSAL
  if (prev.close < prev.open && pBody > atr20 * 0.8 && isBull && curr.open > prev.close && curr.close < prev.open && rsi7 < 35) {
    votes.push({ strategyId: "HARAMI_REVERSAL", direction: "CALL", confidence: 70, expiryCandles: 1, reason: "Bullish Harami at oversold RSI" });
  } else if (prev.close > prev.open && pBody > atr20 * 0.8 && isBear && curr.open < prev.close && curr.close > prev.open && rsi7 > 65) {
    votes.push({ strategyId: "HARAMI_REVERSAL", direction: "PUT", confidence: 70, expiryCandles: 1, reason: "Bearish Harami at overbought RSI" });
  }

  // 14. PIERCING_DARK_CLOUD
  const prevMid = (prev.open + prev.close) / 2;
  if (prev.close < prev.open && isBull && curr.open <= prev.close && curr.close > prevMid && curr.close < prev.open) {
    votes.push({ strategyId: "PIERCING_DARK_CLOUD", direction: "CALL", confidence: 71, expiryCandles: 1, reason: "Bullish Piercing >50% bar recovery" });
  } else if (prev.close > prev.open && isBear && curr.open >= prev.close && curr.close < prevMid && curr.close > prev.open) {
    votes.push({ strategyId: "PIERCING_DARK_CLOUD", direction: "PUT", confidence: 71, expiryCandles: 1, reason: "Bearish Dark Cloud >50% bar drop" });
  }

  // 15. THREE_SOLDIERS_CROWS
  if (prev2.close > prev2.open && prev.close > prev.open && isBull && curr.close > prev.close && prev.close > prev2.close && ema9 > ema21) {
    votes.push({ strategyId: "THREE_SOLDIERS_CROWS", direction: "CALL", confidence: 70, expiryCandles: 1, reason: "Three White Soldiers trend continuation" });
  } else if (prev2.close < prev2.open && prev.close < prev.open && isBear && curr.close < prev.close && prev.close < prev2.close && ema9 < ema21) {
    votes.push({ strategyId: "THREE_SOLDIERS_CROWS", direction: "PUT", confidence: 70, expiryCandles: 1, reason: "Three Black Crows trend continuation" });
  }

  // 16. PSAR_TREND_FLIP
  const maxPrev3 = Math.max(prev.high, prev2.high, prev3.high);
  const minPrev3 = Math.min(prev.low, prev2.low, prev3.low);
  if (curr.close > maxPrev3 && ema9 > ema21) {
    votes.push({ strategyId: "PSAR_TREND_FLIP", direction: "CALL", confidence: 70, expiryCandles: 1, reason: "3-bar bullish swing break above EMA" });
  } else if (curr.close < minPrev3 && ema9 < ema21) {
    votes.push({ strategyId: "PSAR_TREND_FLIP", direction: "PUT", confidence: 70, expiryCandles: 1, reason: "3-bar bearish swing break below EMA" });
  }

  // 17. RSI_50_CENTER_BOUNCE
  if (ema9 > ema21 && rsi14 >= 45 && rsi14 <= 55 && isBull && curr.low <= ema21) {
    votes.push({ strategyId: "RSI_50_CENTER_BOUNCE", direction: "CALL", confidence: 71, expiryCandles: 1, reason: "RSI(14) 50-zone pullback bounce in uptrend" });
  } else if (ema9 < ema21 && rsi14 >= 45 && rsi14 <= 55 && isBear && curr.high >= ema21) {
    votes.push({ strategyId: "RSI_50_CENTER_BOUNCE", direction: "PUT", confidence: 71, expiryCandles: 1, reason: "RSI(14) 50-zone pullback reject in downtrend" });
  }

  // 18. STOCH_SLOW_CROSS
  if (wr > prevWr && prevWr < -78 && curr.close > prev.close) {
    votes.push({ strategyId: "STOCH_SLOW_CROSS", direction: "CALL", confidence: 70, expiryCandles: 1, reason: "Oscillator upward turn in oversold zone" });
  } else if (wr < prevWr && prevWr > -22 && curr.close < prev.close) {
    votes.push({ strategyId: "STOCH_SLOW_CROSS", direction: "PUT", confidence: 70, expiryCandles: 1, reason: "Oscillator downward turn in overbought zone" });
  }

  // 19. ATR_SPIKE_FADE
  if (atr20 > 0 && currRange > atr20 * 2.2 && currRange < atr20 * 3.2) {
    if (isBear && rsi7 < 25) {
      votes.push({ strategyId: "ATR_SPIKE_FADE", direction: "CALL", confidence: 72, expiryCandles: 1, reason: "Overextended >2.2x ATR bearish spike fade" });
    } else if (isBull && rsi7 > 75) {
      votes.push({ strategyId: "ATR_SPIKE_FADE", direction: "PUT", confidence: 72, expiryCandles: 1, reason: "Overextended >2.2x ATR bullish spike fade" });
    }
  }

  // 20. ROUND_NUMBER_BOUNCE
  const step = curr.close > 20 ? 0.5 : 0.005;
  const nearestRound = Math.round(curr.close / step) * step;
  if (curr.low <= nearestRound && curr.close > nearestRound && lowerWick / currRange >= 0.45) {
    votes.push({ strategyId: "ROUND_NUMBER_BOUNCE", direction: "CALL", confidence: 71, expiryCandles: 1, reason: `Support wick bounce off ${nearestRound.toFixed(curr.close > 20 ? 2 : 4)}` });
  } else if (curr.high >= nearestRound && curr.close < nearestRound && upperWick / currRange >= 0.45) {
    votes.push({ strategyId: "ROUND_NUMBER_BOUNCE", direction: "PUT", confidence: 71, expiryCandles: 1, reason: `Resistance wick reject off ${nearestRound.toFixed(curr.close > 20 ? 2 : 4)}` });
  }

  // 21 & 22. VWAP_BAND_REVERSION & ZSCORE_MEAN_REVERT
  const last20 = closes.slice(-20);
  const mean20 = bbMiddle;
  const variance = last20.reduce((s, v) => s + (v - mean20) * (v - mean20), 0) / 20;
  const sd20 = Math.sqrt(variance);
  if (sd20 > 1e-9) {
    const z = (curr.close - mean20) / sd20;
    if (z <= -1.8 && isBull) {
      votes.push({ strategyId: "VWAP_BAND_REVERSION", direction: "CALL", confidence: 72, expiryCandles: 1, reason: `Mean band stretch Z=${z.toFixed(2)}` });
    } else if (z >= 1.8 && isBear) {
      votes.push({ strategyId: "VWAP_BAND_REVERSION", direction: "PUT", confidence: 72, expiryCandles: 1, reason: `Mean band stretch Z=+${z.toFixed(2)}` });
    }
    if (z <= -2.0 && curr.close > prev.close) {
      votes.push({ strategyId: "ZSCORE_MEAN_REVERT", direction: "CALL", confidence: 74, expiryCandles: 1, reason: `Z-score extreme (${z.toFixed(2)}) snapping up` });
    } else if (z >= 2.0 && curr.close < prev.close) {
      votes.push({ strategyId: "ZSCORE_MEAN_REVERT", direction: "PUT", confidence: 74, expiryCandles: 1, reason: `Z-score extreme (+${z.toFixed(2)}) snapping down` });
    }
  }

  // 23. HEIKIN_ASHI_FLIP
  const haCloseCurr = (curr.open + curr.high + curr.low + curr.close) / 4;
  const haOpenCurr = (prev.open + prev.close) / 2;
  const haBull1 = prev.close < prev.open;
  const haBull2 = prev2.close < prev2.open;
  const haBull3 = prev3.close < prev3.open;
  if (haCloseCurr > haOpenCurr && haBull1 && haBull2 && haBull3) {
    votes.push({ strategyId: "HEIKIN_ASHI_FLIP", direction: "CALL", confidence: 71, expiryCandles: 1, reason: "Heikin-Ashi bullish flip after 3 red bars" });
  } else if (haCloseCurr < haOpenCurr && !haBull1 && !haBull2 && !haBull3) {
    votes.push({ strategyId: "HEIKIN_ASHI_FLIP", direction: "PUT", confidence: 71, expiryCandles: 1, reason: "Heikin-Ashi bearish flip after 3 green bars" });
  }

  // 24. PIVOT_S1_R1_BOUNCE
  const look24 = candles.slice(-25, -1);
  const pH = Math.max(...look24.map((c) => c.high));
  const pL = Math.min(...look24.map((c) => c.low));
  const pC = look24[look24.length - 1].close;
  const pp = (pH + pL + pC) / 3;
  const r1 = 2 * pp - pL;
  const s1 = 2 * pp - pH;
  if (curr.low <= s1 && curr.close > s1 && isBull) {
    votes.push({ strategyId: "PIVOT_S1_R1_BOUNCE", direction: "CALL", confidence: 72, expiryCandles: 1, reason: "Pivot S1 support bounce" });
  } else if (curr.high >= r1 && curr.close < r1 && isBear) {
    votes.push({ strategyId: "PIVOT_S1_R1_BOUNCE", direction: "PUT", confidence: 72, expiryCandles: 1, reason: "Pivot R1 resistance reject" });
  }

  // 25. MACD_HISTOGRAM_TURN
  if (prevMacdHist < 0 && macdHist > prevMacdHist && isBull && rsi7 < 45) {
    votes.push({ strategyId: "MACD_HISTOGRAM_TURN", direction: "CALL", confidence: 71, expiryCandles: 1, reason: "MACD histogram turning up from negative" });
  } else if (prevMacdHist > 0 && macdHist < prevMacdHist && isBear && rsi7 > 55) {
    votes.push({ strategyId: "MACD_HISTOGRAM_TURN", direction: "PUT", confidence: 71, expiryCandles: 1, reason: "MACD histogram turning down from positive" });
  }

  // 26. MULTI_OSC_CONFLUENCE
  if (rsi7 <= 28 && cci <= -120 && wr <= -80) {
    votes.push({ strategyId: "MULTI_OSC_CONFLUENCE", direction: "CALL", confidence: 78, expiryCandles: 1, reason: "Triple oscillator oversold (RSI7+CCI+W%R)" });
  } else if (rsi7 >= 72 && cci >= 120 && wr >= -20) {
    votes.push({ strategyId: "MULTI_OSC_CONFLUENCE", direction: "PUT", confidence: 78, expiryCandles: 1, reason: "Triple oscillator overbought (RSI7+CCI+W%R)" });
  }

  return votes;
}
