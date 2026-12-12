export type BinaryAccountProfile = "LOCAL" | "DERIV_DEMO" | "DERIV_REAL" | "POCKET_OPTION";

export interface BinaryOpenContract {
  id: string;
  accountMode: BinaryAccountProfile;
  contractId?: number;
  symbol: string;
  timeframe?: string;
  direction: "CALL" | "PUT";
  stakeUsd: number;
  payoutPct: number;
  potentialPayoutUsd: number;
  entrySpot: number;
  currentSpot: number;
  durationMinutes: number;
  openTime: number;
  expiryTime: number;
  strategy: string;
  confidence: number;
  reasons: string[];
}

export interface BinaryMtgStepDetail {
  step: 1 | 2 | 3;
  stakeUsd: number;
  direction?: "CALL" | "PUT";
  outcome: "WIN" | "LOSS" | "PENDING";
  netAfterUsd: number;
}

export interface BinaryMtgRecoveryInfo {
  status: "S1_WIN" | "S2_WIN" | "S3_WIN" | "FAILED" | "PENDING";
  step: 1 | 2 | 3;
  stepDirection?: "CALL" | "PUT";
  stepStakeUsd: number;
  totalMtgStakeUsd: number;
  netAfterRecoveryUsd: number;
  checkedUpToMs: number;
  steps?: BinaryMtgStepDetail[];
}

export interface BinaryClosedTrade {
  id: string;
  accountMode: BinaryAccountProfile;
  contractId?: number;
  symbol: string;
  timeframe?: string;
  direction: "CALL" | "PUT";
  stakeUsd: number;
  payoutPct: number;
  entrySpot: number;
  exitSpot: number;
  durationMinutes: number;
  openTime: number;
  expiryTime: number;
  settledTime: number;
  result: "WIN" | "LOSS" | "TIE";
  netPnlUsd: number;
  strategy: string;
  confidence: number;
  reasons: string[];
  mtgRecovery?: BinaryMtgRecoveryInfo;
  settledByFallback?: boolean;
  reconciled?: boolean;
}

export interface LocalBinaryDemoState {
  startingBalance: number;
  balance: number;
  currency: string;
  openContracts: BinaryOpenContract[];
  closedTrades: BinaryClosedTrade[];
  createdAt: number;
  updatedAt: number;
}

export interface BinaryAccountMetrics {
  balance: number;
  startingBalance: number;
  totalNetPnl: number;
  todayNetPnl: number;
  totalTrades: number;
  wins: number;
  losses: number;
  winRatePct: number;
  consecutiveLosses: number;
  openExposureUsd: number;
}

export interface StrategyPerformanceRow {
  strategyId: string;
  trades: number;
  wins: number;
  losses: number;
  winRatePct: number;
  netPnlUsd: number;
  profitFactor: number;
  currentStreak: number; // positive = win streak, negative = loss streak
}

const DEFAULT_PAYOUT_BY_SYMBOL: Record<string, number> = {
  R_100: 95,
  R_75: 95,
  R_50: 95,
  R_25: 95,
  R_10: 95,
  "1HZ100V": 95,
  "1HZ75V": 95,
  "1HZ10V": 95,
  frxEURUSD: 86,
  frxGBPUSD: 86,
  frxUSDJPY: 86,
  frxXAUUSD: 85,
  cryBTCUSD: 85,
  cryETHUSD: 85,
};

export function getSymbolDefaultPayoutPct(symbol: string): number {
  if (DEFAULT_PAYOUT_BY_SYMBOL[symbol]) return DEFAULT_PAYOUT_BY_SYMBOL[symbol];
  if (symbol.startsWith("R_") || symbol.startsWith("1HZ")) return 95;
  if (symbol.startsWith("frxXAU")) return 85;
  if (symbol.startsWith("frx")) return 86;
  return 85;
}

