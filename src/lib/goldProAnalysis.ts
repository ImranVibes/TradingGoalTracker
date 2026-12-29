import type { GoldCandle } from "./ctrader";
import {
  findConfirmedSwings,
  runGoldMultiTimeframeAnalysis,
  type AnalysisDirection,
  type AutoMultiAnalysis,
  type AutoSignalPlan,
} from "./goldAutoAnalysis";
import {
  computeAtrSeries,
  computeEmaLine,
  computeMacdSeries,
  computeRsiSeries,
  normalizeGoldCandles,
} from "./goldIndicators";

export type WaveKind = "BULLISH" | "BEARISH";
export type WavePhase = "COMING" | "RUNNING" | "FADING";
export type WaveHealth = "HEALTHY" | "WEAKENING" | "EXHAUSTED";

export interface GoldWaveRead {
  kind: WaveKind;
  phase: WavePhase;
  phaseLabel: string;
  /** Strength dots: 1 = weak, 2 = building, 3 = strong. */
  strength: 1 | 2 | 3;
  strengthLabel: "Weak" | "Building" | "Strong";
  strengthScore: number;
  /** 0-100: how far the leg has traveled compared with the average swing. */
  progress: number;
  momentum: number;
  volumeRatio: number;
  reasons: string[];
  target?: number;
  invalidation?: number;
  startPrice: number;
  startTime: number;
  // Advanced fields
  velocity: number;
  barsInWave: number;
  waveHealth: WaveHealth;
  continuationPct: number;
  divergence: boolean;
  divergenceNote: string;
}

export interface OrderFlowRead {
  /** Share of buying volume in the last 20 bars, 0-100. */
  buyPressure: number;
  deltaPct: number;
  cvdTrend: "RISING" | "FALLING" | "FLAT";
  volumeRatio: number;
  volumeAvailable: boolean;
  absorption: "BUYERS" | "SELLERS" | "NONE";
  sweep: { side: "HIGH" | "LOW"; price: number; barsAgo: number } | null;
  imbalance: number;
  bias: "BULLISH" | "BEARISH" | "NEUTRAL";
  score: number;
  label: string;
  reasons: string[];
  // Advanced fields
  stackedImbalance: number;
  cvdSlope: number;
  deltaDivergence: boolean;
  deltaDivergenceNote: string;
  absorptionStrength: number;
  regime: "ACCUMULATION" | "DISTRIBUTION" | "NEUTRAL";
  flowScore: number;
}

export interface GoldSessionRead {
  session: "ASIA" | "LONDON" | "NEW_YORK" | "OVERLAP" | "OFF_HOURS";
  sessionLabel: string;
  killzone: boolean;
  asianRange: { high: number; low: number; broken: "UP" | "DOWN" | null; distanceAtr: number; forming: boolean } | null;
  roundLevels: { above: number; below: number; minorAbove: number; minorBelow: number; step: number };
  volatility: { atr: number; atrPct: number; state: "LOW" | "NORMAL" | "HIGH" };
  note: string;
  // Advanced fields
  killzoneName: string;
  dayOfWeek: string;
  dayBias: "TREND" | "RANGE" | "MIXED";
  bestWindow: string;
  eventRisk: "LOW" | "MEDIUM" | "HIGH";
}

export interface GoldMacroInput {
  dxyChangePct?: number | null;
  us10yChangePct?: number | null;
  us10yYield?: number | null;
  dxyPrice?: number | null;
  /** US 10Y real yield (FRED DFII10) when available. */
  usRealYield?: number | null;
  /** COMEX GC=F futures price for spot/futures basis. */
  goldFuturesPrice?: number | null;
  /** Current gold spot reference used for basis (optional). */
  spotGoldPrice?: number | null;
}

export interface GoldMacroRead {
  available: boolean;
  score: number;
  bias: "BULLISH" | "BEARISH" | "NEUTRAL";
  label: string;
  notes: string[];
  dxyChangePct: number | null;
  dxyPrice?: number | null;
  us10yChangePct: number | null;
  us10yYield: number | null;
  // Advanced fields
  regime: "RISK_ON" | "RISK_OFF" | "MIXED";
  dxyRegime: "STRONG" | "WEAK" | "NEUTRAL";
  yieldRegime: "HIGH" | "LOW" | "NEUTRAL";
  /** US real yield (N/A when the free feed is unavailable). */
  usRealYield?: number | null;
  /** GC=F futures minus spot reference in USD (N/A when unavailable). */
  goldFuturesBasis?: number | null;
}

export type SuperGrade = "A+" | "A" | "B" | "C";

export interface ConfluenceCheck {
  label: string;
  passed: boolean;
  weight: number;
  note: string;
}

export interface TradePlan {
  side: "BUY" | "SELL";
  entry: number;
  stopLoss: number;
  tp1: number;
  tp2: number;
  rr: number;
  invalidation: number;
  note: string;
}

export interface SuperSignalPlan extends AutoSignalPlan {
  grade: SuperGrade;
  gradeLabel: string;
  superScore: number;
  confidence: number;
  confluenceChecks: ConfluenceCheck[];
  tradePlan: TradePlan | null;
}

