import { getSettingValue, setSettingValue } from "./db";
import { goldScopedKey } from "./goldTenant";
import type { GoldCandle } from "./ctrader";
import { calcEMA, type GoldStrategyId, type MarketCondition, type MtfOverview } from "./goldEngine";
import { computeProgressiveTrailDistance } from "./goldSmartAlgo";
import { computeElite13ClosedTrailSl, isEliteAlgo13IntradayStrategy } from "./goldStructureTp";

export const LOCAL_DEMO_KEY = "gold_local_demo_account_v1";

export interface LocalDemoSettings {
  startingBalance: number;
  leverage: number; // e.g. 100
  currency: string;
  spreadUsd: number; // e.g. 0.25
  commissionPerLot: number; // round-turn e.g. 6.0
  swapPerLotNight: number; // e.g. -2.5
  slippageUsd: number; // e.g. 0.08
  maxWeeklyLossPct: number;
  maxDrawdownPct: number;
  maxConsecutiveLosses: number;
  maxMarginUsagePct: number;
  streakResetAtMs?: number;
}

export interface TradeForensicEntryEnv {
  session: string;
  marketCondition: string;
  adx: number;
  rsi: number;
  atr: number;
  volRatio: number;
  orderflowPct: number;
  trendAligned: boolean;
  htfBias: string;
  confidence: number;
  confluences: string[];
}

export interface LocalDemoPosition {
  positionId: number;
  side: "BUY" | "SELL";
  lots: number;
  initialLots: number;
  entryPrice: number;
  stopLoss?: number;
  origStopLoss?: number;
  takeProfit?: number;
  tp1?: number;
  tp2?: number;
  tp3?: number;
  tp1Hit?: boolean;
  tp2Hit?: boolean;
  commission: number;
  swap: number;
  openTimestamp: number;
  strategy: string;
  marketCondition: string;
  newsState: string;
  entryReason: string;
  spreadUsed: number;
  slippageUsed: number;
  mfeR?: number;
  maeR?: number;
  entryEnv?: TradeForensicEntryEnv;
}

export interface LocalDemoPendingOrder {
  orderId: number;
  orderType: "LIMIT" | "STOP";
  side: "BUY" | "SELL";
  lots: number;
  triggerPrice: number;
  stopLoss?: number;
  takeProfit?: number;
  createdAt: number;
  strategy: string;
  reason: string;
}

export interface LocalDemoClosedTrade {
  tradeId: number;
  positionId: number;
  side: "BUY" | "SELL";
  lots: number;
  entryPrice: number;
  exitPrice: number;
  entryTime: number;
  exitTime: number;
  origSl?: number;
  origTp?: number;
  grossPnl: number;
  commission: number;
  swap: number;
  netPnl: number;
  strategy: string;
  marketCondition: string;
  newsState: string;
  spread: number;
  slippage: number;
  entryReason: string;
  exitReason: string;
  mfeR?: number;
  maeR?: number;
  rMultiple?: number;
  entryEnv?: TradeForensicEntryEnv;
  forensicDiagnosis?: string;
  lossCauses?: string[];
  userNotes?: string;
}

export interface LocalDemoAccountState {
  settings: LocalDemoSettings;
  balance: number;
  peakEquity: number;
  nextId: number;
  positions: LocalDemoPosition[];
  pendingOrders: LocalDemoPendingOrder[];
  closedTrades: LocalDemoClosedTrade[];
}

export const DEFAULT_LOCAL_DEMO_SETTINGS: LocalDemoSettings = {
  startingBalance: 10000,
  leverage: 100,
  currency: "USD",
  spreadUsd: 0.25,
  // Exness gold is spread-only: default the paper account to the same cost model so demo and
  // live results are comparable. Existing demo accounts keep whatever they saved.
  commissionPerLot: 0,
  swapPerLotNight: -2.5,
  slippageUsd: 0.08,
  maxWeeklyLossPct: 8.0,
  maxDrawdownPct: 12.0,
  maxConsecutiveLosses: 4,
  maxMarginUsagePct: 60,
};

export async function getLocalDemoAccount(userId?: string): Promise<LocalDemoAccountState> {
  const key = goldScopedKey(LOCAL_DEMO_KEY, userId);
  const saved = await getSettingValue<LocalDemoAccountState>(key);
  if (saved && typeof saved.balance === "number") {
    return {
      ...saved,
      settings: { ...DEFAULT_LOCAL_DEMO_SETTINGS, ...(saved.settings || {}) },
      positions: saved.positions || [],
      pendingOrders: saved.pendingOrders || [],
      closedTrades: saved.closedTrades || [],
    };
  }
  const fresh: LocalDemoAccountState = {
    settings: { ...DEFAULT_LOCAL_DEMO_SETTINGS },
    balance: DEFAULT_LOCAL_DEMO_SETTINGS.startingBalance,
    peakEquity: DEFAULT_LOCAL_DEMO_SETTINGS.startingBalance,
    nextId: 1001,
    positions: [],
    pendingOrders: [],
    closedTrades: [],
  };
  await setSettingValue(key, fresh);
  return fresh;
}

