import test from "node:test";
import assert from "node:assert/strict";
import {
  buildAutoScanMatrixAndSummary,
  targetBarsForYears,
  type StrategyTfScanCell,
} from "../src/lib/goldAutoScan.ts";

test("targetBarsForYears computes 1y-3y bars per timeframe with safe cap", () => {
  assert.equal(targetBarsForYears("1h", 3), 26280);
  assert.equal(targetBarsForYears("30m", 3), 52560);
  assert.equal(targetBarsForYears("15m", 1), 35040);
  assert.equal(targetBarsForYears("1m", 3), 105000);
});

test("buildAutoScanMatrixAndSummary assigns only winning, non-decaying timeframes per strategy", () => {
  const cells: StrategyTfScanCell[] = [
    // LIQUIDITY_FVG passes on 5m and 30m, fails on 15m
    {
      strategyId: "LIQUIDITY_FVG",
      strategyName: "Liquidity Sweep + FVG",
      timeframe: "5m",
      trades: 40,
      winRate: 58,
      netProfit: 450,
      oosNetProfit: 180,
      profitFactor: 1.5,
      recencyScore: 300,
      decayingRecently: false,
      passed: false,
    },
    {
      strategyId: "LIQUIDITY_FVG",
      strategyName: "Liquidity Sweep + FVG",
      timeframe: "15m",
      trades: 20,
      winRate: 42,
      netProfit: -50,
      oosNetProfit: -30,
      profitFactor: 0.85,
      recencyScore: -40,
      decayingRecently: false,
      passed: false,
    },
    {
      strategyId: "LIQUIDITY_FVG",
      strategyName: "Liquidity Sweep + FVG",
      timeframe: "30m",
      trades: 18,
      winRate: 61,
      netProfit: 320,
      oosNetProfit: 120,
      profitFactor: 1.6,
      recencyScore: 220,
      decayingRecently: false,
      passed: false,
    },
    // DONCHIAN_BREAKOUT is decaying recently -> excluded everywhere
    {
      strategyId: "DONCHIAN_BREAKOUT",
      strategyName: "Donchian 20",
      timeframe: "5m",
      trades: 50,
      winRate: 55,
      netProfit: 200,
      oosNetProfit: -40,
      profitFactor: 1.1,
      recencyScore: -200,
      decayingRecently: true,
      passed: false,
    },
  ];

  const { strategiesByTimeframe, enabledStrategies, summary } = buildAutoScanMatrixAndSummary(
    cells,
    ["5m", "15m", "30m"],
    50
  );

  assert.deepEqual(strategiesByTimeframe["5m"], ["LIQUIDITY_FVG"]);
  assert.deepEqual(strategiesByTimeframe["15m"], []);
  assert.deepEqual(strategiesByTimeframe["30m"], ["LIQUIDITY_FVG"]);
  assert.deepEqual(enabledStrategies, ["LIQUIDITY_FVG"]);
  assert.equal(summary[0].strategyId, "LIQUIDITY_FVG");
  assert.equal(summary[0].totalTrades, 78);
  assert.deepEqual(summary[0].passedTimeframes, ["5m", "30m"]);
  assert.deepEqual(
    summary[0].profitableTimeframes.map((p) => p.timeframe),
    ["5m", "30m"]
  );
  assert.deepEqual(summary[1].passedTimeframes, []);
  assert.deepEqual(
    summary[1].profitableTimeframes.map((p) => p.timeframe),
    ["5m"]
  );
});

test("buildAutoScanMatrixAndSummary supports Profit-Only mode (minWinRate=0) and exposes profitableTimeframes under high WR filter", () => {
  const cells: StrategyTfScanCell[] = [
    {
      strategyId: "LIQUIDITY_FVG",
      strategyName: "Liquidity Sweep + FVG",
      timeframe: "5m",
      trades: 30,
      winRate: 46,
      netProfit: 410,
      oosNetProfit: 140,
      profitFactor: 1.45,
      recencyScore: 190,
      decayingRecently: false,
      passed: false,
    },
    {
      strategyId: "LIQUIDITY_FVG",
      strategyName: "Liquidity Sweep + FVG",
      timeframe: "15m",
      trades: 25,
      winRate: 54,
      netProfit: -120,
      oosNetProfit: -40,
      profitFactor: 0.88,
      recencyScore: -90,
      decayingRecently: false,
      passed: false,
    },
  ];

  // With 50% minWinRate, 5m is NOT auto-selected, yet profitableTimeframes still shows 5m!
  const filtered = buildAutoScanMatrixAndSummary(cells, ["5m", "15m"], 50);
  assert.deepEqual(filtered.strategiesByTimeframe["5m"], []);
  assert.deepEqual(filtered.summary[0].passedTimeframes, []);
  assert.deepEqual(
    filtered.summary[0].profitableTimeframes.map((p) => p.timeframe),
    ["5m"]
  );

  // With Profit-Only (minWinRate=0), 5m (46% WR, +$410) IS selected, and 15m (54% WR, -$120) is rejected!
  const profitOnly = buildAutoScanMatrixAndSummary(cells, ["5m", "15m"], 0);
  assert.deepEqual(profitOnly.strategiesByTimeframe["5m"], ["LIQUIDITY_FVG"]);
  assert.deepEqual(profitOnly.strategiesByTimeframe["15m"], []);
  assert.deepEqual(profitOnly.enabledStrategies, ["LIQUIDITY_FVG"]);
  assert.deepEqual(profitOnly.summary[0].passedTimeframes, ["5m"]);
});