export function openLocalBinaryContract(
  state: LocalBinaryDemoState,
  params: {
    symbol: string;
    timeframe?: string;
    direction: "CALL" | "PUT";
    stakeUsd: number;
    durationMinutes: number;
    entrySpot: number;
    strategy: string;
    confidence: number;
    reasons: string[];
    payoutPct?: number;
    nowMs?: number;
  }
): { ok: boolean; error?: string; contract?: BinaryOpenContract } {
  const stake = Number(params.stakeUsd.toFixed(2));
  if (!Number.isFinite(stake) || stake < 0.35) {
    return { ok: false, error: "Minimum binary stake is $0.35" };
  }
  if (stake > state.balance) {
    return { ok: false, error: `Insufficient local demo balance ($${state.balance.toFixed(2)})` };
  }
  if (!Number.isFinite(params.entrySpot) || params.entrySpot <= 0) {
    return { ok: false, error: "Invalid entry market spot price" };
  }

  const now = params.nowMs ?? Date.now();
  const payoutPct = params.payoutPct ?? getSymbolDefaultPayoutPct(params.symbol);
  const potentialPayoutUsd = Number((stake + stake * (payoutPct / 100)).toFixed(2));

  state.balance = Number((state.balance - stake).toFixed(2));

  const contract: BinaryOpenContract = {
    id: `loc_${now}_${Math.random().toString(36).slice(2, 7)}`,
    accountMode: "LOCAL",
    symbol: params.symbol,
    timeframe: params.timeframe || "1m",
    direction: params.direction,
    stakeUsd: stake,
    payoutPct,
    potentialPayoutUsd,
    entrySpot: params.entrySpot,
    currentSpot: params.entrySpot,
    durationMinutes: params.durationMinutes,
    openTime: now,
    expiryTime: now + params.durationMinutes * 60 * 1000,
    strategy: params.strategy,
    confidence: params.confidence,
    reasons: params.reasons,
  };

  state.openContracts.unshift(contract);
  return { ok: true, contract };
}

export function settleLocalBinaryContracts(
  state: LocalBinaryDemoState,
  latestPricesBySymbol: Record<string, number>,
  nowMs = Date.now()
): BinaryClosedTrade[] {
  const settled: BinaryClosedTrade[] = [];
  const stillOpen: BinaryOpenContract[] = [];

  for (const contract of state.openContracts) {
    const liveSpot = latestPricesBySymbol[contract.symbol];
    if (typeof liveSpot === "number" && Number.isFinite(liveSpot) && liveSpot > 0) {
      contract.currentSpot = liveSpot;
    }

    if (nowMs < contract.expiryTime) {
      stillOpen.push(contract);
      continue;
    }

    const exitSpot = contract.currentSpot || contract.entrySpot;
    let result: BinaryClosedTrade["result"] = "LOSS";
    let returnAmount = 0;

    if (exitSpot === contract.entrySpot) {
      result = "TIE";
      returnAmount = contract.stakeUsd;
    } else if (
      (contract.direction === "CALL" && exitSpot > contract.entrySpot) ||
      (contract.direction === "PUT" && exitSpot < contract.entrySpot)
    ) {
      result = "WIN";
      returnAmount = contract.potentialPayoutUsd;
    } else {
      result = "LOSS";
      returnAmount = 0;
    }

    const netPnlUsd = Number((returnAmount - contract.stakeUsd).toFixed(2));
    state.balance = Number((state.balance + returnAmount).toFixed(2));

    const closed: BinaryClosedTrade = {
      id: contract.id,
      accountMode: contract.accountMode,
      symbol: contract.symbol,
      timeframe: contract.timeframe || "1m",
      direction: contract.direction,
      stakeUsd: contract.stakeUsd,
      payoutPct: contract.payoutPct,
      entrySpot: contract.entrySpot,
      exitSpot,
      durationMinutes: contract.durationMinutes,
      openTime: contract.openTime,
      expiryTime: contract.expiryTime,
      settledTime: nowMs,
      result,
      netPnlUsd,
      strategy: contract.strategy,
      confidence: contract.confidence,
      reasons: contract.reasons,
    };

    settled.push(closed);
    state.closedTrades.unshift(closed);
  }

  state.openContracts = stillOpen;
  return settled;
}