export async function saveLocalDemoAccount(state: LocalDemoAccountState, userId?: string): Promise<void> {
  await setSettingValue(goldScopedKey(LOCAL_DEMO_KEY, userId), {
    ...state,
    closedTrades: state.closedTrades.slice(0, 500),
  });
}

export function computeDemoAccountMetrics(state: LocalDemoAccountState, midPrice: number) {
  const halfSpread = state.settings.spreadUsd / 2;
  const bid = Number((midPrice - halfSpread).toFixed(2));
  const ask = Number((midPrice + halfSpread).toFixed(2));

  let floatingPnl = 0;
  let usedMargin = 0;

  const enrichedPositions = state.positions.map((p) => {
    const exitRef = p.side === "BUY" ? bid : ask;
    const raw =
      (p.side === "BUY" ? exitRef - p.entryPrice : p.entryPrice - exitRef) * p.lots * 100;
    const unrealizedPnl = Number((raw - p.commission + p.swap).toFixed(2));
    floatingPnl += unrealizedPnl;
    usedMargin += (p.lots * 100 * p.entryPrice) / Math.max(1, state.settings.leverage);
    return {
      ...p,
      symbolId: 1,
      symbolName: "XAUUSD (Local Demo)",
      volumeRaw: Math.round(p.lots * 10000),
      unrealizedPnl,
      comment: p.strategy,
    };
  });

  const equity = Number((state.balance + floatingPnl).toFixed(2));
  usedMargin = Number(usedMargin.toFixed(2));
  const freeMargin = Number(Math.max(0, equity - usedMargin).toFixed(2));
  const marginUsagePct = equity > 0 ? Number(((usedMargin / equity) * 100).toFixed(1)) : 0;

  const todayStr = new Date().toISOString().slice(0, 10);
  const weekAgoMs = Date.now() - 7 * 86400 * 1000;

  const dailyRealized = state.closedTrades
    .filter((t) => new Date(t.exitTime).toISOString().slice(0, 10) === todayStr)
    .reduce((s, t) => s + t.netPnl, 0);
  const weeklyRealized = state.closedTrades
    .filter((t) => t.exitTime >= weekAgoMs)
    .reduce((s, t) => s + t.netPnl, 0);

  let consecutiveLosses = 0;
  const resetAfter = state.settings.streakResetAtMs || 0;
  for (const t of state.closedTrades) {
    if (resetAfter > 0 && t.exitTime <= resetAfter) break;
    if (t.netPnl < 0) consecutiveLosses++;
    else break;
  }

  const peak = Math.max(state.peakEquity, equity, state.settings.startingBalance);
  const drawdownPct = peak > 0 ? Number((((peak - equity) / peak) * 100).toFixed(2)) : 0;

  return {
    bid,
    ask,
    spread: state.settings.spreadUsd,
    balance: Number(state.balance.toFixed(2)),
    equity,
    floatingPnl: Number(floatingPnl.toFixed(2)),
    usedMargin,
    freeMargin,
    marginUsagePct,
    leverage: state.settings.leverage,
    dailyPnl: Number((dailyRealized + floatingPnl).toFixed(2)),
    weeklyPnl: Number((weeklyRealized + floatingPnl).toFixed(2)),
    drawdownPct,
    consecutiveLosses,
    positions: enrichedPositions,
  };
}

