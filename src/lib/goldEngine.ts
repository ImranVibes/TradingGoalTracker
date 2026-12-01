import { getSettingValue, setSettingValue } from "./db";
import { GoldCandle } from "./ctrader";
import type { GoldStrategyId } from "./goldConstants";
export type { GoldStrategyId };

export type BotExecutionMode = "OFF" | "SEMI_AUTO" | "FULL_AUTO";
export type SignalFrequencyMode = "AGGRESSIVE" | "BALANCED" | "CONSERVATIVE";
export type MarketDirection = "BULLISH" | "BEARISH" | "NEUTRAL";
export type MarketCondition =
  | "STRONG_BULL_TREND"
  | "STRONG_BEAR_TREND"
  | "SIDEWAYS"
  | "CONSOLIDATION"
  | "BREAKOUT"
  | "HIGH_VOLATILITY"
  | "LOW_VOLATILITY";

export interface GoldPortalConfig {
  mode: BotExecutionMode;
  frequency: SignalFrequencyMode;
  timeframe: "1m" | "5m" | "15m" | "30m" | "1h" | "4h" | "1d";
  enabledStrategies: GoldStrategyId[];
  riskPerTradePct: number;
  maxLots: number;
  skipIfMinLotExceedsRisk: boolean;
  defaultRrRatio: number;
  atrSlMultiplier: number;
  maxOpenPositions: number;
  maxDailyLossPct: number;
  maxSpreadUsd: number;
  cooldownMinutes: number;
  autoBreakeven: boolean;
  autoTrailingStop: boolean;
  partialTp1Pct: number;
  partialTp2Pct: number;
  allowAsianSession: boolean;
  allowLondonSession: boolean;
  allowNySession: boolean;
}

export interface GoldSignal {
  id: string;
  strategy: GoldStrategyId;
  strategyLabel: string;
  side: "BUY" | "SELL";
  timeframe: string;
  confidence: number; // 0..100
  confirmation: "CONFIRMED" | "DEVELOPING";
  entryPrice: number;
  stopLoss: number;
  takeProfit: number; // TP2 primary
  tp1: number;
  tp2: number;
  tp3: number;
  slDistance: number;
  tpDistance: number;
  rrRatio: number;
  suggestedLots: number;
  estimatedRiskUsd: number;
  marketDirection: MarketDirection;
  marketCondition: MarketCondition;
  reason: string;
  timestamp: number;
  status: "ACTIVE" | "EXECUTED" | "BLOCKED_RISK" | "CONFLICT_FILTERED";
  blockReason?: string;
}

export interface GoldAuditEntry {
  id: string;
  timestamp: number;
  type: "SIGNAL" | "ORDER" | "RISK_GUARD" | "SLTP_MANAGE" | "CONFLICT" | "INFO";
  message: string;
}

export interface GoldEngineState {
  lastAutoOrderAt: number;
  lastSignalId?: string;
  signals: GoldSignal[];
  auditLog: GoldAuditEntry[];
}

export interface MtfOverview {
  daily: MarketDirection;
  h4: MarketDirection;
  h1: MarketDirection;
  condition: MarketCondition;
  conditionLabel: string;
  adx: number;
  atr: number;
  rsi: number;
  vwap: number;
  pdh: number | null;
  pdl: number | null;
  session: string;
}

export const GOLD_CONFIG_KEY = "gold_portal_config_v1";
export const GOLD_STATE_KEY = "gold_portal_state_v1";

export const ALL_GOLD_STRATEGIES: {
  id: GoldStrategyId;
  name: string;
  category: "Trend" | "Breakout" | "Liquidity" | "Mean Reversion" | "Momentum";
  desc: string;
}[] = [
  {
    id: "LIQUIDITY_FVG",
    name: "Liquidity Sweep + FVG",
    category: "Liquidity",
    desc: "Detects swing liquidity sweeps followed by Fair Value Gap displacement",
  },
  {
    id: "VWAP_EMA_MOMENTUM",
    name: "VWAP + EMA Momentum",
    category: "Momentum",
    desc: "Rides EMA(9/21/50) alignment above/below session VWAP",
  },
  {
    id: "RSI_BB_MEAN_REVERT",
    name: "RSI + BB Snapback",
    category: "Mean Reversion",
    desc: "Fades overextended Gold spikes at Bollinger extremes (blocked in strong trends)",
  },
  {
    id: "SQUEEZE_BREAKOUT",
    name: "Volatility Squeeze Breakout",
    category: "Breakout",
    desc: "Enters high-volume breakouts after tight Bollinger compression",
  },
  {
    id: "TREND_FOLLOWING",
    name: "Trend Following (MTF)",
    category: "Trend",
    desc: "Follows EMA(21/50/200) + ADX trend aligned with 1H/4H/1D direction",
  },
  {
    id: "BREAKOUT_RETEST",
    name: "Breakout & Retest",
    category: "Breakout",
    desc: "Waits for clean level break, pullback retest, and rejection confirmation",
  },
  {
    id: "PDHL_REVERSAL",
    name: "Prev Day High/Low Reversal",
    category: "Liquidity",
    desc: "Trades sweeps & rejections at Previous Day High (PDH) or Low (PDL)",
  },
  {
    id: "STRUCTURE_REVERSAL",
    name: "Market Structure (CHoCH)",
    category: "Liquidity",
    desc: "Detects Change of Character breaks against prior swing sequence",
  },
  {
    id: "TREND_PULLBACK",
    name: "Trend Pullback (EMA21/VWAP)",
    category: "Trend",
    desc: "Buys/sells pullbacks into dynamic EMA 21 or VWAP during active trends",
  },
  {
    id: "SESSION_TRADING",
    name: "Session Open Expansion",
    category: "Breakout",
    desc: "Trades London & NY open breakouts from the Asian session range",
  },
  {
    id: "MOMENTUM_TRADING",
    name: "MACD + Volume Momentum",
    category: "Momentum",
    desc: "Captures strong impulse legs confirmed by MACD histogram & volume surge",
  },
];

