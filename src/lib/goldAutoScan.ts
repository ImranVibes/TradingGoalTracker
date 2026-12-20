import type { GoldStrategyId, GoldTimeframe } from "./goldConstants";

export const AUTO_SCAN_TIMEFRAMES: GoldTimeframe[] = ["1m", "3m", "5m", "15m", "30m", "1h"];

const TF_MINUTES: Record<GoldTimeframe, number> = {
  "1m": 1,
  "3m": 3,
  "5m": 5,
  "6m": 6,
  "7m": 7,
  "9m": 9,
  "10m": 10,
  "11m": 11,
  "12m": 12,
  "13m": 13,
  "14m": 14,
  "15m": 15,
  "30m": 30,
  "1h": 60,
  "4h": 240,
  "1d": 1440,
};

/**
 * Compute target candle count for `years` (1, 2, or 3) on a given timeframe,
 * capped sensibly so chunked loading stays reliable in the browser.
 */
export function targetBarsForYears(tf: GoldTimeframe, years: 1 | 2 | 3 | 5): number {
  const raw = Math.round((years * 365 * 24 * 60) / (TF_MINUTES[tf] || 15));
  // Cap intraday chunks at 105,000 bars (~21 chunks of 5,000) so 1m/3m scans finish reliably
  return Math.min(105000, Math.max(3000, raw));
}

export interface StrategyTfScanCell {
  strategyId: GoldStrategyId;
  strategyName: string;
  timeframe: GoldTimeframe;
  trades: number;
  winRate: number;
  netProfit: number;
  oosNetProfit: number;
  profitFactor: number;
  recencyScore: number;
  decayingRecently: boolean;
  passed: boolean;
}

export interface ProfitableTfInfo {
  timeframe: GoldTimeframe;
  trades: number;
  winRate: number;
  netProfit: number;
}

export interface StrategyScanSummaryRow {
  strategyId: GoldStrategyId;
  strategyName: string;
  passedTimeframes: GoldTimeframe[];
  profitableTimeframes: ProfitableTfInfo[];
  totalTrades: number;
  avgWinRate: number;
  totalNetProfit: number;
  totalOosNetProfit: number;
  bestTimeframe: GoldTimeframe | null;
  recencyScore: number;
}

export function buildAutoScanMatrixAndSummary(
  cells: StrategyTfScanCell[],
  scannedTfs: GoldTimeframe[],
  minWinRate: number
): {
  strategiesByTimeframe: Partial<Record<GoldTimeframe, GoldStrategyId[]>>;
  enabledStrategies: GoldStrategyId[];
  summary: StrategyScanSummaryRow[];
} {
  const strategiesByTimeframe: Partial<Record<GoldTimeframe, GoldStrategyId[]>> = {};
  for (const tf of scannedTfs) {
    strategiesByTimeframe[tf] = [];
  }

  const byStrategy = new Map<GoldStrategyId, { name: string; cells: StrategyTfScanCell[] }>();

  for (const cell of cells) {
    const passesWinRate = minWinRate <= 0 || cell.winRate >= minWinRate;
    const passes =
      !cell.decayingRecently &&
      cell.trades >= 3 &&
      passesWinRate &&
      cell.netProfit > 0 &&
      cell.oosNetProfit > 0;

    const evaluatedCell = { ...cell, passed: passes };
    if (passes) {
      const list = strategiesByTimeframe[cell.timeframe] || [];
      if (!list.includes(cell.strategyId)) list.push(cell.strategyId);
      strategiesByTimeframe[cell.timeframe] = list;
    }

    const bucket = byStrategy.get(cell.strategyId) || { name: cell.strategyName, cells: [] };
    bucket.cells.push(evaluatedCell);
    byStrategy.set(cell.strategyId, bucket);
  }

  const enabledSet = new Set<GoldStrategyId>();
  const summary: StrategyScanSummaryRow[] = [];

  for (const [strategyId, group] of Array.from(byStrategy.entries())) {
    const passedCells = group.cells.filter((c) => c.passed);
    const passedTimeframes = passedCells.map((c) => c.timeframe);
    for (const tf of passedTimeframes) enabledSet.add(strategyId);

    const profitableTimeframes: ProfitableTfInfo[] = group.cells
      .filter((c) => c.trades >= 1 && c.netProfit > 0)
      .sort((a, b) => b.netProfit - a.netProfit)
      .map((c) => ({
        timeframe: c.timeframe,
        trades: c.trades,
        winRate: c.winRate,
        netProfit: c.netProfit,
      }));

    const totalTrades = group.cells.reduce((s, c) => s + c.trades, 0);
    const weightedWins = group.cells.reduce((s, c) => s + (c.winRate / 100) * c.trades, 0);
    const avgWinRate = totalTrades > 0 ? Number(((weightedWins / totalTrades) * 100).toFixed(1)) : 0;
    const totalNetProfit = Number(group.cells.reduce((s, c) => s + c.netProfit, 0).toFixed(2));
    const totalOosNetProfit = Number(group.cells.reduce((s, c) => s + c.oosNetProfit, 0).toFixed(2));
    const recencyScore = Number(group.cells.reduce((s, c) => s + c.recencyScore, 0).toFixed(2));

    const bestCell = [...group.cells].sort((a, b) => b.recencyScore - a.recencyScore)[0];
    summary.push({
      strategyId,
      strategyName: group.name,
      passedTimeframes,
      profitableTimeframes,
      totalTrades,
      avgWinRate,
      totalNetProfit,
      totalOosNetProfit,
      bestTimeframe: bestCell && bestCell.netProfit > 0 ? bestCell.timeframe : null,
      recencyScore,
    });
  }

  summary.sort((a, b) => b.totalNetProfit - a.totalNetProfit);

  return {
    strategiesByTimeframe,
    enabledStrategies: Array.from(enabledSet),
    summary,
  };
}