export function openLocalDemoMarketOrder(
  state: LocalDemoAccountState,
  params: {
    side: "BUY" | "SELL";
    lots: number;
    midPrice: number;
    slDistance?: number;
    tpDistance?: number;
    tp1?: number;
    tp2?: number;
    tp3?: number;
    strategy?: string;
    marketCondition?: string;
    newsState?: string;
    reason?: string;
    entryEnv?: TradeForensicEntryEnv;
  }
): { state: LocalDemoAccountState; position: LocalDemoPosition } {
  if (!Number.isFinite(params.lots) || params.lots < 0.01) {
    throw new Error(`Invalid Local Demo lot size: ${params.lots}`);
  }
  if (!Number.isFinite(params.midPrice) || params.midPrice <= 0) {
    throw new Error(`Invalid Local Demo price: ${params.midPrice}`);
  }
  const halfSpread = state.settings.spreadUsd / 2;
  const slip = state.settings.slippageUsd;
  const fillPrice = Number(
    (
      params.side === "BUY"
        ? params.midPrice + halfSpread + slip
        : params.midPrice - halfSpread - slip
    ).toFixed(2)
  );

  const sl = params.slDistance
    ? Number((params.side === "BUY" ? fillPrice - params.slDistance : fillPrice + params.slDistance).toFixed(2))
    : undefined;
  const tp = params.tpDistance
    ? Number((params.side === "BUY" ? fillPrice + params.tpDistance : fillPrice - params.tpDistance).toFixed(2))
    : undefined;

  const halfComm = Number(((state.settings.commissionPerLot * params.lots) / 2).toFixed(2));
  const pos: LocalDemoPosition = {
    positionId: state.nextId++,
    side: params.side,
    lots: params.lots,
    initialLots: params.lots,
    entryPrice: fillPrice,
    stopLoss: sl,
    origStopLoss: sl,
    takeProfit: tp || params.tp2,
    tp1: params.tp1,
    tp2: params.tp2 || tp,
    tp3: params.tp3,
    commission: halfComm,
    swap: 0,
    openTimestamp: Date.now(),
    strategy: params.strategy || "Manual",
    marketCondition: params.marketCondition || "Unknown",
    newsState: params.newsState || "Clear",
    entryReason: params.reason || "Manual order ticket",
    spreadUsed: state.settings.spreadUsd,
    slippageUsed: slip,
    mfeR: 0,
    maeR: 0,
    entryEnv: params.entryEnv,
  };

  state.positions.push(pos);
  return { state, position: pos };
}

export function closeLocalDemoPosition(
  state: LocalDemoAccountState,
  positionId: number,
  midPrice: number,
  closePct = 100,
  exitReason = "Manual Close"
): { state: LocalDemoAccountState; closedTrade?: LocalDemoClosedTrade } {
  const idx = state.positions.findIndex((p) => p.positionId === positionId);
  if (idx === -1) return { state };

  const pos = state.positions[idx];
  const pct = Math.min(100, Math.max(10, closePct));
  const closeLots = pct >= 99 ? pos.lots : Number(Math.max(0.01, (pos.lots * pct) / 100).toFixed(2));
  const actualCloseLots = Math.min(pos.lots, closeLots);

  const halfSpread = state.settings.spreadUsd / 2;
  const exitPrice = Number(
    (pos.side === "BUY" ? midPrice - halfSpread : midPrice + halfSpread).toFixed(2)
  );

  const grossPnl = Number(
    ((pos.side === "BUY" ? exitPrice - pos.entryPrice : pos.entryPrice - exitPrice) * actualCloseLots * 100).toFixed(2)
  );
  const exitComm = Number(((state.settings.commissionPerLot * actualCloseLots) / 2).toFixed(2));
  const entryCommPortion = Number((pos.commission * (actualCloseLots / pos.lots)).toFixed(2));
  const swapPortion = Number((pos.swap * (actualCloseLots / pos.lots)).toFixed(2));
  const totalComm = Number((entryCommPortion + exitComm).toFixed(2));
  const netPnl = Number((grossPnl - totalComm + swapPortion).toFixed(2));

  state.balance = Number((state.balance + netPnl).toFixed(2));
  state.peakEquity = Math.max(state.peakEquity, state.balance);

  const origRiskDist =
    pos.origStopLoss !== undefined ? Math.max(0.05, Math.abs(pos.entryPrice - pos.origStopLoss)) : 0;
  const origRiskUsd = origRiskDist > 0 ? origRiskDist * actualCloseLots * 100 : 0;
  const rMultiple = origRiskUsd > 0 ? Number((netPnl / origRiskUsd).toFixed(2)) : 0;
  const mfeR = Number((pos.mfeR ?? 0).toFixed(2));
  const maeR = Number((pos.maeR ?? 0).toFixed(2));
  const env = pos.entryEnv;
  const { forensicDiagnosis, lossCauses } = diagnoseTradeForensics({
    side: pos.side,
    netPnl,
    rMultiple,
    mfeR,
    maeR,
    strategy: pos.strategy,
    exitReason,
    newsState: pos.newsState,
    entryEnv: env,
  });

  const trade: LocalDemoClosedTrade = {
    tradeId: state.nextId++,
    positionId: pos.positionId,
    side: pos.side,
    lots: actualCloseLots,
    entryPrice: pos.entryPrice,
    exitPrice,
    entryTime: pos.openTimestamp,
    exitTime: Date.now(),
    origSl: pos.origStopLoss,
    origTp: pos.takeProfit,
    grossPnl,
    commission: totalComm,
    swap: swapPortion,
    netPnl,
    strategy: pos.strategy,
    marketCondition: pos.marketCondition,
    newsState: pos.newsState,
    spread: pos.spreadUsed,
    slippage: pos.slippageUsed,
    entryReason: pos.entryReason,
    exitReason,
    mfeR,
    maeR,
    rMultiple,
    entryEnv: env,
    forensicDiagnosis,
    lossCauses,
  };

  state.closedTrades.unshift(trade);

  const remainingLots = Number((pos.lots - actualCloseLots).toFixed(2));
  if (remainingLots < 0.01) {
    state.positions.splice(idx, 1);
  } else {
    pos.lots = remainingLots;
    pos.commission = Number((pos.commission - entryCommPortion).toFixed(2));
    pos.swap = Number((pos.swap - swapPortion).toFixed(2));
  }

  return { state, closedTrade: trade };
}