export interface CapitalMartingaleLevel {
  step: number;
  stakeUsd: number;
  cumulativeStakeUsd: number;
  winProfitUsd: number;
  netIfWonUsd: number;
}

export interface CapitalMartingaleSchedule {
  balanceUsd: number;
  steps: number;
  minPayoutPct: number;
  minStakeFloorUsd: number;
  baseStakeUsd: number;
  totalRequiredUsd: number;
  fitsBalance: boolean;
  levels: CapitalMartingaleLevel[];
}

/**
 * Calculates a capital-aware N-step Martingale schedule from the user's entire balance
 * using the lowest expected payout % (e.g. 80%), respecting Pocket Option's $1.00 floor.
 */
export function computeCapitalMartingaleSchedule(
  balanceUsd: number,
  steps = 5,
  minPayoutPct = 80,
  minStakeFloorUsd = 1.0
): CapitalMartingaleSchedule {
  const safeSteps = Math.min(8, Math.max(1, Math.round(steps || 5)));
  const payoutRatio = Math.max(0.5, Math.min(0.98, (minPayoutPct || 80) / 100));
  const floor = Math.max(0.35, minStakeFloorUsd || 1.0);
  const safeBalance = Math.max(0, Number(balanceUsd) || 0);

  // Build unit ratios u[0..N-1] where each step recovers prior losses + 10% of base unit
  const unitStakes: number[] = [1];
  let unitCum = 1;
  for (let i = 1; i < safeSteps; i++) {
    const nextUnit = (unitCum + 0.1) / payoutRatio;
    unitStakes.push(nextUnit);
    unitCum += nextUnit;
  }

  const rawBase = safeBalance > 0 ? safeBalance / unitCum : floor;
  const baseStakeUsd = Math.max(floor, Math.floor(rawBase * 100) / 100);

  const levels: CapitalMartingaleLevel[] = [];
  let priorLoss = 0;
  for (let i = 0; i < safeSteps; i++) {
    const stakeUsd =
      i === 0
        ? baseStakeUsd
        : Math.max(floor, Number(((priorLoss + baseStakeUsd * 0.1) / payoutRatio).toFixed(2)));
    const cumulativeStakeUsd = Number((priorLoss + stakeUsd).toFixed(2));
    const winProfitUsd = Number((stakeUsd * payoutRatio).toFixed(2));
    const netIfWonUsd = Number((winProfitUsd - priorLoss).toFixed(2));
    levels.push({
      step: i + 1,
      stakeUsd,
      cumulativeStakeUsd,
      winProfitUsd,
      netIfWonUsd,
    });
    priorLoss = cumulativeStakeUsd;
  }

  const totalRequiredUsd = levels[levels.length - 1]?.cumulativeStakeUsd ?? baseStakeUsd;
  return {
    balanceUsd: Number(safeBalance.toFixed(2)),
    steps: safeSteps,
    minPayoutPct,
    minStakeFloorUsd: floor,
    baseStakeUsd,
    totalRequiredUsd,
    fitsBalance: safeBalance >= totalRequiredUsd,
    levels,
  };
}

export function computeBinaryAccountMetrics(
  balance: number,
  startingBalance: number,
  openContracts: BinaryOpenContract[],
  closedTrades: BinaryClosedTrade[],
  nowMs = Date.now()
): BinaryAccountMetrics {
  const startOfDay = new Date(nowMs);
  startOfDay.setUTCHours(0, 0, 0, 0);
  const dayStartMs = startOfDay.getTime();

  let wins = 0;
  let losses = 0;
  let totalNetPnl = 0;
  let todayNetPnl = 0;
  let consecutiveLosses = 0;
  let streakBroken = false;

  for (const t of closedTrades) {
    totalNetPnl += t.netPnlUsd;
    if (t.settledTime >= dayStartMs) {
      todayNetPnl += t.netPnlUsd;
    }
    if (t.result === "WIN") {
      wins += 1;
      streakBroken = true;
    } else if (t.result === "LOSS") {
      losses += 1;
      if (!streakBroken) consecutiveLosses += 1;
    }
  }

  const decided = wins + losses;
  const winRatePct = decided > 0 ? Number(((wins / decided) * 100).toFixed(1)) : 0;
  const openExposureUsd = openContracts.reduce((sum, c) => sum + c.stakeUsd, 0);

  return {
    balance: Number(balance.toFixed(2)),
    startingBalance: Number(startingBalance.toFixed(2)),
    totalNetPnl: Number(totalNetPnl.toFixed(2)),
    todayNetPnl: Number(todayNetPnl.toFixed(2)),
    totalTrades: closedTrades.length,
    wins,
    losses,
    winRatePct,
    consecutiveLosses,
    openExposureUsd: Number(openExposureUsd.toFixed(2)),
  };
}

