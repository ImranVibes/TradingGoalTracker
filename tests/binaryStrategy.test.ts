import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { analyzeBinarySignal, calcRSIArray } from "../src/lib/binaryStrategy.ts";
import type { DerivCandle } from "../src/lib/derivClient.ts";

function generateCandles(closes: number[], wickFactor = 0.2): DerivCandle[] {
  const baseTime = 1700000000;
  return closes.map((close, idx) => {
    const open = idx === 0 ? close : closes[idx - 1];
    const high = Math.max(open, close) + wickFactor;
    const low = Math.min(open, close) - wickFactor;
    return {
      time: baseTime + idx * 60,
      open,
      high,
      low,
      close,
    };
  });
}

describe("Binary AI 6-Strategy & Regime Engine", () => {
  it("returns NEUTRAL when fewer than 35 candles are provided", () => {
    const candles = generateCandles([100, 101, 102, 101, 100]);
    const res = analyzeBinarySignal(candles, { timeframe: "1m" });
    assert.equal(res.direction, "NEUTRAL");
    assert.equal(res.confidence, 0);
  });

  it("detects CALL on Liquidity Sweep + >= 55% rejection wick", () => {
    const flat = Array.from({ length: 45 }, (_, i) => 100 + Math.sin(i * 0.5) * 0.3);
    const candles = generateCandles(flat, 0.15);
    // Swing low of last 15 bars is ~99.55; make final bar pierce below 99.0 and close back at 100.1
    const last = candles[candles.length - 1];
    last.open = 99.95;
    last.high = 100.15;
    last.low = 98.4; // deep sweep
    last.close = 100.1; // lower wick = 1.55, total range = 1.75 => 88.5% rejection wick

    const res = analyzeBinarySignal(candles, {
      enabledStrategies: ["LIQUIDITY_SWEEP"],
      executionMode: "OR_MODE",
      timeframe: "1m",
    });
    assert.equal(res.direction, "CALL");
    assert.equal(res.strategyUsed, "LIQUIDITY_SWEEP");
    assert.ok(res.confidence >= 68);
  });

  it("detects PUT on Triple-Exhaustion Extreme Bounce above BB(2.5) + RSI(7) > 82", () => {
    const flat = Array.from({ length: 45 }, () => 100);
    // Gradual ramp: the last bar must NOT be a violent spike (>3.2x ATR) or the engine's
    // spike filter correctly refuses to fade it.
    const surge = [100.4, 100.9, 101.5, 102.2, 103.0, 103.9, 104.9, 106.0];
    const candles = generateCandles([...flat, ...surge], 0.05);
    const res = analyzeBinarySignal(candles, {
      enabledStrategies: ["TRIPLE_EXHAUSTION"],
      executionMode: "OR_MODE",
      timeframe: "1m",
    });
    assert.equal(res.direction, "PUT");
    assert.equal(res.strategyUsed, "TRIPLE_EXHAUSTION");
    assert.ok(res.indicators.rsi7 > 82);
  });

  it("computes bounded RSI values between 0 and 100", () => {
    const closes = Array.from({ length: 40 }, (_, i) => 100 + i * 0.5 + (i % 2 === 0 ? 1 : -0.5));
    const rsi = calcRSIArray(closes, 7);
    assert.equal(rsi.length, closes.length);
    for (const val of rsi) {
      assert.ok(val >= 0 && val <= 100);
    }
  });
});
