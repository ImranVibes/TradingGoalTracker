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
  expiryMinutes: 1 | 2 | 3 | 4 | 5 | 15;
  overallWinRatePct: number;
  overallTrades: number;
  overallNetPnlUsd: number;
  strategies: MatrixStrategyCell[];
}

export interface StrategyEdgeMeta {
  winRatePct: number;
  profitFactor: number;
  trades: number;
}

export interface MarketCalibrationRecord {
  symbol: string;
  candlesTested: number;
  payoutPctUsed: number;
  bestExpiryMinutes: 1 | 2 | 3 | 4 | 5 | 15;
  bestOverallWinRatePct: number;
  recommendedTimeframes: BinaryTimeframe[];
  strategiesByTimeframe: Partial<Record<BinaryTimeframe, BinaryStrategyId[]>>;
  strategyEdgeByTf?: Partial<Record<BinaryTimeframe, Partial<Record<BinaryStrategyId, StrategyEdgeMeta>>>>;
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
  minWinRateToEnable = 60
): Promise<MarketCalibrationRecord> {
  const config = await getBinaryBotConfig();
  const safeCount = Math.min(Math.max(candleCount, 500), 5000);
  const allowedTfs = new Set<BinaryTimeframe>(config.allowedTimeframes || ["1m", "2m", "3m", "5m", "15m"]);
  const needs15m = allowedTfs.has("15m") || /^(frx|WLD)/i.test(symbol);

  // Fetch native candles for 1m, 3m, 5m (and 15m for Forex/15m-enabled) in parallel
  const [candles1m, candles3m, candles5m, candles15m] = await Promise.all([
    fetchDerivCandles(config.derivAppId, symbol, 60, safeCount),
    fetchDerivCandles(config.derivAppId, symbol, 180, Math.min(3000, safeCount)).catch(() => []),
    fetchDerivCandles(config.derivAppId, symbol, 300, Math.min(2500, safeCount)).catch(() => []),
    needs15m
      ? fetchDerivCandles(config.derivAppId, symbol, 900, Math.min(1500, safeCount)).catch(() => [])
      : Promise.resolve([]),
  ]);

  if (candles1m.length < 100) {
    throw new Error(`Insufficient candles returned for ${symbol} (${candles1m.length})`);
  }

  const payoutPct = getSymbolDefaultPayoutPct(symbol);
  const allStratIds = ALL_BINARY_STRATEGIES.map((s) => s.id);
  const expiries: MatrixExpiryRow[] = [];

  const runEval = (
    candles: typeof candles1m,
    tf: BinaryTimeframe,
    expiryCandles: number,
    expiryMinutes: 1 | 2 | 3 | 4 | 5 | 15
  ) => {
    const res = runBinaryBacktest({
      candles,
      symbol,
      timeframe: tf,
      expiryCandles,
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

    // Walk-Forward Out-of-Sample check on most recent 30% of candles
    const oosStart = Math.floor(candles.length * 0.7);
    const oosCandles = candles.length - oosStart >= 150 ? candles.slice(oosStart) : [];
    const oosWinMap = new Map<BinaryStrategyId, { wr: number; trades: number }>();
    if (oosCandles.length >= 150) {
      const oosRes = runBinaryBacktest({
        candles: oosCandles,
        symbol,
        timeframe: tf,
        expiryCandles,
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
      for (const s of oosRes.strategyStats) {
        oosWinMap.set(s.strategyId, { wr: s.winRatePct, trades: s.trades });
      }
    }

    const minOosWr = Math.max(50, minWinRateToEnable - 12);
    const cells: MatrixStrategyCell[] = res.strategyStats.map((s) => {
      const oos = oosWinMap.get(s.strategyId);
      // Only penalize if recent out-of-sample has >= 5 trades and collapsed badly (< minOosWr)
      const oosPassed = !oos || oos.trades < 5 || oos.wr >= minOosWr;
      const effectiveWr = oosPassed ? s.winRatePct : Math.min(s.winRatePct, minWinRateToEnable - 5);
      return {
        strategyId: s.strategyId,
        name: s.name,
        trades: s.trades,
        wins: s.wins,
        losses: s.losses,
        winRatePct: effectiveWr,
        netPnlUsd: s.netPnlUsd,
        profitFactor: s.profitFactor,
        grade: gradeStrategy(effectiveWr, s.trades),
      };
    });

    expiries.push({
      expiryMinutes,
      overallWinRatePct: res.winRatePct,
      overallTrades: res.totalTrades,
      overallNetPnlUsd: res.netPnlUsd,
      strategies: cells,
    });
  };

  // Native 1m, 2m, 4m on 1m candles + native 3m, 5m, 15m on their real timeframe candles
  runEval(candles1m, "1m", 1, 1);
  runEval(candles1m, "2m", 2, 2);
  if (candles3m.length >= 100) runEval(candles3m, "3m", 1, 3);
  else runEval(candles1m, "3m", 3, 3);
  runEval(candles1m, "1m", 4, 4);
  if (candles5m.length >= 100) runEval(candles5m, "5m", 1, 5);
  else runEval(candles1m, "5m", 5, 5);
  if (needs15m && candles15m.length >= 100) {
    runEval(candles15m, "15m", 1, 15);
  }

  const MIN_SAMPLE_TRADES = 5;
  const MIN_PROFIT_FACTOR = 1.15;

  // Find best expiry (highest average win-rate of statistically qualified strategies)
  let bestRow = expiries[0];
  let bestScore = -Infinity;
  for (const row of expiries) {
    const qualified = row.strategies.filter(
      (s) =>
        s.trades >= MIN_SAMPLE_TRADES &&
        s.winRatePct >= minWinRateToEnable &&
        s.profitFactor >= MIN_PROFIT_FACTOR
    );
    const score =
      qualified.length > 0
        ? qualified.reduce((sum, s) => sum + s.winRatePct, 0) / qualified.length + qualified.length * 2
        : row.overallWinRatePct;
    if (score > bestScore) {
      bestScore = score;
      bestRow = row;
    }
  }

  // Aggregate strictly qualifying strategies across the best expiry (min 6 trades, PF >= 1.2)
  const finalRecommended = bestRow.strategies
    .filter(
      (s) =>
        s.trades >= MIN_SAMPLE_TRADES &&
        s.winRatePct >= minWinRateToEnable &&
        s.profitFactor >= MIN_PROFIT_FACTOR
    )
    .map((s) => s.strategyId);

  const recSet = new Set(finalRecommended);
  const avoidStrategies = allStratIds.filter((id) => !recSet.has(id));

  // Build per-timeframe winning strategy mapping (1m, 2m, 3m, 5m, 15m) + edge metadata
  const tfMap: Partial<Record<BinaryTimeframe, BinaryStrategyId[]>> = {};
  const strategyEdgeByTf: Partial<Record<BinaryTimeframe, Partial<Record<BinaryStrategyId, StrategyEdgeMeta>>>> = {};
  const recommendedTimeframes: BinaryTimeframe[] = [];
  const tfPairs: Array<{ tf: BinaryTimeframe; exp: 1 | 2 | 3 | 5 | 15 }> = [
    { tf: "1m", exp: 1 },
    { tf: "2m", exp: 2 },
    { tf: "3m", exp: 3 },
    { tf: "5m", exp: 5 },
    { tf: "15m", exp: 15 },
  ];

  for (const { tf, exp } of tfPairs) {
    if (!allowedTfs.has(tf)) continue;
    const row = expiries.find((r) => r.expiryMinutes === exp);
    if (!row) continue;
    const edgeObj: Partial<Record<BinaryStrategyId, StrategyEdgeMeta>> = {};
    for (const s of row.strategies) {
      edgeObj[s.strategyId] = {
        winRatePct: s.winRatePct,
        profitFactor: s.profitFactor,
        trades: s.trades,
      };
    }
    strategyEdgeByTf[tf] = edgeObj;

    const winners = row.strategies
      .filter(
        (s) =>
          s.trades >= MIN_SAMPLE_TRADES &&
          s.winRatePct >= minWinRateToEnable &&
          s.profitFactor >= MIN_PROFIT_FACTOR
      )
      .sort(
        (a, b) =>
          b.winRatePct * Math.min(b.profitFactor, 3.0) * Math.min(1, b.trades / 15) -
          a.winRatePct * Math.min(a.profitFactor, 3.0) * Math.min(1, a.trades / 15)
      )
      .map((s) => s.strategyId);
    tfMap[tf] = winners;
    if (winners.length > 0) {
      recommendedTimeframes.push(tf);
    }
  }

  const record: MarketCalibrationRecord = {
    symbol,
    candlesTested: candles1m.length,
    payoutPctUsed: payoutPct,
    bestExpiryMinutes: bestRow.expiryMinutes,
    bestOverallWinRatePct: bestRow.overallWinRatePct,
    recommendedTimeframes,
    strategiesByTimeframe: tfMap,
    strategyEdgeByTf,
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

  const allowedTfs = new Set<BinaryTimeframe>(config.allowedTimeframes || ["1m", "2m", "3m", "5m", "15m"]);

  // A symbol is only rewritten when the calibration produced a usable verdict. Every other
  // case keeps the user's configured timeframes/strategies untouched:
  //   - no calibration record (never backtested, e.g. a newly added market)
  //   - a calibration that found nothing at all (too little history / all strategies failing)
  //   - a calibration whose winning timeframes all fall outside the user's allowedTimeframes
  // Previously any of these erased the symbol's strategies, leaving 0 charts to scan.
  const nextConfigs = config.symbolConfigs.map((sc) => {
    if (symbolsToApply && !symbolsToApply.includes(sc.symbol)) return sc;
    const rec = store.markets[sc.symbol];
    if (!rec) return sc;

    const filteredTfs = (rec.recommendedTimeframes || []).filter((tf) => allowedTfs.has(tf));
    const tfStrategies = Object.fromEntries(
      Object.entries(rec.strategiesByTimeframe || {}).filter(
        ([tf, arr]) => allowedTfs.has(tf as BinaryTimeframe) && (arr || []).length > 0
      )
    ) as Partial<Record<BinaryTimeframe, BinaryStrategyId[]>>;
    const hasAnyStrategy =
      (rec.recommendedStrategies || []).length > 0 ||
      Object.keys(tfStrategies).length > 0;

    // No confirmed winners -> leave the user's setup alone instead of blanking it.
    if (filteredTfs.length === 0 || !hasAnyStrategy) return sc;

    updatedCount += 1;
    return {
      ...sc,
      timeframes: filteredTfs,
      expiryCandlesOverride: 0,
      enabledStrategies: rec.recommendedStrategies || [],
      strategiesByTimeframe: tfStrategies,
    };
  });

  const activeAfterCount = nextConfigs.filter(
    (sc) =>
      sc.timeframes.length > 0 &&
      (sc.enabledStrategies.length > 0 ||
        Object.values(sc.strategiesByTimeframe || {}).some((arr) => (arr || []).length > 0))
  ).length;

  // Safety guard: never wipe the bot down to 0 active charts!
  if (updatedCount > 0 && activeAfterCount > 0) {
    await saveBinaryBotConfig({ symbolConfigs: nextConfigs });
  }
  return { updatedCount: activeAfterCount > 0 ? updatedCount : 0 };
}