export function computeStrategyAnalytics(
  closedTrades: BinaryClosedTrade[],
  strategyIds: string[]
): StrategyPerformanceRow[] {
  return strategyIds.map((sid) => {
    const trades = closedTrades.filter((t) => t.strategy === sid);
    let wins = 0;
    let losses = 0;
    let netPnl = 0;
    let grossWin = 0;
    let grossLoss = 0;

    for (const t of trades) {
      netPnl += t.netPnlUsd;
      if (t.result === "WIN") {
        wins += 1;
        grossWin += t.netPnlUsd;
      } else if (t.result === "LOSS") {
        losses += 1;
        grossLoss += Math.abs(t.netPnlUsd);
      }
    }

    // Current streak from newest trade (closedTrades is newest-first)
    let currentStreak = 0;
    for (const t of trades) {
      if (t.result === "TIE") continue;
      if (currentStreak === 0) {
        currentStreak = t.result === "WIN" ? 1 : -1;
      } else if (currentStreak > 0 && t.result === "WIN") {
        currentStreak += 1;
      } else if (currentStreak < 0 && t.result === "LOSS") {
        currentStreak -= 1;
      } else {
        break;
      }
    }

    const decided = wins + losses;
    return {
      strategyId: sid,
      trades: trades.length,
      wins,
      losses,
      winRatePct: decided > 0 ? Number(((wins / decided) * 100).toFixed(1)) : 0,
      netPnlUsd: Number(netPnl.toFixed(2)),
      profitFactor:
        grossLoss > 0
          ? Number((grossWin / grossLoss).toFixed(2))
          : grossWin > 0
          ? 99
          : 0,
      currentStreak,
    };
  });
}

export interface WhatIfMtgTradeInfo {
  mtgStep: number;
  mtgStakeUsd: number;
  mtgNetPnlUsd: number;
}

export interface WhatIfMtgSummary {
  actualTotalPnl: number;
  mtgTotalPnl: number;
  pnlDelta: number;
  peakMtgStake: number;
  maxStepReached: number;
  byTradeId: Record<string, WhatIfMtgTradeInfo>;
}

