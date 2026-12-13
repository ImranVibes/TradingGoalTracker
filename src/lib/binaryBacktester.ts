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

/**
 * Payout-adjusted expectancy per 1 unit staked: EV = (winRate × payout) − lossRate.
 * Win rate alone is meaningless for binary options — at an 80% payout the strategy must
 * clear the 55.6% break-even win rate just to stand still.
 */
export function computeBinaryExpectancy(winRatePct: number, payoutPct: number): {
  evPerUnit: number;
  breakEvenWinRatePct: number;
  edgePct: number;
} {
  const p = Math.min(Math.max(payoutPct, 1), 100) / 100;
  const wr = Math.min(Math.max(winRatePct, 0), 100) / 100;
  const evPerUnit = Number((wr * p - (1 - wr)).toFixed(4));
  const breakEvenWinRatePct = Number(((1 / (1 + p)) * 100).toFixed(2));
  const edgePct = Number((winRatePct - breakEvenWinRatePct).toFixed(2));
  return { evPerUnit, breakEvenWinRatePct, edgePct };
}

export type WalkForwardVerdict = "VALIDATED" | "OVERFIT" | "INSUFFICIENT_SAMPLE";

export interface WalkForwardStrategyRow {
  strategyId: BinaryStrategyId;
  name: string;
  isWinRatePct: number;
  isTrades: number;
  isEvPerUnit: number;
  oosWinRatePct: number;
  oosTrades: number;
  oosEvPerUnit: number;
  oosEdgePct: number;
  verdict: WalkForwardVerdict;
}

export interface BinaryWalkForwardResult {
  symbol: string;
  timeframe: BinaryTimeframe;
  /** Candle count used for the in-sample (first 60%) segment. */
  inSampleCandles: number;
  /** Candle count used for the out-of-sample (last 40%) segment. */
  outOfSampleCandles: number;
  breakEvenWinRatePct: number;
  strategies: WalkForwardStrategyRow[];
}

const MIN_OOS_TRADES = 8;

/**
 * Chronological walk-forward evaluation (spec §11.5): the first 60% of the candles is the
 * in-sample segment, the last 40% is out-of-sample. A strategy is only VALIDATED when its
 * payout-adjusted expectancy stays positive on data it was never selected on — otherwise the
 * reported edge is selection bias, not skill. Never run a strategy on IS data and claim the
 * same numbers validate it.
 */
export function runBinaryWalkForward(params: BinaryBacktestParams): BinaryWalkForwardResult | null {
  const n = params.candles.length;
  if (n < 250) return null; // not enough history for a meaningful IS/OOS split
  const isEnd = Math.floor(n * 0.6);
  const isRun = runBinaryBacktest({ ...params, candles: params.candles.slice(0, isEnd) });
  const oosRun = runBinaryBacktest({ ...params, candles: params.candles.slice(isEnd) });

  const isByStrategy = new Map(isRun.strategyStats.map((s) => [s.strategyId, s]));
  const oosByStrategy = new Map(oosRun.strategyStats.map((s) => [s.strategyId, s]));
  const breakEvenWinRatePct = computeBinaryExpectancy(50, params.payoutPct).breakEvenWinRatePct;

  const strategies = ALL_BINARY_STRATEGIES.map((meta) => {
    const is = isByStrategy.get(meta.id);
    const oos = oosByStrategy.get(meta.id);
    const isTrades = is?.trades ?? 0;
    const oosTrades = oos?.trades ?? 0;
    const oosWinRatePct = oos?.winRatePct ?? 0;
    const oosEv = computeBinaryExpectancy(oosWinRatePct, params.payoutPct);
    const verdict: WalkForwardVerdict =
      oosTrades < MIN_OOS_TRADES
        ? "INSUFFICIENT_SAMPLE"
        : oosEv.evPerUnit > 0 && oosWinRatePct > breakEvenWinRatePct
        ? "VALIDATED"
        : "OVERFIT";
    return {
      strategyId: meta.id,
      name: meta.name,
      isWinRatePct: is?.winRatePct ?? 0,
      isTrades,
      isEvPerUnit: computeBinaryExpectancy(is?.winRatePct ?? 0, params.payoutPct).evPerUnit,
      oosWinRatePct,
      oosTrades,
      oosEvPerUnit: oosEv.evPerUnit,
      oosEdgePct: oosEv.edgePct,
      verdict,
    };
  });

  return {
    symbol: params.symbol,
    timeframe: params.timeframe,
    inSampleCandles: isEnd,
    outOfSampleCandles: n - isEnd,
    breakEvenWinRatePct,
    strategies,
  };
}

