import type { GoldCandle } from "./ctrader";
import type { GoldStrategyId } from "./goldConstants";
import {
  analyzeGoldSignals,
  DEFAULT_GOLD_CONFIG,
  GoldPortalConfig,
  SignalFrequencyMode,
} from "./goldEngine";

export interface BacktestParams {
  strategies: GoldStrategyId[];
  timeframe: "5m" | "15m" | "1h" | "4h" | "1d";
  frequency: SignalFrequencyMode;
  startingBalance: number;
  leverage: number;
  riskPct: number;
  spreadUsd: number;
  commissionPerLot: number;
  slippageUsd: number;
  candleLimit: number;
}

export interface BacktestMetrics {
  totalTrades: number;
  wins: number;
  losses: number;
  winRate: number;
  netProfit: number;
  returnPct: number;
  profitFactor: number;
  maxDrawdownUsd: number;
  maxDrawdownPct: number;
  avgWin: number;
  avgLoss: number;
  avgRR: number;
  expectancy: number;
  sharpeRatio: number;
  sortinoRatio: number;
  recoveryFactor: number;
  maxConsecutiveWins: number;
  maxConsecutiveLosses: number;
  avgHoldingMinutes: number;
}

export interface BacktestTradeRecord {
  side: "BUY" | "SELL";
  strategy: string;
  entryTime: number;
  exitTime: number;
  entryPrice: number;
  exitPrice: number;
  lots: number;
  netPnl: number;
  rMultiple: number;
  exitReason: string;
  split: "TRAIN" | "VALIDATION" | "OUT_OF_SAMPLE";
}

export interface BacktestResult {
  candleCount: number;
  fromDate: string;
  toDate: string;
  overall: BacktestMetrics;
  train: BacktestMetrics;
  validation: BacktestMetrics;
  outOfSample: BacktestMetrics;
  equityCurve: { time: number; equity: number }[];
  recentTrades: BacktestTradeRecord[];
}

