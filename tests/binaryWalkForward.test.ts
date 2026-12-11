import { test } from "node:test";
import assert from "node:assert/strict";
import type { DerivCandle } from "../src/lib/derivClient.ts";
import {
  computeBinaryExpectancy,
  rankBinaryTimeframes,
  runBinaryWalkForward,
  type BinaryBacktestResult,
} from "../src/lib/binaryBacktester.ts";
import type { BinaryTimeframe } from "../src/lib/binaryStrategy.ts";

/** Deterministic pseudo-random walk so tests never flake. */
function seededWalk(count: number, start = 1000, drift = 0.02, seed = 42): DerivCandle[] {
  let s = seed;
  const rand = () => {
    // xorshift-ish, stable across runs
    s = (s * 1103515245 + 12345) & 0x7fffffff;
    return s / 0x7fffffff;
  };
  const out: DerivCandle[] = [];
  let price = start;
  for (let i = 0; i < count; i++) {
    const open = price;
    const move = (rand() - 0.5) * 4 + drift;
    price = Number((price + move).toFixed(2));
    out.push({
      time: 1700000000 + i * 60,
      open,
      high: Math.max(open, price) + 0.5,
      low: Math.min(open, price) - 0.5,
      close: price,
    });
  }
  return out;
}

test("expectancy: 55.56% is break-even at an 80% payout", () => {
  const ev = computeBinaryExpectancy(55.56, 80);
  assert.equal(ev.breakEvenWinRatePct, 55.56);
  assert.ok(Math.abs(ev.evPerUnit) < 0.01);
  assert.ok(Math.abs(ev.edgePct) < 0.01);
});

test("expectancy: a 90% win rate at 80% payout is positive, 50% is deeply negative", () => {
  // EV = 0.9×0.8 − 0.1 = 0.62 per unit staked
  assert.ok(Math.abs(computeBinaryExpectancy(90, 80).evPerUnit - 0.62) < 0.001);
  assert.ok(computeBinaryExpectancy(50, 80).evPerUnit < -0.05);
  // Win rate alone says 50% is "half good" — payout math says it bleeds money.
});

test("walk-forward: strictly rising candles make every CALL win, OOS verdict is VALIDATED", () => {
  const n = 400;
  const candles: DerivCandle[] = Array.from({ length: n }, (_, i) => ({
    time: 1700000000 + i * 60,
    open: 1000 + i,
    high: 1000 + i + 1,
    low: 1000 + i - 1,
    close: 1000 + i + 0.5,
  }));
  const wf = runBinaryWalkForward({
    candles,
    symbol: "TEST",
    timeframe: "1m",
    expiryCandles: 1,
    payoutPct: 85,
    startingBalance: 100,
    stakeMode: "FIXED",
    fixedStakeUsd: 1,
    riskPct: 1,
    martingaleEnabled: false,
    martingaleMultiplier: 2,
    martingaleMaxSteps: 3,
    maxSingleStakeUsd: 0,
    executionMode: "OR_MODE",
    minConfidence: 50,
    enabledStrategies: ["LIQUIDITY_SWEEP"],
  });
  assert.ok(wf, "400 candles must produce a walk-forward split");
  assert.equal(wf.inSampleCandles, 240);
  assert.equal(wf.outOfSampleCandles, 160);
  // Whatever fired in OOS must have won (price only rises) → no OVERFIT rows for that strategy.
  const rows = wf.strategies.filter((r) => r.oosTrades >= 8);
  for (const row of rows) {
    assert.equal(row.verdict, "VALIDATED");
    assert.ok(row.oosWinRatePct >= 95);
  }
});

test("walk-forward: too little history returns null instead of lying", () => {
  const candles = seededWalk(100);
  const wf = runBinaryWalkForward({
    candles,
    symbol: "TEST",
    timeframe: "1m",
    expiryCandles: 1,
    payoutPct: 85,
    startingBalance: 100,
    stakeMode: "FIXED",
    fixedStakeUsd: 1,
    riskPct: 1,
    martingaleEnabled: false,
    martingaleMultiplier: 2,
    martingaleMaxSteps: 3,
    maxSingleStakeUsd: 0,
    executionMode: "OR_MODE",
    minConfidence: 50,
    enabledStrategies: [],
  });
  assert.equal(wf, null);
});

function fakeResult(tf: BinaryTimeframe, trades: number, winRatePct: number, netPnl: number, dd = 5) {
  const result: BinaryBacktestResult = {
    symbol: "TEST",
    timeframe: tf,
    candleCount: 3000,
    startingBalance: 100,
    endingBalance: 100 + netPnl,
    netPnlUsd: netPnl,
    returnPct: netPnl,
    totalTrades: trades,
    wins: Math.round((trades * winRatePct) / 100),
    losses: trades - Math.round((trades * winRatePct) / 100),
    winRatePct,
    maxDrawdownPct: dd,
    longestLossStreak: 3,
    profitFactor: 1.2,
    equityCurve: [],
    strategyStats: [],
    recentTrades: [],
  };
  return { timeframe: tf, result };
}

test("timeframe ranking: big-sample 58% edge outranks a small-sample 90% fluke at 80% payout", () => {
  // Wilson bounds: n=400@58% proves ~53.3% (score −0.041); n=6@90% proves only ~50.3% (score −0.095).
  // Neither is proven profitable, but the honest 400-trade sample ranks first.
  const ranking = rankBinaryTimeframes(
    [fakeResult("1m", 400, 58, 20), fakeResult("2m", 6, 90, 4)],
    80
  );
  assert.equal(ranking[0].timeframe, "1m");
  assert.ok(ranking[0].evPerUnit > 0); // point estimate stays visible
  assert.equal(ranking[1].timeframe, "2m");
});

test("timeframe ranking: a proven edge always beats a marginal one", () => {
  // n=500@60% proves ~55.8% → EV_lower > 0 at 80% payout; n=500@53% proves ~48.9% → negative.
  const ranking = rankBinaryTimeframes([fakeResult("1m", 500, 53, -10), fakeResult("3m", 500, 60, 15)], 80);
  assert.equal(ranking[0].timeframe, "3m");
  assert.ok(ranking[0].score > 0);
  assert.ok(ranking[1].score <= 0);
});
