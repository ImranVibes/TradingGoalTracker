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
  // When maxDailyLossPct >= 100, daily loss circuit breaker is disabled so small accounts
  // can continue trading with their remaining balance after a loss.
  const refBalance = Math.max(0.01, input.balance || input.equity);
  if (
    input.maxDailyLossPct > 0 &&
    input.maxDailyLossPct < 100 &&
    input.dailyPnl <= -(refBalance * (input.maxDailyLossPct / 100))
  ) {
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
  blockOppositeSide?: boolean;
  isBinanceSinglePositionPerSide?: boolean;
}): { blocked: boolean; reason?: string } {
  if (params.blockOppositeSide) {
    const opposite = params.openPositions.find((p) => p.side !== params.newSide);
    if (opposite) {
      return {
        blocked: true,
        reason: `Hedge guard: already holding an open ${opposite.side} position (cannot open ${params.newSide} simultaneously)`,
      };
    }
  }
  const sameSide = params.openPositions.filter((p) => p.side === params.newSide);
  if (params.isBinanceSinglePositionPerSide && sameSide.length >= 1) {
    return {
      blocked: true,
      reason: `Binance combines same-side orders into 1 averaged position — waiting for open ${params.newSide} to close first`,
    };
  }
  const maxSameSide = Math.max(1, Math.min(2, Math.floor(params.maxOpenPositions / 2) || 1));

  if (sameSide.length >= maxSameSide) {
    return {
      blocked: true,
      reason: `Directional exposure cap: already ${sameSide.length}/${maxSameSide} open ${params.newSide} position(s)`,
    };
  }

  if (!Number.isFinite(params.newPrice) || params.newPrice <= 0) {
    return { blocked: true, reason: "Invalid entry price for exposure check" };
  }
  if (!Number.isFinite(params.atr) || params.atr < 0) {
    return { blocked: true, reason: "Invalid ATR for exposure check" };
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

export interface ConsolidatedBinanceTrade {
  dealId: number;
  side: "BUY" | "SELL";
  lots: number;
  entryPrice: number;
  exitPrice: number;
  executionPrice: number;
  commission: number;
  netPnl: number;
  isClosing: boolean;
  entryTime: number;
  timestamp: number;
}

/**
 * Consolidates raw Binance Futures userTrades fills (including multi-fill market entries
 * and partial TP closes) into clean 1-row-per-closed-position records, newest first.
 */
export function consolidateBinanceGoldPositions(rawRows: any[]): ConsolidatedBinanceTrade[] {
  const sorted = [...(rawRows || [])].sort((a, b) => Number(a.time) - Number(b.time));
  const closed: ConsolidatedBinanceTrade[] = [];

  // Track separate accumulators per positionSide ("LONG", "SHORT", "BOTH") for Hedge Mode safety
  const active: Record<
    string,
    {
      side: "BUY" | "SELL";
      openQty: number;
      entryQty: number;
      entryNotional: number;
      exitQty: number;
      exitNotional: number;
      realizedPnl: number;
      totalFee: number;
      entryTime: number;
      exitTime: number;
      lastId: number;
    }
  > = {};

  for (const t of sorted) {
    const qty = Math.abs(Number(t.qty || 0));
    const price = Number(t.price || 0);
    const comm = Math.abs(Number(t.commission || 0));
    const rPnl = Number(t.realizedPnl || 0);
    const ts = Number(t.time || 0);
    const rawPosSide = String(t.positionSide || "BOTH").toUpperCase();
    const oppositeOneWay: "BUY" | "SELL" = t.side === "SELL" ? "BUY" : "SELL";
    const isClose =
      rawPosSide === "LONG"
        ? t.side === "SELL"
        : rawPosSide === "SHORT"
        ? t.side === "BUY"
        : Math.abs(rPnl) > 0 || (active[oppositeOneWay]?.openQty ?? 0) > 1e-8;
    const inferredPosSide: "BUY" | "SELL" = isClose
      ? t.side === "SELL"
        ? "BUY"
        : "SELL"
      : t.side === "BUY"
      ? "BUY"
      : "SELL";
    const key = rawPosSide === "LONG" || rawPosSide === "SHORT" ? rawPosSide : inferredPosSide;

    if (!active[key]) {
      active[key] = {
        side: rawPosSide === "LONG" ? "BUY" : rawPosSide === "SHORT" ? "SELL" : inferredPosSide,
        openQty: 0,
        entryQty: 0,
        entryNotional: 0,
        exitQty: 0,
        exitNotional: 0,
        realizedPnl: 0,
        totalFee: 0,
        entryTime: ts,
        exitTime: ts,
        lastId: Number(t.id || ts),
      };
    }

    const acc = active[key];
    acc.lastId = Number(t.id || ts);
    acc.totalFee += comm;

    if (!isClose) {
      if (acc.openQty <= 0.0005) acc.entryTime = ts;
      acc.openQty += qty;
      acc.entryQty += qty;
      acc.entryNotional += qty * price;
    } else {
      acc.openQty = Math.max(0, acc.openQty - qty);
      acc.exitQty += qty;
      acc.exitNotional += qty * price;
      acc.realizedPnl += rPnl;
      acc.exitTime = ts;

      if (acc.openQty <= 0.0005 && acc.exitQty > 0) {
        const avgEntry =
          acc.entryQty > 0 ? Number((acc.entryNotional / acc.entryQty).toFixed(2)) : Number(price.toFixed(2));
        const avgExit = Number((acc.exitNotional / acc.exitQty).toFixed(2));
        closed.push({
          dealId: acc.lastId,
          side: acc.side,
          lots: Number(acc.exitQty.toFixed(3)),
          entryPrice: avgEntry,
          exitPrice: avgExit,
          executionPrice: avgExit,
          commission: Number(acc.totalFee.toFixed(4)),
          netPnl: Number((acc.realizedPnl - acc.totalFee).toFixed(2)),
          isClosing: true,
          entryTime: acc.entryTime,
          timestamp: acc.exitTime,
        });
        delete active[key];
      }
    }
  }

  return closed.reverse();
}

/**
 * Ensures Stop-Loss distance on Isolated-margin leveraged accounts (e.g. 100x)
 * ALWAYS stays safely inside the liquidation distance (~0.40 / leverage of price),
 * preventing Binance from liquidating before SL triggers.
 */
export function clampSlDistanceInsideLiquidation(params: {
  entryPrice: number;
  slDistance: number;
  leverage: number;
  marginType?: string;
}): { slDistance: number; clamped: boolean; maxSafeSlDist: number } {
  const lev = Math.max(1, params.leverage || 20);
  const isIsolated = (params.marginType || "ISOLATED").toUpperCase() === "ISOLATED";
  // Isolated liquidation occurs around ~0.55-0.65 / leverage; keep SL <= 0.40 / leverage
  const factor = isIsolated ? 0.40 : 0.75;
  const maxSafeSlDist = Math.max(0.1, Number((params.entryPrice * (factor / lev)).toFixed(2)));
  if (params.slDistance > maxSafeSlDist) {
    return { slDistance: maxSafeSlDist, clamped: true, maxSafeSlDist };
  }
  return { slDistance: params.slDistance, clamped: false, maxSafeSlDist };
}
