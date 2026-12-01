import { getSettingValue, setSettingValue } from "./db";
import { GoldCandle } from "./ctrader";

export type GoldStrategyId =
  | "LIQUIDITY_FVG"
  | "VWAP_EMA_MOMENTUM"
  | "RSI_BB_MEAN_REVERT"
  | "SQUEEZE_BREAKOUT";

export type BotExecutionMode = "OFF" | "SEMI_AUTO" | "FULL_AUTO";
export type SignalFrequencyMode = "AGGRESSIVE" | "BALANCED" | "CONSERVATIVE";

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
  entryPrice: number;
  stopLoss: number;
  takeProfit: number;
  slDistance: number;
  tpDistance: number;
  rrRatio: number;
  suggestedLots: number;
  estimatedRiskUsd: number;
  reason: string;
  timestamp: number;
  status: "ACTIVE" | "EXECUTED" | "BLOCKED_RISK";
  blockReason?: string;
}

export interface GoldAuditEntry {
  id: string;
  timestamp: number;
  type: "SIGNAL" | "ORDER" | "RISK_GUARD" | "SLTP_MANAGE" | "INFO";
  message: string;
}

export interface GoldEngineState {
  lastAutoOrderAt: number;
  lastSignalId?: string;
  signals: GoldSignal[];
  auditLog: GoldAuditEntry[];
}

export const GOLD_CONFIG_KEY = "gold_portal_config_v1";
export const GOLD_STATE_KEY = "gold_portal_state_v1";

export const DEFAULT_GOLD_CONFIG: GoldPortalConfig = {
  mode: "SEMI_AUTO",
  frequency: "AGGRESSIVE",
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
    signals: state.signals.slice(0, 30),
    auditLog: state.auditLog.slice(0, 50),
  });
}

// ============================================================================
// Technical Indicators for Gold (XAUUSD)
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
  const rs = avgGain / avgLoss;
  return Number((100 - 100 / (1 + rs)).toFixed(2));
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
  const slice = candles.slice(-60);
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

export function getCurrentTradingSession(): {
  session: "ASIAN" | "LONDON" | "NY_OVERLAP" | "NEW_YORK" | "OFF_HOURS";
  label: string;
} {
  const hourUtc = new Date().getUTCHours();
  if (hourUtc >= 12 && hourUtc < 16) return { session: "NY_OVERLAP", label: "London / NY Overlap (Peak Gold)" };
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
  // 1.00 lot XAUUSD = 100 oz -> $1 move = $100 PnL -> 0.01 lot = $1 per $1 move
  const rawLots = targetRisk / (slDist * 100);
  const steppedLots = Math.floor(rawLots * 100) / 100;
  const lots = Math.max(0.01, Math.min(params.maxLots, steppedLots));
  const estimatedRiskUsd = Number((lots * slDist * 100).toFixed(2));
  const minLotRiskUsd = Number((0.01 * slDist * 100).toFixed(2));
  return { lots, estimatedRiskUsd, minLotRiskUsd };
}

