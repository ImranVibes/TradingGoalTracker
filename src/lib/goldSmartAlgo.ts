import type { GoldCandle } from "./ctrader";

export interface ClosedTradeLite {
  strategy?: string;
  netPnl: number;
}

export function computeProgressiveTrailDistance(
  rMultiple: number,
  atr: number,
  progressiveEnabled: boolean
): number {
  const safeAtr = Math.max(0.5, atr);
  if (!progressiveEnabled) {
    return Math.max(1.2, safeAtr * 1.3);
  }
  if (rMultiple >= 3.0) {
    return Math.max(0.6, safeAtr * 0.5);
  }
  if (rMultiple >= 2.0) {
    return Math.max(0.8, safeAtr * 0.8);
  }
  return Math.max(1.0, safeAtr * 1.3);
}

export function detectOppositeFlowEarlyExit(params: {
  side: "BUY" | "SELL";
  candles: GoldCandle[];
  unrealizedR: number;
}): { shouldExit: boolean; reason?: string } {
  const { side, candles, unrealizedR } = params;
  // Only cut early when trade is underwater (e.g. -0.15R to -0.9R), not when already in profit
  if (unrealizedR > -0.15 || candles.length < 22) {
    return { shouldExit: false };
  }

  // Use last confirmed closed candle
  const cLast = candles[candles.length - 2];
  const prev3 = candles.slice(-5, -2);
  const volSlice = candles.slice(-22, -2);
  const avgVol =
    volSlice.length > 0
      ? volSlice.reduce((s, c) => s + Math.max(0, c.volume || 0), 0) / volSlice.length
      : 0;
  const volRatio = avgVol > 0 ? (cLast.volume || 0) / avgVol : 1;
  const hasVolume = avgVol > 0;
  const range = Math.max(0.05, cLast.high - cLast.low);
  const buyPressure = (cLast.close - cLast.low) / range;
  const sellPressure = (cLast.high - cLast.close) / range;

  if (side === "BUY") {
    const recentLow3 = Math.min(...prev3.map((c) => c.low));
    const brokeStruct = cLast.close < recentLow3;
    const confirmed = hasVolume ? volRatio >= 1.5 && sellPressure >= 0.7 : sellPressure >= 0.78;
    if (brokeStruct && confirmed) {
      return {
        shouldExit: true,
        reason: `Opposite-Flow Early Exit: Bearish break below $${recentLow3.toFixed(2)} (${volRatio.toFixed(1)}x vol, ${(sellPressure * 100).toFixed(0)}% sell pressure) at ${unrealizedR.toFixed(2)}R`,
      };
    }
  } else {
    const recentHigh3 = Math.max(...prev3.map((c) => c.high));
    const brokeStruct = cLast.close > recentHigh3;
    const confirmed = hasVolume ? volRatio >= 1.5 && buyPressure >= 0.7 : buyPressure >= 0.78;
    if (brokeStruct && confirmed) {
      return {
        shouldExit: true,
        reason: `Opposite-Flow Early Exit: Bullish break above $${recentHigh3.toFixed(2)} (${volRatio.toFixed(1)}x vol, ${(buyPressure * 100).toFixed(0)}% buy pressure) at ${unrealizedR.toFixed(2)}R`,
      };
    }
  }

  return { shouldExit: false };
}

export function computeRollingStrategyThrottle(params: {
  strategyLabel: string;
  strategyId: string;
  closedTrades: ClosedTradeLite[];
  windowSize?: number;
}): {
  sizeMultiplier: number;
  paused: boolean;
  recentWinRate: number;
  sampleCount: number;
  statusLabel: string;
} {
  const windowSize = params.windowSize ?? 12;
  const matching = params.closedTrades.filter((t) => {
    const s = String(t.strategy || "").toLowerCase();
    return s === params.strategyLabel.toLowerCase() || s === params.strategyId.toLowerCase();
  });
  const recent = matching.slice(0, windowSize);
  const sampleCount = recent.length;
  if (sampleCount < 5) {
    return {
      sizeMultiplier: 1.0,
      paused: false,
      recentWinRate: 50,
      sampleCount,
      statusLabel: "Warming up",
    };
  }

  const wins = recent.filter((t) => t.netPnl > 0).length;
  const recentWinRate = Number(((wins / sampleCount) * 100).toFixed(1));

  if (sampleCount >= 8 && recentWinRate < 20) {
    return {
      sizeMultiplier: 0,
      paused: true,
      recentWinRate,
      sampleCount,
      statusLabel: `Auto-Paused (${recentWinRate}% over last ${sampleCount})`,
    };
  }
  if (recentWinRate < 35) {
    return {
      sizeMultiplier: 0.5,
      paused: false,
      recentWinRate,
      sampleCount,
      statusLabel: `Throttled 0.5x (${recentWinRate}% over last ${sampleCount})`,
    };
  }
  if (recentWinRate > 65) {
    return {
      sizeMultiplier: 1.15,
      paused: false,
      recentWinRate,
      sampleCount,
      statusLabel: `Hot Streak 1.15x (${recentWinRate}% over last ${sampleCount})`,
    };
  }

  return {
    sizeMultiplier: 1.0,
    paused: false,
    recentWinRate,
    sampleCount,
    statusLabel: `Normal 1.0x (${recentWinRate}% over last ${sampleCount})`,
  };
}