/**
 * Evaluates pending Limit/Stop orders, SL, TP1/TP2 partial closes, TP3, Break-Even, and Trailing Stop.
 */
export function processLocalDemoTick(
  state: LocalDemoAccountState,
  midPrice: number,
  atr: number,
  opts: {
    autoBreakeven: boolean;
    autoTrailingStop: boolean;
    progressiveTrailing?: boolean;
    partialTp1Pct: number;
    partialTp2Pct: number;
  }
): { state: LocalDemoAccountState; events: string[] } {
  const events: string[] = [];
  const halfSpread = state.settings.spreadUsd / 2;
  const bid = midPrice - halfSpread;
  const ask = midPrice + halfSpread;

  // 1. Check pending Limit/Stop orders
  const remainingOrders: LocalDemoPendingOrder[] = [];
  for (const ord of state.pendingOrders) {
    let triggered = false;
    if (ord.orderType === "LIMIT") {
      triggered = ord.side === "BUY" ? ask <= ord.triggerPrice : bid >= ord.triggerPrice;
    } else {
      triggered = ord.side === "BUY" ? ask >= ord.triggerPrice : bid <= ord.triggerPrice;
    }
    if (triggered) {
      const slDist = ord.stopLoss ? Math.abs(ord.triggerPrice - ord.stopLoss) : undefined;
      const tpDist = ord.takeProfit ? Math.abs(ord.takeProfit - ord.triggerPrice) : undefined;
      openLocalDemoMarketOrder(state, {
        side: ord.side,
        lots: ord.lots,
        midPrice,
        slDistance: slDist,
        tpDistance: tpDist,
        strategy: ord.strategy,
        reason: `Filled ${ord.orderType} @ $${ord.triggerPrice}`,
      });
      events.push(`Filled ${ord.side} ${ord.orderType} ${ord.lots} lots @ ~$${midPrice.toFixed(2)}`);
    } else {
      remainingOrders.push(ord);
    }
  }
  state.pendingOrders = remainingOrders;

  // 2. Check SL / TP1 / TP2 / TP3 / Break-Even / Trailing Stop on open positions
  const snapshotIds = state.positions.map((p) => p.positionId);
  for (const pid of snapshotIds) {
    const pos = state.positions.find((p) => p.positionId === pid);
    if (!pos) continue;

    const exitRef = pos.side === "BUY" ? bid : ask;

    // Update MFE / MAE in R-multiples while position is open
    const origRiskDist =
      pos.origStopLoss !== undefined ? Math.max(0.05, Math.abs(pos.entryPrice - pos.origStopLoss)) : Math.max(1, atr);
    const curMove = pos.side === "BUY" ? exitRef - pos.entryPrice : pos.entryPrice - exitRef;
    const curR = curMove / origRiskDist;
    if (curR > 0) pos.mfeR = Number(Math.max(pos.mfeR ?? 0, curR).toFixed(2));
    if (curR < 0) pos.maeR = Number(Math.max(pos.maeR ?? 0, Math.abs(curR)).toFixed(2));

    // Check Stop Loss
    if (pos.stopLoss) {
      const hitSl = pos.side === "BUY" ? exitRef <= pos.stopLoss : exitRef >= pos.stopLoss;
      if (hitSl) {
        closeLocalDemoPosition(state, pid, midPrice, 100, `Stop Loss hit ($${pos.stopLoss})`);
        events.push(`SL hit on #${pid} (${pos.side}) @ $${pos.stopLoss}`);
        continue;
      }
    }

    // Check TP1 partial close
    if (pos.tp1 && !pos.tp1Hit && opts.partialTp1Pct > 0 && pos.lots >= 0.02) {
      const hitTp1 = pos.side === "BUY" ? exitRef >= pos.tp1 : exitRef <= pos.tp1;
      if (hitTp1) {
        pos.tp1Hit = true;
        closeLocalDemoPosition(state, pid, midPrice, opts.partialTp1Pct, `TP1 Partial (${opts.partialTp1Pct}%) @ $${pos.tp1}`);
        events.push(`TP1 (${opts.partialTp1Pct}%) closed on #${pid} @ $${pos.tp1}`);
      }
    }

    // Check TP2 partial close
    const posAfterTp1 = state.positions.find((p) => p.positionId === pid);
    if (!posAfterTp1) continue;
    if (posAfterTp1.tp2 && !posAfterTp1.tp2Hit && opts.partialTp2Pct > 0 && posAfterTp1.lots >= 0.02) {
      const hitTp2 = posAfterTp1.side === "BUY" ? exitRef >= posAfterTp1.tp2 : exitRef <= posAfterTp1.tp2;
      if (hitTp2) {
        posAfterTp1.tp2Hit = true;
        closeLocalDemoPosition(state, pid, midPrice, opts.partialTp2Pct, `TP2 Partial (${opts.partialTp2Pct}%) @ $${posAfterTp1.tp2}`);
        events.push(`TP2 (${opts.partialTp2Pct}%) closed on #${pid} @ $${posAfterTp1.tp2}`);
      }
    }

    // Check final TP / TP3
    const posFinal = state.positions.find((p) => p.positionId === pid);
    if (!posFinal) continue;
    const finalTp = posFinal.tp3 || posFinal.takeProfit;
    if (finalTp) {
      const hitTp = posFinal.side === "BUY" ? exitRef >= finalTp : exitRef <= finalTp;
      if (hitTp) {
        closeLocalDemoPosition(state, pid, midPrice, 100, `Take Profit hit ($${finalTp})`);
        events.push(`Final TP hit on #${pid} @ $${finalTp}`);
        continue;
      }
    }

    // Break-Even & Trailing Stop (strictly tighten SL, never widen!)
    if (posFinal.origStopLoss) {
      const origRisk = Math.abs(posFinal.entryPrice - posFinal.origStopLoss);
      const favMove = posFinal.side === "BUY" ? exitRef - posFinal.entryPrice : posFinal.entryPrice - exitRef;

      const isScalpPos = (posFinal.strategy || "").toLowerCase().includes("scalp");
      const beTriggerR = isScalpPos ? 0.6 : 0.7;
      if (opts.autoBreakeven && origRisk > 0.2 && favMove >= origRisk * beTriggerR) {
        const beBuffer = Math.max(0.2, origRisk * 0.1);
        const be = Number((posFinal.side === "BUY" ? posFinal.entryPrice + beBuffer : posFinal.entryPrice - beBuffer).toFixed(2));
        if (!posFinal.stopLoss || (posFinal.side === "BUY" ? posFinal.stopLoss < posFinal.entryPrice : posFinal.stopLoss > posFinal.entryPrice)) {
          posFinal.stopLoss = be;
          events.push(`Moved #${pid} SL to Breakeven+ ($${be}) at ${beTriggerR}R`);
        }
      }

      const progEnabled = opts.progressiveTrailing !== false;
      const trailStartR = progEnabled ? 1.0 : 1.5;
      if (opts.autoTrailingStop && origRisk > 0.2 && favMove >= origRisk * trailStartR) {
        const rNow = favMove / origRisk;
        const trailDist = computeProgressiveTrailDistance(rNow, atr, progEnabled);
        const targetSl = Number((posFinal.side === "BUY" ? exitRef - trailDist : exitRef + trailDist).toFixed(2));
        if (!posFinal.stopLoss || (posFinal.side === "BUY" ? targetSl > posFinal.stopLoss + 0.3 : targetSl < posFinal.stopLoss - 0.3)) {
          posFinal.stopLoss = targetSl;
          events.push(`Trailed #${pid} SL tighter to $${targetSl} (${rNow.toFixed(1)}R)`);
        }
      } else if (!opts.autoTrailingStop && isEliteAlgo13IntradayStrategy(posFinal.strategy)) {
        const targetSl = computeElite13ClosedTrailSl({
          side: posFinal.side,
          entryPrice: posFinal.entryPrice,
          origSlDist: origRisk,
          currentStopLoss: posFinal.stopLoss,
          closedRefPrice: exitRef,
        });
        if (targetSl !== null) {
          posFinal.stopLoss = targetSl;
          events.push(`Trailed #${pid} Elite13 SL tighter to $${targetSl}`);
        }
      }
    }
  }

  return { state, events };
}