// ============================================================================
// Frequent Gold Signal Analyzer
// ============================================================================
export function analyzeGoldSignals(params: {
  candles: GoldCandle[];
  config: GoldPortalConfig;
  equity: number;
  currentPrice?: number;
}): {
  signals: GoldSignal[];
  telemetry: {
    price: number;
    atr: number;
    rsi: number;
    ema9: number;
    ema21: number;
    ema50: number;
    vwap: number;
    bbUpper: number;
    bbLower: number;
    bbPercentB: number;
    session: string;
    bias: "BULLISH" | "BEARISH" | "NEUTRAL";
  };
} {
  const { candles, config, equity } = params;
  if (candles.length < 30) {
    const p = params.currentPrice || 2650;
    return {
      signals: [],
      telemetry: {
        price: p,
        atr: 2.5,
        rsi: 50,
        ema9: p,
        ema21: p,
        ema50: p,
        vwap: p,
        bbUpper: p + 4,
        bbLower: p - 4,
        bbPercentB: 0.5,
        session: getCurrentTradingSession().label,
        bias: "NEUTRAL",
      },
    };
  }

  const closes = candles.map((c) => c.close);
  const last = candles[candles.length - 1];
  const prev = candles[candles.length - 2];
  const prev2 = candles[candles.length - 3];
  const price = params.currentPrice || last.close;

  const ema9Arr = calcEMA(closes, 9);
  const ema21Arr = calcEMA(closes, 21);
  const ema50Arr = calcEMA(closes, 50);
  const ema9 = ema9Arr[ema9Arr.length - 1];
  const ema21 = ema21Arr[ema21Arr.length - 1];
  const ema50 = ema50Arr[ema50Arr.length - 1];
  const rsi = calcRSI(closes, 14);
  const atr = calcATR(candles, 14);
  const bb = calcBollinger(closes, 20, 2);
  const vwap = calcSessionVWAP(candles);
  const sessionInfo = getCurrentTradingSession();

  const minConfidence =
    config.frequency === "AGGRESSIVE" ? 54 : config.frequency === "BALANCED" ? 66 : 78;

  const slDistance = Number(Math.max(1.2, atr * config.atrSlMultiplier).toFixed(2));
  const tpDistance = Number((slDistance * config.defaultRrRatio).toFixed(2));
  const sizing = calculateRiskLotSize({
    equity,
    riskPct: config.riskPerTradePct,
    slDistanceUsd: slDistance,
    maxLots: config.maxLots,
  });

  const candidates: GoldSignal[] = [];

  const pushSignal = (
    strategy: GoldStrategyId,
    strategyLabel: string,
    side: "BUY" | "SELL",
    confidence: number,
    reason: string
  ) => {
    if (!config.enabledStrategies.includes(strategy)) return;
    if (confidence < minConfidence) return;
    const stopLoss = Number((side === "BUY" ? price - slDistance : price + slDistance).toFixed(2));
    const takeProfit = Number((side === "BUY" ? price + tpDistance : price - tpDistance).toFixed(2));
    candidates.push({
      id: `${strategy}_${side}_${last.time}`,
      strategy,
      strategyLabel,
      side,
      timeframe: config.timeframe,
      confidence: Math.min(96, Math.round(confidence)),
      entryPrice: Number(price.toFixed(2)),
      stopLoss,
      takeProfit,
      slDistance,
      tpDistance,
      rrRatio: config.defaultRrRatio,
      suggestedLots: sizing.lots,
      estimatedRiskUsd: sizing.estimatedRiskUsd,
      reason,
      timestamp: Date.now(),
      status: "ACTIVE",
    });
  };

  // 1. Liquidity Sweep + FVG Scalper
  const lookback = candles.slice(-14, -2);
  const recentLow = Math.min(...lookback.map((c) => c.low));
  const recentHigh = Math.max(...lookback.map((c) => c.high));
  const bullFvg = prev.low > prev2.high || (prev.low < recentLow && last.close > prev.open);
  const bearFvg = prev.high < prev2.low || (prev.high > recentHigh && last.close < prev.open);

  if (prev.low <= recentLow && last.close > recentLow && last.close > last.open) {
    let conf = 64;
    if (bullFvg) conf += 10;
    if (price > ema21) conf += 8;
    if (rsi < 45) conf += 6;
    pushSignal(
      "LIQUIDITY_FVG",
      "Liquidity Sweep + FVG",
      "BUY",
      conf,
      `Swept $${recentLow.toFixed(2)} liquidity low & reclaimed with bullish displacement.`
    );
  } else if (prev.high >= recentHigh && last.close < recentHigh && last.close < last.open) {
    let conf = 64;
    if (bearFvg) conf += 10;
    if (price < ema21) conf += 8;
    if (rsi > 55) conf += 6;
    pushSignal(
      "LIQUIDITY_FVG",
      "Liquidity Sweep + FVG",
      "SELL",
      conf,
      `Swept $${recentHigh.toFixed(2)} liquidity high & rejected with bearish displacement.`
    );
  }

  // 2. VWAP + EMA Momentum Rider
  if (ema9 > ema21 && price > vwap && rsi >= 48 && rsi <= 70 && last.close > prev.close) {
    let conf = 58;
    if (ema21 > ema50) conf += 12;
    if (last.close > ema9) conf += 6;
    if (sessionInfo.session === "NY_OVERLAP" || sessionInfo.session === "LONDON") conf += 6;
    pushSignal(
      "VWAP_EMA_MOMENTUM",
      "VWAP + EMA Momentum",
      "BUY",
      conf,
      `Bullish EMA(9>21) stack above VWAP ($${vwap.toFixed(2)}) with RSI ${rsi}.`
    );
  } else if (ema9 < ema21 && price < vwap && rsi <= 52 && rsi >= 30 && last.close < prev.close) {
    let conf = 58;
    if (ema21 < ema50) conf += 12;
    if (last.close < ema9) conf += 6;
    if (sessionInfo.session === "NY_OVERLAP" || sessionInfo.session === "LONDON") conf += 6;
    pushSignal(
      "VWAP_EMA_MOMENTUM",
      "VWAP + EMA Momentum",
      "SELL",
      conf,
      `Bearish EMA(9<21) stack below VWAP ($${vwap.toFixed(2)}) with RSI ${rsi}.`
    );
  }

  // 3. RSI + Bollinger Mean Reversion
  const lowerWick = Math.min(last.open, last.close) - last.low;
  const upperWick = last.high - Math.max(last.open, last.close);
  const body = Math.max(0.05, Math.abs(last.close - last.open));

  if (bb.percentB <= 0.14 && rsi <= 36) {
    let conf = 60;
    if (rsi <= 30) conf += 10;
    if (lowerWick > body * 0.8) conf += 8;
    pushSignal(
      "RSI_BB_MEAN_REVERT",
      "RSI + BB Snapback",
      "BUY",
      conf,
      `Oversold Gold at lower Bollinger Band (%B ${(bb.percentB * 100).toFixed(0)}%, RSI ${rsi}).`
    );
  } else if (bb.percentB >= 0.86 && rsi >= 64) {
    let conf = 60;
    if (rsi >= 70) conf += 10;
    if (upperWick > body * 0.8) conf += 8;
    pushSignal(
      "RSI_BB_MEAN_REVERT",
      "RSI + BB Snapback",
      "SELL",
      conf,
      `Overbought Gold at upper Bollinger Band (%B ${(bb.percentB * 100).toFixed(0)}%, RSI ${rsi}).`
    );
  }

  // 4. Volatility Squeeze Breakout
  const avgVol = candles.slice(-20, -1).reduce((s, c) => s + c.volume, 0) / 19;
  const volSpike = last.volume > avgVol * 1.35;
  if (bb.bandwidthPct < 0.45 && last.close > bb.upper && last.close > last.open) {
    let conf = 62;
    if (volSpike) conf += 12;
    if (price > ema21) conf += 6;
    pushSignal(
      "SQUEEZE_BREAKOUT",
      "Volatility Breakout",
      "BUY",
      conf,
      `Gold breaking upward out of BB compression ($${bb.upper.toFixed(2)}).`
    );
  } else if (bb.bandwidthPct < 0.45 && last.close < bb.lower && last.close < last.open) {
    let conf = 62;
    if (volSpike) conf += 12;
    if (price < ema21) conf += 6;
    pushSignal(
      "SQUEEZE_BREAKOUT",
      "Volatility Breakout",
      "SELL",
      conf,
      `Gold breaking downward out of BB compression ($${bb.lower.toFixed(2)}).`
    );
  }

  const bias: "BULLISH" | "BEARISH" | "NEUTRAL" =
    ema9 > ema21 && price > vwap ? "BULLISH" : ema9 < ema21 && price < vwap ? "BEARISH" : "NEUTRAL";

  return {
    signals: candidates.sort((a, b) => b.confidence - a.confidence),
    telemetry: {
      price: Number(price.toFixed(2)),
      atr,
      rsi,
      ema9: Number(ema9.toFixed(2)),
      ema21: Number(ema21.toFixed(2)),
      ema50: Number(ema50.toFixed(2)),
      vwap,
      bbUpper: Number(bb.upper.toFixed(2)),
      bbLower: Number(bb.lower.toFixed(2)),
      bbPercentB: Number(bb.percentB.toFixed(2)),
      session: sessionInfo.label,
      bias,
    },
  };
}
