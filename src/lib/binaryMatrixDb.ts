import { getSettingValue, setSettingValue } from "./db";
import { fetchDerivCandles } from "./derivClient";
import { runBinaryBacktest } from "./binaryBacktester";
import {
  ALL_BINARY_STRATEGIES,
  gradeStrategy,
  type BinaryStrategyId,
  type BinaryTimeframe,
  type StrategyGrade,
} from "./binaryStrategy";
import { getBinaryBotConfig, saveBinaryBotConfig } from "./binaryEngineRunner";
import { getSymbolDefaultPayoutPct } from "./binaryDemoMath";

export const BINARY_MATRIX_KEY = "binary_market_matrix_v1";

export interface MatrixStrategyCell {
  strategyId: BinaryStrategyId;
  name: string;
  trades: number;
  wins: number;
  losses: number;
  winRatePct: number;
  netPnlUsd: number;
  profitFactor: number;
  grade: StrategyGrade;
}

export interface MatrixExpiryRow {
  expiryMinutes: 1 | 2 | 3 | 4 | 5;
  overallWinRatePct: number;
  overallTrades: number;
  overallNetPnlUsd: number;
  strategies: MatrixStrategyCell[];
}

export interface MarketCalibrationRecord {
  symbol: string;
  candlesTested: number;
  payoutPctUsed: number;
  bestExpiryMinutes: 1 | 2 | 3 | 4 | 5;
  bestOverallWinRatePct: number;
  recommendedTimeframes: BinaryTimeframe[];
  strategiesByTimeframe: Partial<Record<BinaryTimeframe, BinaryStrategyId[]>>;
  recommendedStrategies: BinaryStrategyId[];
  avoidStrategies: BinaryStrategyId[];
  expiries: MatrixExpiryRow[];
  updatedAt: number;
}

export interface BinaryMarketMatrixStore {
  markets: Record<string, MarketCalibrationRecord>;
  updatedAt: number;
}

export async function getBinaryMarketMatrix(): Promise<BinaryMarketMatrixStore> {
  const saved = await getSettingValue<BinaryMarketMatrixStore>(BINARY_MATRIX_KEY);
  return {
    markets: saved?.markets || {},
    updatedAt: saved?.updatedAt || 0,
  };
}

export async function saveBinaryMarketMatrix(store: BinaryMarketMatrixStore): Promise<void> {
  store.updatedAt = Date.now();
  await setSettingValue(BINARY_MATRIX_KEY, store);
}

