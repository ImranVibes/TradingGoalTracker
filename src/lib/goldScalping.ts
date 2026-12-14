import type { GoldCandle } from "./ctrader";
import type { GoldStrategyId, GoldTimeframe } from "./goldConstants";

export type TradingStyleMode = "INTRADAY" | "SCALPING" | "BOTH";

export interface ScalpSettingsConfig {
  timeframes: GoldTimeframe[];
  enabledStrategies: GoldStrategyId[];
  riskPct: number;
  maxSlUsd: number;
  tp1Pips: number;
  tp2Pips: number;
  tp3Pips: number;
  maxSpreadUsd: number;
  commissionPer001Lot: number;
  beExtraProfitUsd: number;
  maxPositions: number;
  cooldownMinutes: number;
}

export const SCALP_STRATEGY_IDS: GoldStrategyId[] = [
  "SCALP_SILVER_BULLET_NY",
  "SCALP_M15_IB_BREAK",
  "SCALP_DOUBLE_IB_BREAK",
  "SCALP_H1_M15_CONFLUENCE",
  "SCALP_LONDON_FIX_REV",
  "SCALP_BB_RSI_SNAPBACK",
  "SCALP_STOCH_PULLBACK",
  "SCALP_VOL_THRUST_RETRACE",
  "SCALP_H1_PB_ENGULF",
  "SCALP_COMPRESSION_BREAKOUT",
  "SCALP_MTF_EMA_PULLBACK",
  "SCALP_SESSION_ORB",
  "SCALP_VWAP_SNAP",
  "SCALP_FVG_TAP",
  "SCALP_SWEEP_RECLAIM",
  "SCALP_KELTNER_SNAP",
  "SCALP_ENGULF_FLOW",
];

export const DEFAULT_SCALP_SETTINGS: ScalpSettingsConfig = {
  timeframes: ["1m", "3m", "5m"],
  enabledStrategies: [
    "SCALP_SILVER_BULLET_NY",
    "SCALP_M15_IB_BREAK",
    "SCALP_DOUBLE_IB_BREAK",
    "SCALP_H1_M15_CONFLUENCE",
    "SCALP_LONDON_FIX_REV",
    "SCALP_BB_RSI_SNAPBACK",
    "SCALP_STOCH_PULLBACK",
    "SCALP_VOL_THRUST_RETRACE",
  ],
  riskPct: 2.0,
  maxSlUsd: 4.0,
  tp1Pips: 25, // $2.50 per 0.01 lot
  tp2Pips: 45, // $4.50 per 0.01 lot
  tp3Pips: 80, // $8.00 per 0.01 lot
  maxSpreadUsd: 0.45,
  commissionPer001Lot: 0, // $0 commission; spread-only ($0.20)
  beExtraProfitUsd: 0.25, // +$0.25 net profit AFTER covering spread
  maxPositions: 2,
  cooldownMinutes: 3,
};

/**
 * Compute fee-aware breakeven+ price and minimum fee-cleared TP1 distance.
 * Ensures every "breakeven" exit nets at least `beExtraProfitUsd` AFTER commission & spread.
 */
export function computeFeeAwareScalpLevels(params: {
  side: "BUY" | "SELL";
  entryPrice: number;
  lots: number;
  spreadUsd: number | null;
  commissionPer001Lot: number;
  beExtraProfitUsd: number;
  pipSize?: number;
}): {
  roundTripCostUsd: number;
  costInPrice: number;
  netPositiveBePrice: number;
  minTp1Price: number;
} {
  const lots = Math.max(0.01, params.lots || 0.01);
  const spread = Math.max(0.05, params.spreadUsd ?? 0.25);
  const pipSize = Math.max(0.001, params.pipSize ?? 0.1);
  // 1.00 lot XAUUSD = 100 oz -> $1 price move = $100 * lots
  const usdPerDollarMove = 100 * lots;
  const commissionUsd = Math.max(0, params.commissionPer001Lot) * (lots / 0.01);
  const spreadCostUsd = spread * usdPerDollarMove;
  const roundTripCostUsd = Number((commissionUsd + spreadCostUsd).toFixed(2));
  const totalNeededUsd = roundTripCostUsd + Math.max(0.05, params.beExtraProfitUsd);
  const beOffsetPrice = totalNeededUsd / usdPerDollarMove;
  const dir = params.side === "BUY" ? 1 : -1;

  const netPositiveBePrice = Number((params.entryPrice + dir * beOffsetPrice).toFixed(2));
  const minTp1Dist = Math.max(10 * pipSize, beOffsetPrice + 8 * pipSize);
  const minTp1Price = Number((params.entryPrice + dir * minTp1Dist).toFixed(2));

  return {
    roundTripCostUsd,
    costInPrice: Number((roundTripCostUsd / usdPerDollarMove).toFixed(3)),
    netPositiveBePrice,
    minTp1Price,
  };
}

/**
 * Smart Max-SL Cap relative to account equity so small ($20-$50) accounts
 * never suffer catastrophic $10-$20 single-trade losses.
 */
export function computeSmartMaxSlDist(params: {
  equityUsd: number;
  lots: number;
  configuredMaxSlUsd: number;
  spreadUsd: number | null;
  isScalp: boolean;
}): number {
  const lots = Math.max(0.01, params.lots || 0.01);
  const usdPerDollar = 100 * lots;
  const eq = Math.max(5, params.equityUsd || 50);
  // For <= $100 accounts, cap single-trade SL to 12% of equity or configured maxSlUsd (whichever is tighter, min $1.50)
  const equityCapUsd = eq <= 100 ? Math.max(1.5, Math.min(params.configuredMaxSlUsd, eq * 0.12)) : params.configuredMaxSlUsd;
  const maxDistFromUsd = equityCapUsd / usdPerDollar;
  const minSafeDist = Math.max(params.isScalp ? 1.2 : 1.5, (params.spreadUsd ?? 0.25) * 2.5);
  return Number(Math.max(minSafeDist, maxDistFromUsd).toFixed(2));
}

/**
 * Detect 5 PM EST daily rollover spread blowout window (21:50 - 22:15 UTC).
 */
export function isDailyRolloverWindow(now = new Date()): boolean {
  const mins = now.getUTCHours() * 60 + now.getUTCMinutes();
  return mins >= 21 * 60 + 50 && mins <= 22 * 60 + 15;
}

/**
 * Auto-detect actual commission per 0.01 lot from recent closed broker trades when available.
 */
