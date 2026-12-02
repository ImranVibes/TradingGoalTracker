import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { analyzeDailyGoldSeasonality, getWeekdayBiasConfidenceDelta } from "../src/lib/goldSeasonality.ts";
import type { GoldCandle } from "../src/lib/ctrader.ts";

describe("Gold Daily Candle Seasonality Analyzer", () => {
  it("counts Up vs Down days accurately by weekday (Mon-Fri) and derives bias", () => {
    // 2026-11-30 is Monday UTC, 2026-12-04 is Friday UTC
    const mon = Math.floor(Date.UTC(2026, 10, 30, 0, 0, 0) / 1000);
    const fri = Math.floor(Date.UTC(2026, 11, 4, 0, 0, 0) / 1000);
    const day = 86400;

    const candles: GoldCandle[] = [
      // 4 Mondays: 3 Up, 1 Down -> 75% Up -> BULLISH
      { time: mon, open: 2600, high: 2620, low: 2595, close: 2615, volume: 100 },
      { time: mon + 7 * day, open: 2615, high: 2630, low: 2610, close: 2625, volume: 100 },
      { time: mon + 14 * day, open: 2625, high: 2645, low: 2620, close: 2640, volume: 100 },
      { time: mon + 21 * day, open: 2640, high: 2645, low: 2620, close: 2625, volume: 100 },
      // 4 Fridays: 1 Up, 3 Down -> 75% Down -> BEARISH
      { time: fri, open: 2620, high: 2625, low: 2595, close: 2600, volume: 100 },
      { time: fri + 7 * day, open: 2600, high: 2605, low: 2580, close: 2585, volume: 100 },
      { time: fri + 14 * day, open: 2585, high: 2590, low: 2570, close: 2575, volume: 100 },
      { time: fri + 21 * day, open: 2575, high: 2595, low: 2570, close: 2590, volume: 100 },
    ];

    const report = analyzeDailyGoldSeasonality(candles, "Test Feed");
    const monday = report.weekdays.find((w) => w.dayName === "Monday")!;
    const friday = report.weekdays.find((w) => w.dayName === "Friday")!;

    assert.equal(monday.totalDays, 4);
    assert.equal(monday.upDays, 3);
    assert.equal(monday.downDays, 1);
    assert.equal(monday.upPct, 75);
    assert.equal(monday.bias, "BULLISH");

    assert.equal(friday.totalDays, 4);
    assert.equal(friday.upDays, 1);
    assert.equal(friday.downDays, 3);
    assert.equal(friday.downPct, 75);
    assert.equal(friday.bias, "BEARISH");

    // Bearish Friday boosts SELL and penalizes BUY (without hard-banning)
    assert.equal(getWeekdayBiasConfidenceDelta(friday, "SELL"), 8);
    assert.equal(getWeekdayBiasConfidenceDelta(friday, "BUY"), -12);
  });
});