export async function calibrateSymbolMatrix(
  symbol: string,
  candleCount = 5000,
  minWinRateToEnable = 56
): Promise<MarketCalibrationRecord> {
  const config = await getBinaryBotConfig();
  const safeCount = Math.min(Math.max(candleCount, 500), 5000);
  const candles = await fetchDerivCandles(config.derivAppId, symbol, 60, safeCount);
  if (candles.length < 100) {
    throw new Error(`Insufficient candles returned for ${symbol} (${candles.length})`);
  }

  const payoutPct = getSymbolDefaultPayoutPct(symbol);
  const allStratIds = ALL_BINARY_STRATEGIES.map((s) => s.id);
  const expiries: MatrixExpiryRow[] = [];

  for (const exp of [1, 2, 3, 4, 5] as const) {
    const res = runBinaryBacktest({
      candles,
      symbol,
      timeframe: "1m",
      expiryCandles: exp,
      payoutPct,
      startingBalance: 100,
      stakeMode: "FIXED",
      fixedStakeUsd: 1,
      riskPct: 2,
      martingaleEnabled: false,
      martingaleMultiplier: 2.1,
      martingaleMaxSteps: 3,
      maxSingleStakeUsd: 25,
      executionMode: "OR_MODE",
      minConfidence: 68,
      enabledStrategies: allStratIds,
    });

    const cells: MatrixStrategyCell[] = res.strategyStats.map((s) => ({
      strategyId: s.strategyId,
      name: s.name,
      trades: s.trades,
      wins: s.wins,
      losses: s.losses,
      winRatePct: s.winRatePct,
      netPnlUsd: s.netPnlUsd,
      profitFactor: s.profitFactor,
      grade: gradeStrategy(s.winRatePct, s.trades),
    }));

    expiries.push({
      expiryMinutes: exp,
      overallWinRatePct: res.winRatePct,
      overallTrades: res.totalTrades,
      overallNetPnlUsd: res.netPnlUsd,
      strategies: cells,
    });
  }

  // Find best expiry (highest average win-rate of qualified strategies or overall)
  let bestRow = expiries[0];
  let bestScore = -Infinity;
  for (const row of expiries) {
    const qualified = row.strategies.filter((s) => s.trades >= 4 && s.winRatePct >= minWinRateToEnable);
    const score =
      qualified.length > 0
        ? qualified.reduce((sum, s) => sum + s.winRatePct, 0) / qualified.length + qualified.length * 2
        : row.overallWinRatePct;
    if (score > bestScore) {
      bestScore = score;
      bestRow = row;
    }
  }

  // Aggregate best & worst strategies across the best expiry (or best peak across 1-5m)
  const recommended = bestRow.strategies
    .filter((s) => s.trades >= 3 && s.winRatePct >= minWinRateToEnable)
    .map((s) => s.strategyId);

  // Fallback: if none hit threshold at bestRow, pick top 2 strategies by winRate with trades >= 3
  const finalRecommended =
    recommended.length > 0
      ? recommended
      : [...bestRow.strategies]
          .filter((s) => s.trades >= 3)
          .sort((a, b) => b.winRatePct - a.winRatePct)
          .slice(0, 2)
          .map((s) => s.strategyId);

  const recSet = new Set(finalRecommended);
  const avoidStrategies = allStratIds.filter((id) => !recSet.has(id));

  // Build per-timeframe winning strategy mapping (1m, 2m, 3m, 5m)
  const tfMap: Partial<Record<BinaryTimeframe, BinaryStrategyId[]>> = {};
  const recommendedTimeframes: BinaryTimeframe[] = [];
  const tfPairs: Array<{ tf: BinaryTimeframe; exp: 1 | 2 | 3 | 5 }> = [
    { tf: "1m", exp: 1 },
    { tf: "2m", exp: 2 },
    { tf: "3m", exp: 3 },
    { tf: "5m", exp: 5 },
  ];

  for (const { tf, exp } of tfPairs) {
    const row = expiries.find((r) => r.expiryMinutes === exp);
    if (!row) continue;
    const winners = row.strategies
      .filter((s) => s.trades >= 3 && s.winRatePct >= minWinRateToEnable)
      .map((s) => s.strategyId);
    tfMap[tf] = winners;
    if (winners.length > 0) {
      recommendedTimeframes.push(tf);
    }
  }

  if (recommendedTimeframes.length === 0) {
    const fallbackTf: BinaryTimeframe =
      bestRow.expiryMinutes === 5
        ? "5m"
        : bestRow.expiryMinutes === 3
        ? "3m"
        : bestRow.expiryMinutes === 2
        ? "2m"
        : "1m";
    recommendedTimeframes.push(fallbackTf);
    tfMap[fallbackTf] = finalRecommended;
  }

  const record: MarketCalibrationRecord = {
    symbol,
    candlesTested: candles.length,
    payoutPctUsed: payoutPct,
    bestExpiryMinutes: bestRow.expiryMinutes,
    bestOverallWinRatePct: bestRow.overallWinRatePct,
    recommendedTimeframes,
    strategiesByTimeframe: tfMap,
    recommendedStrategies: finalRecommended,
    avoidStrategies,
    expiries,
    updatedAt: Date.now(),
  };

  const store = await getBinaryMarketMatrix();
  store.markets[symbol] = record;
  await saveBinaryMarketMatrix(store);

  return record;
}

export async function applyMatrixToBotConfig(
  symbolsToApply?: string[]
): Promise<{ updatedCount: number }> {
  const [store, config] = await Promise.all([getBinaryMarketMatrix(), getBinaryBotConfig()]);
  let updatedCount = 0;

  const nextConfigs = config.symbolConfigs.map((sc) => {
    if (symbolsToApply && !symbolsToApply.includes(sc.symbol)) return sc;
    const rec = store.markets[sc.symbol];
    if (!rec || rec.recommendedStrategies.length === 0) return sc;
    updatedCount += 1;
    return {
      ...sc,
      timeframes:
        rec.recommendedTimeframes && rec.recommendedTimeframes.length > 0
          ? rec.recommendedTimeframes
          : sc.timeframes,
      expiryCandlesOverride: rec.bestExpiryMinutes,
      enabledStrategies: rec.recommendedStrategies,
      strategiesByTimeframe: rec.strategiesByTimeframe,
    };
  });

  if (updatedCount > 0) {
    await saveBinaryBotConfig({ symbolConfigs: nextConfigs });
  }
  return { updatedCount };
}
