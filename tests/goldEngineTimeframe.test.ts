import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { getEffectiveStrategiesForTimeframe } from "../src/lib/goldConstants.ts";

describe("Per-Timeframe Strategy Filtering", () => {
  it("uses timeframe-specific override when set and falls back to enabledStrategies otherwise", () => {
    const config = {
      enabledStrategies: ["LIQUIDITY_FVG", "MACD_IMPULSE", "CVD_DIVERGENCE"] as any[],
      strategiesByTimeframe: {
        "5m": ["LIQUIDITY_FVG"] as any[],
        "15m": ["MACD_IMPULSE", "CVD_DIVERGENCE"] as any[],
      },
    };

    const for5m = getEffectiveStrategiesForTimeframe(config, "5m");
    const for15m = getEffectiveStrategiesForTimeframe(config, "15m");
    const for1h = getEffectiveStrategiesForTimeframe(config, "1h");

    assert.equal(for5m.includes("MACD_IMPULSE"), false);
    assert.equal(for5m.includes("LIQUIDITY_FVG"), true);
    assert.equal(for15m.includes("MACD_IMPULSE"), true);
    assert.equal(for15m.includes("LIQUIDITY_FVG"), false);
    assert.deepEqual(for1h, config.enabledStrategies);
  });
});