// Keep only 4 core strategies enabled initially; user can test & enable others individually
export const DEFAULT_GOLD_CONFIG: GoldPortalConfig = {
  mode: "SEMI_AUTO",
  frequency: "BALANCED",
  timeframe: "5m",
  enabledStrategies: [
    "LIQUIDITY_FVG",
    "VWAP_EMA_MOMENTUM",
    "RSI_BB_MEAN_REVERT",
    "SQUEEZE_BREAKOUT",
  ],
  riskPerTradePct: 1.0,
  maxLots: 0.25,
  skipIfMinLotExceedsRisk: false,
  defaultRrRatio: 2.0,
  atrSlMultiplier: 1.35,
  maxOpenPositions: 3,
  maxDailyLossPct: 4.0,
  maxSpreadUsd: 0.75,
  cooldownMinutes: 3,
  autoBreakeven: true,
  autoTrailingStop: true,
  partialTp1Pct: 30,
  partialTp2Pct: 30,
  allowAsianSession: true,
  allowLondonSession: true,
  allowNySession: true,
};

export async function getGoldPortalConfig(): Promise<GoldPortalConfig> {
  const saved = await getSettingValue<Partial<GoldPortalConfig>>(GOLD_CONFIG_KEY);
  return { ...DEFAULT_GOLD_CONFIG, ...(saved || {}) };
}

export async function saveGoldPortalConfig(cfg: Partial<GoldPortalConfig>): Promise<GoldPortalConfig> {
  const current = await getGoldPortalConfig();
  const merged = { ...current, ...cfg };
  await setSettingValue(GOLD_CONFIG_KEY, merged);
  return merged;
}

export async function getGoldEngineState(): Promise<GoldEngineState> {
  const saved = await getSettingValue<GoldEngineState>(GOLD_STATE_KEY);
  return (
    saved || {
      lastAutoOrderAt: 0,
      signals: [],
      auditLog: [],
    }
  );
}

export async function saveGoldEngineState(state: GoldEngineState): Promise<void> {
  await setSettingValue(GOLD_STATE_KEY, {
    ...state,
    signals: state.signals.slice(0, 40),
    auditLog: state.auditLog.slice(0, 60),
  });
}

// ============================================================================
// Technical Calculations
// ============================================================================
export function calcEMA(values: number[], period: number): number[] {
  const out: number[] = [];
  if (values.length === 0) return out;
  const k = 2 / (period + 1);
  let ema = values[0];
  out.push(ema);
  for (let i = 1; i < values.length; i++) {
    ema = values[i] * k + ema * (1 - k);
    out.push(ema);
  }
  return out;
}

export function calcRSI(closes: number[], period = 14): number {
  if (closes.length <= period) return 50;
  let gains = 0;
  let losses = 0;
  for (let i = closes.length - period; i < closes.length; i++) {
    const diff = closes[i] - closes[i - 1];
    if (diff >= 0) gains += diff;
    else losses += Math.abs(diff);
  }
  const avgGain = gains / period;
  const avgLoss = losses / period;
  if (avgLoss === 0) return 100;
  return Number((100 - 100 / (1 + avgGain / avgLoss)).toFixed(2));
}

export function calcATR(candles: GoldCandle[], period = 14): number {
  if (candles.length < period + 1) return 2.5;
  let sum = 0;
  for (let i = candles.length - period; i < candles.length; i++) {
    const c = candles[i];
    const prevClose = candles[i - 1].close;
    const tr = Math.max(c.high - c.low, Math.abs(c.high - prevClose), Math.abs(c.low - prevClose));
    sum += tr;
  }
  return Number(Math.max(0.8, sum / period).toFixed(2));
}

export function calcADX(candles: GoldCandle[], period = 14): number {
  if (candles.length < period * 2) return 20;
  const slice = candles.slice(-(period * 2));
  let plusDmSum = 0;
  let minusDmSum = 0;
  let trSum = 0;
  for (let i = 1; i < slice.length; i++) {
    const up = slice[i].high - slice[i - 1].high;
    const down = slice[i - 1].low - slice[i].low;
    plusDmSum += up > down && up > 0 ? up : 0;
    minusDmSum += down > up && down > 0 ? down : 0;
    trSum += Math.max(
      slice[i].high - slice[i].low,
      Math.abs(slice[i].high - slice[i - 1].close),
      Math.abs(slice[i].low - slice[i - 1].close)
    );
  }
  if (trSum === 0) return 15;
  const plusDi = (plusDmSum / trSum) * 100;
  const minusDi = (minusDmSum / trSum) * 100;
  const denom = plusDi + minusDi;
  if (denom === 0) return 15;
  return Number(((Math.abs(plusDi - minusDi) / denom) * 100).toFixed(1));
}