export interface TimeframeRankRow {
  timeframe: BinaryTimeframe;
  trades: number;
  winRatePct: number;
  evPerUnit: number;
  edgePct: number;
  netPnlUsd: number;
  maxDrawdownPct: number;
  /** Expectancy from the Wilson-lower win rate: what the sample actually proves. Higher is better. */
  score: number;
}

/** Wilson 95% lower bound of a win rate — what the sample actually proves, not what it hopes. */
export function wilsonLowerBoundWinRatePct(wins: number, trades: number): number {
  const n = wins + (trades - wins) || 0;
  if (n <= 0) return 0;
  const z = 1.96;
  const p = wins / n;
  const denom = 1 + (z * z) / n;
  const centre = p + (z * z) / (2 * n);
  const margin = z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n));
  return Number((((centre - margin) / denom) * 100).toFixed(2));
}

/**
 * Rank analyzed timeframes by payout-adjusted expectancy (spec §7.1) — never by raw win rate.
 * The score uses the Wilson 95% lower bound of the win rate, so a 6-trade 90% fluke can never
 * outrank a 400-trade 58% edge: small samples prove very little, and the bound says so.
 */
export function rankBinaryTimeframes(
  results: Array<{ timeframe: BinaryTimeframe; result: BinaryBacktestResult }>,
  payoutPct: number
): TimeframeRankRow[] {
  const breakEven = computeBinaryExpectancy(50, payoutPct).breakEvenWinRatePct;
  return results
    .map(({ timeframe, result }) => {
      const conservativeWr = wilsonLowerBoundWinRatePct(result.wins, result.totalTrades);
      const conservativeEv = computeBinaryExpectancy(conservativeWr, payoutPct);
      const ev = computeBinaryExpectancy(result.winRatePct, payoutPct);
      return {
        timeframe,
        trades: result.totalTrades,
        winRatePct: result.winRatePct,
        evPerUnit: ev.evPerUnit,
        edgePct: ev.edgePct,
        netPnlUsd: result.netPnlUsd,
        maxDrawdownPct: result.maxDrawdownPct,
        // Conservative (Wilson-lower) expectancy: what the sample actually proves.
        score: conservativeEv.evPerUnit,
      };
    })
    .sort((a, b) => {
      const aProven = a.score > 0 ? 1 : 0;
      const bProven = b.score > 0 ? 1 : 0;
      if (aProven !== bProven) return bProven - aProven;
      return b.score - a.score;
    });
}

function createBacktestRunner(params: BinaryBacktestParams) {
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

  let i = candles.length >= 40 ? 35 : candles.length;
  if (candles.length >= 40) {
    equityCurve.push({ time: candles[35].time, balance });
  }

  const stepChunk = (maxIterations: number): { done: boolean; processed: number; total: number } => {
    let steps = 0;
    while (i + safeExpiry < candles.length && steps < maxIterations) {
      steps += 1;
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
    return {
      done: i + safeExpiry >= candles.length,
      processed: Math.min(i, candles.length),
      total: candles.length,
    };
  };

  const finalize = (): BinaryBacktestResult => {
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
  };

  return { stepChunk, finalize };
}

export function runBinaryBacktest(params: BinaryBacktestParams): BinaryBacktestResult {
  const runner = createBacktestRunner(params);
  runner.stepChunk(Infinity);
  return runner.finalize();
}

export async function runBinaryBacktestAsync(
  params: BinaryBacktestParams,
  onChunk?: (info: { processed: number; total: number }) => void,
  chunkSize = 15000
): Promise<BinaryBacktestResult> {
  const runner = createBacktestRunner(params);
  while (true) {
    const status = runner.stepChunk(chunkSize);
    onChunk?.({ processed: status.processed, total: status.total });
    if (status.done) break;
    await new Promise((r) => setTimeout(r, 0));
  }
  return runner.finalize();
}
