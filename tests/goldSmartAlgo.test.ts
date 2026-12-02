import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  computeProgressiveTrailDistance,
  computeRollingStrategyThrottle,
  detectOppositeFlowEarlyExit,
  detectWickedOutReentry,
} from "../src/lib/goldSmartAlgo.ts";
import type { GoldCandle } from "../src/lib/ctrader.ts";

describe("Progressive ATR Trailing Stop", () => {
  it("steps trail tighter from 1.3x -> 0.8x -> 0.5x ATR as R grows", () => {
    const atr = 4;
    assert.equal(computeProgressiveTrailDistance(1.2, atr, true), 5.2);
    assert.equal(computeProgressiveTrailDistance(2.2, atr, true), 3.2);
    assert.equal(computeProgressiveTrailDistance(3.4, atr, true), 2.0);
    // Disabled keeps fixed 1.3x ATR
    assert.equal(computeProgressiveTrailDistance(3.4, atr, false), 5.2);
  });
});

describe("Opposite-Structure / Orderflow Early Exit", () => {
  it("exits underwater BUY early when bearish candle breaks 3-bar low with 1.5x+ vol & 70%+ sell pressure", () => {
    const base: GoldCandle[] = Array.from({ length: 22 }, (_, i) => ({
      time: 1000 + i * 300,
      open: 2650,
      high: 2654,
      low: 2648,
      close: 2652,
      volume: 100,
    }));
    // Confirmed candle (index length - 2) breaks below 2648 with 200 vol (2x) and close near low
    base[base.length - 2] = {
      time: 9000,
      open: 2651,
      high: 2651.5,
      low: 2642,
      close: 2642.5,
      volume: 200,
    };
    const res = detectOppositeFlowEarlyExit({ side: "BUY", candles: base, unrealizedR: -0.4 });
    assert.equal(res.shouldExit, true);
    assert.match(res.reason || "", /Opposite-Flow Early Exit/i);
  });

  it("does not exit if trade is in profit", () => {
    const base: GoldCandle[] = Array.from({ length: 22 }, (_, i) => ({
      time: 1000 + i * 300,
      open: 2650,
      high: 2654,
      low: 2648,
      close: 2652,
      volume: 100,
    }));
    const res = detectOppositeFlowEarlyExit({ side: "BUY", candles: base, unrealizedR: 0.5 });
    assert.equal(res.shouldExit, false);
  });
});

describe("Rolling Performance Auto-Throttle", () => {
  it("cuts size 0.5x when recent win rate < 35% and boosts 1.15x when > 65%", () => {
    const cold = computeRollingStrategyThrottle({
      strategyId: "ORB_BREAKOUT",
      strategyLabel: "ORB Breakout",
      closedTrades: [
        { strategy: "ORB Breakout", netPnl: -10 },
        { strategy: "ORB Breakout", netPnl: -10 },
        { strategy: "ORB Breakout", netPnl: 15 },
        { strategy: "ORB Breakout", netPnl: -10 },
        { strategy: "ORB Breakout", netPnl: -10 },
        { strategy: "ORB Breakout", netPnl: -10 },
      ],
    });
    assert.equal(cold.sizeMultiplier, 0.5);
    assert.equal(cold.paused, false);

    const hot = computeRollingStrategyThrottle({
      strategyId: "ICT_KILLZONE",
      strategyLabel: "ICT Killzone",
      closedTrades: [
        { strategy: "ICT Killzone", netPnl: 15 },
        { strategy: "ICT Killzone", netPnl: 20 },
        { strategy: "ICT Killzone", netPnl: 10 },
        { strategy: "ICT Killzone", netPnl: -8 },
        { strategy: "ICT Killzone", netPnl: 12 },
        { strategy: "ICT Killzone", netPnl: 18 },
      ],
    });
    assert.equal(hot.sizeMultiplier, 1.15);
    assert.equal(hot.paused, false);
  });
});

describe("Smart Wicked-Out Re-Entry", () => {
  it("triggers one instant re-entry when SL is swept and next candle reclaims with 65%+ orderflow", () => {
    const nowMs = Date.now();
    const candles: GoldCandle[] = [
      { time: 1, open: 2650, high: 2652, low: 2649, close: 2651, volume: 100 },
      { time: 2, open: 2650, high: 2651, low: 2643, close: 2646, volume: 120 }, // wicked below SL 2645
      { time: 3, open: 2646, high: 2653, low: 2645, close: 2652, volume: 140 }, // reclaimed > 2645 with 87.5% buy pressure
      { time: 4, open: 2652, high: 2653, low: 2651, close: 2652.5, volume: 30 }, // forming bar
    ];
    const res = detectWickedOutReentry({
      stopped: {
        side: "BUY",
        stopLoss: 2645,
        entryPrice: 2650,
        slDistance: 5,
        tpDistance: 10,
        strategyLabel: "ICT Killzone",
        stoppedAtMs: nowMs - 60_000,
        reentered: false,
      },
      candles,
      nowMs,
    });
    assert.equal(res.shouldReenter, true);
    assert.match(res.reason || "", /Smart Wick Re-Entry/i);
  });
});
