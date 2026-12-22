import { test } from "node:test";
import assert from "node:assert/strict";
import type { QxCandle } from "../src/lib/quotexClient.ts";
import { simulateComboTrades, optimizeTimeframeCombo, runBalanceSurvivalTests, buildPerTfTrades, mergeComboTrades } from "../src/lib/quotexCombo.ts";
import { DEFAULT_QX_SETTINGS } from "../src/lib/quotexStrategy.ts";

function seededWalk(count: number, start = 1.1, drift = 0.0001, seed = 7): QxCandle[] {
  let s = seed;
  const rand = () => {
    s = (s * 1103515245 + 12345) & 0x7fffffff;
    return s / 0x7fffffff;
  };
  const out: QxCandle[] = [];
  let price = start;
  for (let i = 0; i < count; i++) {
    const open = price;
    const move = (rand() - 0.5) * 0.002 + drift;
    price = Number((price + move).toFixed(5));
    out.push({
      time: 1700000000 + i * 60,
      open,
      high: Math.max(open, price) + 0.0005,
      low: Math.min(open, price) - 0.0005,
      close: price,
    });
  }
  return out;
}

test("simulateComboTrades: empty trades keeps balance", () => {
  const r = simulateComboTrades([], 100);
  assert.equal(r.endBalance, 100);
  assert.equal(r.ruined, false);
  assert.equal(r.trades, 0);
});

test("simulateComboTrades: ruin detection", () => {
  const trades = [
    { time: 1, timeframe: "1m", direction: "CALL" as const, result: "LOSS" as const, profitUnits: -1, confidence: 70 },
    { time: 2, timeframe: "1m", direction: "CALL" as const, result: "LOSS" as const, profitUnits: -1, confidence: 70 },
  ];
  const r = simulateComboTrades(trades, 1, { baseStakeUsd: 1, martingaleEnabled: false, martingaleMultiplier: 2, martingaleMaxSteps: 2, martingaleMaxStakeUsd: 10 });
  assert.equal(r.ruined, true);
  assert.equal(r.endBalance, 0);
});

test("buildPerTfTrades + optimizeTimeframeCombo runs", () => {
  const candles = seededWalk(800);
  const settingsByTf: Record<string, any> = {};
  for (const tf of ["1m", "2m", "5m"]) settingsByTf[tf] = DEFAULT_QX_SETTINGS;
  const perTf = buildPerTfTrades(candles, settingsByTf, 80);
  const res = optimizeTimeframeCombo({ perTfTrades: perTf, timeframes: Object.keys(perTf), referenceBalance: 100 });
  assert.ok(res.tested >= 0);
  // best may be null if no trades; just ensure no crash
});

test("runBalanceSurvivalTests returns 4 balances x2", () => {
  const trades = [
    { time: 1, timeframe: "1m", direction: "CALL" as const, result: "WIN" as const, profitUnits: 0.8, confidence: 70 },
    { time: 2, timeframe: "1m", direction: "CALL" as const, result: "LOSS" as const, profitUnits: -1, confidence: 70 },
  ];
  const out = runBalanceSurvivalTests(trades, [10, 50, 100, 1000]);
  assert.equal(out.withoutMartingale.length, 4);
  assert.equal(out.withMartingale.length, 4);
});

test("mergeComboTrades dedupes by time keeping higher confidence", () => {
  const perTf = {
    "1m": [{ time: 10, timeframe: "1m", direction: "CALL" as const, result: "WIN" as const, profitUnits: 0.8, confidence: 60 }],
    "5m": [{ time: 10, timeframe: "5m", direction: "CALL" as const, result: "WIN" as const, profitUnits: 0.8, confidence: 80 }],
  };
  const merged = mergeComboTrades(perTf, ["1m", "5m"]);
  assert.equal(merged.length, 1);
  assert.equal(merged[0].timeframe, "5m");
});