export function calcBollinger(closes: number[], period = 20, mult = 2) {
  if (closes.length < period) {
    const last = closes[closes.length - 1] || 0;
    return { upper: last + 3, middle: last, lower: last - 3, percentB: 0.5, bandwidthPct: 0.5 };
  }
  const slice = closes.slice(-period);
  const mean = slice.reduce((a, b) => a + b, 0) / period;
  const variance = slice.reduce((a, b) => a + Math.pow(b - mean, 2), 0) / period;
  const std = Math.sqrt(variance);
  const upper = mean + mult * std;
  const lower = mean - mult * std;
  const last = closes[closes.length - 1];
  const bandWidth = upper - lower;
  const percentB = bandWidth > 0 ? (last - lower) / bandWidth : 0.5;
  const bandwidthPct = mean > 0 ? (bandWidth / mean) * 100 : 0.5;
  return { upper, middle: mean, lower, percentB, bandwidthPct };
}

export function calcSessionVWAP(candles: GoldCandle[]): number {
  if (candles.length === 0) return 0;
  const lastDay = new Date(candles[candles.length - 1].time * 1000).toISOString().slice(0, 10);
  const todayBars = candles.filter((c) => new Date(c.time * 1000).toISOString().slice(0, 10) === lastDay);
  const slice = todayBars.length >= 5 ? todayBars : candles.slice(-60);
  let pv = 0;
  let vol = 0;
  for (const c of slice) {
    const typical = (c.high + c.low + c.close) / 3;
    const v = Math.max(1, c.volume);
    pv += typical * v;
    vol += v;
  }
  return vol > 0 ? Number((pv / vol).toFixed(2)) : slice[slice.length - 1].close;
}

export function inferTrendDirection(candles: GoldCandle[]): MarketDirection {
  if (candles.length < 25) return "NEUTRAL";
  const closes = candles.map((c) => c.close);
  const ema9 = calcEMA(closes, 9);
  const ema21 = calcEMA(closes, 21);
  const ema50 = calcEMA(closes, Math.min(50, closes.length));
  const last = closes[closes.length - 1];
  const e9 = ema9[ema9.length - 1];
  const e21 = ema21[ema21.length - 1];
  const e50 = ema50[ema50.length - 1];
  if (last > e21 && e9 > e21 && e21 >= e50 * 0.999) return "BULLISH";
  if (last < e21 && e9 < e21 && e21 <= e50 * 1.001) return "BEARISH";
  return "NEUTRAL";
}

export function detectMarketCondition(candles: GoldCandle[], atr: number, adx: number, bbBandwidthPct: number): {
  condition: MarketCondition;
  label: string;
} {
  if (candles.length < 30) return { condition: "SIDEWAYS", label: "Sideways / Range" };
  const closes = candles.map((c) => c.close);
  const last = closes[closes.length - 1];
  const atrPct = (atr / Math.max(1, last)) * 100;
  const ema21 = calcEMA(closes, 21);
  const ema50 = calcEMA(closes, 50);
  const e21 = ema21[ema21.length - 1];
  const e50 = ema50[ema50.length - 1];

  if (bbBandwidthPct < 0.25 && adx < 20) {
    return { condition: "CONSOLIDATION", label: "Tight Consolidation" };
  }
  if (atrPct > 0.35) {
    return { condition: "HIGH_VOLATILITY", label: "High Volatility" };
  }
  if (adx >= 28 && last > e21 && e21 > e50) {
    return { condition: "STRONG_BULL_TREND", label: "Strong Bullish Trend" };
  }
  if (adx >= 28 && last < e21 && e21 < e50) {
    return { condition: "STRONG_BEAR_TREND", label: "Strong Bearish Trend" };
  }
  if (bbBandwidthPct > 0.55 && adx >= 22) {
    return { condition: "BREAKOUT", label: "Volatility Breakout" };
  }
  if (atrPct < 0.08) {
    return { condition: "LOW_VOLATILITY", label: "Low Volatility" };
  }
  return { condition: "SIDEWAYS", label: "Sideways / Range" };
}

export function getCurrentTradingSession(): {
  session: "ASIAN" | "LONDON" | "NY_OVERLAP" | "NEW_YORK" | "OFF_HOURS";
  label: string;
} {
  const hourUtc = new Date().getUTCHours();
  if (hourUtc >= 12 && hourUtc < 16) return { session: "NY_OVERLAP", label: "London / NY Overlap" };
  if (hourUtc >= 7 && hourUtc < 12) return { session: "LONDON", label: "London Session" };
  if (hourUtc >= 16 && hourUtc < 21) return { session: "NEW_YORK", label: "New York Session" };
  if (hourUtc >= 0 && hourUtc < 7) return { session: "ASIAN", label: "Asian Session" };
  return { session: "OFF_HOURS", label: "Rollover / Low Liquidity" };
}

export function calculateRiskLotSize(params: {
  equity: number;
  riskPct: number;
  slDistanceUsd: number;
  maxLots: number;
}): { lots: number; estimatedRiskUsd: number; minLotRiskUsd: number } {
  const safeEquity = Math.max(10, params.equity);
  const targetRisk = safeEquity * (params.riskPct / 100);
  const slDist = Math.max(0.8, params.slDistanceUsd);
  const rawLots = targetRisk / (slDist * 100);
  const steppedLots = Math.floor(rawLots * 100) / 100;
  const lots = Math.max(0.01, Math.min(params.maxLots, steppedLots));
  return {
    lots,
    estimatedRiskUsd: Number((lots * slDist * 100).toFixed(2)),
    minLotRiskUsd: Number((0.01 * slDist * 100).toFixed(2)),
  };
}

