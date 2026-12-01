import { getSettingValue, setSettingValue } from "./db";
import { GoldCandle } from "./ctrader";

export type GoldStrategyId =
  | "LIQUIDITY_FVG"
  | "VWAP_EMA_MOMENTUM"
  | "RSI_BB_MEAN_REVERT"
  | "SQUEEZE_BREAKOUT"
  | "TREND_FOLLOWING"
  | "BREAKOUT_RETEST"
  | "PDHL_REVERSAL"
  | "STRUCTURE_REVERSAL"
  | "TREND_PULLBACK"
  | "SESSION_TRADING"
  | "MOMENTUM_TRADING";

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
  defaultRrRatio: 1.8,
  atrSlMultiplier: 1.4,
  maxOpenPositions: 2,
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

  // Dynamic Structure-Aware SL & TP1/TP2/TP3
  const swingWindow = confirmedCandles.slice(-16);
  const recentSwingLow = Math.min(...swingWindow.map((c) => c.low));
  const recentSwingHigh = Math.max(...swingWindow.map((c) => c.high));

  const minConfidence =
    config.frequency === "AGGRESSIVE" ? 56 : config.frequency === "BALANCED" ? 68 : 79;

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
    isMeanRevert: boolean
  ) => {
    if (!config.enabledStrategies.includes(strategy)) return;

    // Market Condition & HTF adjustments
    let conf = baseConfidence;
    if (side === "BUY" && htfScore > 0) conf += htfScore * 3;
    if (side === "SELL" && htfScore < 0) conf += Math.abs(htfScore) * 3;
    if (side === "BUY" && htfScore < -1) conf -= 10;
    if (side === "SELL" && htfScore > 1) conf -= 10;

    // Regime compatibility checks
    if (isTrendStrategy && (condition === "SIDEWAYS" || condition === "CONSOLIDATION")) {
      conf -= 18; // avoid trend-following chops in sideways ranges
    }
    if (isMeanRevert && ((condition === "STRONG_BULL_TREND" && side === "SELL") || (condition === "STRONG_BEAR_TREND" && side === "BUY"))) {
      conf -= 22; // do not blindly fight a strong trend
    }

    if (conf < minConfidence) return;

    // Dynamic SL bounded by ATR & recent swing structure (never wider than 2.2x ATR)
    const atrSl = atr * config.atrSlMultiplier;
    const structDist =
      side === "BUY"
        ? Math.max(1.0, livePrice - recentSwingLow + atr * 0.25)
        : Math.max(1.0, recentSwingHigh - livePrice + atr * 0.25);
    const slDistance = Number(Math.max(1.2, Math.min(atr * 2.2, Math.max(atrSl, structDist * 0.85))).toFixed(2));

    const tp1Dist = Number((slDistance * 1.1).toFixed(2));
    const tp2Dist = Number((slDistance * config.defaultRrRatio).toFixed(2));
    const tp3Dist = Number((slDistance * Math.max(2.6, config.defaultRrRatio * 1.6)).toFixed(2));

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
      confidence: Math.min(96, Math.round(conf)),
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

  // 1. Liquidity Sweep + FVG
  const lookback14 = confirmedCandles.slice(-15, -1);
  const priorLow = Math.min(...lookback14.map((c) => c.low));
  const priorHigh = Math.max(...lookback14.map((c) => c.high));
  if (cPrev.low <= priorLow && cLast.close > priorLow && cLast.close > cLast.open) {
    addCandidate(
      "LIQUIDITY_FVG",
      "Liquidity Sweep + FVG",
      "BUY",
      66 + (cLast.low > cPrev2.high ? 8 : 0),
      `Confirmed sweep below $${priorLow.toFixed(2)} & bullish reclaim.`,
      false,
      false
    );
  } else if (cPrev.high >= priorHigh && cLast.close < priorHigh && cLast.close < cLast.open) {
    addCandidate(
      "LIQUIDITY_FVG",
      "Liquidity Sweep + FVG",
      "SELL",
      66 + (cLast.high < cPrev2.low ? 8 : 0),
      `Confirmed sweep above $${priorHigh.toFixed(2)} & bearish rejection.`,
      false,
      false
    );
  }

  // 2. VWAP + EMA Momentum
  if (ema9 > ema21 && cLast.close > vwap && rsi >= 48 && rsi <= 70 && cLast.close > cPrev.close) {
    addCandidate(
      "VWAP_EMA_MOMENTUM",
      "VWAP + EMA Momentum",
      "BUY",
      62 + (ema21 > ema50 ? 10 : 0),
      `EMA(9>21) bullish momentum above VWAP ($${vwap.toFixed(2)}), RSI ${rsi}.`,
      true,
      false
    );
  } else if (ema9 < ema21 && cLast.close < vwap && rsi <= 52 && rsi >= 30 && cLast.close < cPrev.close) {
    addCandidate(
      "VWAP_EMA_MOMENTUM",
      "VWAP + EMA Momentum",
      "SELL",
      62 + (ema21 < ema50 ? 10 : 0),
      `EMA(9<21) bearish momentum below VWAP ($${vwap.toFixed(2)}), RSI ${rsi}.`,
      true,
      false
    );
  }

  // 3. RSI + BB Mean Reversion
  if (bb.percentB <= 0.12 && rsi <= 35 && cLast.close > cLast.open) {
    addCandidate(
      "RSI_BB_MEAN_REVERT",
      "RSI + BB Snapback",
      "BUY",
      64 + (rsi <= 28 ? 8 : 0),
      `Bullish reversal candle at lower BB (%B ${(bb.percentB * 100).toFixed(0)}%, RSI ${rsi}).`,
      false,
      true
    );
  } else if (bb.percentB >= 0.88 && rsi >= 65 && cLast.close < cLast.open) {
    addCandidate(
      "RSI_BB_MEAN_REVERT",
      "RSI + BB Snapback",
      "SELL",
      64 + (rsi >= 72 ? 8 : 0),
      `Bearish reversal candle at upper BB (%B ${(bb.percentB * 100).toFixed(0)}%, RSI ${rsi}).`,
      false,
      true
    );
  }

  // 4. Volatility Squeeze Breakout
  const avgVol = confirmedCandles.slice(-21, -1).reduce((s, c) => s + c.volume, 0) / 20;
  if (bb.bandwidthPct < 0.45 && cLast.close > bb.upper && cLast.volume > avgVol * 1.2) {
    addCandidate(
      "SQUEEZE_BREAKOUT",
      "Volatility Squeeze Breakout",
      "BUY",
      68,
      `High-volume upside breakout above BB upper ($${bb.upper.toFixed(2)}).`,
      false,
      false
    );
  } else if (bb.bandwidthPct < 0.45 && cLast.close < bb.lower && cLast.volume > avgVol * 1.2) {
    addCandidate(
      "SQUEEZE_BREAKOUT",
      "Volatility Squeeze Breakout",
      "SELL",
      68,
      `High-volume downside breakdown below BB lower ($${bb.lower.toFixed(2)}).`,
      false,
      false
    );
  }

  // 5. Trend Following (MTF + ADX)
  if (adx >= 24 && ema21 > ema50 && cLast.close > ema200 && cLast.close > ema9) {
    addCandidate(
      "TREND_FOLLOWING",
      "Trend Following (MTF)",
      "BUY",
      68 + (htfScore >= 2 ? 10 : 0),
      `ADX ${adx} uptrend: Price > EMA21 > EMA50 > EMA200.`,
      true,
      false
    );
  } else if (adx >= 24 && ema21 < ema50 && cLast.close < ema200 && cLast.close < ema9) {
    addCandidate(
      "TREND_FOLLOWING",
      "Trend Following (MTF)",
      "SELL",
      68 + (htfScore <= -2 ? 10 : 0),
      `ADX ${adx} downtrend: Price < EMA21 < EMA50 < EMA200.`,
      true,
      false
    );
  }

  // 6. Breakout & Retest
  const range20High = Math.max(...confirmedCandles.slice(-22, -3).map((c) => c.high));
  const range20Low = Math.min(...confirmedCandles.slice(-22, -3).map((c) => c.low));
  if (cPrev.low <= range20High + atr * 0.25 && cPrev.close >= range20High && cLast.close > cPrev.high) {
    addCandidate(
      "BREAKOUT_RETEST",
      "Breakout & Retest",
      "BUY",
      70,
      `Broke & retested $${range20High.toFixed(2)} resistance as support.`,
      false,
      false
    );
  } else if (cPrev.high >= range20Low - atr * 0.25 && cPrev.close <= range20Low && cLast.close < cPrev.low) {
    addCandidate(
      "BREAKOUT_RETEST",
      "Breakout & Retest",
      "SELL",
      70,
      `Broke & retested $${range20Low.toFixed(2)} support as resistance.`,
      false,
      false
    );
  }

  // 7. Previous Day High / Low Reversal
  if (pdl && cPrev.low <= pdl && cLast.close > pdl && cLast.close > cLast.open) {
    addCandidate(
      "PDHL_REVERSAL",
      "Prev Day H/L Reversal",
      "BUY",
      70,
      `Swept Previous Day Low ($${pdl.toFixed(2)}) and closed back inside.`,
      false,
      true
    );
  } else if (pdh && cPrev.high >= pdh && cLast.close < pdh && cLast.close < cLast.open) {
    addCandidate(
      "PDHL_REVERSAL",
      "Prev Day H/L Reversal",
      "SELL",
      70,
      `Swept Previous Day High ($${pdh.toFixed(2)}) and closed back inside.`,
      false,
      true
    );
  }

  // 8. Market Structure Reversal (CHoCH)
  if (cPrev2.close < ema21 && cLast.close > priorHigh && cLast.close > ema21) {
    addCandidate(
      "STRUCTURE_REVERSAL",
      "Market Structure (CHoCH)",
      "BUY",
      67,
      `Bullish CHoCH: closed above prior swing high $${priorHigh.toFixed(2)}.`,
      false,
      false
    );
  } else if (cPrev2.close > ema21 && cLast.close < priorLow && cLast.close < ema21) {
    addCandidate(
      "STRUCTURE_REVERSAL",
      "Market Structure (CHoCH)",
      "SELL",
      67,
      `Bearish CHoCH: closed below prior swing low $${priorLow.toFixed(2)}.`,
      false,
      false
    );
  }

  // 9. Trend Pullback (EMA 21 / VWAP)
  if (ema21 > ema50 && cPrev.low <= ema21 * 1.0005 && cLast.close > ema9 && cLast.close > cLast.open) {
    addCandidate(
      "TREND_PULLBACK",
      "Trend Pullback",
      "BUY",
      68,
      `Uptrend pullback bounced off EMA21 ($${ema21.toFixed(2)}).`,
      true,
      false
    );
  } else if (ema21 < ema50 && cPrev.high >= ema21 * 0.9995 && cLast.close < ema9 && cLast.close < cLast.open) {
    addCandidate(
      "TREND_PULLBACK",
      "Trend Pullback",
      "SELL",
      68,
      `Downtrend pullback rejected EMA21 ($${ema21.toFixed(2)}).`,
      true,
      false
    );
  }

  // 10. Session-Based Trading (London / NY Overlap expansion)
  if (sessionInfo.session === "LONDON" || sessionInfo.session === "NY_OVERLAP") {
    const asianBars = confirmedCandles.filter((c) => {
      const hr = new Date(c.time * 1000).getUTCHours();
      return new Date(c.time * 1000).toISOString().slice(0, 10) === todayStr && hr >= 0 && hr < 7;
    });
    if (asianBars.length >= 4) {
      const aHigh = Math.max(...asianBars.map((x) => x.high));
      const aLow = Math.min(...asianBars.map((x) => x.low));
      if (cLast.close > aHigh && cPrev.close <= aHigh) {
        addCandidate(
          "SESSION_TRADING",
          "Session Open Expansion",
          "BUY",
          72,
          `${sessionInfo.label} breakout above Asian High ($${aHigh.toFixed(2)}).`,
          false,
          false
        );
      } else if (cLast.close < aLow && cPrev.close >= aLow) {
        addCandidate(
          "SESSION_TRADING",
          "Session Open Expansion",
          "SELL",
          72,
          `${sessionInfo.label} breakdown below Asian Low ($${aLow.toFixed(2)}).`,
          false,
          false
        );
      }
    }
  }

  // 11. Momentum Trading (MACD + Volume)
  if (macdHist > 0 && macdHist > macdHistPrev && cLast.volume > avgVol * 1.35 && rsi > 52 && rsi < 75) {
    addCandidate(
      "MOMENTUM_TRADING",
      "MACD + Volume Momentum",
      "BUY",
      66,
      `Expanding bullish MACD histogram with ${(cLast.volume / avgVol).toFixed(1)}x avg volume.`,
      true,
      false
    );
  } else if (macdHist < 0 && macdHist < macdHistPrev && cLast.volume > avgVol * 1.35 && rsi < 48 && rsi > 25) {
    addCandidate(
      "MOMENTUM_TRADING",
      "MACD + Volume Momentum",
      "SELL",
      66,
      `Expanding bearish MACD histogram with ${(cLast.volume / avgVol).toFixed(1)}x avg volume.`,
      true,
      false
    );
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