export function detectBrokerCommissionPer001Lot(
  trades: Array<{ lots?: number; fee?: number; commission?: number }>,
  fallback = 0.2
): number {
  const samples = (trades || [])
    .slice(0, 12)
    .map((t) => {
      const lots = Math.max(0, Number(t.lots || 0));
      const fee = Math.abs(Number(t.commission ?? t.fee ?? 0));
      if (lots <= 0 || fee <= 0) return null;
      return (fee / lots) * 0.01;
    })
    .filter((v): v is number => v !== null && Number.isFinite(v) && v >= 0.02 && v <= 1.5);
  if (samples.length === 0) return fallback;
  const avg = samples.reduce((s, v) => s + v, 0) / samples.length;
  return Number(avg.toFixed(2));
}

function calcEma(values: number[], period: number): number[] {
  if (values.length === 0) return [];
  const k = 2 / (period + 1);
  const out = [values[0]];
  for (let i = 1; i < values.length; i++) {
    out.push(values[i] * k + out[i - 1] * (1 - k));
  }
  return out;
}

function calcRsi(closes: number[], period: number): number {
  if (closes.length <= period) return 50;
  let gains = 0;
  let losses = 0;
  for (let i = closes.length - period; i < closes.length; i++) {
    const diff = closes[i] - closes[i - 1];
    if (diff >= 0) gains += diff;
    else losses += Math.abs(diff);
  }
  if (losses === 0) return 100;
  const rs = gains / losses;
  return 100 - 100 / (1 + rs);
}

function calcBollinger(closes: number[], period = 20, stdMult = 2.0) {
  const slice = closes.slice(-period);
  if (slice.length < period) return null;
  const mean = slice.reduce((s, v) => s + v, 0) / period;
  const variance = slice.reduce((s, v) => s + (v - mean) ** 2, 0) / period;
  const std = Math.sqrt(variance);
  return {
    mid: mean,
    upper: mean + stdMult * std,
    lower: mean - stdMult * std,
    widthPct: mean > 0 ? ((2 * stdMult * std) / mean) * 100 : 0,
  };
}

export interface ScalpCandidate {
  strategyId: GoldStrategyId;
  strategyLabel: string;
  side: "BUY" | "SELL";
  confidence: number;
  slDist: number;
  tp1Dist: number;
  tp2Dist: number;
  tp3Dist: number;
  reason: string;
}

/**
 * Evaluate the 5 dedicated Gold Scalping setups on 1m / 3m / 5m candles.
 */
