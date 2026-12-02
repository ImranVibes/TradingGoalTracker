export interface OpenRiskPosition {
  side: "BUY" | "SELL";
  entryPrice: number;
  lots: number;
  stopLoss?: number;
}

export interface CircuitBreakerInput {
  equity: number;
  balance: number;
  dailyPnl: number;
  consecutiveLosses: number;
  maxDailyLossPct: number;
  maxDrawdownPct?: number;
  maxConsecutiveLosses?: number;
}

export function evaluateLiveCircuitBreaker(input: CircuitBreakerInput): {
  blocked: boolean;
  reason?: string;
} {
  const refBalance = Math.max(0.01, input.balance || input.equity);
  if (input.maxDailyLossPct > 0 && input.dailyPnl <= -(refBalance * (input.maxDailyLossPct / 100))) {
    return {
      blocked: true,
      reason: `Live daily loss limit (${input.maxDailyLossPct}%) reached (Daily PnL: $${input.dailyPnl.toFixed(2)})`,
    };
  }

  const maxDdPct = input.maxDrawdownPct ?? 15;
  if (maxDdPct > 0 && input.balance > 0 && input.equity < input.balance) {
    const floatingDdPct = ((input.balance - input.equity) / input.balance) * 100;
    if (floatingDdPct >= maxDdPct) {
      return {
        blocked: true,
        reason: `Live drawdown (${floatingDdPct.toFixed(1)}%) reached cap (${maxDdPct}%)`,
      };
    }
  }

  const maxStreak = input.maxConsecutiveLosses ?? 4;
  if (maxStreak > 0 && input.consecutiveLosses >= maxStreak) {
    return {
      blocked: true,
      reason: `Live consecutive loss limit (${input.consecutiveLosses}/${maxStreak}) reached`,
    };
  }

  return { blocked: false };
}

export function evaluateDirectionalExposure(params: {
  openPositions: OpenRiskPosition[];
  newSide: "BUY" | "SELL";
  newPrice: number;
  atr: number;
  maxOpenPositions: number;
}): { blocked: boolean; reason?: string } {
  const sameSide = params.openPositions.filter((p) => p.side === params.newSide);
  const maxSameSide = Math.max(1, Math.min(2, Math.floor(params.maxOpenPositions / 2) || 1));

  if (sameSide.length >= maxSameSide) {
    return {
      blocked: true,
      reason: `Directional exposure cap: already ${sameSide.length}/${maxSameSide} open ${params.newSide} position(s)`,
    };
  }

  const minClusterDist = Math.max(1.0, params.atr * 1.2);
  const tooClose = sameSide.find((p) => Math.abs(p.entryPrice - params.newPrice) < minClusterDist);
  if (tooClose) {
    return {
      blocked: true,
      reason: `Directional cluster guard: open ${params.newSide} @ $${tooClose.entryPrice.toFixed(2)} is within $${minClusterDist.toFixed(2)}`,
    };
  }

  return { blocked: false };
}

export function detectBinancePartialTpTriggered(params: {
  prevQty: number;
  currentQty: number;
  prevTpOrdersCount: number;
  currentTpOrdersCount: number;
  entryPrice: number;
  currentStopLoss?: number;
  side: "BUY" | "SELL";
}): boolean {
  if (params.currentQty <= 0 || params.prevQty <= 0) return false;
  const slStillAtLoss =
    params.currentStopLoss !== undefined &&
    (params.side === "BUY"
      ? params.currentStopLoss < params.entryPrice
      : params.currentStopLoss > params.entryPrice);
  if (!slStillAtLoss) return false;

  const qtyReduced = params.currentQty < params.prevQty * 0.88;
  const tpOrderConsumed =
    params.prevTpOrdersCount >= 2 && params.currentTpOrdersCount < params.prevTpOrdersCount;

  return qtyReduced || tpOrderConsumed;
}