export interface StoppedOutContext {
  side: "BUY" | "SELL";
  stopLoss: number;
  entryPrice: number;
  slDistance: number;
  tpDistance: number;
  strategyLabel: string;
  stoppedAtMs: number;
  reentered: boolean;
}

export function detectWickedOutReentry(params: {
  stopped: StoppedOutContext | null;
  candles: GoldCandle[];
  nowMs: number;
}): { shouldReenter: boolean; reason?: string } {
  const { stopped, candles, nowMs } = params;
  if (!stopped || stopped.reentered || candles.length < 4) {
    return { shouldReenter: false };
  }
  // Only valid within 20 minutes of stop-out
  if (nowMs - stopped.stoppedAtMs > 20 * 60 * 1000) {
    return { shouldReenter: false };
  }

  const cLast = candles[candles.length - 2]; // latest confirmed closed bar
  const cPrev = candles[candles.length - 3]; // prior bar that wicked SL
  if (!cLast || !cPrev || (cLast.time > 1_000_000_000 && cLast.time * 1000 < stopped.stoppedAtMs - 60_000)) {
    return { shouldReenter: false };
  }
  const range = Math.max(0.05, cLast.high - cLast.low);
  const buyPressure = (cLast.close - cLast.low) / range;
  const sellPressure = (cLast.high - cLast.close) / range;

  if (stopped.side === "BUY") {
    const wickedBelowSl = cPrev.low <= stopped.stopLoss || cLast.low <= stopped.stopLoss;
    const reclaimed = cLast.close > stopped.stopLoss && cLast.close >= cLast.open;
    if (wickedBelowSl && reclaimed && buyPressure >= 0.65) {
      return {
        shouldReenter: true,
        reason: `Smart Wick Re-Entry (BUY): Swept SL $${stopped.stopLoss.toFixed(2)} and reclaimed with ${(buyPressure * 100).toFixed(0)}% buy orderflow`,
      };
    }
  } else {
    const wickedAboveSl = cPrev.high >= stopped.stopLoss || cLast.high >= stopped.stopLoss;
    const reclaimed = cLast.close < stopped.stopLoss && cLast.close <= cLast.open;
    if (wickedAboveSl && reclaimed && sellPressure >= 0.65) {
      return {
        shouldReenter: true,
        reason: `Smart Wick Re-Entry (SELL): Swept SL $${stopped.stopLoss.toFixed(2)} and reclaimed with ${(sellPressure * 100).toFixed(0)}% sell orderflow`,
      };
    }
  }

  return { shouldReenter: false };
}

export interface BalanceRecoveryPlan {
  inRecovery: boolean;
  drawdownUsd: number;
  minConfidenceBoost: number;
  tpRrMultiplier: number;
  sizeMultiplier: number;
  reason: string;
}

/**
 * Balance-aware loss-recovery discipline:
 * When the account is below peak equity or in daily/streak loss, require higher-accuracy setups
 * and target a wider reward-to-risk ratio instead of risking larger lot sizes.
 */
export function computeBalanceRecoveryMode(params: {
  balance: number;
  peakEquity?: number;
  dailyPnl: number;
  consecutiveLosses: number;
}): BalanceRecoveryPlan {
  const balance = Math.max(0, Number(params.balance) || 0);
  const peak = Math.max(balance, Number(params.peakEquity ?? balance) || balance);
  const drawdownUsd = Number(Math.max(0, peak - balance).toFixed(2));
  const dailyLoss = Number(params.dailyPnl || 0) < -0.5;
  const streak = Math.max(0, Number(params.consecutiveLosses) || 0);

  if (!dailyLoss && streak === 0 && drawdownUsd < Math.max(1.5, balance * 0.005)) {
    return {
      inRecovery: false,
      drawdownUsd,
      minConfidenceBoost: 0,
      tpRrMultiplier: 1.0,
      sizeMultiplier: 1.0,
      reason: "Normal equity",
    };
  }

  const severe = streak >= 2 || drawdownUsd >= Math.max(4, balance * 0.03);
  return {
    inRecovery: true,
    drawdownUsd,
    minConfidenceBoost: severe ? 6 : 4,
    tpRrMultiplier: severe ? 1.35 : 1.2,
    sizeMultiplier: severe ? 0.75 : 1.0,
    reason: `Recovery mode (DD $${drawdownUsd.toFixed(2)}, streak ${streak}): +${severe ? 6 : 4}% accuracy gate & ${severe ? "1.35x" : "1.20x"} TP R:R`,
  };
}