export function simulateWhatIfMartingale(
  closedTrades: BinaryClosedTrade[],
  options: {
    baseStakeUsd: number;
    multiplier: number;
    maxSteps: number;
    scope: "GLOBAL" | "PER_SYMBOL";
    maxSingleStakeUsd: number;
  }
): WhatIfMtgSummary {
  const chronological = [...closedTrades].sort((a, b) => a.settledTime - b.settledTime);
  const base = Math.max(0.35, options.baseStakeUsd || 1);
  const mult = Math.max(1.1, options.multiplier || 2.1);
  const maxSteps = Math.max(1, Math.round(options.maxSteps || 3));
  const cap = Math.max(0.35, options.maxSingleStakeUsd || 25);

  let globalStep = 0;
  const symbolSteps: Record<string, number> = {};
  let actualTotalPnl = 0;
  let mtgTotalPnl = 0;
  let peakMtgStake = 0;
  let maxStepReached = 0;
  const byTradeId: Record<string, WhatIfMtgTradeInfo> = {};

  for (const t of chronological) {
    const step = options.scope === "PER_SYMBOL" ? symbolSteps[t.symbol] || 0 : globalStep;
    const rawStake = step > 0 ? base * Math.pow(mult, step) : base;
    const mtgStakeUsd = Math.min(cap, Number(rawStake.toFixed(2)));
    const payoutFrac = (t.payoutPct || 85) / 100;

    let mtgNetPnlUsd = 0;
    if (t.result === "WIN") {
      mtgNetPnlUsd = Number((mtgStakeUsd * payoutFrac).toFixed(2));
    } else if (t.result === "LOSS") {
      mtgNetPnlUsd = Number((-mtgStakeUsd).toFixed(2));
    }

    actualTotalPnl += t.netPnlUsd;
    mtgTotalPnl += mtgNetPnlUsd;
    if (mtgStakeUsd > peakMtgStake) peakMtgStake = mtgStakeUsd;
    if (step > maxStepReached) maxStepReached = step;

    byTradeId[t.id] = {
      mtgStep: step,
      mtgStakeUsd,
      mtgNetPnlUsd,
    };

    if (t.result === "WIN") {
      globalStep = 0;
      symbolSteps[t.symbol] = 0;
    } else if (t.result === "LOSS") {
      globalStep = globalStep + 1 > maxSteps ? 0 : globalStep + 1;
      const nextSym = (symbolSteps[t.symbol] || 0) + 1;
      symbolSteps[t.symbol] = nextSym > maxSteps ? 0 : nextSym;
    }
  }

  return {
    actualTotalPnl: Number(actualTotalPnl.toFixed(2)),
    mtgTotalPnl: Number(mtgTotalPnl.toFixed(2)),
    pnlDelta: Number((mtgTotalPnl - actualTotalPnl).toFixed(2)),
    peakMtgStake: Number(peakMtgStake.toFixed(2)),
    maxStepReached,
    byTradeId,
  };
}

/**
 * Signal-Based Smart Martingale Recovery Analyzer:
 * After a LOSING trade, scans forward through subsequent candles to find up to
 * `maxSteps` (S1, S2, S3) high-precision AI signals (in ANY direction, CALL or PUT)
 * rather than blindly doubling on the very next candle. Sizes each step to recover
 * all accumulated losses plus profit.
 */