export interface GoldSuperAnalysis {
  ready: boolean;
  multi: AutoMultiAnalysis;
  wave: GoldWaveRead | null;
  orderFlow: OrderFlowRead | null;
  session: GoldSessionRead | null;
  macro: GoldMacroRead;
  /** Signed conviction score, -100 (bearish) to +100 (bullish). */
  superScore: number;
  grade: SuperGrade;
  gradeLabel: string;
  /** Gated high-quality signal. Null when the setup is not strong enough. */
  signal: SuperSignalPlan | null;
  waitReason?: string;
  signalStats: { wins: number; losses: number; open: number };
  headline: string;
  confidence: number;
  confluenceChecks: ConfluenceCheck[];
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function round2(v: number): number {
  return Number(v.toFixed(2));
}

function lastOf<T>(arr: T[]): T | undefined {
  return arr.length ? arr[arr.length - 1] : undefined;
}

function validCandles(candles: GoldCandle[]): GoldCandle[] {
  return (candles || [])
    .filter(
      (c) =>
        c &&
        Number.isFinite(c.time) &&
        Number.isFinite(c.close) &&
        c.close > 0 &&
        Number.isFinite(c.high) &&
        Number.isFinite(c.low)
    )
    .slice()
    .sort((a, b) => a.time - b.time);
}

function median(values: number[]): number {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

function linearSlope(values: number[]): number {
  const n = values.length;
  if (n < 3) return 0;
  let sx = 0, sy = 0, sxx = 0, sxy = 0;
  for (let i = 0; i < n; i++) {
    sx += i;
    sy += values[i];
    sxx += i * i;
    sxy += i * values[i];
  }
  const denom = n * sxx - sx * sx;
  if (denom === 0) return 0;
  return (n * sxy - sx * sy) / denom;
}

/**
 * Gold wave read. A "wave" is the current impulse leg between confirmed swings.
 */
export function computeGoldWave(
  candles: GoldCandle[],
  htfDirection: AnalysisDirection,
  combinedDirection: AnalysisDirection
): GoldWaveRead | null {
  const valid = validCandles(candles);
  if (valid.length < 60) return null;
  const bars = valid.slice(-420);
  const n = bars.length;
  const lastPrice = bars[n - 1].close;

  const atrSeries = computeAtrSeries(bars, 14);
  const atrRaw = lastOf(atrSeries)?.value || 0;
  const atr = Math.max(atrRaw > 0 ? atrRaw : lastPrice * 0.002, lastPrice * 0.0004);

  const swings = findConfirmedSwings(bars, atr);
  if (swings.length < 3) return null;
  const lastSwing = swings[swings.length - 1];

  const ema20 = computeEmaLine(bars, 20);
  const ema50 = computeEmaLine(bars, 50);
  const ema200 = computeEmaLine(bars, 200);
  const e20 = lastOf(ema20)?.value ?? lastPrice;
  const e50 = lastOf(ema50)?.value ?? lastPrice;
  const e200 = lastOf(ema200)?.value ?? lastPrice;
  const rsiSeries = computeRsiSeries(bars, 14);
  // Smoothed RSI over the last few bars so one candle does not flip the wave.
  const rsiWindow = rsiSeries.slice(-5);
  const rsi = rsiWindow.length ? rsiWindow.reduce((a, b) => a + b.value, 0) / rsiWindow.length : 50;
  const rsiPrev = rsiSeries.length > 6 ? rsiSeries[rsiSeries.length - 6].value : rsi;
  const macd = computeMacdSeries(bars, 12, 26, 9);
  const histArr = macd.histogram;
  const hist = lastOf(histArr)?.value ?? 0;
  // Smoothed MACD histogram over the last 3 bars for stability.
  const histSmooth = histArr.length >= 3 ? (histArr[histArr.length - 1].value + histArr[histArr.length - 2].value + histArr[histArr.length - 3].value) / 3 : hist;
  const histPrev = histArr.length > 4 ? histArr[histArr.length - 4].value : hist;
  const histPrev2 = histArr.length > 6 ? histArr[histArr.length - 6].value : histPrev;

  const legSizes: number[] = [];
  for (let i = Math.max(1, swings.length - 7); i < swings.length; i++) {
    legSizes.push(Math.abs(swings[i].price - swings[i - 1].price));
  }
  const avgLeg = legSizes.length ? legSizes.reduce((a, b) => a + b, 0) / legSizes.length : atr * 3;
  const avgSwing = Math.max(avgLeg, atr * 1.5);

  const htfDir: 0 | 1 | -1 =
    htfDirection === "UP"
      ? 1
      : htfDirection === "DOWN"
        ? -1
        : combinedDirection === "UP"
          ? 1
          : combinedDirection === "DOWN"
            ? -1
            : 0;
  // Predictive direction: lead with the higher-timeframe trend so the wave shows
  // where price is likely to go next, not just where the last bar went.
  let kind: WaveKind;
  if (htfDir === 1) kind = "BULLISH";
  else if (htfDir === -1) kind = "BEARISH";
  else kind = lastSwing.kind === "low" ? "BULLISH" : "BEARISH";
  let dir: 1 | -1 = kind === "BULLISH" ? 1 : -1;
  let startSwing = lastSwing;

  const momentum = Math.round(clamp((rsi - 50) * 1.2 + clamp((histSmooth / atr) * 35, -35, 35), -100, 100));
  const lastBar = bars[n - 1];
  const lastRange = Math.max(0.01, lastBar.high - lastBar.low);
  // Smoothed close location over last 3 bars for stability.
  const recent3 = bars.slice(-3);
  const closeLoc = recent3.length
    ? recent3.reduce((s, b) => s + (b.close - b.low) / Math.max(0.01, b.high - b.low), 0) / recent3.length
    : (lastBar.close - lastBar.low) / lastRange;

  // Predictive pullback detection: even when the current bars are red inside a
  // bullish higher-timeframe trend, show a bullish wave COMING once price is
  // back at value and pressure is turning. This is the "future" read.
  let comingFromPullback = false;
  if (htfDir !== 0) {
    const nearValue =
      Math.abs(lastPrice - e20) <= atr * 1.8 ||
      Math.abs(lastPrice - e50) <= atr * 2.4 ||
      Math.abs(lastPrice - e200) <= atr * 2.4;
    const rsiTurning =
      htfDir === 1
        ? rsi <= 55 && rsi >= rsiPrev - 2 // RSI not overbought and not falling fast
        : rsi >= 45 && rsi <= rsiPrev + 2;
    // Pressure building in trend direction: last 5 bars net move small but RSI leaning.
    const last5 = bars.slice(-5);
    const netMove = last5.length > 1 ? last5[last5.length - 1].close - last5[0].close : 0;
    const pullbackInProgress = htfDir === 1 ? netMove <= atr * 0.6 : netMove >= -atr * 0.6;
    if (nearValue && rsiTurning && pullbackInProgress) {
      kind = htfDir === 1 ? "BULLISH" : "BEARISH";
      dir = htfDir;
      comingFromPullback = true;
    }
  }

  // Advanced: RSI divergence vs price over the last 20 bars
  const recent20 = bars.slice(-20);
  const priceHigh20 = Math.max(...recent20.map((b) => b.high));
  const priceLow20 = Math.min(...recent20.map((b) => b.low));
  const rsiVals20 = rsiSeries.slice(-20).map((p) => p.value);
  const rsiHigh20 = rsiVals20.length ? Math.max(...rsiVals20) : rsi;
  const rsiLow20 = rsiVals20.length ? Math.min(...rsiVals20) : rsi;
  const firstHalf = recent20.slice(0, 10);
  const secondHalf = recent20.slice(10);
  const priceTrendUp = (secondHalf.reduce((s, b) => s + b.close, 0) / secondHalf.length) > (firstHalf.reduce((s, b) => s + b.close, 0) / firstHalf.length);
  const rsiTrendUp = (rsiVals20.slice(10).reduce((s, v) => s + v, 0) / Math.max(1, rsiVals20.slice(10).length)) > (rsiVals20.slice(0, 10).reduce((s, v) => s + v, 0) / Math.max(1, rsiVals20.slice(0, 10).length));
  const divergence = (priceTrendUp && !rsiTrendUp && rsi > 60) || (!priceTrendUp && rsiTrendUp && rsi < 40);
  const divergenceNote = divergence
    ? dir === 1
      ? "Price pushed higher but RSI did not follow — bullish momentum is fading"
      : "Price pushed lower but RSI did not follow — bearish momentum is fading"
    : "No RSI divergence detected";

  // Velocity: price change per bar over last 10 bars
  const velocityBars = Math.min(10, n - 1);
  const velocity = velocityBars > 0 ? (lastPrice - bars[n - 1 - velocityBars].close) / velocityBars : 0;
  const velocityR = round2(velocity);

  const reasons: string[] = [];
  const legLength = Math.abs(lastPrice - startSwing.price);
  const extension = legLength / avgSwing;
  const withWave = momentum * dir;
  let phase: WavePhase;

  if (comingFromPullback) {
    phase = "COMING";
    reasons.push(
      htfDir === 1
        ? "Pullback into value is turning back up inside a bullish higher-timeframe trend"
        : "Bounce into value is turning back down inside a bearish higher-timeframe trend"
    );
  } else {
    const fadeFlags: string[] = [];
    if (withWave <= -15) fadeFlags.push("Momentum has turned against the wave");
    if (extension >= 1.8) fadeFlags.push(`The leg is ${extension.toFixed(1)}x the average swing — late entry risk`);
    if (dir === 1 && rsi >= 73) fadeFlags.push(`RSI ${rsi.toFixed(0)} is overbought`);
    if (dir === -1 && rsi <= 27) fadeFlags.push(`RSI ${rsi.toFixed(0)} is oversold`);
    if (dir === 1 ? histSmooth < histPrev && histPrev < histPrev2 : histSmooth > histPrev && histPrev > histPrev2) {
      fadeFlags.push("MACD momentum is shrinking");
    }
    if (divergence) fadeFlags.push(divergenceNote);
    if (fadeFlags.length >= 2 || (fadeFlags.length === 1 && (extension >= 1.8 || Math.abs(withWave) < 12))) {
      phase = "FADING";
    } else if (extension < 0.5 || comingFromPullback) {
      phase = "COMING";
    } else {
      phase = "RUNNING";
    }
    if (fadeFlags.length) reasons.push(...fadeFlags.slice(0, 2));
    else if (phase === "COMING") {
      reasons.push(dir === 1 ? "Bullish leg is early and has room to extend" : "Bearish leg is early and has room to extend");
    } else {
      reasons.push(
        dir === 1 ? "Buyers keep pushing price higher with momentum behind them" : "Sellers keep pushing price lower with momentum behind them"
      );
    }
  }

  let volRatio = 1;
  let volSum5 = 0;
  let volSumPrev = 0;
  for (let i = Math.max(0, n - 5); i < n; i++) volSum5 += Math.max(0, bars[i].volume || 0);
  const prevFrom = Math.max(0, n - 25);
  const prevCnt = Math.max(1, n - 5 - prevFrom);
  for (let i = prevFrom; i < n - 5; i++) volSumPrev += Math.max(0, bars[i].volume || 0);
  if (volSum5 > 0 && volSumPrev > 0) {
    volRatio = Math.min(5, volSum5 / Math.min(5, n) / (volSumPrev / prevCnt));
  }
  volRatio = Number(volRatio.toFixed(2));

  let strengthScore = 0;
  if (htfDir !== 0 && htfDir === dir) strengthScore += 20;
  else if (combinedDirection === (dir === 1 ? "UP" : "DOWN")) strengthScore += 12;
  else strengthScore += 4;
  const dirMomentum = momentum * dir;
  strengthScore += 22 * clamp((dirMomentum + 10) / 70, 0, 1);
  strengthScore += 18 * clamp((volRatio - 0.7) / 0.8, 0, 1);
  const stacked = dir === 1 ? e20 > e50 && e50 > e200 : e20 < e50 && e50 < e200;
  const nearStack = dir === 1 ? e20 > e50 : e20 < e50;
  strengthScore += stacked ? 15 : nearStack ? 9 : 3;
  const room = dir === 1 ? clamp((72 - rsi) / 22, 0, 1) : clamp((rsi - 28) / 22, 0, 1);
  strengthScore += 15 * room;
  if (divergence) strengthScore -= 12;
  if (phase === "FADING") strengthScore *= 0.8;
  const strengthScoreRounded = Math.round(clamp(strengthScore, 0, 100));
  const strength: 1 | 2 | 3 = strengthScoreRounded >= 68 ? 3 : strengthScoreRounded >= 42 ? 2 : 1;
  const strengthLabel = strength === 3 ? "Strong" : strength === 2 ? "Building" : "Weak";

  const recentLow = Math.min(...bars.slice(-20).map((b) => b.low));
  const recentHigh = Math.max(...bars.slice(-20).map((b) => b.high));
  const target = comingFromPullback
    ? round2(lastPrice + dir * Math.max(avgSwing * 0.7, atr * 2))
    : round2(startSwing.price + dir * Math.max(avgSwing, atr * 1.5));
  const invalidation = round2(
    comingFromPullback ? (dir === 1 ? recentLow - atr * 0.25 : recentHigh + atr * 0.25) : startSwing.price - dir * atr * 0.25
  );

  const progress = comingFromPullback ? 0 : clamp(Math.round(extension * 100), 0, 100);
  const kindWord = kind === "BULLISH" ? "Bullish" : "Bearish";
  const phaseWord = phase === "COMING" ? "coming" : phase === "RUNNING" ? "running" : "fading";
  if (htfDir !== 0) {
    reasons.push(
      htfDir === dir
        ? `Higher timeframes favor ${dir === 1 ? "upside" : "downside"}`
        : `Higher timeframes lean ${htfDir === 1 ? "up" : "down"}`
    );
  }
  reasons.push(`${kindWord === "Bullish" ? "Buyers" : "Sellers"} edge ${strengthScoreRounded}/100 (${strengthLabel.toLowerCase()})`);

  const waveHealth: WaveHealth =
    phase === "FADING" || divergence || strengthScoreRounded < 40
      ? "EXHAUSTED"
      : strengthScoreRounded < 60 || Math.abs(velocity) < atr * 0.05
        ? "WEAKENING"
        : "HEALTHY";

  const continuationPct = Math.round(
    clamp(
      strengthScoreRounded * (phase === "RUNNING" ? 1.0 : phase === "COMING" ? 0.75 : 0.35) * (divergence ? 0.7 : 1.0),
      0,
      100
    )
  );

  // bars since wave start
  const startIdx = bars.findIndex((b) => b.time >= startSwing.time);
  const barsInWave = startIdx >= 0 ? n - 1 - startIdx : 0;

  return {
    kind,
    phase,
    phaseLabel: `${kindWord} wave ${phaseWord}`,
    strength,
    strengthLabel,
    strengthScore: strengthScoreRounded,
    progress,
    momentum,
    volumeRatio: volRatio,
    reasons: reasons.slice(0, 5),
    target,
    invalidation,
    startPrice: comingFromPullback ? round2(lastPrice) : round2(startSwing.price),
    startTime: comingFromPullback ? lastBar.time : startSwing.time,
    velocity: velocityR,
    barsInWave,
    waveHealth,
    continuationPct,
    divergence,
    divergenceNote,
  };
}

/**
 * Candle-based order flow proxy with advanced features.
 */
export function computeGoldOrderFlow(candles: GoldCandle[]): OrderFlowRead | null {
  const valid = validCandles(candles);
  if (valid.length < 30) return null;
  const bars = valid.slice(-80);
  const n = bars.length;
  const lastPrice = bars[n - 1].close;
  const atrSeries = computeAtrSeries(bars, 14);
  const atr = Math.max(lastOf(atrSeries)?.value || lastPrice * 0.002, lastPrice * 0.0004);

  const hasVolume = bars.some((b) => b.volume > 0);
  const weights = bars.map((b) => (b.volume > 0 ? b.volume : Math.max(0.0001, (b.high - b.low) * 100)));
  const buyVol = bars.map((b, i) => {
    const rng = b.high - b.low;
    const pos = rng > 0 ? (b.close - b.low) / rng : 0.5;
    return weights[i] * pos;
  });
  const sellVol = weights.map((w, i) => w - buyVol[i]);

  const sum = (arr: number[], from: number, to: number) => {
    let s = 0;
    for (let i = Math.max(0, from); i < Math.min(arr.length, to); i++) s += arr[i];
    return s;
  };

  const from20 = Math.max(0, n - 20);
  const buy20 = sum(buyVol, from20, n);
  const sell20 = sum(sellVol, from20, n);
  const total20 = Math.max(0.0001, buy20 + sell20);
  const buyPressure = Math.round((buy20 / total20) * 100);
  const deltaPct = Math.round(((buy20 - sell20) / total20) * 1000) / 10;

  const from50 = Math.max(0, n - 50);
  let cvd = 0;
  const cvdLine: number[] = [];
  for (let i = from50; i < n; i++) {
    cvd += buyVol[i] - sellVol[i];
    cvdLine.push(cvd);
  }
  const delta10 = cvdLine.length > 10 ? cvdLine[cvdLine.length - 1] - cvdLine[cvdLine.length - 11] : 0;
  const total50 = Math.max(0.0001, sum(weights, from50, n));
  const deltaPct50 = (delta10 / total50) * 100;
  const cvdTrend: OrderFlowRead["cvdTrend"] = deltaPct50 > 2 ? "RISING" : deltaPct50 < -2 ? "FALLING" : "FLAT";

  // Advanced: CVD slope (linear regression over last 20 bars of cvdLine)
  const cvdLast20 = cvdLine.slice(-20);
  const cvdSlope = linearSlope(cvdLast20);

  // Advanced: delta divergence — price new high/low but CVD not confirming
  const priceRecentHigh = Math.max(...bars.slice(-10).map((b) => b.high));
  const pricePriorHigh = Math.max(...bars.slice(-20, -10).map((b) => b.high));
  const cvdRecentHigh = cvdLine.length >= 10 ? Math.max(...cvdLine.slice(-10)) : cvdLine[cvdLine.length - 1];
  const cvdPriorHigh = cvdLine.length >= 20 ? Math.max(...cvdLine.slice(-20, -10)) : cvdRecentHigh;
  const priceRecentLow = Math.min(...bars.slice(-10).map((b) => b.low));
  const pricePriorLow = Math.min(...bars.slice(-20, -10).map((b) => b.low));
  const cvdRecentLow = cvdLine.length >= 10 ? Math.min(...cvdLine.slice(-10)) : cvdLine[cvdLine.length - 1];
  const cvdPriorLow = cvdLine.length >= 20 ? Math.min(...cvdLine.slice(-20, -10)) : cvdRecentLow;
  const bearishDiv = priceRecentHigh > pricePriorHigh && cvdRecentHigh < cvdPriorHigh;
  const bullishDiv = priceRecentLow < pricePriorLow && cvdRecentLow > cvdPriorLow;
  const deltaDivergence = bearishDiv || bullishDiv;
  const deltaDivergenceNote = bearishDiv
    ? "Price made a higher high but CVD did not — buyers are losing strength"
    : bullishDiv
      ? "Price made a lower low but CVD did not — sellers are losing strength"
      : "No CVD divergence";

  let volumeRatio = 1;
  if (hasVolume) {
    const cnt5 = Math.min(5, n);
    const avg5 = sum(weights, n - cnt5, n) / cnt5;
    const prevFrom = Math.max(0, n - 25);
    const prevCnt = Math.max(1, n - cnt5 - prevFrom);
    const avgPrev = sum(weights, prevFrom, n - cnt5) / prevCnt;
    volumeRatio = avgPrev > 0 ? Math.min(5, avg5 / avgPrev) : 1;
  }
  volumeRatio = Math.round(volumeRatio * 100) / 100;

  const ranges = bars.map((b) => b.high - b.low);
  const avgRange20 = sum(ranges, Math.max(0, n - 20), n) / Math.min(20, n);
  let absorption: OrderFlowRead["absorption"] = "NONE";
  let absorptionStrength = 0;
  if (hasVolume) {
    const cnt20 = Math.min(20, n);
    const avgVol20 = sum(weights, Math.max(0, n - 20), n) / cnt20;
    for (let i = n - 1; i >= Math.max(0, n - 6); i--) {
      const b = bars[i];
      const rng = b.high - b.low;
      if (avgVol20 > 0 && weights[i] >= avgVol20 * 1.8 && rng <= avgRange20 * 0.7) {
        const pos = rng > 0 ? (b.close - b.low) / rng : 0.5;
        const newAbs = pos >= 0.6 ? "BUYERS" : pos <= 0.4 ? "SELLERS" : "NONE";
        if (newAbs !== "NONE") {
          absorption = newAbs;
          absorptionStrength = Math.round(clamp((weights[i] / avgVol20 - 1) * 50 + (1 - rng / avgRange20) * 50, 0, 100));
          break;
        }
      }
    }
  }

  let sweep: OrderFlowRead["sweep"] = null;
  for (let i = n - 1; i >= Math.max(20, n - 12); i--) {
    let priorHigh = -Infinity;
    let priorLow = Infinity;
    for (let j = i - 20; j < i; j++) {
      priorHigh = Math.max(priorHigh, bars[j].high);
      priorLow = Math.min(priorLow, bars[j].low);
    }
    if (bars[i].high > priorHigh && bars[i].close < priorHigh - atr * 0.15) {
      sweep = { side: "HIGH", price: round2(bars[i].high), barsAgo: n - 1 - i };
      break;
    }
    if (bars[i].low < priorLow && bars[i].close > priorLow + atr * 0.15) {
      sweep = { side: "LOW", price: round2(bars[i].low), barsAgo: n - 1 - i };
      break;
    }
  }

  let imbNum = 0;
  let imbDen = 0;
  for (let i = Math.max(0, n - 10); i < n; i++) {
    const rng = bars[i].high - bars[i].low;
    if (rng <= 0) continue;
    imbNum += ((bars[i].close - bars[i].open) / rng) * weights[i];
    imbDen += weights[i];
  }
  const imbalance = Math.round(clamp((imbNum / Math.max(0.0001, imbDen)) * 100, -100, 100));

  // Advanced: stacked imbalance — consecutive bars with deltaPct >= 0.3 same direction
  let stackedImbalance = 0;
  let curStack = 0;
  let curDir = 0;
  for (let i = Math.max(0, n - 12); i < n; i++) {
    const b = bars[i];
    const rng = b.high - b.low;
    const dp = rng > 0 ? (b.close - b.low) / rng - (b.high - b.close) / rng : 0;
    const dir = dp >= 0.3 ? 1 : dp <= -0.3 ? -1 : 0;
    if (dir !== 0 && dir === curDir) {
      curStack++;
      stackedImbalance = Math.max(stackedImbalance, curStack);
    } else if (dir !== 0) {
      curDir = dir;
      curStack = 1;
      stackedImbalance = Math.max(stackedImbalance, 1);
    } else {
      curDir = 0;
      curStack = 0;
    }
  }

  const reasons: string[] = [];
  reasons.push(`${buyPressure}% of recent volume traded on buying candles`);
  reasons.push(`Cumulative buy/sell pressure is ${cvdTrend.toLowerCase()}`);
  if (volumeRatio >= 1.3) reasons.push(`Volume is ${volumeRatio.toFixed(1)}x its recent average`);
  if (absorption === "BUYERS") reasons.push("Buyers absorbed heavy selling (high volume, small range, close near high)");
  else if (absorption === "SELLERS") reasons.push("Sellers absorbed heavy buying (high volume, small range, close near low)");
  if (sweep) {
    reasons.push(
      sweep.side === "HIGH"
        ? `Buy-side liquidity was swept at $${sweep.price.toFixed(2)} and price closed back below`
        : `Sell-side liquidity was swept at $${sweep.price.toFixed(2)} and price closed back above`
    );
  }
  if (deltaDivergence) reasons.push(deltaDivergenceNote);
  if (stackedImbalance >= 3) {
    reasons.push(`${stackedImbalance} consecutive bars of stacked imbalance — strong ${imbalance > 0 ? "buying" : "selling"} pressure`);
  }

  let score = (buyPressure - 50) * 1.3 + clamp(deltaPct50 * 1.5, -12, 12) + imbalance * 0.25;
  if (sweep) score += sweep.side === "LOW" ? 12 : -12;
  if (absorption === "BUYERS") score += 8;
  else if (absorption === "SELLERS") score -= 8;
  if (cvdTrend === "RISING") score += 6;
  else if (cvdTrend === "FALLING") score -= 6;
  if (deltaDivergence) score += bullishDiv ? 8 : bearishDiv ? -8 : 0;
  if (stackedImbalance >= 3) score += imbalance > 0 ? 6 : -6;
  score = Math.round(clamp(score, -100, 100));
  const bias: OrderFlowRead["bias"] = score >= 15 ? "BULLISH" : score <= -15 ? "BEARISH" : "NEUTRAL";
  const label = bias === "BULLISH" ? "Buyers in control" : bias === "BEARISH" ? "Sellers in control" : "Balanced flow";

  // Regime
  const regime: OrderFlowRead["regime"] =
    score >= 25 && cvdTrend === "RISING" && buyPressure >= 60
      ? "ACCUMULATION"
      : score <= -25 && cvdTrend === "FALLING" && buyPressure <= 40
        ? "DISTRIBUTION"
        : "NEUTRAL";

  return {
    buyPressure,
    deltaPct,
    cvdTrend,
    volumeRatio,
    volumeAvailable: hasVolume,
    absorption,
    sweep,
    imbalance,
    bias,
    score,
    label,
    reasons: reasons.slice(0, 5),
    stackedImbalance,
    cvdSlope: Math.round(cvdSlope * 100) / 100,
    deltaDivergence,
    deltaDivergenceNote,
    absorptionStrength,
    regime,
    flowScore: score,
  };
}

/** Gold-specific context: session, Asian range, round levels and volatility. */
export function computeGoldSession(candles: GoldCandle[]): GoldSessionRead | null {
  const valid = validCandles(candles);
  if (valid.length < 30) return null;
  const bars = valid.slice(-700);
  const n = bars.length;
  const lastBar = bars[n - 1];
  const lastPrice = lastBar.close;

  const atrSeries = computeAtrSeries(bars, 14);
  const atrRaw = lastOf(atrSeries)?.value || 0;
  const atr = Math.max(atrRaw > 0 ? atrRaw : lastPrice * 0.002, lastPrice * 0.0004);

  const d = new Date(lastBar.time * 1000);
  const hour = d.getUTCHours();
  const minute = d.getUTCMinutes();
  const day = d.getUTCDay();
  const weekend = day === 6 || (day === 0 && hour < 22) || (day === 5 && hour >= 21);

  const dayNames = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

  let session: GoldSessionRead["session"] = "OFF_HOURS";
  if (!weekend) {
    if (hour < 7) session = "ASIA";
    else if (hour < 12) session = "LONDON";
    else if (hour < 16) session = "OVERLAP";
    else if (hour < 21) session = "NEW_YORK";
  }
  const sessionLabel = weekend
    ? "Market closed (weekend)"
    : session === "ASIA"
      ? "Asia session"
      : session === "LONDON"
        ? "London session"
        : session === "OVERLAP"
          ? "London / New York overlap"
          : session === "NEW_YORK"
            ? "New York session"
            : "Off hours";

  // Advanced killzone windows
  let killzone = false;
  let killzoneName = "None";
  if (!weekend) {
    if (hour >= 7 && hour < 10) { killzone = true; killzoneName = "London open (07:00-10:00 UTC)"; }
    else if (hour === 12 && minute >= 30) { killzone = true; killzoneName = "NY pre-open (12:30-13:00 UTC)"; }
    else if (hour >= 13 && hour < 15) { killzone = true; killzoneName = "NY open (13:00-15:00 UTC)"; }
    else if (hour === 14) { killzone = true; killzoneName = "Silver Bullet (14:00-15:00 UTC)"; }
  }

  // Day bias: Mon/Tue often trend, Wed/Thu mixed, Fri range/reversal
  const dayBias: GoldSessionRead["dayBias"] =
    day === 1 || day === 2 ? "TREND" : day === 5 ? "RANGE" : "MIXED";

  const bestWindow =
    session === "OVERLAP"
      ? "London/NY overlap (13:00-16:00 UTC) — highest liquidity, best for breakouts"
      : session === "LONDON"
        ? "London open (07:00-10:00 UTC) — gold often sets the day high/low"
        : session === "NEW_YORK"
          ? "NY open (13:00-15:00 UTC) — US data drives gold"
          : session === "ASIA"
            ? "Asia (00:00-07:00 UTC) — tight ranges, wait for London"
            : "Off hours — thin liquidity, avoid";

  const eventRisk: GoldSessionRead["eventRisk"] =
    (session === "OVERLAP" || session === "NEW_YORK") ? "HIGH" : session === "LONDON" ? "MEDIUM" : "LOW";

  let asianHigh = -Infinity;
  let asianLow = Infinity;
  let asianBars = 0;
  for (const b of bars) {
    const bd = new Date(b.time * 1000);
    if (bd.toISOString().slice(0, 10) !== d.toISOString().slice(0, 10)) continue;
    const h = bd.getUTCHours();
    if (h >= 0 && h < 7) {
      asianHigh = Math.max(asianHigh, b.high);
      asianLow = Math.min(asianLow, b.low);
      asianBars++;
    }
  }
  let asianRange: GoldSessionRead["asianRange"] = null;
  if (asianBars >= 2 && Number.isFinite(asianHigh) && Number.isFinite(asianLow)) {
    const broken: "UP" | "DOWN" | null =
      lastPrice > asianHigh + atr * 0.1 ? "UP" : lastPrice < asianLow - atr * 0.1 ? "DOWN" : null;
    const distanceAtr = Math.min(Math.abs(lastPrice - asianHigh), Math.abs(lastPrice - asianLow)) / atr;
    asianRange = {
      high: round2(asianHigh),
      low: round2(asianLow),
      broken,
      distanceAtr: Number(distanceAtr.toFixed(2)),
      forming: hour < 7,
    };
  }

  const step = lastPrice >= 500 ? 50 : 5;
  const minorStep = lastPrice >= 500 ? 10 : 1;
  const below = Math.floor(lastPrice / step) * step;
  const above = (Math.floor(lastPrice / step) + 1) * step;
  const minorBelow = Math.floor(lastPrice / minorStep) * minorStep;
  const minorAbove = (Math.floor(lastPrice / minorStep) + 1) * minorStep;

  const atrNowPct = (atr / lastPrice) * 100;
  const atrValues = atrSeries.map((p) => p.value).filter((v) => v > 0);
  const medAtr = median(atrValues.slice(-60));
  const refPct = medAtr > 0 ? (medAtr / lastPrice) * 100 : atrNowPct;
  const state: "LOW" | "NORMAL" | "HIGH" = atrNowPct < refPct * 0.75 ? "LOW" : atrNowPct > refPct * 1.35 ? "HIGH" : "NORMAL";

  const note = weekend
    ? "Gold is closed on weekends. Analysis covers the last session before the close."
    : session === "ASIA"
      ? "Asia session: gold ranges are usually tighter. Avoid chasing breakouts; wait for London to pick a side."
      : session === "LONDON"
        ? "London session: gold often sets the day's high or low here. Watch the Asian range high and low for the first breakout."
        : session === "OVERLAP"
          ? "London / New York overlap: the highest liquidity and volume window for gold. Moves here are more reliable."
          : session === "NEW_YORK"
            ? "New York session: US data, the dollar and Treasury yields drive gold the most."
            : "Off-hours: thin liquidity. Moves can be choppy; wait for London or New York.";

  return {
    session,
    sessionLabel,
    killzone,
    asianRange,
    roundLevels: {
      above: round2(above),
      below: round2(below),
      minorAbove: round2(minorAbove),
      minorBelow: round2(minorBelow),
      step,
    },
    volatility: { atr: round2(atr), atrPct: Number(atrNowPct.toFixed(2)), state },
    note,
    killzoneName,
    dayOfWeek: dayNames[day],
    dayBias,
    bestWindow,
    eventRisk,
  };
}

/** Dollar and Treasury-yield read for gold (inverse relationship). */
export function computeGoldMacroRead(input: GoldMacroInput | null | undefined): GoldMacroRead {
  const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);
  const dxy = num(input?.dxyChangePct);
  const y10Chg = num(input?.us10yChangePct);
  const yLevel = num(input?.us10yYield);
  const dxyPrice = num(input?.dxyPrice);

  const notes: string[] = [];
  let score = 0;
  if (dxy !== null) {
    score += clamp(-dxy * 45, -40, 40);
    if (dxy <= -0.1) notes.push(`DXY ${dxy.toFixed(2)}% — a softer dollar supports gold`);
    else if (dxy >= 0.1) notes.push(`DXY +${dxy.toFixed(2)}% — a stronger dollar pressures gold`);
  }
  if (y10Chg !== null) {
    score += clamp(-y10Chg * 30, -30, 30);
    if (y10Chg <= -0.3) notes.push(`US 10Y yield ${y10Chg.toFixed(2)}% — lower yields support gold`);
    else if (y10Chg >= 0.3) notes.push(`US 10Y yield +${y10Chg.toFixed(2)}% — higher yields pressure gold`);
  }
  if (yLevel !== null) {
    if (yLevel >= 4.5) score -= 6;
    else if (yLevel <= 3.9) score += 6;
  }
  score = Math.round(clamp(score, -100, 100));
  const available = dxy !== null || y10Chg !== null || yLevel !== null;
  if (!available) notes.push("Macro feed is not available yet. Let price action lead.");
  else if (notes.length === 0) notes.push("Dollar and yields are quiet — let price action lead.");

  const dxyRegime: GoldMacroRead["dxyRegime"] =
    dxy !== null && dxy <= -0.15 ? "WEAK" : dxy !== null && dxy >= 0.15 ? "STRONG" : "NEUTRAL";
  const yieldRegime: GoldMacroRead["yieldRegime"] =
    yLevel !== null && yLevel >= 4.3 ? "HIGH" : yLevel !== null && yLevel <= 3.9 ? "LOW" : "NEUTRAL";
  const regime: GoldMacroRead["regime"] =
    score >= 12 ? "RISK_ON" : score <= -12 ? "RISK_OFF" : "MIXED";

  if (dxyPrice !== null) {
    notes.push(`DXY level ${dxyPrice.toFixed(2)}`);
  }

  const realYield = num(input?.usRealYield);
  const futuresPrice = num(input?.goldFuturesPrice);
  const spotPrice = num(input?.spotGoldPrice);
  let goldFuturesBasis: number | null = null;
  if (futuresPrice !== null && spotPrice !== null && spotPrice > 0) {
    goldFuturesBasis = Number((futuresPrice - spotPrice).toFixed(2));
    notes.push(
      `COMEX GC=F basis ${goldFuturesBasis >= 0 ? "+" : ""}$${goldFuturesBasis.toFixed(2)} vs spot (${futuresPrice.toFixed(2)} futures / ${spotPrice.toFixed(2)} spot).`
    );
  }
  let realYieldScore = 0;
  if (realYield !== null) {
    if (realYield >= 2.2) realYieldScore = -10;
    else if (realYield <= 1.0) realYieldScore = 10;
    notes.push(`US 10Y real yield ${realYield.toFixed(2)}% (FRED DFII10).`);
  } else {
    notes.push("US 10Y real yield N/A (free feed unavailable).");
  }
  score = Math.round(clamp(score + realYieldScore, -100, 100));

  return {
    available,
    score,
    bias: score >= 12 ? "BULLISH" : score <= -12 ? "BEARISH" : "NEUTRAL",
    label: !available ? "No macro data" : score >= 12 ? "Macro favors gold" : score <= -12 ? "Macro weighs on gold" : "Macro is mixed",
    notes,
    dxyChangePct: dxy,
    dxyPrice,
    us10yChangePct: y10Chg,
    us10yYield: yLevel,
    regime,
    dxyRegime,
    yieldRegime,
    usRealYield: realYield,
    goldFuturesBasis,
  };
}

/**
 * Full gold desk read.
 */
export function runGoldSuperAnalysis(
  candles: GoldCandle[],
  timeframe: string,
  macro?: GoldMacroInput | null
): GoldSuperAnalysis {
  const multi = runGoldMultiTimeframeAnalysis(candles, timeframe);
  const macroRead = computeGoldMacroRead(macro);
  const emptyStats = { wins: 0, losses: 0, open: 0 };

  if (!multi.ready) {
    return {
      ready: false,
      multi,
      wave: null,
      orderFlow: null,
      session: null,
      macro: macroRead,
      superScore: 0,
      grade: "C",
      gradeLabel: "No read",
      signal: null,
      waitReason: "Not enough candles yet.",
      signalStats: emptyStats,
      headline: "Waiting for more candles.",
      confidence: 0,
      confluenceChecks: [],
    };
  }

  const clean = normalizeGoldCandles(candles, timeframe);
  const wave = computeGoldWave(clean, multi.higherDirection, multi.combinedDirection);
  const orderFlow = computeGoldOrderFlow(clean);
  const session = computeGoldSession(clean);

  const waveContribution = wave
    ? (wave.kind === "BULLISH" ? 1 : -1) *
      wave.strengthScore *
      (wave.phase === "RUNNING" ? 0.22 : wave.phase === "COMING" ? 0.16 : 0.05)
    : 0;
  const flowContribution = orderFlow ? orderFlow.score * 0.18 : 0;
  const macroContribution = macroRead.available ? macroRead.score * 0.08 : 0;
  const sessionContribution = session
    ? (session.volatility.state === "HIGH" ? -4 : session.volatility.state === "LOW" ? 2 : 0) +
      (session.killzone ? 6 : 0)
    : 0;
  const superScore = Math.round(
    clamp(multi.combinedScore * 0.42 + waveContribution + flowContribution + macroContribution + sessionContribution, -100, 100)
  );

  let grade: SuperGrade = "C";
  if (superScore !== 0) {
    const abs = Math.abs(superScore);
    const strongStructure = multi.alignment === "ALIGNED" || multi.higherTimeframes.length === 0;
    if (abs >= 55 && multi.confidence >= 60 && strongStructure) grade = "A+";
    else if (abs >= 40 && multi.confidence >= 55) grade = "A";
    else if (abs >= 20) grade = "B";
  }
  const gradeLabel =
    grade === "A+"
      ? "A+ high-conviction setup"
      : grade === "A"
        ? "A strong setup"
        : grade === "B"
          ? "B medium setup"
          : "C weak setup";

  // Confluence checks
  const sDir: 1 | -1 = (multi.signal?.side === "BUY" ? 1 : multi.signal?.side === "SELL" ? -1 : (superScore >= 0 ? 1 : -1));
  const checks: ConfluenceCheck[] = [];
  checks.push({ label: "Multi-timeframe alignment", passed: multi.alignment === "ALIGNED", weight: 20, note: multi.alignment === "ALIGNED" ? "All timeframes agree" : "Timeframes are mixed" });
  checks.push({ label: "Higher-timeframe trend", passed: (multi.higherDirection === "UP" && sDir === 1) || (multi.higherDirection === "DOWN" && sDir === -1) || multi.higherDirection === "SIDEWAYS", weight: 15, note: multi.higherDirection });
  checks.push({ label: "Wave supports direction", passed: wave ? (wave.kind === "BULLISH" ? 1 : -1) === sDir : false, weight: 15, note: wave ? wave.phaseLabel : "No wave" });
  checks.push({ label: "Wave not fading against", passed: !(wave && (wave.kind === "BULLISH" ? 1 : -1) !== sDir && wave.phase === "RUNNING" && wave.strength >= 2), weight: 10, note: wave ? wave.waveHealth : "" });
  checks.push({ label: "Order flow supports", passed: orderFlow ? orderFlow.score * sDir >= 10 : true, weight: 15, note: orderFlow ? orderFlow.label : "No flow" });
  checks.push({ label: "No opposing flow", passed: !(orderFlow && orderFlow.score * sDir <= -40), weight: 10, note: orderFlow ? `score ${orderFlow.score}` : "" });
  checks.push({ label: "Macro not opposing", passed: !macroRead.available || macroRead.score * sDir >= -10, weight: 8, note: macroRead.label });
  checks.push({ label: "Session liquidity ok", passed: session ? session.session !== "OFF_HOURS" && session.volatility.state !== "HIGH" : true, weight: 7, note: session ? `${session.sessionLabel}, vol ${session.volatility.state}` : "" });
  checks.push({ label: "Killzone bonus", passed: session ? session.killzone : false, weight: 5, note: session ? (session.killzone ? session.killzoneName : "Outside killzone") : "" });
  checks.push({ label: "Volatility healthy", passed: session ? session.volatility.state !== "HIGH" : true, weight: 5, note: session ? session.volatility.state : "" });
  const passedWeight = checks.filter((c) => c.passed).reduce((s, c) => s + c.weight, 0);
  const totalWeight = checks.reduce((s, c) => s + c.weight, 0);
  const confidence = Math.round(clamp((passedWeight / Math.max(1, totalWeight)) * 100, 0, 100));

  let signal: SuperSignalPlan | null = null;
  let waitReason: string | undefined = multi.waitReason;
  const base = multi.signal;
  if (base) {
    const baseDir: 1 | -1 = base.side === "BUY" ? 1 : -1;
    const waveDir: 0 | 1 | -1 = wave ? (wave.kind === "BULLISH" ? 1 : -1) : 0;
    const waveAgainst = wave && waveDir !== baseDir && wave.phase === "RUNNING" && wave.strength >= 2;
    const waveFadingWith = wave && waveDir === baseDir && wave.phase === "FADING";
    const flowAgainst = orderFlow && orderFlow.score * baseDir <= -40;

    if (waveAgainst) {
      waitReason = `The active ${wave!.kind.toLowerCase()} wave is still running against this setup. Wait for it to fade.`;
    } else if (flowAgainst) {
      waitReason = "Order flow leans against this setup. Wait for buyers/sellers to step in.";
    } else if (grade !== "A+" && grade !== "A") {
      waitReason = `Confluence is only grade ${grade} (super score ${superScore > 0 ? "+" : ""}${superScore}). Wait for a stronger setup.`;
    } else if (waveFadingWith && !(grade === "A+" && (!orderFlow || orderFlow.score * baseDir > 10))) {
      waitReason = "The wave is fading after a long run. Wait for a pullback before you enter.";
    } else {
      const atr = session?.volatility.atr || 1;
      const entry = base.entry;
      const slDist = base.stopLoss ? Math.abs(entry - base.stopLoss) : atr * 1.2;
      const rawTp1 =
        Number.isFinite(base.takeProfit) && (base.takeProfit - entry) * baseDir > 0
          ? base.takeProfit
          : entry + baseDir * slDist * (base.rr || 2);
      const tp1Dist = Math.abs(rawTp1 - entry);
      const frontRun = clamp(atr * 0.25, 0.5, 1.5);
      const extRawDist = tp1Dist * 1.5;
      const extBarriers = [
        ...(multi.current.levels ?? []),
        ...multi.higherTimeframes.flatMap((r) => r.levels ?? []),
        ...multi.levels.map((l) => ({ price: l.price, kind: l.kind })),
      ]
        .filter((l) => l.kind === (baseDir === 1 ? "resistance" : "support"))
        .map((l) => (l.price - entry) * baseDir - frontRun)
        .filter((d) => d >= tp1Dist + Math.max(0.5, atr * 0.3) && d < extRawDist)
        .sort((a, b) => a - b);
      const tp2Dist = extBarriers.length > 0 ? extBarriers[0] : extRawDist;
      const tp1 = entry + baseDir * tp1Dist;
      const tp2 = entry + baseDir * tp2Dist;
      const sl = entry - baseDir * slDist;
      const rr = slDist > 0 ? tp1Dist / slDist : 0;
      const tradePlan: TradePlan = {
        side: base.side,
        entry: round2(entry),
        stopLoss: round2(sl),
        tp1: round2(tp1),
        tp2: round2(tp2),
        rr: round2(rr),
        invalidation: round2(wave?.invalidation ?? sl),
        note: `Enter on confirmation. Risk ${round2(slDist)} pts, target ${round2(Math.abs(tp1 - entry))} pts (${round2(rr)}R).`,
      };
      signal = {
        ...base,
        grade,
        gradeLabel,
        superScore,
        confidence,
        confluenceChecks: checks,
        tradePlan,
      };
    }
  }

  const headlineParts = [
    `Super score ${superScore > 0 ? "+" : ""}${superScore} (${grade})`,
    wave ? wave.phaseLabel : "",
    orderFlow ? orderFlow.label.toLowerCase() : "",
    session ? session.sessionLabel : "",
  ].filter(Boolean);

  return {
    ready: true,
    multi,
    wave,
    orderFlow,
    session,
    macro: macroRead,
    superScore,
    grade,
    gradeLabel,
    signal,
    waitReason,
    signalStats: multi.signalStats,
    headline: headlineParts.join(" · "),
    confidence,
    confluenceChecks: checks,
  };
}