export function buildStrategyPerformanceSummary(trades: LocalDemoClosedTrade[]) {
  const now = Date.now();
  const windows = {
    "7d": now - 7 * 86400 * 1000,
    "30d": now - 30 * 86400 * 1000,
    "90d": now - 90 * 86400 * 1000,
    all: 0,
  };

  const byStrategy = new Map<string, LocalDemoClosedTrade[]>();
  for (const t of trades) {
    const key = t.strategy || "Manual";
    if (!byStrategy.has(key)) byStrategy.set(key, []);
    byStrategy.get(key)!.push(t);
  }

  const calcStats = (list: LocalDemoClosedTrade[]) => {
    const count = list.length;
    const wins = list.filter((x) => x.netPnl > 0);
    const losses = list.filter((x) => x.netPnl < 0);
    const netPnl = Number(list.reduce((s, x) => s + x.netPnl, 0).toFixed(2));
    const grossWin = wins.reduce((s, x) => s + x.netPnl, 0);
    const grossLoss = Math.abs(losses.reduce((s, x) => s + x.netPnl, 0));
    const profitFactor = grossLoss > 0 ? Number((grossWin / grossLoss).toFixed(2)) : grossWin > 0 ? 99 : 0;
    const winRate = count > 0 ? Number(((wins.length / count) * 100).toFixed(1)) : 0;
    return { count, wins: wins.length, losses: losses.length, winRate, netPnl, profitFactor };
  };

  const rows = Array.from(byStrategy.entries())
    .map(([strategy, list]) => {
      const overall = calcStats(list);
      const d7 = calcStats(list.filter((t) => t.exitTime >= windows["7d"]));
      const d30 = calcStats(list.filter((t) => t.exitTime >= windows["30d"]));
      const d90 = calcStats(list.filter((t) => t.exitTime >= windows["90d"]));
      const needsReview = overall.count >= 5 && (overall.profitFactor < 0.9 || overall.netPnl < 0);
      return { strategy, overall, d7, d30, d90, needsReview };
    })
    .sort((a, b) => b.overall.wins - a.overall.wins || b.overall.netPnl - a.overall.netPnl);

  // Daily report for today
  const todayStr = new Date().toISOString().slice(0, 10);
  const todayTrades = trades.filter((t) => new Date(t.exitTime).toISOString().slice(0, 10) === todayStr);
  const todayNet = Number(todayTrades.reduce((s, t) => s + t.netPnl, 0).toFixed(2));
  const todayWins = todayTrades.filter((t) => t.netPnl > 0).length;
  const todayLosses = todayTrades.filter((t) => t.netPnl < 0).length;

  return {
    strategies: rows,
    dailyReport: {
      date: todayStr,
      totalTrades: todayTrades.length,
      wins: todayWins,
      losses: todayLosses,
      netPnl: todayNet,
      bestStrategy: rows.slice().sort((a, b) => b.d7.netPnl - a.d7.netPnl)[0]?.strategy || "N/A",
      worstStrategy: rows.slice().sort((a, b) => a.d7.netPnl - b.d7.netPnl)[0]?.strategy || "N/A",
    },
  };
}

