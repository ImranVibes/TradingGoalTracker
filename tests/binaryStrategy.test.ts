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

describe("Binary Strategy Engine", () => {
  it("returns NEUTRAL when fewer than 35 candles are provided", () => {
    const candles = generateCandles([100, 101, 102, 101, 100]);
    const res = analyzeBinarySignal(candles, "AUTO_ENSEMBLE", 2);
    assert.equal(res.direction, "NEUTRAL");
    assert.equal(res.confidence, 0);
  });

  it("detects CALL on oversold Bollinger + RSI(7) snapback", () => {
    // Stable range around 100 then sharp drop to 92 with lower rejection wick
    const flat = Array.from({ length: 45 }, (_, i) => 100 + Math.sin(i) * 0.4);
    const drop = [99, 97.5, 95.8, 94.0, 92.5];
    const candles = generateCandles([...flat, ...drop], 0.3);
    // Add strong lower rejection wick on last candle
    const last = candles[candles.length - 1];
    last.low = 91.0;
    last.close = 92.8;

    const res = analyzeBinarySignal(candles, "SNAPBACK_REVERSAL", 1);
    assert.equal(res.direction, "CALL");
    assert.ok(res.confidence >= 52, `Expected confidence >= 52, got ${res.confidence}`);
    assert.ok(res.indicators.rsi7 < 35, `Expected RSI(7) < 35, got ${res.indicators.rsi7}`);
  });

  it("detects PUT on overbought Bollinger + RSI(7) spike", () => {
    const flat = Array.from({ length: 45 }, (_, i) => 100 + Math.sin(i) * 0.4);
    const spike = [101, 102.5, 104.2, 106.0, 107.8];
    const candles = generateCandles([...flat, ...spike], 0.3);
    const last = candles[candles.length - 1];
    last.high = 109.2;
    last.close = 107.4;

    const res = analyzeBinarySignal(candles, "SNAPBACK_REVERSAL", 1);
    assert.equal(res.direction, "PUT");
    assert.ok(res.confidence >= 52, `Expected confidence >= 52, got ${res.confidence}`);
    assert.ok(res.indicators.rsi7 > 65, `Expected RSI(7) > 65, got ${res.indicators.rsi7}`);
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
