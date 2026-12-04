export interface BinaryOpenContract {
  id: string;
  accountMode: "LOCAL" | "DERIV";
  contractId?: number;
  symbol: string;
  direction: "CALL" | "PUT";
  stakeUsd: number;
  payoutPct: number;
  potentialPayoutUsd: number;
  entrySpot: number;
  currentSpot: number;
  durationMinutes: 1 | 2 | 3 | 5;
  openTime: number;
  expiryTime: number;
  strategy: string;
  confidence: number;
  reasons: string[];
}

export interface BinaryClosedTrade {
  id: string;
  accountMode: "LOCAL" | "DERIV";
  contractId?: number;
  symbol: string;
  direction: "CALL" | "PUT";
  stakeUsd: number;
  payoutPct: number;
  entrySpot: number;
  exitSpot: number;
  durationMinutes: 1 | 2 | 3 | 5;
  openTime: number;
  expiryTime: number;
  settledTime: number;
  result: "WIN" | "LOSS" | "TIE";
  netPnlUsd: number;
  strategy: string;
  confidence: number;
  reasons: string[];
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

const DEFAULT_PAYOUT_BY_SYMBOL: Record<string, number> = {
  R_100: 95,
  R_75: 95,
  R_50: 95,
  "1HZ100V": 95,
  frxEURUSD: 86,
  frxXAUUSD: 85,
  cryBTCUSD: 85,
};

export function getSymbolDefaultPayoutPct(symbol: string): number {
  return DEFAULT_PAYOUT_BY_SYMBOL[symbol] ?? 88;
}

export function openLocalBinaryContract(
  state: LocalBinaryDemoState,
  params: {
    symbol: string;
    direction: "CALL" | "PUT";
    stakeUsd: number;
    durationMinutes: 1 | 2 | 3 | 5;
    entrySpot: number;
    strategy: string;
    confidence: number;
    reasons: string[];
    payoutPct?: number;
    nowMs?: number;
  }
): { ok: boolean; error?: string; contract?: BinaryOpenContract } {
  const stake = Number(params.stakeUsd.toFixed(2));
  if (!Number.isFinite(stake) || stake <= 0) {
    return { ok: false, error: "Stake must be greater than $0" };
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
      accountMode: "LOCAL",
      symbol: contract.symbol,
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