export function buildEntryForensicEnv(params: {
  candles: GoldCandle[];
  overview: MtfOverview;
  side: "BUY" | "SELL";
  confidence?: number;
  reason?: string;
}): TradeForensicEntryEnv {
  const { candles, overview, side, confidence = 70, reason = "" } = params;
  // Use confirmed closed candles so a newly-opened 5m bar doesn't falsely report 0.03x volume
  const closed = candles.length >= 25 ? candles.slice(0, -1) : candles;
  const last = closed[closed.length - 1];
  const vols = closed.slice(-21, -1).map((c) => c.volume || 1);
  const avgVol = vols.length > 0 ? vols.reduce((s, v) => s + v, 0) / vols.length : 1;
  const volRatio = Number((((last?.volume || 1) / Math.max(1, avgVol))).toFixed(2));

  const recent3 = closed.slice(-3);
  const upVol = recent3.reduce((s, c) => s + (c.close >= c.open ? c.volume || 1 : 0), 0);
  const totVol = recent3.reduce((s, c) => s + (c.volume || 1), 0);
  const buyPct = totVol > 0 ? (upVol / totVol) * 100 : 50;
  const orderflowPct = Number((side === "BUY" ? buyPct : 100 - buyPct).toFixed(1));

  const closes = candles.slice(-220).map((c) => c.close);
  const ema200Arr = calcEMA(closes, Math.min(200, closes.length));
  const ema200Val = ema200Arr[ema200Arr.length - 1] ?? (last?.close || 0);
  const trendAligned = side === "BUY" ? (last?.close || 0) >= ema200Val : (last?.close || 0) <= ema200Val;

  const htfBias = `1H:${overview.h1} / 4H:${overview.h4} / 1D:${overview.daily}`;
  const confluences: string[] = [];
  if (trendAligned) confluences.push("EMA200 Aligned");
  if ((side === "BUY" && overview.h1 === "BULLISH") || (side === "SELL" && overview.h1 === "BEARISH")) {
    confluences.push("1H HTF Aligned");
  }
  if ((side === "BUY" && overview.h4 === "BULLISH") || (side === "SELL" && overview.h4 === "BEARISH")) {
    confluences.push("4H HTF Aligned");
  }
  if (volRatio >= 1.15) confluences.push(`Volume Surge (${volRatio}x)`);
  if (orderflowPct >= 62) confluences.push(`Orderflow (${orderflowPct}%)`);
  if (overview.adx >= 20) confluences.push(`Trend ADX (${overview.adx.toFixed(0)})`);
  if (reason.toLowerCase().includes("sweep") || reason.toLowerCase().includes("fvg")) {
    confluences.push("Liquidity/FVG");
  }
  if (reason.toLowerCase().includes("ote") || reason.toLowerCase().includes("killzone")) {
    confluences.push("ICT Killzone/OTE");
  }

  return {
    session: overview.session,
    marketCondition: overview.conditionLabel || overview.condition,
    adx: Number(overview.adx.toFixed(1)),
    rsi: Number(overview.rsi.toFixed(1)),
    atr: Number(overview.atr.toFixed(2)),
    volRatio,
    orderflowPct,
    trendAligned,
    htfBias,
    confidence,
    confluences,
  };
}

