import type { DerivCandle } from "./derivClient";
import {
  ALL_BINARY_STRATEGIES,
  analyzeBinarySignal,
  type BinaryExecutionMode,
  type BinaryStrategyId,
  type BinaryTimeframe,
} from "./binaryStrategy";

export interface BinaryBacktestParams {
  candles: DerivCandle[];
  symbol: string;
  timeframe: BinaryTimeframe;
  expiryCandles: number;
  payoutPct: number; // e.g., 85
  startingBalance: number;
  stakeMode: "FIXED" | "RISK_PCT";
  fixedStakeUsd: number;
  riskPct: number;
  martingaleEnabled: boolean;
  martingaleMultiplier: number;
  martingaleMaxSteps: number;
  maxSingleStakeUsd: number;
  executionMode: BinaryExecutionMode;
  minConfidence: number;
  enabledStrategies: BinaryStrategyId[];
}

export interface BacktestStrategyStat {
  strategyId: BinaryStrategyId;
  name: string;
  trades: number;
  wins: number;
  losses: number;
  winRatePct: number;
  netPnlUsd: number;
  profitFactor: number;
  longestLossStreak: number;
}

export interface BacktestTradeRecord {
  index: number;
  time: number;
  direction: "CALL" | "PUT";
  strategyId: BinaryStrategyId;
  entryPrice: number;
  exitPrice: number;
  stakeUsd: number;
  result: "WIN" | "LOSS" | "TIE";
  netPnlUsd: number;
  balanceAfter: number;
}

export interface BinaryBacktestResult {
  symbol: string;
  timeframe: BinaryTimeframe;
  candleCount: number;
  startingBalance: number;
  endingBalance: number;
  netPnlUsd: number;
  returnPct: number;
  totalTrades: number;
  wins: number;
  losses: number;
  winRatePct: number;
  maxDrawdownPct: number;
  longestLossStreak: number;
  profitFactor: number;
  equityCurve: Array<{ time: number; balance: number }>;
  strategyStats: BacktestStrategyStat[];
  recentTrades: BacktestTradeRecord[];
}