// ============================================================================
// Non-Repainting Multi-Strategy Signal & Conflict Resolution Engine
// ============================================================================
export function analyzeGoldSignals(params: {
  candles: GoldCandle[];
  h1Candles?: GoldCandle[];
  h4Candles?: GoldCandle[];
  d1Candles?: GoldCandle[];
  config: GoldPortalConfig;
  equity: number;
  currentPrice?: number;
}): {
  signals: GoldSignal[];
  conflictSummary: string | null;
  overview: MtfOverview;
} {
  const { candles, config, equity } = params;
  const sessionInfo = getCurrentTradingSession();

  // Compute HTF directions
  const h1Dir = params.h1Candles && params.h1Candles.length >= 25 ? inferTrendDirection(params.h1Candles) : "NEUTRAL";
  const h4Dir = params.h4Candles && params.h4Candles.length >= 25 ? inferTrendDirection(params.h4Candles) : "NEUTRAL";
  const d1Dir = params.d1Candles && params.d1Candles.length >= 25 ? inferTrendDirection(params.d1Candles) : "NEUTRAL";

  if (candles.length < 55) {
    const p = params.currentPrice || candles[candles.length - 1]?.close || 2650;
    return {
      signals: [],
      conflictSummary: null,
      overview: {
        daily: d1Dir,
        h4: h4Dir,
        h1: h1Dir,
        condition: "SIDEWAYS",
        conditionLabel: "Sideways / Range",
        adx: 20,
        atr: 2.5,
        rsi: 50,
        vwap: p,
        pdh: null,
        pdl: null,
        session: sessionInfo.label,
      },
    };
  }

  // Use CONFIRMED closed candles (index length - 2) for non-repainting signals!
  const confirmedCandles = candles.slice(0, -1);
  const cLast = confirmedCandles[confirmedCandles.length - 1];
  const cPrev = confirmedCandles[confirmedCandles.length - 2];
  const cPrev2 = confirmedCandles[confirmedCandles.length - 3];
  const livePrice = params.currentPrice || candles[candles.length - 1].close;

  const closes = confirmedCandles.map((c) => c.close);
  const ema9Arr = calcEMA(closes, 9);
  const ema21Arr = calcEMA(closes, 21);
  const ema50Arr = calcEMA(closes, 50);
  const ema200Arr = calcEMA(closes, Math.min(200, closes.length));
  const ema9 = ema9Arr[ema9Arr.length - 1];
  const ema21 = ema21Arr[ema21Arr.length - 1];
  const ema50 = ema50Arr[ema50Arr.length - 1];
  const ema200 = ema200Arr[ema200Arr.length - 1];

  const rsi = calcRSI(closes, 14);
  const atr = calcATR(confirmedCandles, 14);
  const adx = calcADX(confirmedCandles, 14);
  const bb = calcBollinger(closes, 20, 2);
  const vwap = calcSessionVWAP(confirmedCandles);
  const { condition, label: conditionLabel } = detectMarketCondition(confirmedCandles, atr, adx, bb.bandwidthPct);

  // Previous Day High & Low from confirmed candles
  const todayStr = new Date(cLast.time * 1000).toISOString().slice(0, 10);
  const prevDayBars = confirmedCandles.filter((c) => new Date(c.time * 1000).toISOString().slice(0, 10) < todayStr);
  let pdh: number | null = null;
  let pdl: number | null = null;
  if (prevDayBars.length > 0) {
    const prevDate = new Date(prevDayBars[prevDayBars.length - 1].time * 1000).toISOString().slice(0, 10);
    const daySlice = prevDayBars.filter((c) => new Date(c.time * 1000).toISOString().slice(0, 10) === prevDate);
    if (daySlice.length > 0) {
      pdh = Math.max(...daySlice.map((x) => x.high));
      pdl = Math.min(...daySlice.map((x) => x.low));
    }
  }

  // MACD on confirmed closes
  const ema12 = calcEMA(closes, 12);
  const ema26 = calcEMA(closes, 26);
  const macdSeries = closes.map((_, i) => ema12[i] - ema26[i]);
  const macdSig = calcEMA(macdSeries, 9);
  const macdHist = macdSeries[macdSeries.length - 1] - macdSig[macdSig.length - 1];
  const macdHistPrev = macdSeries[macdSeries.length - 2] - macdSig[macdSig.length - 2];

  // Orderflow Delta Proxy & Volume Surge on confirmed bars
  const avgVol = confirmedCandles.slice(-21, -1).reduce((s, c) => s + c.volume, 0) / 20;
  const volRatio = avgVol > 0 ? cLast.volume / avgVol : 1;
  const barRange = Math.max(0.05, cLast.high - cLast.low);
  const buyPressure = (cLast.close - cLast.low) / barRange; // >0.65 bullish orderflow
  const sellPressure = (cLast.high - cLast.close) / barRange; // >0.65 bearish orderflow
  const bodySize = Math.abs(cLast.close - cLast.open);
  const prevRange = Math.max(0.05, cPrev.high - cPrev.low);
  const prevLowerWick = Math.min(cPrev.open, cPrev.close) - cPrev.low;
  const prevUpperWick = cPrev.high - Math.max(cPrev.open, cPrev.close);

  // Dynamic Structure-Aware SL & TP1/TP2/TP3
  const swingWindow = confirmedCandles.slice(-16);
  const recentSwingLow = Math.min(...swingWindow.map((c) => c.low));
  const recentSwingHigh = Math.max(...swingWindow.map((c) => c.high));

  const minConfidence =
    config.frequency === "AGGRESSIVE" ? 60 : config.frequency === "BALANCED" ? 70 : 80;

  const htfScore =
    (h1Dir === "BULLISH" ? 1 : h1Dir === "BEARISH" ? -1 : 0) +
    (h4Dir === "BULLISH" ? 1 : h4Dir === "BEARISH" ? -1 : 0) +
    (d1Dir === "BULLISH" ? 1 : d1Dir === "BEARISH" ? -1 : 0);

  const rawCandidates: GoldSignal[] = [];

  const addCandidate = (
    strategy: GoldStrategyId,
    strategyLabel: string,
    side: "BUY" | "SELL",
    baseConfidence: number,
    reason: string,
    isTrendStrategy: boolean,
    isMeanRevert: boolean,
    isLiquidityOrOrderflow = false
  ) => {
    if (!config.enabledStrategies.includes(strategy)) return;

    // Orderflow & HTF Confluence Scoring (High-confluence priority!)
    let conf = baseConfidence;
    if (side === "BUY" && buyPressure >= 0.65 && volRatio >= 1.15) conf += 6;
    if (side === "SELL" && sellPressure >= 0.65 && volRatio >= 1.15) conf += 6;
    if (isLiquidityOrOrderflow) conf += 4;

    if (side === "BUY" && htfScore > 0) conf += htfScore * 3;
    if (side === "SELL" && htfScore < 0) conf += Math.abs(htfScore) * 3;
    if (side === "BUY" && htfScore < -1) conf -= 12;
    if (side === "SELL" && htfScore > 1) conf -= 12;

    // Regime compatibility checks
    if (isTrendStrategy && (condition === "SIDEWAYS" || condition === "CONSOLIDATION")) {
      conf -= 20;
    }
    if (isMeanRevert && ((condition === "STRONG_BULL_TREND" && side === "SELL") || (condition === "STRONG_BEAR_TREND" && side === "BUY"))) {
      conf -= 24;
    }

    if (conf < minConfidence) return;

    // Dynamic SL bounded by ATR & recent swing structure (never wider than 2.2x ATR)
    const atrSl = atr * config.atrSlMultiplier;
    const structDist =
      side === "BUY"
        ? Math.max(1.1, livePrice - recentSwingLow + atr * 0.25)
        : Math.max(1.1, recentSwingHigh - livePrice + atr * 0.25);
    const slDistance = Number(Math.max(1.3, Math.min(atr * 2.1, Math.max(atrSl, structDist * 0.85))).toFixed(2));

    const tp1Dist = Number((slDistance * 1.1).toFixed(2));
    const tp2Dist = Number((slDistance * config.defaultRrRatio).toFixed(2));
    const tp3Dist = Number((slDistance * Math.max(2.8, config.defaultRrRatio * 1.6)).toFixed(2));

    const stopLoss = Number((side === "BUY" ? livePrice - slDistance : livePrice + slDistance).toFixed(2));
    const tp1 = Number((side === "BUY" ? livePrice + tp1Dist : livePrice - tp1Dist).toFixed(2));
    const tp2 = Number((side === "BUY" ? livePrice + tp2Dist : livePrice - tp2Dist).toFixed(2));
    const tp3 = Number((side === "BUY" ? livePrice + tp3Dist : livePrice - tp3Dist).toFixed(2));

    const sizing = calculateRiskLotSize({
      equity,
      riskPct: config.riskPerTradePct,
      slDistanceUsd: slDistance,
      maxLots: config.maxLots,
    });

    rawCandidates.push({
      id: `${strategy}_${side}_${cLast.time}`,
      strategy,
      strategyLabel,
      side,
      timeframe: config.timeframe,
      confidence: Math.min(97, Math.round(conf)),
      confirmation: "CONFIRMED",
      entryPrice: Number(livePrice.toFixed(2)),
      stopLoss,
      takeProfit: tp2,
      tp1,
      tp2,
      tp3,
      slDistance,
      tpDistance: tp2Dist,
      rrRatio: Number((tp2Dist / slDistance).toFixed(2)),
      suggestedLots: sizing.lots,
      estimatedRiskUsd: sizing.estimatedRiskUsd,
      marketDirection: side === "BUY" ? (htfScore >= 0 ? "BULLISH" : "NEUTRAL") : htfScore <= 0 ? "BEARISH" : "NEUTRAL",
      marketCondition: condition,
      reason,
      timestamp: cLast.time * 1000,
      status: "ACTIVE",
    });
  };

  // 1. Liquidity Sweep + FVG (Strict: requires sweep wick + displacement + FVG/orderflow, cuts low-quality noise)
  const lookback20 = confirmedCandles.slice(-22, -2);
  const priorLow = Math.min(...lookback20.map((c) => c.low));
  const priorHigh = Math.max(...lookback20.map((c) => c.high));
  const hasBullFvg = cLast.low > cPrev2.high + 0.15 || (bodySize > atr * 0.9 && buyPressure >= 0.72);
  const hasBearFvg = cLast.high < cPrev2.low - 0.15 || (bodySize > atr * 0.9 && sellPressure >= 0.72);

  if (
    cPrev.low < priorLow &&
    cPrev.close >= priorLow - atr * 0.15 &&
    prevLowerWick >= prevRange * 0.35 &&
    cLast.close > cPrev.high &&
    hasBullFvg &&
    volRatio >= 1.1
  ) {
    addCandidate(
      "LIQUIDITY_FVG",
      "Liquidity Sweep + FVG",
      "BUY",
      72,
      `SSL sweep ($${priorLow.toFixed(2)}) + FVG displacement (${volRatio.toFixed(1)}x vol, ${(buyPressure * 100).toFixed(0)}% buy flow).`,
      false,
      false,
      true
    );
  } else if (
    cPrev.high > priorHigh &&
    cPrev.close <= priorHigh + atr * 0.15 &&
    prevUpperWick >= prevRange * 0.35 &&
    cLast.close < cPrev.low &&
    hasBearFvg &&
    volRatio >= 1.1
  ) {
    addCandidate(
      "LIQUIDITY_FVG",
      "Liquidity Sweep + FVG",
      "SELL",
      72,
      `BSL sweep ($${priorHigh.toFixed(2)}) + FVG displacement (${volRatio.toFixed(1)}x vol, ${(sellPressure * 100).toFixed(0)}% sell flow).`,
      false,
      false,
      true
    );
  }

  // 2. VWAP + EMA Momentum (Requires ADX trend strength + orderflow pressure)
  if (
    ema9 > ema21 &&
    ema21 > ema50 &&
    cLast.close > vwap &&
    adx >= 20 &&
    rsi >= 50 &&
    rsi <= 68 &&
    buyPressure >= 0.62 &&
    cLast.close > cPrev.high
  ) {
    addCandidate(
      "VWAP_EMA_MOMENTUM",
      "VWAP + EMA Momentum",
      "BUY",
      68,
      `EMA(9>21>50) + ADX ${adx} above VWAP ($${vwap.toFixed(2)}) with ${(buyPressure * 100).toFixed(0)}% buy flow.`,
      true,
      false,
      true
    );
  } else if (
    ema9 < ema21 &&
    ema21 < ema50 &&
    cLast.close < vwap &&
    adx >= 20 &&
    rsi <= 50 &&
    rsi >= 32 &&
    sellPressure >= 0.62 &&
    cLast.close < cPrev.low
  ) {
    addCandidate(
      "VWAP_EMA_MOMENTUM",
      "VWAP + EMA Momentum",
      "SELL",
      68,
      `EMA(9<21<50) + ADX ${adx} below VWAP ($${vwap.toFixed(2)}) with ${(sellPressure * 100).toFixed(0)}% sell flow.`,
      true,
      false,
      true
    );
  }

  // 3. RSI + BB Mean Reversion (Only in non-trending ADX < 26 + rejection wick)
  const lastLowerWick = Math.min(cLast.open, cLast.close) - cLast.low;
  const lastUpperWick = cLast.high - Math.max(cLast.open, cLast.close);
  if (adx < 26 && bb.percentB <= 0.1 && rsi <= 33 && cLast.close > cLast.open && lastLowerWick >= bodySize * 0.6) {
    addCandidate(
      "RSI_BB_MEAN_REVERT",
      "RSI + BB Snapback",
      "BUY",
      68,
      `Range snapback (ADX ${adx}): lower BB rejection & RSI ${rsi}.`,
      false,
      true
    );
  } else if (adx < 26 && bb.percentB >= 0.9 && rsi >= 67 && cLast.close < cLast.open && lastUpperWick >= bodySize * 0.6) {
    addCandidate(
      "RSI_BB_MEAN_REVERT",
      "RSI + BB Snapback",
      "SELL",
      68,
      `Range snapback (ADX ${adx}): upper BB rejection & RSI ${rsi}.`,
      false,
      true
    );
  }

  // 4. Volatility Squeeze Breakout (Proven winner on 5m: tighten with orderflow)
  if (bb.bandwidthPct < 0.42 && cLast.close > bb.upper && volRatio >= 1.25 && buyPressure >= 0.65) {
    addCandidate(
      "SQUEEZE_BREAKOUT",
      "Volatility Squeeze Breakout",
      "BUY",
      72,
      `Squeeze breakout above $${bb.upper.toFixed(2)} (${volRatio.toFixed(1)}x vol, strong close).`,
      false,
      false,
      true
    );
  } else if (bb.bandwidthPct < 0.42 && cLast.close < bb.lower && volRatio >= 1.25 && sellPressure >= 0.65) {
    addCandidate(
      "SQUEEZE_BREAKOUT",
      "Volatility Squeeze Breakout",
      "SELL",
      72,
      `Squeeze breakdown below $${bb.lower.toFixed(2)} (${volRatio.toFixed(1)}x vol, strong close).`,
      false,
      false,
      true
    );
  }

  // 5. Trend Following (MTF + ADX + Orderflow)
  if (adx >= 25 && ema9 > ema21 && ema21 > ema50 && cLast.close > ema200 && buyPressure >= 0.6 && rsi < 70) {
    addCandidate(
      "TREND_FOLLOWING",
      "Trend Following (MTF)",
      "BUY",
      70 + (htfScore >= 2 ? 8 : 0),
      `ADX ${adx} uptrend: Price > EMA9 > EMA21 > EMA50 > EMA200.`,
      true,
      false
    );
  } else if (adx >= 25 && ema9 < ema21 && ema21 < ema50 && cLast.close < ema200 && sellPressure >= 0.6 && rsi > 30) {
    addCandidate(
      "TREND_FOLLOWING",
      "Trend Following (MTF)",
      "SELL",
      70 + (htfScore <= -2 ? 8 : 0),
      `ADX ${adx} downtrend: Price < EMA9 < EMA21 < EMA50 < EMA200.`,
      true,
      false
    );
  }

  // 6. Breakout & Retest (Strict: requires clean level break + low-vol retest + high-vol confirmation)
  const range20High = Math.max(...confirmedCandles.slice(-24, -4).map((c) => c.high));
  const range20Low = Math.min(...confirmedCandles.slice(-24, -4).map((c) => c.low));
  if (
    cPrev2.close > range20High &&
    cPrev.low <= range20High + atr * 0.2 &&
    cPrev.close >= range20High - atr * 0.1 &&
    cLast.close > cPrev.high &&
    volRatio >= 1.15 &&
    buyPressure >= 0.65
  ) {
    addCandidate(
      "BREAKOUT_RETEST",
      "Breakout & Retest",
      "BUY",
      72,
      `Confirmed break & retest of $${range20High.toFixed(2)} with ${(buyPressure * 100).toFixed(0)}% buy flow.`,
      false,
      false,
      true
    );
  } else if (
    cPrev2.close < range20Low &&
    cPrev.high >= range20Low - atr * 0.2 &&
    cPrev.close <= range20Low + atr * 0.1 &&
    cLast.close < cPrev.low &&
    volRatio >= 1.15 &&
    sellPressure >= 0.65
  ) {
    addCandidate(
      "BREAKOUT_RETEST",
      "Breakout & Retest",
      "SELL",
      72,
      `Confirmed breakdown & retest of $${range20Low.toFixed(2)} with ${(sellPressure * 100).toFixed(0)}% sell flow.`,
      false,
      false,
      true
    );
  }

  // 7. Previous Day High / Low Reversal (Strict: strong wick rejection + volume surge)
  if (pdl && cPrev.low < pdl && cLast.close > pdl && prevLowerWick >= prevRange * 0.4 && buyPressure >= 0.65 && volRatio >= 1.2) {
    addCandidate(
      "PDHL_REVERSAL",
      "Prev Day H/L Reversal",
      "BUY",
      74,
      `Liquidity sweep & strong reclaim of PDL ($${pdl.toFixed(2)}) with ${volRatio.toFixed(1)}x vol.`,
      false,
      true,
      true
    );
  } else if (pdh && cPrev.high > pdh && cLast.close < pdh && prevUpperWick >= prevRange * 0.4 && sellPressure >= 0.65 && volRatio >= 1.2) {
    addCandidate(
      "PDHL_REVERSAL",
      "Prev Day H/L Reversal",
      "SELL",
      74,
      `Liquidity sweep & strong rejection of PDH ($${pdh.toFixed(2)}) with ${volRatio.toFixed(1)}x vol.`,
      false,
      true,
      true
    );
  }

  // 8. Market Structure Reversal (CHoCH — proven winner on 5m)
  if (cPrev2.close < ema21 && cLast.close > priorHigh && cLast.close > ema21 && buyPressure >= 0.62) {
    addCandidate(
      "STRUCTURE_REVERSAL",
      "Market Structure (CHoCH)",
      "BUY",
      71,
      `Bullish CHoCH: displaced above $${priorHigh.toFixed(2)} swing high.`,
      false,
      false,
      true
    );
  } else if (cPrev2.close > ema21 && cLast.close < priorLow && cLast.close < ema21 && sellPressure >= 0.62) {
    addCandidate(
      "STRUCTURE_REVERSAL",
      "Market Structure (CHoCH)",
      "SELL",
      71,
      `Bearish CHoCH: displaced below $${priorLow.toFixed(2)} swing low.`,
      false,
      false,
      true
    );
  }

  // 9. Trend Pullback (Requires ADX >= 22 + pullback into EMA21 + engulfing/orderflow bounce)
  if (
    adx >= 22 &&
    ema21 > ema50 &&
    cPrev.low <= ema21 * 1.0005 &&
    cPrev.low >= ema50 &&
    cLast.close > cPrev.high &&
    buyPressure >= 0.65
  ) {
    addCandidate(
      "TREND_PULLBACK",
      "Trend Pullback",
      "BUY",
      70,
      `ADX ${adx} uptrend pullback bounced off EMA21 ($${ema21.toFixed(2)}).`,
      true,
      false
    );
  } else if (
    adx >= 22 &&
    ema21 < ema50 &&
    cPrev.high >= ema21 * 0.9995 &&
    cPrev.high <= ema50 &&
    cLast.close < cPrev.low &&
    sellPressure >= 0.65
  ) {
    addCandidate(
      "TREND_PULLBACK",
      "Trend Pullback",
      "SELL",
      70,
      `ADX ${adx} downtrend pullback rejected EMA21 ($${ema21.toFixed(2)}).`,
      true,
      false
    );
  }

  // 10. Session-Based Trading (Use bar timestamp UTC hour so backtester & live match!)
  const barHourUtc = new Date(cLast.time * 1000).getUTCHours();
  if (barHourUtc >= 7 && barHourUtc < 16) {
    const asianBars = confirmedCandles.filter((c) => {
      const hr = new Date(c.time * 1000).getUTCHours();
      return new Date(c.time * 1000).toISOString().slice(0, 10) === todayStr && hr >= 0 && hr < 7;
    });
    if (asianBars.length >= 4) {
      const aHigh = Math.max(...asianBars.map((x) => x.high));
      const aLow = Math.min(...asianBars.map((x) => x.low));
      if (cLast.close > aHigh && cPrev.close <= aHigh && buyPressure >= 0.62) {
        addCandidate(
          "SESSION_TRADING",
          "Session Open Expansion",
          "BUY",
          74,
          `London/NY expansion breakout above Asian High ($${aHigh.toFixed(2)}).`,
          false,
          false,
          true
        );
      } else if (cLast.close < aLow && cPrev.close >= aLow && sellPressure >= 0.62) {
        addCandidate(
          "SESSION_TRADING",
          "Session Open Expansion",
          "SELL",
          74,
          `London/NY expansion breakdown below Asian Low ($${aLow.toFixed(2)}).`,
          false,
          false,
          true
        );
      }
    }
  }

  // 11. Momentum Trading (MACD + Volume + EMA alignment)
  if (
    macdHist > 0 &&
    macdHist > macdHistPrev &&
    ema9 > ema21 &&
    volRatio >= 1.45 &&
    rsi > 52 &&
    rsi < 69 &&
    buyPressure >= 0.68
  ) {
    addCandidate(
      "MOMENTUM_TRADING",
      "MACD + Volume Momentum",
      "BUY",
      69,
      `Bullish MACD surge with ${volRatio.toFixed(1)}x vol & ${(buyPressure * 100).toFixed(0)}% buy flow.`,
      true,
      false,
      true
    );
  } else if (
    macdHist < 0 &&
    macdHist < macdHistPrev &&
    ema9 < ema21 &&
    volRatio >= 1.45 &&
    rsi < 48 &&
    rsi > 31 &&
    sellPressure >= 0.68
  ) {
    addCandidate(
      "MOMENTUM_TRADING",
      "MACD + Volume Momentum",
      "SELL",
      69,
      `Bearish MACD surge with ${volRatio.toFixed(1)}x vol & ${(sellPressure * 100).toFixed(0)}% sell flow.`,
      true,
      false,
      true
    );
  }

  // 12. EMA 50/100 + 200 Trend Cross (Muse AI Trend Following)
  const ema100Arr = calcEMA(closes, Math.min(100, closes.length));
  const ema100 = ema100Arr[ema100Arr.length - 1];
  const ema100Prev = ema100Arr[ema100Arr.length - 2];
  const ema50Prev = ema50Arr[ema50Arr.length - 2];
  if (cLast.close > ema200 && ema50Prev <= ema100Prev && ema50 > ema100 && buyPressure >= 0.55) {
    addCandidate(
      "EMA_CROSS_200",
      "EMA 50/100 + 200 Trend Cross",
      "BUY",
      74,
      `EMA50 ($${ema50.toFixed(2)}) crossed above EMA100 above EMA200 ($${ema200.toFixed(2)}).`,
      true,
      false
    );
  } else if (cLast.close < ema200 && ema50Prev >= ema100Prev && ema50 < ema100 && sellPressure >= 0.55) {
    addCandidate(
      "EMA_CROSS_200",
      "EMA 50/100 + 200 Trend Cross",
      "SELL",
      74,
      `EMA50 ($${ema50.toFixed(2)}) crossed below EMA100 below EMA200 ($${ema200.toFixed(2)}).`,
      true,
      false
    );
  }

  // 13. Asia 00-07 London Breakout (Muse AI Session Breakout)
  if (barHourUtc >= 7 && barHourUtc < 12) {
    const asiaBars = confirmedCandles.filter((c) => {
      const hr = new Date(c.time * 1000).getUTCHours();
      return new Date(c.time * 1000).toISOString().slice(0, 10) === todayStr && hr >= 0 && hr < 7;
    });
    if (asiaBars.length >= 6) {
      const aHigh = Math.max(...asiaBars.map((x) => x.high));
      const aLow = Math.min(...asiaBars.map((x) => x.low));
      const asiaRange = aHigh - aLow;
      if (asiaRange <= atr * 4.5) {
        if (cLast.close > aHigh && cPrev.close <= aHigh && buyPressure >= 0.6) {
          addCandidate(
            "ASIAN_LONDON_BREAKOUT",
            "Asia 00-07 London Breakout",
            "BUY",
            75,
            `London open closed above 00-07 Asia High ($${aHigh.toFixed(2)}, range $${asiaRange.toFixed(1)}).`,
            false,
            false,
            true
          );
        } else if (cLast.close < aLow && cPrev.close >= aLow && sellPressure >= 0.6) {
          addCandidate(
            "ASIAN_LONDON_BREAKOUT",
            "Asia 00-07 London Breakout",
            "SELL",
            75,
            `London open closed below 00-07 Asia Low ($${aLow.toFixed(2)}, range $${asiaRange.toFixed(1)}).`,
            false,
            false,
            true
          );
        }
      }
    }
  }

  // ============================================================================
  // Signal Conflict Resolution (Score- & Structure-based, NOT naive vote counting)
  // ============================================================================
  const buys = rawCandidates.filter((s) => s.side === "BUY");
  const sells = rawCandidates.filter((s) => s.side === "SELL");
  let conflictSummary: string | null = null;
  let finalSignals = rawCandidates;

  if (buys.length > 0 && sells.length > 0) {
    const buyScore = buys.reduce((s, x) => s + x.confidence, 0) + (htfScore > 0 ? htfScore * 8 : 0);
    const sellScore = sells.reduce((s, x) => s + x.confidence, 0) + (htfScore < 0 ? Math.abs(htfScore) * 8 : 0);
    const winnerSide: "BUY" | "SELL" = buyScore >= sellScore ? "BUY" : "SELL";

    finalSignals = rawCandidates.map((s) =>
      s.side === winnerSide
        ? s
        : {
            ...s,
            status: "CONFLICT_FILTERED",
            blockReason: `Filtered by Conflict Resolver (${winnerSide} aligned stronger with ${conditionLabel} & HTF)`,
          }
    );
    conflictSummary = `Conflict Resolved → ${winnerSide} (${buys.length} BUY vs ${sells.length} SELL; ${conditionLabel}, 1H=${h1Dir}, 4H=${h4Dir})`;
  }

  return {
    signals: finalSignals.sort((a, b) => b.confidence - a.confidence),
    conflictSummary,
    overview: {
      daily: d1Dir,
      h4: h4Dir,
      h1: h1Dir,
      condition,
      conditionLabel,
      adx,
      atr,
      rsi,
      vwap,
      pdh,
      pdl,
      session: sessionInfo.label,
    },
  };
}