export function buildLiveTradeForensics(trades: LocalDemoClosedTrade[]) {
  const withEnv = trades.filter((t) => Boolean(t.entryEnv));
  const wins = withEnv.filter((t) => t.netPnl > 0);
  const losses = withEnv.filter((t) => t.netPnl <= 0);
  const avg = (arr: LocalDemoClosedTrade[], fn: (t: LocalDemoClosedTrade) => number) =>
    arr.length > 0 ? Number((arr.reduce((s, t) => s + fn(t), 0) / arr.length).toFixed(2)) : 0;

  const causeMap = new Map<string, { count: number; totalLoss: number }>();
  for (const l of trades.filter((t) => t.netPnl <= 0)) {
    for (const c of l.lossCauses || []) {
      const cur = causeMap.get(c) || { count: 0, totalLoss: 0 };
      cur.count += 1;
      cur.totalLoss = Number((cur.totalLoss + l.netPnl).toFixed(2));
      causeMap.set(c, cur);
    }
  }
  const topLossCauses = Array.from(causeMap.entries())
    .map(([cause, d]) => ({ cause, ...d }))
    .sort((a, b) => a.totalLoss - b.totalLoss);

  return {
    recordedCount: withEnv.length,
    winAvgAdx: avg(wins, (t) => t.entryEnv!.adx),
    lossAvgAdx: avg(losses, (t) => t.entryEnv!.adx),
    winAvgVol: avg(wins, (t) => t.entryEnv!.volRatio),
    lossAvgVol: avg(losses, (t) => t.entryEnv!.volRatio),
    winAvgOf: avg(wins, (t) => t.entryEnv!.orderflowPct),
    lossAvgOf: avg(losses, (t) => t.entryEnv!.orderflowPct),
    topLossCauses,
  };
}