export function runBinaryBacktest(params: BinaryBacktestParams): BinaryBacktestResult {
  const {
    candles,
    symbol,
    timeframe,
    expiryCandles,
    payoutPct,
    startingBalance,
    stakeMode,
    fixedStakeUsd,
    riskPct,
    martingaleEnabled,
    martingaleMaxSteps,
    martingaleMultiplier,
    maxSingleStakeUsd,
    executionMode,
    minConfidence,
    enabledStrategies,
  } = params;

  const safeExpiry = Math.min(Math.max(Math.round(expiryCandles), 1), 10);
  const safePayout = Math.min(Math.max(payoutPct, 50), 100) / 100;
  let balance = Math.max(startingBalance, 1);
  let peakBalance = balance;
  let maxDrawdownPct = 0;

  let wins = 0;
  let losses = 0;
  let grossProfit = 0;
  let grossLoss = 0;
  let currentLossStreak = 0;
  let longestLossStreak = 0;
  let martingaleStep = 0;
  let accumulatedMtgLoss = 0;

  const equityCurve: Array<{ time: number; balance: number }> = [];
  const allTrades: BacktestTradeRecord[] = [];

  const stratMap = new Map<
    BinaryStrategyId,
    {
      trades: number;
      wins: number;
      losses: number;
      netPnl: number;
      grossWin: number;
      grossLoss: number;
      currStreak: number;
      maxStreak: number;
    }
  >();

  for (const s of ALL_BINARY_STRATEGIES) {
    stratMap.set(s.id, {
      trades: 0,
      wins: 0,
      losses: 0,
      netPnl: 0,
      grossWin: 0,
      grossLoss: 0,
      currStreak: 0,
      maxStreak: 0,
    });
  }

  if (candles.length >= 40) {
    equityCurve.push({ time: candles[35].time, balance });

    // Step through historical candles non-overlapping by expiry
    let i = 35;
    while (i + safeExpiry < candles.length) {
      const windowSlice = candles.slice(Math.max(0, i - 80), i + 1);
      const sig = analyzeBinarySignal(windowSlice, {
        enabledStrategies,
        executionMode,
        minConfidence,
        timeframe,
        expiryCandlesOverride: safeExpiry,
      });

      if (sig.direction === "NEUTRAL" || sig.confidence < minConfidence) {
        i += 1;
        continue;
      }

      const baseStake =
        stakeMode === "RISK_PCT"
          ? Math.max(0.35, Number(((balance * riskPct) / 100).toFixed(2)))
          : Math.max(0.35, fixedStakeUsd);

      const rawStake =
        martingaleEnabled && martingaleStep > 0
          ? Math.max(
              baseStake * Math.pow(martingaleMultiplier, martingaleStep),
              (accumulatedMtgLoss + baseStake * 0.25) / safePayout
            )
          : baseStake;

      const stake = Math.min(
        balance,
        maxSingleStakeUsd > 0 ? maxSingleStakeUsd : rawStake,
        Math.max(0.35, Number(rawStake.toFixed(2)))
      );

      if (stake < 0.35 || balance < 0.35) {
        break;
      }

      const entryPrice = candles[i].close;
      const exitPrice = candles[i + safeExpiry].close;

      let result: "WIN" | "LOSS" | "TIE" = "LOSS";
      let pnl = -stake;

      if (exitPrice === entryPrice) {
        result = "TIE";
        pnl = 0;
      } else if (
        (sig.direction === "CALL" && exitPrice > entryPrice) ||
        (sig.direction === "PUT" && exitPrice < entryPrice)
      ) {
        result = "WIN";
        pnl = Number((stake * safePayout).toFixed(2));
      } else {
        result = "LOSS";
        pnl = Number((-stake).toFixed(2));
      }

      balance = Number((balance + pnl).toFixed(2));
      if (balance > peakBalance) peakBalance = balance;
      const dd = peakBalance > 0 ? ((peakBalance - balance) / peakBalance) * 100 : 0;
      if (dd > maxDrawdownPct) maxDrawdownPct = dd;

      if (result === "WIN") {
        wins += 1;
        grossProfit += pnl;
        currentLossStreak = 0;
        martingaleStep = 0;
        accumulatedMtgLoss = 0;
      } else if (result === "LOSS") {
        losses += 1;
        grossLoss += Math.abs(pnl);
        currentLossStreak += 1;
        if (currentLossStreak > longestLossStreak) longestLossStreak = currentLossStreak;
        if (martingaleEnabled) {
          if (martingaleStep + 1 > martingaleMaxSteps) {
            martingaleStep = 0;
            accumulatedMtgLoss = 0;
          } else {
            martingaleStep += 1;
            accumulatedMtgLoss += stake;
          }
        }
      }

      // Attribute to every agreeing strategy (or lead strategy)
      const st = stratMap.get(sig.strategyUsed);
      if (st) {
        st.trades += 1;
        st.netPnl = Number((st.netPnl + pnl).toFixed(2));
        if (result === "WIN") {
          st.wins += 1;
          st.grossWin += pnl;
          st.currStreak = 0;
        } else if (result === "LOSS") {
          st.losses += 1;
          st.grossLoss += Math.abs(pnl);
          st.currStreak += 1;
          if (st.currStreak > st.maxStreak) st.maxStreak = st.currStreak;
        }
      }

      allTrades.push({
        index: i,
        time: candles[i].time,
        direction: sig.direction,
        strategyId: sig.strategyUsed,
        entryPrice,
        exitPrice,
        stakeUsd: Number(stake.toFixed(2)),
        result,
        netPnlUsd: pnl,
        balanceAfter: balance,
      });

      equityCurve.push({ time: candles[i + safeExpiry].time, balance });
      i += safeExpiry; // Move past settled contract
    }
  }

  const decided = wins + losses;
  const winRatePct = decided > 0 ? Number(((wins / decided) * 100).toFixed(1)) : 0;
  const netPnlUsd = Number((balance - startingBalance).toFixed(2));
  const returnPct = startingBalance > 0 ? Number(((netPnlUsd / startingBalance) * 100).toFixed(2)) : 0;
  const profitFactor = grossLoss > 0 ? Number((grossProfit / grossLoss).toFixed(2)) : grossProfit > 0 ? 99 : 0;

  const strategyStats: BacktestStrategyStat[] = ALL_BINARY_STRATEGIES.map((meta) => {
    const s = stratMap.get(meta.id)!;
    const dec = s.wins + s.losses;
    return {
      strategyId: meta.id,
      name: meta.name,
      trades: s.trades,
      wins: s.wins,
      losses: s.losses,
      winRatePct: dec > 0 ? Number(((s.wins / dec) * 100).toFixed(1)) : 0,
      netPnlUsd: s.netPnl,
      profitFactor: s.grossLoss > 0 ? Number((s.grossWin / s.grossLoss).toFixed(2)) : s.grossWin > 0 ? 99 : 0,
      longestLossStreak: s.maxStreak,
    };
  });

  return {
    symbol,
    timeframe,
    candleCount: candles.length,
    startingBalance,
    endingBalance: balance,
    netPnlUsd,
    returnPct,
    totalTrades: allTrades.length,
    wins,
    losses,
    winRatePct,
    maxDrawdownPct: Number(maxDrawdownPct.toFixed(2)),
    longestLossStreak,
    profitFactor,
    equityCurve: equityCurve.slice(-300),
    strategyStats,
    recentTrades: allTrades.slice(-50).reverse(),
  };
}