export function analyzeLossMartingaleRecovery(
  trade: BinaryClosedTrade,
  candles: Array<{ time: number; open: number; high?: number; low?: number; close: number }>,
  multiplier = 2.1,
  maxSteps = 3,
  findSignalAt?: (
    windowSlice: Array<{ time: number; open: number; high: number; low: number; close: number }>
  ) => { direction: "CALL" | "PUT" | "NEUTRAL"; confidence: number; expiryCandles?: number }
): BinaryMtgRecoveryInfo {
  const payoutRatio = Math.max(0.5, (trade.payoutPct || 85) / 100);
  const absInitialLoss = Math.abs(trade.netPnlUsd || trade.stakeUsd);
  let cumulativeLoss = absInitialLoss;
  let totalMtgStake = 0;
  const steps: BinaryMtgStepDetail[] = [];

  // Start scanning from the first candle at/after the losing trade's expiry
  let cursor = candles.findIndex((c) => c.time * 1000 >= trade.expiryTime);
  if (cursor < 0 || candles.length === 0) {
    const s1Stake = Number(((absInitialLoss + trade.stakeUsd * 0.1) / payoutRatio).toFixed(2));
    return {
      status: "PENDING",
      step: 1,
      stepStakeUsd: s1Stake,
      totalMtgStakeUsd: s1Stake,
      netAfterRecoveryUsd: Number((-absInitialLoss).toFixed(2)),
      checkedUpToMs: candles.length > 0 ? candles[candles.length - 1].time * 1000 : 0,
      steps: [{ step: 1, stakeUsd: s1Stake, outcome: "PENDING", netAfterUsd: Number((-absInitialLoss).toFixed(2)) }],
    };
  }

  const normalizedCandles = candles.map((c) => ({
    time: c.time,
    open: c.open,
    high: c.high ?? Math.max(c.open, c.close),
    low: c.low ?? Math.min(c.open, c.close),
    close: c.close,
  }));

  const defaultExpiryCandles = Math.max(1, Math.min(5, trade.durationMinutes || 1));
  const cappedSteps = Math.min(3, Math.max(1, maxSteps));

  for (let step = 1; step <= cappedSteps; step++) {
    // Automatically compute stake needed from the pair's payout % (no fixed multiplier)
    const stepStake = Number(((cumulativeLoss + trade.stakeUsd * 0.1) / payoutRatio).toFixed(2));
    totalMtgStake = Number((totalMtgStake + stepStake).toFixed(2));

    let signalIdx = -1;
    let sigDir: "CALL" | "PUT" = trade.direction;
    let expiryCandles = defaultExpiryCandles;

    if (findSignalAt) {
      // Wait on this pair for the next real AI signal (CALL or PUT)
      for (let i = Math.max(cursor, 35); i < normalizedCandles.length; i++) {
        const slice = normalizedCandles.slice(Math.max(0, i - 80), i + 1);
        const sig = findSignalAt(slice);
        if (sig.direction !== "NEUTRAL") {
          signalIdx = i;
          sigDir = sig.direction;
          expiryCandles = Math.max(1, Math.min(5, sig.expiryCandles ?? defaultExpiryCandles));
          break;
        }
      }
    } else if (cursor + defaultExpiryCandles < normalizedCandles.length) {
      signalIdx = cursor;
    }

    const lastCandleMs = normalizedCandles[normalizedCandles.length - 1].time * 1000;

    if (signalIdx < 0 || signalIdx + expiryCandles >= normalizedCandles.length) {
      steps.push({
        step: step as 1 | 2 | 3,
        stakeUsd: stepStake,
        direction: signalIdx >= 0 ? sigDir : undefined,
        outcome: "PENDING",
        netAfterUsd: Number((-cumulativeLoss).toFixed(2)),
      });
      return {
        status: "PENDING",
        step: step as 1 | 2 | 3,
        stepDirection: signalIdx >= 0 ? sigDir : undefined,
        stepStakeUsd: stepStake,
        totalMtgStakeUsd: totalMtgStake,
        netAfterRecoveryUsd: Number((-cumulativeLoss).toFixed(2)),
        checkedUpToMs: lastCandleMs,
        steps,
      };
    }

    const entryPrice = normalizedCandles[signalIdx].close;
    const exitPrice = normalizedCandles[signalIdx + expiryCandles].close;
    const won = sigDir === "CALL" ? exitPrice > entryPrice : exitPrice < entryPrice;

    if (won) {
      const winProfit = stepStake * payoutRatio;
      const netRecovered = Number((winProfit - cumulativeLoss).toFixed(2));
      steps.push({
        step: step as 1 | 2 | 3,
        stakeUsd: stepStake,
        direction: sigDir,
        outcome: "WIN",
        netAfterUsd: netRecovered,
      });
      return {
        status: step === 1 ? "S1_WIN" : step === 2 ? "S2_WIN" : "S3_WIN",
        step: step as 1 | 2 | 3,
        stepDirection: sigDir,
        stepStakeUsd: stepStake,
        totalMtgStakeUsd: totalMtgStake,
        netAfterRecoveryUsd: netRecovered,
        checkedUpToMs: normalizedCandles[signalIdx + expiryCandles].time * 1000,
        steps,
      };
    }

    cumulativeLoss += stepStake;
    steps.push({
      step: step as 1 | 2 | 3,
      stakeUsd: stepStake,
      direction: sigDir,
      outcome: "LOSS",
      netAfterUsd: Number((-cumulativeLoss).toFixed(2)),
    });
    cursor = signalIdx + expiryCandles + 1;
  }

  return {
    status: "FAILED",
    step: 3,
    stepStakeUsd: steps[steps.length - 1]?.stakeUsd ?? trade.stakeUsd,
    totalMtgStakeUsd: totalMtgStake,
    netAfterRecoveryUsd: Number((-cumulativeLoss).toFixed(2)),
    checkedUpToMs: normalizedCandles[normalizedCandles.length - 1].time * 1000,
    steps,
  };
}