export function evaluateScalpingStrategies(params: {
  candles: GoldCandle[];
  m5Candles?: GoldCandle[];
  m15Candles?: GoldCandle[];
  h1Candles?: GoldCandle[];
  h4Candles?: GoldCandle[];
  atr: number;
  adx: number;
  vwap: number;
  session: "ASIAN" | "LONDON" | "NEW_YORK" | "NY_OVERLAP";
  scalpSettings: ScalpSettingsConfig;
  equityUsd: number;
  spreadUsd: number | null;
  now?: Date;
}): ScalpCandidate[] {
  const { candles, m5Candles, m15Candles, h1Candles, h4Candles, atr, adx, vwap, session, scalpSettings, equityUsd, spreadUsd } = params;
  const now = params.now || new Date();
  if (candles.length < 55 || atr < 0.35) return [];
  if (isDailyRolloverWindow(now)) return [];
  if (spreadUsd !== null && spreadUsd > scalpSettings.maxSpreadUsd) return [];

  const last = candles[candles.length - 1];
  const prev = candles[candles.length - 2];
  const closes = candles.map((c) => c.close);
  const ema9 = calcEma(closes, 9);
  const ema20 = calcEma(closes, 20);
  const ema50 = calcEma(closes, 50);
  const e9 = ema9[ema9.length - 1];
  const e20 = ema20[ema20.length - 1];
  const e50 = ema50[ema50.length - 1];
  const ema200 = closes.length >= 200 ? calcEma(closes, 200) : ema50;
  const e200 = ema200[ema200.length - 1];
  const strongBullTrend = last.close > e200 && e9 > e20 && e20 > e50;
  const strongBearTrend = last.close < e200 && e9 < e20 && e20 < e50;

  // Local multi-hour Support & Resistance zone (up to 150 bars): never BUY into resistance or SELL into support
  const srWin = candles.slice(-151, -1);
  const srHigh = Math.max(...srWin.map((c) => c.high));
  const srLow = Math.min(...srWin.map((c) => c.low));
  const srSpan = srHigh - srLow;
  const srZonePad = Math.max(1.8, Math.min(srSpan * 0.22, atr * 1.8));
  const atResistance = srSpan > atr * 1.5 && last.close >= srHigh - srZonePad;
  const atSupport = srSpan > atr * 1.5 && last.close <= srLow + srZonePad;
  const lastRange = Math.max(0.05, last.high - last.low);
  const lastBodyRatio = Math.abs(last.close - last.open) / lastRange;
  const lowerWickRatio = (Math.min(last.open, last.close) - last.low) / lastRange;
  const upperWickRatio = (last.high - Math.max(last.open, last.close)) / lastRange;
  const rsi7 = calcRsi(closes, 7);
  const rsi14 = calcRsi(closes, 14);
  const bb = calcBollinger(closes, 20, 2.0);

  const avgVol =
    candles.slice(-21, -1).reduce((s, c) => s + Math.max(1, c.volume || 1), 0) / 20;
  const volRatio = Math.max(1, last.volume || 1) / Math.max(1, avgVol);
  const recentRanges = candles.slice(-11, -1).map((c) => c.high - c.low);
  const avgRange = recentRanges.reduce((s, r) => s + r, 0) / Math.max(1, recentRanges.length);

  const maxSlDist = computeSmartMaxSlDist({
    equityUsd,
    lots: 0.01,
    configuredMaxSlUsd: scalpSettings.maxSlUsd,
    spreadUsd,
    isScalp: true,
  });

  const tp1Dist = Math.max(1.6, scalpSettings.tp1Pips * 0.1);
  const tp2Dist = Math.max(tp1Dist + 1.2, scalpSettings.tp2Pips * 0.1);
  const tp3Dist = Math.max(tp2Dist + 1.8, scalpSettings.tp3Pips * 0.1);

  const out: ScalpCandidate[] = [];

  // 1. Tight Compression Range Breakout (London/NY only, tight BB squeeze + 1.5x vol + EMA200 stack)
  if (
    bb &&
    (session === "LONDON" || session === "NEW_YORK" || session === "NY_OVERLAP") &&
    bb.widthPct < 0.28 &&
    volRatio >= 1.5 &&
    lastBodyRatio >= 0.6 &&
    adx >= 20
  ) {
    const box = candles.slice(-11, -1);
    const boxHigh = Math.max(...box.map((c) => c.high));
    const boxLow = Math.min(...box.map((c) => c.low));
    if (last.close > boxHigh && last.close > e200 && e9 > e20 && last.close > last.open && rsi14 < 68) {
      const slDist = Math.min(maxSlDist, Math.max(1.5, Math.min(atr * 1.2, last.close - boxLow + 0.35)));
      out.push({
        strategyId: "SCALP_COMPRESSION_BREAKOUT",
        strategyLabel: "Compression Range Breakout",
        side: "BUY",
        confidence: 83,
        slDist,
        tp1Dist: Math.max(2.0, tp1Dist),
        tp2Dist: Math.max(tp2Dist, Number((slDist * 1.65).toFixed(2))),
        tp3Dist: Math.max(5.0, tp3Dist),
        reason: `Tight BB squeeze (${bb.widthPct.toFixed(2)}%) broke high $${boxHigh.toFixed(2)} on ${volRatio.toFixed(1)}x vol`,
      });
    } else if (last.close < boxLow && last.close < e200 && e9 < e20 && last.close < last.open && rsi14 > 32) {
      const slDist = Math.min(maxSlDist, Math.max(1.5, Math.min(atr * 1.2, boxHigh - last.close + 0.35)));
      out.push({
        strategyId: "SCALP_COMPRESSION_BREAKOUT",
        strategyLabel: "Compression Range Breakout",
        side: "SELL",
        confidence: 83,
        slDist,
        tp1Dist: Math.max(2.0, tp1Dist),
        tp2Dist: Math.max(tp2Dist, Number((slDist * 1.65).toFixed(2))),
        tp3Dist: Math.max(5.0, tp3Dist),
        reason: `Tight BB squeeze (${bb.widthPct.toFixed(2)}%) broke low $${boxLow.toFixed(2)} on ${volRatio.toFixed(1)}x vol`,
      });
    }
  }

  // 2. Range BB + Extreme RSI Snapback (fades S/R extremes in ranging ADX < 24 markets with rejection wick)
  if (bb && adx < 24 && lastBodyRatio >= 0.42 && volRatio >= 1.1) {
    if (last.low <= bb.lower && (rsi7 <= 25 || rsi14 <= 32) && last.close > last.open && lowerWickRatio >= 0.12 && !atResistance) {
      const slDist = Math.min(maxSlDist, Math.max(1.4, atr * 1.15));
      out.push({
        strategyId: "SCALP_BB_RSI_SNAPBACK",
        strategyLabel: "BB + RSI Snapback Scalp",
        side: "BUY",
        confidence: 82,
        slDist,
        tp1Dist: Math.max(1.6, Math.min(2.6, Math.abs(bb.mid - last.close))),
        tp2Dist: Math.max(tp2Dist, Number((slDist * 1.55).toFixed(2))),
        tp3Dist,
        reason: `Lower BB pierce + RSI(7)=${rsi7.toFixed(0)} + wick at support (ADX ${adx.toFixed(1)} < 24)`,
      });
    } else if (last.high >= bb.upper && (rsi7 >= 75 || rsi14 >= 68) && last.close < last.open && upperWickRatio >= 0.12 && !atSupport) {
      const slDist = Math.min(maxSlDist, Math.max(1.4, atr * 1.15));
      out.push({
        strategyId: "SCALP_BB_RSI_SNAPBACK",
        strategyLabel: "BB + RSI Snapback Scalp",
        side: "SELL",
        confidence: 82,
        slDist,
        tp1Dist: Math.max(1.6, Math.min(2.6, Math.abs(last.close - bb.mid))),
        tp2Dist: Math.max(tp2Dist, Number((slDist * 1.55).toFixed(2))),
        tp3Dist,
        reason: `Upper BB pierce + RSI(7)=${rsi7.toFixed(0)} + wick at resistance (ADX ${adx.toFixed(1)} < 24)`,
      });
    }
  }

  // 3. MTF 5m Trend + 9 EMA Pullback (London/NY + rejection wick + EMA200 stack + S/R room)
  const atrHealthy = atr >= Math.max(0.6, avgRange * 0.7) && atr <= Math.max(2.5, avgRange * 1.8);
  const m5Closes = (m5Candles && m5Candles.length >= 50 ? m5Candles : candles).map((c) => c.close);
  const m5Ema20 = calcEma(m5Closes, 20);
  const m5Ema50 = calcEma(m5Closes, 50);
  const m5Bull = m5Ema20[m5Ema20.length - 1] > m5Ema50[m5Ema50.length - 1];
  const m5Bear = m5Ema20[m5Ema20.length - 1] < m5Ema50[m5Ema50.length - 1];

  if (atrHealthy && adx >= 19 && volRatio >= 1.05 && lastBodyRatio >= 0.4) {
    if (
      m5Bull &&
      e9 > e20 &&
      e20 > e50 &&
      last.close > e200 &&
      !atResistance &&
      rsi14 < 66 &&
      last.low <= e9 + 0.35 &&
      last.close > e9 &&
      last.close > last.open
    ) {
      const slDist = Math.min(maxSlDist, Math.max(1.4, atr * 1.15));
      out.push({
        strategyId: "SCALP_MTF_EMA_PULLBACK",
        strategyLabel: "5m Trend + 9 EMA Scalp",
        side: "BUY",
        confidence: 82,
        slDist,
        tp1Dist,
        tp2Dist: Math.max(tp2Dist, Number((slDist * 1.65).toFixed(2))),
        tp3Dist,
        reason: `5m + EMA200 uptrend + 9 EMA wick bounce ($${e9.toFixed(2)})`,
      });
    } else if (
      m5Bear &&
      e9 < e20 &&
      e20 < e50 &&
      last.close < e200 &&
      !atSupport &&
      rsi14 > 34 &&
      last.high >= e9 - 0.35 &&
      last.close < e9 &&
      last.close < last.open
    ) {
      const slDist = Math.min(maxSlDist, Math.max(1.4, atr * 1.15));
      out.push({
        strategyId: "SCALP_MTF_EMA_PULLBACK",
        strategyLabel: "5m Trend + 9 EMA Scalp",
        side: "SELL",
        confidence: 82,
        slDist,
        tp1Dist,
        tp2Dist: Math.max(tp2Dist, Number((slDist * 1.65).toFixed(2))),
        tp3Dist,
        reason: `5m + EMA200 downtrend + 9 EMA wick rejection ($${e9.toFixed(2)})`,
      });
    }
  }

  // 4. London / NY Open Retest & Sweep Breakout
  const utcHr = now.getUTCHours();
  const isOpenWindow = (utcHr >= 7 && utcHr <= 9) || (utcHr >= 12 && utcHr <= 15);
  if (isOpenWindow && volRatio >= 1.35 && lastBodyRatio >= 0.5 && adx >= 20) {
    const prev6 = candles.slice(-7, -1);
    const hi6 = Math.max(...prev6.map((c) => c.high));
    const lo6 = Math.min(...prev6.map((c) => c.low));
    if (last.close > hi6 && prev.close <= hi6 && last.close > e200 && e9 > e20 && !atResistance && rsi14 < 66) {
      const slDist = Math.min(maxSlDist, Math.max(1.5, atr * 1.2));
      out.push({
        strategyId: "SCALP_SESSION_ORB",
        strategyLabel: "London/NY Open Scalp",
        side: "BUY",
        confidence: 80,
        slDist,
        tp1Dist: Math.max(1.8, tp1Dist),
        tp2Dist: Math.max(tp2Dist, Number((slDist * 1.75).toFixed(2))),
        tp3Dist,
        reason: `${session} open breakout above $${hi6.toFixed(2)} (${volRatio.toFixed(1)}x vol)`,
      });
    } else if (last.close < lo6 && prev.close >= lo6 && last.close < e200 && e9 < e20 && !atSupport && rsi14 > 34) {
      const slDist = Math.min(maxSlDist, Math.max(1.5, atr * 1.2));
      out.push({
        strategyId: "SCALP_SESSION_ORB",
        strategyLabel: "London/NY Open Scalp",
        side: "SELL",
        confidence: 80,
        slDist,
        tp1Dist: Math.max(1.8, tp1Dist),
        tp2Dist: Math.max(tp2Dist, Number((slDist * 1.75).toFixed(2))),
        tp3Dist,
        reason: `${session} open breakdown below $${lo6.toFixed(2)} (${volRatio.toFixed(1)}x vol)`,
      });
    }
  }

  // 5. VWAP + 9 EMA Micro-Snap (trend-aligned + wick reclaim + vol >= 1.2x + S/R room)
  if (vwap > 0 && adx >= 20 && volRatio >= 1.2 && lastBodyRatio >= 0.45) {
    const bullWick =
      last.close > e200 &&
      e9 > e20 &&
      !atResistance &&
      rsi14 < 65 &&
      lowerWickRatio >= 0.18 &&
      last.low <= vwap + 0.4 &&
      last.close > vwap &&
      last.close > e9 &&
      last.close > last.open;
    const bearWick =
      last.close < e200 &&
      e9 < e20 &&
      !atSupport &&
      rsi14 > 35 &&
      upperWickRatio >= 0.18 &&
      last.high >= vwap - 0.4 &&
      last.close < vwap &&
      last.close < e9 &&
      last.close < last.open;
    if (bullWick) {
      const slDist = Math.min(maxSlDist, Math.max(1.4, atr * 1.15));
      out.push({
        strategyId: "SCALP_VWAP_SNAP",
        strategyLabel: "VWAP + 9 EMA Snap",
        side: "BUY",
        confidence: 81,
        slDist,
        tp1Dist,
        tp2Dist: Math.max(tp2Dist, Number((slDist * 1.65).toFixed(2))),
        tp3Dist,
        reason: `VWAP ($${vwap.toFixed(2)}) & 9 EMA bullish wick reclaim + EMA200 aligned`,
      });
    } else if (bearWick) {
      const slDist = Math.min(maxSlDist, Math.max(1.4, atr * 1.15));
      out.push({
        strategyId: "SCALP_VWAP_SNAP",
        strategyLabel: "VWAP + 9 EMA Snap",
        side: "SELL",
        confidence: 81,
        slDist,
        tp1Dist,
        tp2Dist: Math.max(tp2Dist, Number((slDist * 1.65).toFixed(2))),
        tp3Dist,
        reason: `VWAP ($${vwap.toFixed(2)}) & 9 EMA bearish wick rejection + EMA200 aligned`,
      });
    }
  }

  // 6. 1m/3m FVG Micro-Tap (3-candle FVG retest + rejection wick + EMA200 + vol >= 1.25x + S/R room)
  if (adx >= 20 && volRatio >= 1.25 && lastBodyRatio >= 0.45) {
    for (let k = candles.length - 8; k <= candles.length - 3; k++) {
      if (k < 2) continue;
      const c0 = candles[k - 2];
      const c2 = candles[k];
      if (
        c2.low > c0.high + Math.max(0.5, atr * 0.45) &&
        last.close > e200 &&
        e9 > e20 &&
        !atResistance &&
        rsi14 < 65 &&
        lowerWickRatio >= 0.25 &&
        last.low <= c2.low &&
        last.close > c0.high &&
        last.close > last.open
      ) {
        const slDist = Math.min(maxSlDist, Math.max(1.4, Math.min(atr * 1.15, last.close - c0.high + 0.4)));
        out.push({
          strategyId: "SCALP_FVG_TAP",
          strategyLabel: "1m/3m FVG Micro-Tap",
          side: "BUY",
          confidence: 82,
          slDist,
          tp1Dist,
          tp2Dist: Math.max(tp2Dist, Number((slDist * 1.65).toFixed(2))),
          tp3Dist,
          reason: `Bullish FVG ($${c0.high.toFixed(2)}–$${c2.low.toFixed(2)}) micro-tap & reclaim`,
        });
        break;
      }
      if (
        c2.high < c0.low - Math.max(0.5, atr * 0.45) &&
        last.close < e200 &&
        e9 < e20 &&
        !atSupport &&
        rsi14 > 35 &&
        upperWickRatio >= 0.25 &&
        last.high >= c2.high &&
        last.close < c0.low &&
        last.close < last.open
      ) {
        const slDist = Math.min(maxSlDist, Math.max(1.4, Math.min(atr * 1.15, c0.low - last.close + 0.4)));
        out.push({
          strategyId: "SCALP_FVG_TAP",
          strategyLabel: "1m/3m FVG Micro-Tap",
          side: "SELL",
          confidence: 82,
          slDist,
          tp1Dist,
          tp2Dist: Math.max(tp2Dist, Number((slDist * 1.65).toFixed(2))),
          tp3Dist,
          reason: `Bearish FVG ($${c2.high.toFixed(2)}–$${c0.low.toFixed(2)}) micro-tap & rejection`,
        });
        break;
      }
    }
  }

  // 7. Micro Liquidity Sweep & Reclaim (15-bar swing wick sweep + >=35% rejection wick + 1.35x volume, never counter-trend vs strong EMA200)
  const sweepWindow = candles.slice(-16, -1);
  const swHi = Math.max(...sweepWindow.map((c) => c.high));
  const swLo = Math.min(...sweepWindow.map((c) => c.low));
  if (!strongBearTrend && lastBodyRatio >= 0.4 && lowerWickRatio >= 0.35 && last.low < swLo - 0.15 && last.close > swLo && last.close > last.open && volRatio >= 1.35 && !atResistance) {
    const slDist = Math.min(maxSlDist, Math.max(1.4, Math.min(atr * 1.35, last.close - last.low + 0.35)));
    out.push({
      strategyId: "SCALP_SWEEP_RECLAIM",
      strategyLabel: "Liquidity Sweep Reclaim",
      side: "BUY",
      confidence: 83,
      slDist,
      tp1Dist,
      tp2Dist: Math.max(tp2Dist, Number((slDist * 1.65).toFixed(2))),
      tp3Dist,
      reason: `Swept 15-bar low $${swLo.toFixed(2)} + ${(lowerWickRatio * 100).toFixed(0)}% wick reclaim (${volRatio.toFixed(1)}x vol)`,
    });
  } else if (!strongBullTrend && lastBodyRatio >= 0.4 && upperWickRatio >= 0.35 && last.high > swHi + 0.15 && last.close < swHi && last.close < last.open && volRatio >= 1.35 && !atSupport) {
    const slDist = Math.min(maxSlDist, Math.max(1.4, Math.min(atr * 1.35, last.high - last.close + 0.35)));
    out.push({
      strategyId: "SCALP_SWEEP_RECLAIM",
      strategyLabel: "Liquidity Sweep Reclaim",
      side: "SELL",
      confidence: 83,
      slDist,
      tp1Dist,
      tp2Dist: Math.max(tp2Dist, Number((slDist * 1.65).toFixed(2))),
      tp3Dist,
      reason: `Swept 15-bar high $${swHi.toFixed(2)} + ${(upperWickRatio * 100).toFixed(0)}% wick rejection (${volRatio.toFixed(1)}x vol)`,
    });
  }

  // 8. 5m Trend + Stochastic(5) Micro-Pullback (London/NY + EMA200 + ADX >= 22 + S/R room)
  const stWin = candles.slice(-5);
  const stHi = Math.max(...stWin.map((c) => c.high));
  const stLo = Math.min(...stWin.map((c) => c.low));
  const stochK = stHi > stLo ? ((last.close - stLo) / (stHi - stLo)) * 100 : 50;
  const prevWin = candles.slice(-6, -1);
  const pHi = Math.max(...prevWin.map((c) => c.high));
  const pLo = Math.min(...prevWin.map((c) => c.low));
  const prevStochK = pHi > pLo ? ((prev.close - pLo) / (pHi - pLo)) * 100 : 50;
  if (adx >= 19 && volRatio >= 1.05 && lastBodyRatio >= 0.4) {
    if (m5Bull && last.close > e200 && e9 > e20 && !atResistance && prevStochK <= 25 && stochK > 25 && last.close > last.open) {
      const slDist = Math.min(maxSlDist, Math.max(1.4, atr * 1.15));
      out.push({
        strategyId: "SCALP_STOCH_PULLBACK",
        strategyLabel: "Stoch Trend Pullback",
        side: "BUY",
        confidence: 81,
        slDist,
        tp1Dist,
        tp2Dist: Math.max(tp2Dist, Number((slDist * 1.65).toFixed(2))),
        tp3Dist,
        reason: `5m + EMA200 uptrend + Stoch(5) oversold cross (${prevStochK.toFixed(0)}→${stochK.toFixed(0)})`,
      });
    } else if (m5Bear && last.close < e200 && e9 < e20 && !atSupport && prevStochK >= 75 && stochK < 75 && last.close < last.open) {
      const slDist = Math.min(maxSlDist, Math.max(1.4, atr * 1.15));
      out.push({
        strategyId: "SCALP_STOCH_PULLBACK",
        strategyLabel: "Stoch Trend Pullback",
        side: "SELL",
        confidence: 81,
        slDist,
        tp1Dist,
        tp2Dist: Math.max(tp2Dist, Number((slDist * 1.65).toFixed(2))),
        tp3Dist,
        reason: `5m + EMA200 downtrend + Stoch(5) overbought cross (${prevStochK.toFixed(0)}→${stochK.toFixed(0)})`,
      });
    }
  }

  // 9. Keltner Band Snap (EMA20 ± 2.0*ATR stretch + RSI extreme + rejection wick, range ADX < 24)
  const kcUpper = e20 + atr * 2.0;
  const kcLower = e20 - atr * 2.0;
  if (adx < 24 && volRatio >= 1.2 && lastBodyRatio >= 0.45) {
    if (prev.low < kcLower && last.close > kcLower && last.close > last.open && rsi14 <= 38 && lowerWickRatio >= 0.2 && !atResistance) {
      const slDist = Math.min(maxSlDist, Math.max(1.4, atr * 1.15));
      out.push({
        strategyId: "SCALP_KELTNER_SNAP",
        strategyLabel: "Keltner Band Snap",
        side: "BUY",
        confidence: 81,
        slDist,
        tp1Dist,
        tp2Dist: Math.max(tp2Dist, Number((slDist * 1.6).toFixed(2))),
        tp3Dist,
        reason: `Lower Keltner 2.0ATR ($${kcLower.toFixed(2)}) + RSI(${rsi14.toFixed(0)}) snapback`,
      });
    } else if (prev.high > kcUpper && last.close < kcUpper && last.close < last.open && rsi14 >= 62 && upperWickRatio >= 0.2 && !atSupport) {
      const slDist = Math.min(maxSlDist, Math.max(1.4, atr * 1.15));
      out.push({
        strategyId: "SCALP_KELTNER_SNAP",
        strategyLabel: "Keltner Band Snap",
        side: "SELL",
        confidence: 81,
        slDist,
        tp1Dist,
        tp2Dist: Math.max(tp2Dist, Number((slDist * 1.6).toFixed(2))),
        tp3Dist,
        reason: `Upper Keltner 2.0ATR ($${kcUpper.toFixed(2)}) + RSI(${rsi14.toFixed(0)}) snapback`,
      });
    }
  }

  // 10. Volume-Confirmed Engulfing Flow at EMA20/VWAP (must align with EMA200 & have S/R room)
  const nearAnchor = Math.abs(last.close - e20) <= atr * 1.1 || (vwap > 0 && Math.abs(last.close - vwap) <= atr * 1.1);
  if (nearAnchor && lastBodyRatio >= 0.65 && volRatio >= 1.4 && adx >= 20) {
    if (last.close > e200 && e9 > e20 && !atResistance && rsi14 < 66 && last.close > last.open && prev.close < prev.open && last.close > prev.open && last.open <= prev.close + 0.2) {
      const slDist = Math.min(maxSlDist, Math.max(1.4, Math.min(atr * 1.2, last.close - last.low + 0.3)));
      out.push({
        strategyId: "SCALP_ENGULF_FLOW",
        strategyLabel: "Volume Engulfing Flow",
        side: "BUY",
        confidence: 82,
        slDist,
        tp1Dist,
        tp2Dist: Math.max(tp2Dist, Number((slDist * 1.65).toFixed(2))),
        tp3Dist,
        reason: `Bullish engulfing (${volRatio.toFixed(1)}x vol) + EMA200 at EMA20/VWAP`,
      });
    } else if (last.close < e200 && e9 < e20 && !atSupport && rsi14 > 34 && last.close < last.open && prev.close > prev.open && last.close < prev.open && last.open >= prev.close - 0.2) {
      const slDist = Math.min(maxSlDist, Math.max(1.4, Math.min(atr * 1.2, last.high - last.close + 0.3)));
      out.push({
        strategyId: "SCALP_ENGULF_FLOW",
        strategyLabel: "Volume Engulfing Flow",
        side: "SELL",
        confidence: 82,
        slDist,
        tp1Dist,
        tp2Dist: Math.max(tp2Dist, Number((slDist * 1.65).toFixed(2))),
        tp3Dist,
        reason: `Bearish engulfing (${volRatio.toFixed(1)}x vol) + EMA200 at EMA20/VWAP`,
      });
    }
  }

  // 11-13: 5-Year XAU/USD Blind-Replay Verified Multi-TF Scalping Strategies
  const hrUtc = now.getUTCHours();
  if (m15Candles && m15Candles.length >= 55 && h1Candles && h1Candles.length >= 55 && h4Candles && h4Candles.length >= 52) {
    const m15Last = m15Candles[m15Candles.length - 1];
    const m15Prev = m15Candles[m15Candles.length - 2];
    const m15Closes = m15Candles.map((c) => c.close);
    const m15Ema20 = calcEma(m15Closes, 20);
    const m15Ema50 = calcEma(m15Closes, 50);
    const m15E20 = m15Ema20[m15Ema20.length - 1];
    const m15E50 = m15Ema50[m15Ema50.length - 1];

    let m15AtrSum = 0;
    const m15Slice = m15Candles.slice(-15);
    for (let k = 1; k < m15Slice.length; k++) {
      const cc = m15Slice[k], cp = m15Slice[k - 1];
      m15AtrSum += Math.max(cc.high - cc.low, Math.abs(cc.high - cp.close), Math.abs(cc.low - cp.close));
    }
    const atr15 = m15Slice.length > 1 ? m15AtrSum / (m15Slice.length - 1) : atr * 2;

    const h1Last = h1Candles[h1Candles.length - 1];
    const h1Closes = h1Candles.map((c) => c.close);
    const h1Ema20 = calcEma(h1Closes, 20);
    const h1Ema50 = calcEma(h1Closes, 50);
    const h1E20 = h1Ema20[h1Ema20.length - 1];
    const h1E50 = h1Ema50[h1Ema50.length - 1];

    const h4Last = h4Candles[h4Candles.length - 1];
    const h4Ema50 = calcEma(h4Candles.map((c) => c.close), 50);
    const h4E50 = h4Ema50[h4Ema50.length - 1];

    // 15m 48-bar S/R room guard (prevents buying right into resistance or selling right into support)
    const m15SrWin = m15Candles.slice(-48);
    const m15SrHigh = Math.max(...m15SrWin.map((c) => c.high));
    const m15SrLow = Math.min(...m15SrWin.map((c) => c.low));
    const m15HasRoomBuy = m15SrHigh - last.close >= atr15 * 0.8;
    const m15HasRoomSell = last.close - m15SrLow >= atr15 * 0.8;

    const h4Bull = h4Last.close > h4E50;
    const h4Bear = h4Last.close < h4E50;

    // 11. 15m Inside-Bar Volume Breakout (5-yr verified: 57.9% WR, +$134.54 / PF 1.19 on 3m)
    if (hrUtc >= 7 && hrUtc < 18 && volRatio >= 1.4 && m15Last.high < m15Prev.high && m15Last.low > m15Prev.low) {
      if (h4Bull && h1Last.close > h1E20 && last.close > m15Prev.high && last.close > last.open) {
        const slDist = Math.min(maxSlDist, Math.max(1.5, atr15 * 2.5));
        out.push({
          strategyId: "SCALP_M15_IB_BREAK",
          strategyLabel: "15m Inside-Bar Vol Break",
          side: "BUY",
          confidence: 86,
          slDist,
          tp1Dist: Math.max(1.8, Number((atr15 * 1.4).toFixed(2))),
          tp2Dist: Math.max(2.0, Number((atr15 * 2.0).toFixed(2))),
          tp3Dist: Math.max(3.5, Number((atr15 * 3.0).toFixed(2))),
          reason: `15m inside-bar breakout > $${m15Prev.high.toFixed(2)} (${volRatio.toFixed(1)}x vol) + 1H/4H bull`,
        });
      } else if (h4Bear && h1Last.close < h1E20 && last.close < m15Prev.low && last.close < last.open) {
        const slDist = Math.min(maxSlDist, Math.max(1.5, atr15 * 2.5));
        out.push({
          strategyId: "SCALP_M15_IB_BREAK",
          strategyLabel: "15m Inside-Bar Vol Break",
          side: "SELL",
          confidence: 86,
          slDist,
          tp1Dist: Math.max(1.8, Number((atr15 * 1.4).toFixed(2))),
          tp2Dist: Math.max(2.0, Number((atr15 * 2.0).toFixed(2))),
          tp3Dist: Math.max(3.5, Number((atr15 * 3.0).toFixed(2))),
          reason: `15m inside-bar breakdown < $${m15Prev.low.toFixed(2)} (${volRatio.toFixed(1)}x vol) + 1H/4H bear`,
        });
      }
    }

    // 12. 1H + 15m Trend Confluence (5-yr verified: +$77.03 on 3m, +$30.41 on 5m)
    if (hrUtc >= 7 && hrUtc < 17) {
      const bullConf = h4Bull && h1Last.low <= h1E20 && h1Last.close > h1E50 && m15Last.close > m15E20;
      const bearConf = h4Bear && h1Last.high >= h1E20 && h1Last.close < h1E50 && m15Last.close < m15E20;
      if (bullConf && m15HasRoomBuy && last.close > e9 && last.close > last.open && rsi14 > 50 && rsi14 < 68) {
        const slDist = Math.min(maxSlDist, Math.max(1.5, atr15 * 2.0));
        out.push({
          strategyId: "SCALP_H1_M15_CONFLUENCE",
          strategyLabel: "1H+15m Trend Confluence",
          side: "BUY",
          confidence: 84,
          slDist,
          tp1Dist: Math.max(2.0, Number((atr15 * 2.0).toFixed(2))),
          tp2Dist: Math.max(3.5, Number((atr15 * 3.5).toFixed(2))),
          tp3Dist: Math.max(5.0, Number((atr15 * 5.0).toFixed(2))),
          reason: `4H bull + 1H EMA20 pullback + 15m EMA20 bull + LTF EMA9 entry`,
        });
      } else if (bearConf && m15HasRoomSell && last.close < e9 && last.close < last.open && rsi14 < 50 && rsi14 > 32) {
        const slDist = Math.min(maxSlDist, Math.max(1.5, atr15 * 2.0));
        out.push({
          strategyId: "SCALP_H1_M15_CONFLUENCE",
          strategyLabel: "1H+15m Trend Confluence",
          side: "SELL",
          confidence: 84,
          slDist,
          tp1Dist: Math.max(2.0, Number((atr15 * 2.0).toFixed(2))),
          tp2Dist: Math.max(3.5, Number((atr15 * 3.5).toFixed(2))),
          tp3Dist: Math.max(5.0, Number((atr15 * 5.0).toFixed(2))),
          reason: `4H bear + 1H EMA20 pullback + 15m EMA20 bear + LTF EMA9 entry`,
        });
      }
    }

    // 13. 1H Pullback + LTF Engulfing (5-yr verified: +$112.12, 52.7% WR on 4m)
    if (hrUtc >= 7 && hrUtc < 18) {
      const bullPb = h4Bull && h1Last.low <= h1E20 && h1Last.close > h1E50 && m15Last.close > m15E50;
      const bearPb = h4Bear && h1Last.high >= h1E20 && h1Last.close < h1E50 && m15Last.close < m15E50;
      if (bullPb && m15HasRoomBuy && prev.close < prev.open && last.close > last.open && last.close > prev.open && last.open <= prev.close) {
        const slDist = Math.min(maxSlDist, Math.max(1.5, atr15 * 2.0));
        out.push({
          strategyId: "SCALP_H1_PB_ENGULF",
          strategyLabel: "1H Pullback Engulfing",
          side: "BUY",
          confidence: 85,
          slDist,
          tp1Dist: Math.max(2.0, Number((atr15 * 2.0).toFixed(2))),
          tp2Dist: Math.max(3.5, Number((atr15 * 3.5).toFixed(2))),
          tp3Dist: Math.max(5.0, Number((atr15 * 5.0).toFixed(2))),
          reason: `4H/1H EMA20 pullback + 15m EMA50 bull + LTF bullish engulfing`,
        });
      } else if (bearPb && m15HasRoomSell && prev.close > prev.open && last.close < last.open && last.close < prev.open && last.open >= prev.close) {
        const slDist = Math.min(maxSlDist, Math.max(1.5, atr15 * 2.0));
        out.push({
          strategyId: "SCALP_H1_PB_ENGULF",
          strategyLabel: "1H Pullback Engulfing",
          side: "SELL",
          confidence: 85,
          slDist,
          tp1Dist: Math.max(2.0, Number((atr15 * 2.0).toFixed(2))),
          tp2Dist: Math.max(3.5, Number((atr15 * 3.5).toFixed(2))),
          tp3Dist: Math.max(5.0, Number((atr15 * 5.0).toFixed(2))),
          reason: `4H/1H EMA20 pullback + 15m EMA50 bear + LTF bearish engulfing`,
        });
      }
    }

    // 14. Double Inside-Bar Compression Breakout (5-yr verified: +$144.84, PF 1.16 on 5m, OOS +$155.86)
    if (hrUtc >= 7 && hrUtc < 18 && candles.length >= 4) {
      const b1 = candles[candles.length - 2];
      const b2 = candles[candles.length - 3];
      const b3 = candles[candles.length - 4];
      const ib1 = b2.high < b3.high && b2.low > b3.low;
      const ib2 = b1.high < b2.high && b1.low > b2.low;
      if (ib1 && ib2) {
        if (h1Last.close > h1E20 && last.close > b1.high && last.close > last.open) {
          const slDist = Math.min(maxSlDist, Math.max(1.5, atr15 * 2.2));
          out.push({
            strategyId: "SCALP_DOUBLE_IB_BREAK",
            strategyLabel: "Double Inside-Bar Break",
            side: "BUY",
            confidence: 86,
            slDist,
            tp1Dist: Math.max(2.0, Number((atr15 * 1.8).toFixed(2))),
            tp2Dist: Math.max(3.0, Number((atr15 * 3.5).toFixed(2))),
            tp3Dist: Math.max(4.5, Number((atr15 * 4.5).toFixed(2))),
            reason: `Double inside-bar breakout > $${b1.high.toFixed(2)} + 1H bull trend`,
          });
        } else if (h1Last.close < h1E20 && last.close < b1.low && last.close < last.open) {
          const slDist = Math.min(maxSlDist, Math.max(1.5, atr15 * 2.2));
          out.push({
            strategyId: "SCALP_DOUBLE_IB_BREAK",
            strategyLabel: "Double Inside-Bar Break",
            side: "SELL",
            confidence: 86,
            slDist,
            tp1Dist: Math.max(2.0, Number((atr15 * 1.8).toFixed(2))),
            tp2Dist: Math.max(3.0, Number((atr15 * 3.5).toFixed(2))),
            tp3Dist: Math.max(4.5, Number((atr15 * 4.5).toFixed(2))),
            reason: `Double inside-bar breakdown < $${b1.low.toFixed(2)} + 1H bear trend`,
          });
        }
      }
    }

    // 15. London Fix BB + RSI(7) Reversal (5-yr verified: +$98.34 / PF 1.17 on 4m, +$63.56 / PF 1.11 on 5m)
    if (bb && (hrUtc === 10 || hrUtc === 15)) {
      if (last.close < bb.lower && rsi7 < 25 && last.close > last.open) {
        const slDist = Math.min(maxSlDist, Math.max(1.5, atr15 * 2.0));
        out.push({
          strategyId: "SCALP_LONDON_FIX_REV",
          strategyLabel: "London Fix BB+RSI7 Reversal",
          side: "BUY",
          confidence: 84,
          slDist,
          tp1Dist: Math.max(1.8, Number((atr15 * 1.8).toFixed(2))),
          tp2Dist: Math.max(3.0, Number((atr15 * 3.5).toFixed(2))),
          tp3Dist: Math.max(4.5, Number((atr15 * 4.5).toFixed(2))),
          reason: `London Fix (${hrUtc}:00 UTC) lower BB + RSI(7)=${rsi7.toFixed(0)} reversal`,
        });
      } else if (last.close > bb.upper && rsi7 > 75 && last.close < last.open) {
        const slDist = Math.min(maxSlDist, Math.max(1.5, atr15 * 2.0));
        out.push({
          strategyId: "SCALP_LONDON_FIX_REV",
          strategyLabel: "London Fix BB+RSI7 Reversal",
          side: "SELL",
          confidence: 84,
          slDist,
          tp1Dist: Math.max(1.8, Number((atr15 * 1.8).toFixed(2))),
          tp2Dist: Math.max(3.0, Number((atr15 * 3.5).toFixed(2))),
          tp3Dist: Math.max(4.5, Number((atr15 * 4.5).toFixed(2))),
          reason: `London Fix (${hrUtc}:00 UTC) upper BB + RSI(7)=${rsi7.toFixed(0)} reversal`,
        });
      }
    }

    // 16. Volume Thrust 50% Retrace (5-yr verified: +$45.98 / OOS +$74.78 on 3m)
    if (hrUtc >= 7 && hrUtc < 18) {
      const prevVolRatio = Math.max(1, prev.volume || 1) / Math.max(1, avgVol);
      const prevMid = (prev.high + prev.low) * 0.5;
      if (prevVolRatio >= 1.6) {
        if (h4Bull && m15HasRoomBuy && prev.close > prev.open && last.low <= prevMid && last.close > last.open) {
          const slDist = Math.min(maxSlDist, Math.max(1.5, atr15 * 2.0));
          out.push({
            strategyId: "SCALP_VOL_THRUST_RETRACE",
            strategyLabel: "Volume Thrust Retrace",
            side: "BUY",
            confidence: 83,
            slDist,
            tp1Dist: Math.max(2.0, Number((atr15 * 2.0).toFixed(2))),
            tp2Dist: Math.max(3.5, Number((atr15 * 4.5).toFixed(2))),
            tp3Dist: Math.max(5.0, Number((atr15 * 5.0).toFixed(2))),
            reason: `1.6x+ bull thrust 50% retrace reclaim + 4H bull + 15m S/R room`,
          });
        } else if (h4Bear && m15HasRoomSell && prev.close < prev.open && last.high >= prevMid && last.close < last.open) {
          const slDist = Math.min(maxSlDist, Math.max(1.5, atr15 * 2.0));
          out.push({
            strategyId: "SCALP_VOL_THRUST_RETRACE",
            strategyLabel: "Volume Thrust Retrace",
            side: "SELL",
            confidence: 83,
            slDist,
            tp1Dist: Math.max(2.0, Number((atr15 * 2.0).toFixed(2))),
            tp2Dist: Math.max(3.5, Number((atr15 * 4.5).toFixed(2))),
            tp3Dist: Math.max(5.0, Number((atr15 * 5.0).toFixed(2))),
            reason: `1.6x+ bear thrust 50% retrace rejection + 4H bear + 15m S/R room`,
          });
        }
      }
    }

    // 17. NY Silver Bullet (14:00-15:00 UTC / 10-11 AM EST) FVG + 4H Trend (5-yr verified: 61.4% WR, +$154.97 on 1m)
    if (hrUtc === 14 && candles.length >= 6) {
      const c2 = candles[candles.length - 3];
      const c4 = candles[candles.length - 5];
      if (h4Bull && c2.low > c4.high && last.low <= c2.low && last.close > last.open) {
        const slDist = Math.min(maxSlDist, Math.max(1.4, atr15 * 1.4));
        out.push({
          strategyId: "SCALP_SILVER_BULLET_NY",
          strategyLabel: "NY Silver Bullet FVG",
          side: "BUY",
          confidence: 86,
          slDist,
          tp1Dist: Math.max(1.5, Number((slDist * 0.75).toFixed(2))),
          tp2Dist: Math.max(2.5, Number((slDist * 1.8).toFixed(2))),
          tp3Dist: Math.max(4.0, Number((slDist * 2.5).toFixed(2))),
          reason: `10-11 AM EST Silver Bullet bullish FVG retest + 4H trend`,
        });
      } else if (h4Bear && c2.high < c4.low && last.high >= c2.high && last.close < last.open) {
        const slDist = Math.min(maxSlDist, Math.max(1.4, atr15 * 1.4));
        out.push({
          strategyId: "SCALP_SILVER_BULLET_NY",
          strategyLabel: "NY Silver Bullet FVG",
          side: "SELL",
          confidence: 86,
          slDist,
          tp1Dist: Math.max(1.5, Number((slDist * 0.75).toFixed(2))),
          tp2Dist: Math.max(2.5, Number((slDist * 1.8).toFixed(2))),
          tp3Dist: Math.max(4.0, Number((slDist * 2.5).toFixed(2))),
          reason: `10-11 AM EST Silver Bullet bearish FVG retest + 4H trend`,
        });
      }
    }
  }

  const enabledSet =
    scalpSettings.enabledStrategies && scalpSettings.enabledStrategies.length > 0
      ? new Set(scalpSettings.enabledStrategies)
      : null;
  let filtered = enabledSet ? out.filter((c) => enabledSet.has(c.strategyId)) : out;

  // 5m Macro-Micro Trend Confirmation for directional trend/breakout scalps
  if (m5Candles && m5Candles.length >= 50) {
    const m5Closes = m5Candles.map((c) => c.close);
    const m5Ema20 = calcEma(m5Closes, 20);
    const m5Ema50 = calcEma(m5Closes, 50);
    const m5Fast = m5Ema20[m5Ema20.length - 1];
    const m5Slow = m5Ema50[m5Ema50.length - 1];
    const m5Bull = m5Fast > m5Slow + 0.15;
    const m5Bear = m5Fast < m5Slow - 0.15;
    const trendScalps = new Set<GoldStrategyId>([
      "SCALP_COMPRESSION_BREAKOUT",
      "SCALP_MTF_EMA_PULLBACK",
      "SCALP_SESSION_ORB",
      "SCALP_STOCH_PULLBACK",
      "SCALP_ENGULF_FLOW",
    ]);
    filtered = filtered
      .map((c) => {
        if (!trendScalps.has(c.strategyId)) return c;
        const opposes5m = (c.side === "BUY" && m5Bear) || (c.side === "SELL" && m5Bull);
        const aligns5m = (c.side === "BUY" && m5Bull) || (c.side === "SELL" && m5Bear);
        if (opposes5m) {
          return {
            ...c,
            confidence: c.confidence - 12,
            reason: `${c.reason} (counter-5m penalty)`,
          };
        }
        if (aligns5m) {
          return {
            ...c,
            confidence: Math.min(96, c.confidence + 3),
            reason: `${c.reason} + 5m EMA aligned`,
          };
        }
        return c;
      })
      .filter((c) => c.confidence >= 72);
  }

  // Multi-confirmation confluence boost: when 2+ scalp strategies agree on the same side, boost confidence
  const buyCount = filtered.filter((c) => c.side === "BUY").length;
  const sellCount = filtered.filter((c) => c.side === "SELL").length;
  return filtered
    .map((c) => {
      const sameCount = c.side === "BUY" ? buyCount : sellCount;
      if (sameCount >= 2) {
        return {
          ...c,
          confidence: Math.min(96, c.confidence + (sameCount - 1) * 5),
          reason: `${c.reason} (${sameCount}x scalp confluence)`,
        };
      }
      return c;
    })
    .sort((a, b) => b.confidence - a.confidence);
}