function computeMetrics(trades: BacktestTradeRecord[], startingBalance: number): BacktestMetrics {
  const totalTrades = trades.length;
  if (totalTrades === 0) {
    return {
      totalTrades: 0,
      wins: 0,
      losses: 0,
      winRate: 0,
      netProfit: 0,
      returnPct: 0,
      profitFactor: 0,
      maxDrawdownUsd: 0,
      maxDrawdownPct: 0,
      avgWin: 0,
      avgLoss: 0,
      avgRR: 0,
      expectancy: 0,
      sharpeRatio: 0,
      sortinoRatio: 0,
      recoveryFactor: 0,
      maxConsecutiveWins: 0,
      maxConsecutiveLosses: 0,
      avgHoldingMinutes: 0,
    };
  }

  const winsArr = trades.filter((t) => t.netPnl > 0);
  const lossesArr = trades.filter((t) => t.netPnl <= 0);
  const netProfit = Number(trades.reduce((s, t) => s + t.netPnl, 0).toFixed(2));
  const grossWin = winsArr.reduce((s, t) => s + t.netPnl, 0);
  const grossLoss = Math.abs(lossesArr.reduce((s, t) => s + t.netPnl, 0));

  const avgWin = winsArr.length > 0 ? Number((grossWin / winsArr.length).toFixed(2)) : 0;
  const avgLoss = lossesArr.length > 0 ? Number((grossLoss / lossesArr.length).toFixed(2)) : 0;
  const avgRR = avgLoss > 0 ? Number((avgWin / avgLoss).toFixed(2)) : 0;
  const profitFactor = grossLoss > 0 ? Number((grossWin / grossLoss).toFixed(2)) : grossWin > 0 ? 99 : 0;
  const winRate = Number(((winsArr.length / totalTrades) * 100).toFixed(1));
  const expectancy = Number((netProfit / totalTrades).toFixed(2));

  let eq = startingBalance;
  let peak = startingBalance;
  let maxDdUsd = 0;
  let maxDdPct = 0;
  let curWinStreak = 0;
  let curLossStreak = 0;
  let maxConsecutiveWins = 0;
  let maxConsecutiveLosses = 0;
  const returns: number[] = [];

  for (const t of trades) {
    const prevEq = eq;
    eq += t.netPnl;
    returns.push(prevEq > 0 ? t.netPnl / prevEq : 0);
    peak = Math.max(peak, eq);
    const ddUsd = peak - eq;
    const ddPct = peak > 0 ? (ddUsd / peak) * 100 : 0;
    maxDdUsd = Math.max(maxDdUsd, ddUsd);
    maxDdPct = Math.max(maxDdPct, ddPct);

    if (t.netPnl > 0) {
      curWinStreak++;
      curLossStreak = 0;
      maxConsecutiveWins = Math.max(maxConsecutiveWins, curWinStreak);
    } else {
      curLossStreak++;
      curWinStreak = 0;
      maxConsecutiveLosses = Math.max(maxConsecutiveLosses, curLossStreak);
    }
  }

  const meanRet = returns.reduce((a, b) => a + b, 0) / returns.length;
  const variance = returns.reduce((a, b) => a + Math.pow(b - meanRet, 2), 0) / returns.length;
  const stdRet = Math.sqrt(variance);
  const downReturns = returns.filter((r) => r < 0);
  const downVar =
    downReturns.length > 0
      ? downReturns.reduce((a, b) => a + Math.pow(b, 2), 0) / downReturns.length
      : 0;
  const downStd = Math.sqrt(downVar);

  const sharpeRatio = stdRet > 0 ? Number(((meanRet / stdRet) * Math.sqrt(totalTrades)).toFixed(2)) : 0;
  const sortinoRatio = downStd > 0 ? Number(((meanRet / downStd) * Math.sqrt(totalTrades)).toFixed(2)) : 0;
  const recoveryFactor = maxDdUsd > 0 ? Number((netProfit / maxDdUsd).toFixed(2)) : 0;
  const avgHoldingMinutes = Number(
    (trades.reduce((s, t) => s + Math.max(1, (t.exitTime - t.entryTime) / 60), 0) / totalTrades).toFixed(1)
  );

  return {
    totalTrades,
    wins: winsArr.length,
    losses: lossesArr.length,
    winRate,
    netProfit,
    returnPct: Number(((netProfit / startingBalance) * 100).toFixed(2)),
    profitFactor,
    maxDrawdownUsd: Number(maxDdUsd.toFixed(2)),
    maxDrawdownPct: Number(maxDdPct.toFixed(2)),
    avgWin,
    avgLoss,
    avgRR,
    expectancy,
    sharpeRatio,
    sortinoRatio,
    recoveryFactor,
    maxConsecutiveWins,
    maxConsecutiveLosses,
    avgHoldingMinutes,
  };
}

/**
 * Strictly non-repainting, anti-lookahead bar-by-bar backtest.
 * At bar `i`, only `candles[0..i-1]` are visible; entry fills at `candles[i].open` + spread + slippage.
 * If both SL and TP fall inside bar `i`, assumes SL hit first (conservative).
 */