export function diagnoseTradeForensics(params: {
  side: "BUY" | "SELL";
  netPnl: number;
  rMultiple: number;
  mfeR: number;
  maeR: number;
  strategy: string;
  exitReason: string;
  newsState?: string;
  entryEnv?: TradeForensicEntryEnv;
}): { forensicDiagnosis: string; lossCauses: string[] } {
  const { side, netPnl, rMultiple, mfeR, maeR, strategy, exitReason, newsState, entryEnv: env } = params;
  const lossCauses: string[] = [];
  let forensicDiagnosis = "";

  if (netPnl > 0) {
    const confStr =
      env && env.confluences.length > 0
        ? `${env.confluences.length} confluences (${env.confluences.slice(0, 3).join(", ")})`
        : strategy;
    forensicDiagnosis = env
      ? `Won (+${rMultiple}R, MFE +${mfeR}R) via ${confStr} in ${env.session} (ADX ${env.adx}, Vol ${env.volRatio}x, OF ${env.orderflowPct}%${env.trendAligned ? ", EMA200-Aligned" : ""}).`
      : `Won (+${rMultiple}R, MFE +${mfeR}R) on ${strategy} (${exitReason}).`;
  } else {
    if (env) {
      if (!env.trendAligned) lossCauses.push("Counter-Trend vs EMA200");
      if (env.session === "ASIAN" || env.session === "ROLLOVER") lossCauses.push(`Low-Liq ${env.session} Session`);
      if (env.adx < 20) lossCauses.push(`Choppy Market (ADX ${env.adx})`);
      if (env.volRatio < 1.1) lossCauses.push(`Weak Volume (${env.volRatio}x Avg)`);
      if (env.orderflowPct < 55) lossCauses.push(`Weak Orderflow (${env.orderflowPct}%)`);
      if (env.htfBias.includes("BEAR") && side === "BUY") lossCauses.push("HTF Bearish Conflict");
      if (env.htfBias.includes("BULL") && side === "SELL") lossCauses.push("HTF Bullish Conflict");
    }
    if (mfeR >= 0.5) lossCauses.push(`Reversed After +${mfeR}R MFE (No BE/Partial Secured)`);
    if (newsState && newsState !== "Clear") lossCauses.push(`News Volatility (${newsState})`);

    const confCount = env?.confluences?.length ?? 0;
    const confPrefix =
      confCount >= 2
        ? `Lost despite ${confCount} confluences (${env!.confluences.join(", ")}): `
        : `Lost (${rMultiple}R, MFE +${mfeR}R, MAE -${maeR}R): `;

    forensicDiagnosis =
      lossCauses.length > 0
        ? `${confPrefix}${lossCauses.join("; ")}.`
        : `${confPrefix}Stop-Hunt / Whipsaw reversal (${env ? `${env.session}, ADX ${env.adx}, Vol ${env.volRatio}x, OF ${env.orderflowPct}%` : exitReason}).`;
  }

  return { forensicDiagnosis, lossCauses };
}

export function diagnoseFallbackLiveTrade(params: {
  side: "BUY" | "SELL";
  lots: number;
  entryPrice: number;
  exitPrice: number;
  commission: number;
  netPnl: number;
  entryTime: number;
  exitTime: number;
}): { exitReason: string; forensicDiagnosis: string; lossCauses: string[] } {
  const { side, lots, entryPrice, exitPrice, commission, netPnl, entryTime, exitTime } = params;
  const priceMove = side === "BUY" ? exitPrice - entryPrice : entryPrice - exitPrice;
  const grossUsd = priceMove * lots * 100;
  const holdMins = Math.max(0, Math.round((exitTime - entryTime) / 60_000));
  const holdLabel = holdMins < 60 ? `${holdMins}m` : `${(holdMins / 60).toFixed(1)}h`;
  const lossCauses: string[] = [];

  if (netPnl > 0) {
    const exitReason = priceMove >= 4 ? "Take Profit / Trend Capture" : "Closed in Profit";
    return {
      exitReason,
      forensicDiagnosis: `Won (+$${netPnl.toFixed(2)}, +$${priceMove.toFixed(2)}/oz over ${holdLabel}, Fee $${commission.toFixed(3)}).`,
      lossCauses,
    };
  }

  if (grossUsd > 0 && netPnl <= 0) {
    lossCauses.push("Fee Drag Exceeded Gross Profit");
    return {
      exitReason: "Fee Drag Loss",
      forensicDiagnosis: `Fee Drag Loss: Gross +$${grossUsd.toFixed(2)} (+$${priceMove.toFixed(2)}/oz) eaten by $${commission.toFixed(3)} fees.`,
      lossCauses,
    };
  }

  if (Math.abs(priceMove) < 0.6) {
    lossCauses.push("Breakeven / Chop Scratch");
    return {
      exitReason: "Breakeven Scratch",
      forensicDiagnosis: `Chop / Scratch: Price moved ${priceMove >= 0 ? "+" : ""}$${priceMove.toFixed(2)}/oz over ${holdLabel}; $${commission.toFixed(3)} fees tipped it negative.`,
      lossCauses,
    };
  }

  if (holdMins <= 3) {
    lossCauses.push("Fast Wick-Out (<=3m)");
    return {
      exitReason: "Fast Wick-Out / SL",
      forensicDiagnosis: `Fast Wick-Out (${holdLabel}): Stopped out -$${Math.abs(priceMove).toFixed(2)}/oz against ${side} (Fee $${commission.toFixed(3)}).`,
      lossCauses,
    };
  }

  lossCauses.push("Stopped Out / Reversal");
  return {
    exitReason: "Stop Loss / Reversal",
    forensicDiagnosis: `Stopped Out / Reversal: Moved -$${Math.abs(priceMove).toFixed(2)}/oz against ${side} over ${holdLabel} (Fee $${commission.toFixed(3)}).`,
    lossCauses,
  };
}