export function runGoldBacktest(candles: GoldCandle[], params: BacktestParams): BacktestResult {
  const n = candles.length;
  const trainEnd = Math.floor(n * 0.6);
  const valEnd = Math.floor(n * 0.8);

  const cfg: GoldPortalConfig = {
    ...DEFAULT_GOLD_CONFIG,
    timeframe: params.timeframe,
    frequency: params.frequency,
    enabledStrategies: params.strategies,
    riskPerTradePct: params.riskPct,
    maxLots: 2.0,
  };

  let equity = params.startingBalance;
  const trades: BacktestTradeRecord[] = [];
  const equityCurve: { time: number; equity: number }[] = [];

  let openPos: {
    side: "BUY" | "SELL";
    strategy: string;
    entryTime: number;
    entryPrice: number;
    stopLoss: number;
    origRiskDist: number;
    tp1: number;
    tp2: number;
    tp1Hit: boolean;
    lots: number;
    remainingLots: number;
    realizedPartialPnl: number;
    riskUsd: number;
    movedBe: boolean;
    split: "TRAIN" | "VALIDATION" | "OUT_OF_SAMPLE";
  } | null = null;

  const halfSpread = params.spreadUsd / 2;
  const startIdx = Math.min(80, Math.max(60, Math.floor(n * 0.05)));

  for (let i = startIdx; i < n; i++) {
    const bar = candles[i];
    const split: "TRAIN" | "VALIDATION" | "OUT_OF_SAMPLE" =
      i < trainEnd ? "TRAIN" : i < valEnd ? "VALIDATION" : "OUT_OF_SAMPLE";

    // 1. Check exit on open position using conservative intra-bar SL-first rule + TP1 partial (50%) + BE/Trailing
    if (openPos) {
      let fullExitPrice: number | null = null;
      let exitReason = "";

      if (openPos.side === "BUY") {
        const hitSl = bar.low - halfSpread <= openPos.stopLoss;
        const hitTp1 = !openPos.tp1Hit && bar.high - halfSpread >= openPos.tp1;
        const hitTp2 = bar.high - halfSpread >= openPos.tp2;

        if (hitSl) {
          fullExitPrice = openPos.stopLoss - params.slippageUsd;
          exitReason = openPos.movedBe ? "Breakeven / Trail" : "Stop Loss";
        } else {
          if (hitTp1 && openPos.remainingLots >= 0.02) {
            const partLots = Number((openPos.remainingLots * 0.5).toFixed(2));
            const partGross = (openPos.tp1 - openPos.entryPrice) * partLots * 100;
            const partComm = params.commissionPerLot * partLots;
            openPos.realizedPartialPnl += partGross - partComm;
            openPos.remainingLots = Number((openPos.remainingLots - partLots).toFixed(2));
            openPos.tp1Hit = true;
            openPos.stopLoss = Number((openPos.entryPrice + 0.25).toFixed(2));
            openPos.movedBe = true;
          }
          if (hitTp2) {
            fullExitPrice = openPos.tp2;
            exitReason = "TP2 Target";
          } else {
            const favMove = bar.close - halfSpread - openPos.entryPrice;
            if (favMove >= openPos.origRiskDist * 0.85 && !openPos.movedBe) {
              openPos.stopLoss = Number((openPos.entryPrice + 0.25).toFixed(2));
              openPos.movedBe = true;
            }
            if (favMove >= openPos.origRiskDist * 1.25) {
              const trail = Number((bar.close - openPos.origRiskDist * 0.65).toFixed(2));
              if (trail > openPos.stopLoss) openPos.stopLoss = trail;
            }
          }
        }
      } else {
        const hitSl = bar.high + halfSpread >= openPos.stopLoss;
        const hitTp1 = !openPos.tp1Hit && bar.low + halfSpread <= openPos.tp1;
        const hitTp2 = bar.low + halfSpread <= openPos.tp2;

        if (hitSl) {
          fullExitPrice = openPos.stopLoss + params.slippageUsd;
          exitReason = openPos.movedBe ? "Breakeven / Trail" : "Stop Loss";
        } else {
          if (hitTp1 && openPos.remainingLots >= 0.02) {
            const partLots = Number((openPos.remainingLots * 0.5).toFixed(2));
            const partGross = (openPos.entryPrice - openPos.tp1) * partLots * 100;
            const partComm = params.commissionPerLot * partLots;
            openPos.realizedPartialPnl += partGross - partComm;
            openPos.remainingLots = Number((openPos.remainingLots - partLots).toFixed(2));
            openPos.tp1Hit = true;
            openPos.stopLoss = Number((openPos.entryPrice - 0.25).toFixed(2));
            openPos.movedBe = true;
          }
          if (hitTp2) {
            fullExitPrice = openPos.tp2;
            exitReason = "TP2 Target";
          } else {
            const favMove = openPos.entryPrice - (bar.close + halfSpread);
            if (favMove >= openPos.origRiskDist * 0.85 && !openPos.movedBe) {
              openPos.stopLoss = Number((openPos.entryPrice - 0.25).toFixed(2));
              openPos.movedBe = true;
            }
            if (favMove >= openPos.origRiskDist * 1.25) {
              const trail = Number((bar.close + openPos.origRiskDist * 0.65).toFixed(2));
              if (trail < openPos.stopLoss) openPos.stopLoss = trail;
            }
          }
        }
      }

      if (fullExitPrice !== null) {
        const gross =
          (openPos.side === "BUY" ? fullExitPrice - openPos.entryPrice : openPos.entryPrice - fullExitPrice) *
          openPos.remainingLots *
          100;
        const comm = params.commissionPerLot * openPos.remainingLots;
        const netPnl = Number((openPos.realizedPartialPnl + gross - comm).toFixed(2));
        equity = Number((equity + netPnl).toFixed(2));

        trades.push({
          side: openPos.side,
          strategy: openPos.strategy,
          entryTime: openPos.entryTime,
          exitTime: bar.time,
          entryPrice: openPos.entryPrice,
          exitPrice: Number(fullExitPrice.toFixed(2)),
          lots: openPos.lots,
          netPnl,
          rMultiple: openPos.riskUsd > 0 ? Number((netPnl / openPos.riskUsd).toFixed(2)) : 0,
          exitReason,
          split,
        });
        openPos = null;
      }
    }

    // 2. Evaluate new signal strictly on closed history `0..i` (do NOT halt early on small $20 balance!)
    if (!openPos && i + 1 < n) {
      const windowSlice = candles.slice(Math.max(0, i - 140), i + 1);
      const res = analyzeGoldSignals({
        candles: windowSlice,
        config: cfg,
        equity: Math.max(100, equity),
        currentPrice: bar.close,
      });

      const sig = res.signals.find((s) => s.status === "ACTIVE");
      if (sig) {
        const nextBar = candles[i + 1];
        const fillPrice = Number(
          (sig.side === "BUY"
            ? nextBar.open + halfSpread + params.slippageUsd
            : nextBar.open - halfSpread - params.slippageUsd
          ).toFixed(2)
        );
        const sl = Number(
          (sig.side === "BUY" ? fillPrice - sig.slDistance : fillPrice + sig.slDistance).toFixed(2)
        );
        const tp1 = Number(
          (sig.side === "BUY" ? fillPrice + sig.slDistance * 0.9 : fillPrice - sig.slDistance * 0.9).toFixed(2)
        );
        const tp2 = Number(
          (sig.side === "BUY" ? fillPrice + sig.slDistance * 1.5 : fillPrice - sig.slDistance * 1.5).toFixed(2)
        );

        openPos = {
          side: sig.side,
          strategy: sig.strategyLabel,
          entryTime: nextBar.time,
          entryPrice: fillPrice,
          stopLoss: sl,
          origRiskDist: sig.slDistance,
          tp1,
          tp2,
          tp1Hit: false,
          lots: sig.suggestedLots,
          remainingLots: sig.suggestedLots,
          realizedPartialPnl: 0,
          riskUsd: sig.estimatedRiskUsd,
          movedBe: false,
          split,
        };
      }
    }

    if (i % Math.max(1, Math.floor(n / 120)) === 0 || i === n - 1) {
      equityCurve.push({ time: bar.time, equity });
    }
  }

  return {
    candleCount: n,
    fromDate: n > 0 ? new Date(candles[0].time * 1000).toISOString().slice(0, 10) : "",
    toDate: n > 0 ? new Date(candles[n - 1].time * 1000).toISOString().slice(0, 10) : "",
    overall: computeMetrics(trades, params.startingBalance),
    train: computeMetrics(trades.filter((t) => t.split === "TRAIN"), params.startingBalance),
    validation: computeMetrics(trades.filter((t) => t.split === "VALIDATION"), params.startingBalance),
    outOfSample: computeMetrics(trades.filter((t) => t.split === "OUT_OF_SAMPLE"), params.startingBalance),
    equityCurve,
    recentTrades: trades.slice(-40).reverse(),
  };
}
